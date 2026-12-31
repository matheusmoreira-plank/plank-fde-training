import { z } from "zod";
import accountsFile from "../../content/growth/accounts.json";
import { account, rank } from "@/lib/accounts";
import { citationRuns, citationsOf } from "@/lib/citations";
import { config } from "@/lib/config";
import { query } from "@/lib/db";

// What /admin/growth shows (Day 38): the answer engines' citations by run,
// the latest run's answers, the target list ranked by its criteria, and
// outreach's state: whether it can send, and its suppressions. Replies and
// meetings come once outreach sends; nothing has yet.

export const ACCOUNTS = z.array(account).parse(accountsFile);

export async function growthSummary() {
  const runs = await citationRuns();
  const latest = runs[0] ? await citationsOf(runs[0].run) : [];
  const [{ suppressed }] = z
    .array(z.object({ suppressed: z.number() }))
    .parse(await query(`select count(*)::int as suppressed from suppressions`));
  const { sender, postalAddress, unsubscribeSecret } = config.outreach;
  return {
    runs,
    latest,
    accounts: rank(ACCOUNTS),
    outreach: {
      configured: Boolean(sender && postalAddress && unsubscribeSecret),
      suppressed,
      sent: 0,
      replies: 0,
      meetings: 0,
    },
  };
}
