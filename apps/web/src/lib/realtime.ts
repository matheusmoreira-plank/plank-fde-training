import { createHmac, timingSafeEqual } from "node:crypto";
import { EventEmitter } from "node:events";
import pg from "pg";
import { type WebSocket, WebSocketServer } from "ws";
import { permits, type StaffRole } from "@/lib/auth-model";
import { type Frame, frame, MAX_FRAME_TEXT, sent } from "@/lib/realtime-model";

// Live calls over WebSockets (Day 33), on a server of its own (pnpm
// realtime): a connection lasts a call, longer than a function's, and the
// backplane's listener needs a process that stays up. A voice call joins a
// room named by an id only its page holds, and publishes each turn; staff,
// signed with a token the app mints, watch every call, and one with the
// agent role says something into one. A socket stays on the instance that
// accepted it, so every frame goes through the backplane, a channel every
// instance listens on, and each instance delivers it to the sockets it
// holds: Postgres's LISTEN and NOTIFY, on a channel named for the tenant.
// NOTIFY keeps nothing, so a supervisor who connects late sees calls from
// then on, and an instance that drops its listener misses what was sent
// meanwhile. The listener is the one connection outside src/lib/db.ts,
// as LISTEN holds one for as long as it listens.

export type Staff = { role: StaffRole; name: string };

const sign = (data: string, secret: string) =>
  createHmac("sha256", secret).update(data).digest("base64url");

// A staff member's token for the realtime server, signed with the shared
// secret, for 12 hours.
export function staffToken(
  staff: Staff,
  secret: string,
  now = Date.now(),
): string {
  const data = Buffer.from(
    JSON.stringify({ ...staff, exp: now + 12 * 60 * 60 * 1000 }),
  ).toString("base64url");
  return `${data}.${sign(data, secret)}`;
}

export function verifyStaffToken(
  token: string,
  secret: string,
  now = Date.now(),
): Staff | undefined {
  const [data, signature] = token.split(".");
  if (!data || !signature) return undefined;
  const expected = Buffer.from(sign(data, secret));
  const given = Buffer.from(signature);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) {
    return undefined;
  }
  try {
    const claims = JSON.parse(Buffer.from(data, "base64url").toString()) as {
      role: StaffRole;
      name: string;
      exp: number;
    };
    if (claims.exp < now) return undefined;
    return { role: claims.role, name: claims.name };
  } catch {
    return undefined;
  }
}

export interface Backplane {
  publish(frame: Frame): Promise<void>;
  // Calls deliver with every frame any instance publishes; gives the stop.
  listen(deliver: (frame: Frame) => void): Promise<() => Promise<void>>;
}

// One process's backplane, for the tests: every server made with the same
// one hears the others.
export function memoryBackplane(): Backplane {
  const bus = new EventEmitter();
  return {
    async publish(published) {
      bus.emit("frame", published);
    },
    async listen(deliver) {
      bus.on("frame", deliver);
      return async () => {
        bus.off("frame", deliver);
      };
    },
  };
}

// A NOTIFY payload holds at most 8,000 bytes.
const MAX_PAYLOAD = 7_900;

export function postgresBackplane(url: string, tenant: string): Backplane {
  const channel = `realtime_${tenant.replace(/[^a-z0-9]/gi, "_").toLowerCase()}`;
  const pool = new pg.Pool({ connectionString: url, max: 2 });
  // An idle connection the server drops is replaced on the next publish.
  pool.on("error", (error) => {
    console.error("The realtime backplane lost a connection:", error.message);
  });
  return {
    async publish(published) {
      let payload = JSON.stringify(published);
      if (Buffer.byteLength(payload) > MAX_PAYLOAD) {
        payload = JSON.stringify({
          ...published,
          text: `${published.text.slice(0, 500)}…`,
        });
      }
      await pool.query("select pg_notify($1, $2)", [channel, payload]);
    },
    async listen(deliver) {
      let stopped = false;
      let client: pg.Client | undefined;
      // One connection listens at a time. It reconnects after a drop, a
      // second later, and again each second until it holds; what was sent
      // meanwhile is missed, as NOTIFY keeps nothing.
      const connect = async (): Promise<void> => {
        const next = new pg.Client({ connectionString: url });
        next.on("notification", (message) => {
          try {
            const parsed = frame.safeParse(JSON.parse(message.payload ?? ""));
            if (parsed.success) deliver(parsed.data);
          } catch {
            // Not a frame: ignored.
          }
        });
        // Until it holds, a failure is the caller's, through connect's
        // promise, so no second reconnect starts beside the caller's.
        const quiet = () => {};
        next.on("error", quiet);
        try {
          await next.connect();
          await next.query(`listen "${channel}"`);
        } catch (error) {
          await next.end().catch(() => {});
          throw error;
        }
        if (stopped) {
          await next.end().catch(() => {});
          return;
        }
        let dropped = false;
        const drop = (error?: Error) => {
          if (dropped || stopped) return;
          dropped = true;
          if (error) {
            console.error("The realtime listener dropped:", error.message);
          }
          next.end().catch(() => {});
          later();
        };
        next.off("error", quiet);
        next.on("error", drop);
        next.on("end", () => drop());
        client = next;
      };
      const later = () => {
        setTimeout(() => {
          if (stopped) return;
          connect().catch((error: unknown) => {
            console.error(
              "The realtime listener couldn't reconnect:",
              (error as Error).message,
            );
            later();
          });
        }, 1_000);
      };
      // The first connection is tried again for a minute, as the database
      // may still be starting, as on a fresh cluster where Compose's start
      // order no longer holds.
      for (let attempt = 1; ; attempt++) {
        try {
          await connect();
          break;
        } catch (error) {
          if (attempt >= 30) throw error;
          await new Promise((resolve) => setTimeout(resolve, 2_000));
        }
      }
      return async () => {
        stopped = true;
        await client?.end().catch(() => {});
        await pool.end().catch(() => {});
      };
    },
  };
}

const ROOM = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type Socket = { ws: WebSocket; room?: string; staff?: Staff };

export async function startRealtime({
  port,
  backplane,
  secret,
  pingMs = 30_000,
}: {
  port: number;
  backplane: Backplane;
  secret?: string;
  pingMs?: number;
}): Promise<{ port: number; close(): Promise<void> }> {
  const sockets = new Set<Socket>();
  const stop = await backplane.listen((published) => {
    const text = JSON.stringify(published);
    for (const socket of sockets) {
      if (socket.staff || socket.room === published.room) socket.ws.send(text);
    }
  });
  const server = new WebSocketServer({ port });
  await new Promise<void>((resolve) => server.once("listening", resolve));
  // A load balancer ends a connection idle past its timeout, 60 s by
  // default on AWS, so every socket is pinged each 30 s; one that didn't
  // answer the last ping is ended, within a minute of going quiet.
  const alive = new WeakMap<WebSocket, boolean>();
  const pings = setInterval(() => {
    for (const socket of sockets) {
      if (alive.get(socket.ws) === false) {
        socket.ws.terminate();
        continue;
      }
      alive.set(socket.ws, false);
      socket.ws.ping();
    }
  }, pingMs);

  const tell = (ws: WebSocket, text: string) =>
    ws.send(JSON.stringify({ kind: "notice", text }));

  server.on("connection", (ws, request) => {
    const url = new URL(request.url ?? "/", "http://realtime");
    const token = url.searchParams.get("token");
    const room = url.searchParams.get("room");
    const staff = token && secret ? verifyStaffToken(token, secret) : undefined;
    if (token && !staff) {
      ws.close(4401, "That token isn't valid.");
      return;
    }
    if (!staff && (!room || !ROOM.test(room))) {
      ws.close(4400, "A call joins its room by its id.");
      return;
    }
    alive.set(ws, true);
    ws.on("pong", () => alive.set(ws, true));
    const socket: Socket = {
      ws,
      room: staff ? undefined : (room ?? undefined),
      staff,
    };
    sockets.add(socket);
    ws.on("close", () => sockets.delete(socket));
    ws.on("message", (data) => {
      let message: unknown;
      try {
        message = JSON.parse(String(data));
      } catch {
        return tell(ws, "Send JSON.");
      }
      const parsed = sent.safeParse(message);
      if (!parsed.success) return tell(ws, "That isn't a turn or a note.");
      const at = new Date().toISOString();
      if (parsed.data.kind === "turn") {
        if (!socket.room) return tell(ws, "Staff send notes, not turns.");
        void backplane
          .publish({
            room: socket.room,
            kind: "turn",
            from: parsed.data.from,
            text: parsed.data.text.slice(0, MAX_FRAME_TEXT),
            at,
          })
          .catch(() => tell(ws, "That turn couldn't be relayed to the team."));
        return;
      }
      if (!socket.staff || !permits(socket.staff.role, "agent")) {
        return tell(ws, "A viewer can watch the call but not speak into it.");
      }
      void backplane
        .publish({
          room: parsed.data.room,
          kind: "note",
          from: "team",
          by: socket.staff.name,
          text: parsed.data.text,
          at,
        })
        .catch(() => tell(ws, "That note couldn't be relayed to the call."));
    });
  });

  const address = server.address();
  return {
    port: typeof address === "object" && address ? address.port : port,
    async close() {
      clearInterval(pings);
      for (const socket of sockets) socket.ws.terminate();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await stop();
    },
  };
}
