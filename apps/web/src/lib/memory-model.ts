import { z } from "zod";

// A memory: a lasting fact about a visitor that WorkBot keeps between
// conversations. This module holds no database code, so any component may
// import it; the queries live in src/lib/memory.ts.

export const MEMORY_KINDS = ["preference", "entity", "case"] as const;
export type MemoryKind = (typeof MEMORY_KINDS)[number];

export const MEMORY_KIND_LABELS: Record<MemoryKind, string> = {
  preference: "Preferences",
  entity: "Teams, people and systems",
  case: "Cases",
};

// The longest a memory may be, in characters, as the table also checks.
export const MAX_MEMORY_LENGTH = 300;

export const memory = z.object({
  id: z.uuid(),
  kind: z.enum(MEMORY_KINDS),
  text: z.string(),
  createdAt: z.iso.datetime(),
});
export type Memory = z.infer<typeof memory>;

export type NewMemory = { kind: MemoryKind; text: string };
