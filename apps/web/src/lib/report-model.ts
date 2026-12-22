import { z } from "zod";

// A research report on a request: what the research analyst
// (src/lib/investigate.ts) wrote, the findings it rests on and what the run
// cost. This module holds no database code, so any component may import it;
// the queries live in src/lib/reports.ts.

export const finding = z.object({ text: z.string(), source: z.string() });

export const report = z.object({
  id: z.uuid(),
  requestId: z.uuid(),
  report: z.string(),
  findings: z.array(finding),
  dollars: z.number().nonnegative(),
  createdAt: z.iso.datetime(),
});
export type Report = z.infer<typeof report>;
