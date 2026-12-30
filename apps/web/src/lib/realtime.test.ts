import { afterEach, describe, expect, test } from "vitest";
import WebSocket from "ws";
import { reopeningSocket } from "@/lib/socket";
import {
  memoryBackplane,
  staffToken,
  startRealtime,
  verifyStaffToken,
} from "@/lib/realtime";

const SECRET = "test-secret";
const servers: { close(): Promise<void> }[] = [];
const sockets: WebSocket[] = [];

afterEach(async () => {
  for (const socket of sockets.splice(0)) socket.terminate();
  for (const server of servers.splice(0)) await server.close();
});

async function connect(port: number, query: string) {
  const socket = new WebSocket(`ws://127.0.0.1:${port}/?${query}`);
  sockets.push(socket);
  const received: Record<string, unknown>[] = [];
  socket.on("message", (data) => received.push(JSON.parse(String(data))));
  await new Promise((resolve, reject) => {
    socket.once("open", resolve);
    socket.once("error", reject);
  });
  return { socket, received };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 100));

describe("the realtime server across 2 instances", () => {
  test("a caller on one instance and a supervisor on another hear each other, and a viewer only watches", async () => {
    const backplane = memoryBackplane();
    const first = await startRealtime({ port: 0, backplane, secret: SECRET });
    const second = await startRealtime({ port: 0, backplane, secret: SECRET });
    servers.push(first, second);
    const room = crypto.randomUUID();

    const caller = await connect(first.port, `room=${room}`);
    const supervisor = await connect(
      second.port,
      `token=${staffToken({ role: "agent", name: "Ana" }, SECRET)}`,
    );
    const viewer = await connect(
      second.port,
      `token=${staffToken({ role: "viewer", name: "Rui" }, SECRET)}`,
    );

    caller.socket.send(
      JSON.stringify({
        kind: "turn",
        from: "caller",
        text: "The printer is jammed.",
      }),
    );
    await settle();
    expect(supervisor.received).toEqual([
      expect.objectContaining({
        room,
        kind: "turn",
        from: "caller",
        text: "The printer is jammed.",
      }),
    ]);
    expect(viewer.received).toHaveLength(1);

    supervisor.socket.send(
      JSON.stringify({ kind: "note", room, text: "IT is on its way." }),
    );
    viewer.socket.send(JSON.stringify({ kind: "note", room, text: "Me too" }));
    await settle();
    expect(caller.received.filter((each) => each.kind === "note")).toEqual([
      expect.objectContaining({
        from: "team",
        by: "Ana",
        text: "IT is on its way.",
      }),
    ]);
    expect(viewer.received.at(-1)).toEqual({
      kind: "notice",
      text: "A viewer can watch the call but not speak into it.",
    });
  });

  test("a caller hears only its own room, and a bad token is refused", async () => {
    const server = await startRealtime({
      port: 0,
      backplane: memoryBackplane(),
      secret: SECRET,
    });
    servers.push(server);
    const one = await connect(server.port, `room=${crypto.randomUUID()}`);
    const other = await connect(server.port, `room=${crypto.randomUUID()}`);
    one.socket.send(
      JSON.stringify({ kind: "turn", from: "caller", text: "Hello" }),
    );
    await settle();
    expect(other.received).toEqual([]);

    const refused = new WebSocket(
      `ws://127.0.0.1:${server.port}/?token=forged.token`,
    );
    sockets.push(refused);
    const code = await new Promise((resolve) => refused.once("close", resolve));
    expect(code).toBe(4401);
    expect(
      verifyStaffToken(
        staffToken({ role: "agent", name: "A" }, SECRET, 0),
        SECRET,
      ),
    ).toBeUndefined();
  });
});

describe("long connections", () => {
  test("a socket that stops answering pings is ended", async () => {
    const server = await startRealtime({
      port: 0,
      backplane: memoryBackplane(),
      secret: SECRET,
      pingMs: 50,
    });
    servers.push(server);
    const quiet = new WebSocket(
      `ws://127.0.0.1:${server.port}/?room=${crypto.randomUUID()}`,
      { autoPong: false },
    );
    sockets.push(quiet);
    const answering = await connect(server.port, `room=${crypto.randomUUID()}`);

    await new Promise((resolve) => quiet.once("close", resolve));
    expect(answering.socket.readyState).toBe(WebSocket.OPEN);
  });

  test("a page's socket reopens at the same address after the server restarts", async () => {
    const backplane = memoryBackplane();
    const first = await startRealtime({ port: 0, backplane, secret: SECRET });
    const port = first.port;
    const room = crypto.randomUUID();
    const received: string[] = [];
    const states: string[] = [];
    const page = reopeningSocket(
      `ws://127.0.0.1:${port}/?room=${room}`,
      {
        message: (data) => received.push(data),
        state: (state) => states.push(state),
      },
      { reopenMs: 50 },
    );
    await new Promise((resolve) => setTimeout(resolve, 100));
    await first.close();
    const second = await startRealtime({ port, backplane, secret: SECRET });
    servers.push(second);
    await new Promise((resolve) => setTimeout(resolve, 300));

    page.send(
      JSON.stringify({ kind: "turn", from: "caller", text: "Still here?" }),
    );
    await new Promise((resolve) => setTimeout(resolve, 100));
    page.close();

    expect(states).toEqual(["open", "closed", "open"]);
    expect(received.map((data) => JSON.parse(data).text)).toEqual([
      "Still here?",
    ]);
  });
});

describe("a refused socket", () => {
  test("isn't reopened, as an expired token reopens to the same refusal", async () => {
    const server = await startRealtime({
      port: 0,
      backplane: memoryBackplane(),
      secret: SECRET,
    });
    servers.push(server);
    const states: string[] = [];
    reopeningSocket(
      `ws://127.0.0.1:${server.port}/?token=${staffToken({ role: "agent", name: "A" }, SECRET, 0)}`,
      { state: (state) => states.push(state) },
      { reopenMs: 20 },
    );
    await new Promise((resolve) => setTimeout(resolve, 200));
    // The handshake opens, the server closes it with 4401, and it stays
    // closed.
    expect(states).toEqual(["open", "refused"]);
  });
});
