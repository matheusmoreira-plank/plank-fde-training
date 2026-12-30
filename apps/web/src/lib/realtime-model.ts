import { z } from "zod";

// What travels over a live call's WebSocket (Day 33, src/lib/realtime.ts),
// shared by the server and the pages. A call is a room named by an id only
// its page holds; the caller's page publishes each turn, and staff watch
// every call, a staff member with the agent role saying something into one.

export const MAX_FRAME_TEXT = 2_000;

export const frame = z.object({
  room: z.uuid(),
  kind: z.enum(["turn", "note"]),
  // Who said it: the caller, WorkBot, or the team.
  from: z.enum(["caller", "workbot", "team"]),
  text: z.string().max(MAX_FRAME_TEXT),
  // A team member's name, on a note.
  by: z.string().optional(),
  at: z.iso.datetime(),
});
export type Frame = z.infer<typeof frame>;

// What a socket sends: a caller's turn, or a staff member's note.
export const sent = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("turn"),
    from: z.enum(["caller", "workbot"]),
    text: z.string().min(1).max(MAX_FRAME_TEXT),
  }),
  z.object({
    kind: z.literal("note"),
    room: z.uuid(),
    text: z.string().min(1).max(MAX_FRAME_TEXT),
  }),
]);
export type Sent = z.infer<typeof sent>;

// What the server tells one socket alone, such as a refusal.
export const notice = z.object({ kind: z.literal("notice"), text: z.string() });
