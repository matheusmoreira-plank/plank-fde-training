import { z } from "zod";

// A recording read on a request: its name and length, what the model saw in
// each frame, and the timeline written from that. This module holds no
// database code, so any component may import it; the queries live in
// src/lib/recordings.ts.

export const scene = z.object({ at: z.number(), text: z.string() });

export const recording = z.object({
  id: z.uuid(),
  requestId: z.uuid(),
  name: z.string(),
  seconds: z.number().nonnegative(),
  scenes: z.array(scene),
  summary: z.string(),
  createdAt: z.iso.datetime(),
});
export type Recording = z.infer<typeof recording>;
