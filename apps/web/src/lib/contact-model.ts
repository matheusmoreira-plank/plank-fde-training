import { z } from "zod";
import { ruleChange } from "@/lib/ticket-model";

// A person or company WorkBot can reach, in one shape whatever its source:
// a document's sender or a person on an issue (src/lib/unified.ts). This
// module holds no database code, so components may import it.

export const contact = z.object({
  // Its source and key, such as workbot#ana@example.com or
  // github:owner/repo#octocat.
  id: z.string().min(1),
  source: z.string().min(1),
  key: z.string().min(1),
  name: z.string(),
  email: z.string().nullable(),
  phone: z.string().nullable(),
  company: z.string().nullable(),
  // When WorkBot last saw it, as an ISO 8601 string in UTC.
  updatedAt: z.iso.datetime(),
  applied: z.array(ruleChange),
});
export type Contact = z.infer<typeof contact>;
