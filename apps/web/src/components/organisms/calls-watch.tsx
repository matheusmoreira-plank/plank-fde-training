"use client";

import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/atoms/button";
import { Input } from "@/components/atoms/input";

type Frame = {
  room: string;
  kind: "turn" | "note";
  from: "caller" | "workbot" | "team";
  text: string;
  by?: string;
  at: string;
};

const WHO = { caller: "Caller", workbot: "WorkBot", team: "Team" } as const;

// Every live call, as the realtime server sends it to staff: each room's
// turns and the team's notes, from when this page connected, and for an
// agent, a box to say something into a call.
export function CallsWatch({
  url,
  token,
  canSpeak,
}: {
  url: string;
  token: string;
  canSpeak: boolean;
}) {
  const [frames, setFrames] = useState<Frame[]>([]);
  const [notice, setNotice] = useState<string | null>(null);
  const [state, setState] = useState<"connecting" | "open" | "closed">(
    "connecting",
  );
  const socket = useRef<WebSocket | null>(null);

  useEffect(() => {
    const ws = new WebSocket(`${url}/?token=${encodeURIComponent(token)}`);
    socket.current = ws;
    ws.addEventListener("open", () => setState("open"));
    ws.addEventListener("close", () => setState("closed"));
    ws.addEventListener("message", (event) => {
      try {
        const message = JSON.parse(String(event.data)) as
          Frame | { kind: "notice"; text: string };
        if (message.kind === "notice") setNotice(message.text);
        else setFrames((previous) => [...previous, message]);
      } catch {
        // Not a frame.
      }
    });
    return () => ws.close();
  }, [url, token]);

  const rooms = [...new Set(frames.map((frame) => frame.room))];
  return (
    <div className="flex flex-col gap-4">
      <p className="text-sm text-muted-foreground" role="status">
        {state === "open"
          ? "Following every call from now on."
          : state === "connecting"
            ? "Connecting to the realtime server…"
            : "The realtime server closed the connection. Reload to follow again."}
      </p>
      {notice && <p className="text-sm text-destructive">{notice}</p>}
      {rooms.length === 0 && state === "open" && (
        <p className="text-sm text-muted-foreground">No call yet.</p>
      )}
      {rooms.map((room) => (
        <section
          key={room}
          className="flex flex-col gap-2 rounded-lg border p-3"
        >
          <h2 className="font-mono text-xs text-muted-foreground">
            Call {room.slice(0, 8)}
          </h2>
          <ol className="flex flex-col gap-1 text-sm">
            {frames
              .filter((frame) => frame.room === room)
              .map((frame, index) => (
                <li key={index}>
                  <span className="font-medium">
                    {frame.from === "team" && frame.by
                      ? frame.by
                      : WHO[frame.from]}
                    :
                  </span>{" "}
                  {frame.text}
                </li>
              ))}
          </ol>
          {canSpeak && (
            <form
              className="flex gap-2"
              onSubmit={(event) => {
                event.preventDefault();
                const field = event.currentTarget.elements.namedItem(
                  "note",
                ) as HTMLInputElement;
                const text = field.value.trim();
                if (!text) return;
                socket.current?.send(
                  JSON.stringify({ kind: "note", room, text }),
                );
                field.value = "";
              }}
            >
              <Input
                name="note"
                placeholder="Say something into the call"
                maxLength={2000}
              />
              <Button type="submit" size="sm">
                Send
              </Button>
            </form>
          )}
        </section>
      ))}
    </div>
  );
}
