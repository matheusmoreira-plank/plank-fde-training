import { describe, expect, test } from "vitest";
import { query } from "@/lib/db";
import { githubConnect, githubEnabled, githubRepository } from "@/lib/github";
import { withMcp } from "@/lib/mcp";
import { ticketTools } from "@/lib/ticket-tools";
import { issuePages, signedWith } from "@/lib/tickets";

// Calls GitHub's real MCP server (pnpm test:live), with GITHUB_TOKEN and
// GITHUB_REPO from the app's env file, and calls no model. It files an issue
// under a key of its own, files again under the same key, comments, finds
// both again as if their answers were lost, then
// closes the issue through the server's own issue_write, which no product
// tool exposes. Without a ticketing system configured, it is skipped, and
// the live suite leaves it out unless GITHUB_LIVE_WRITES names GITHUB_REPO,
// as a repository kept for tests (vitest.live.config.mts).

// approve answers the tools' questions: the looks after a lost answer run
// with every question declined, so one that misses its write can't make a
// second one, which the cleanup wouldn't close.
const run = (name: string, input: object, approve = true) => {
  const tool = ticketTools(githubConnect, {
    confirm: async () => approve,
    read: () => githubConnect({ readOnly: true }),
  }).find((entry) => entry.name === name);
  if (!tool) throw new Error(`No tool ${name}`);
  return tool.run(input);
};

describe.skipIf(!githubEnabled())("the ticket tools, live", () => {
  test("files once per key, comments once, and the issue closes", async () => {
    const key = `LIVE-${Date.now()}`;
    const filing = {
      title: `WorkBot's live test (${key})`,
      body: "Filed by the ticket tools' live test, which closes it at once.",
      key,
    };

    const started = new Date(Date.now() - 60_000).toISOString();
    const repository = githubRepository();
    if (!repository) throw new Error("No repository");
    const filed = await run("file_ticket", filing);
    console.log(filed);
    // The number, from a filing made or found after a lost answer, or, when
    // its outcome came back unknown, looked up by its signature, so the issue
    // closes whatever fails, and a failed run leaves no open test ticket.
    let number = Number(/^Filed #(\d+)/.exec(filed)?.[1]) || undefined;
    try {
      expect(number).toBeGreaterThan(0);
      const match = /^Filed #\d+: (https:\/\/github\.com\/\S+)$/.exec(filed);
      expect(match).not.toBeNull();
      expect(await run("file_ticket", filing)).toBe(
        `Already done under ${key}: #${number}, ${match?.[1]}. Nothing new was written.`,
      );
      const commented = await run("comment_on_ticket", {
        number,
        text: "A comment from the live test.",
        key,
      });
      console.log(commented);
      expect(commented).toMatch(
        new RegExp(`^Commented on #${number}: .*#issuecomment-\\d+$`),
      );

      // Both answers lost: the claims go stale with no result, and the
      // same calls look in GitHub, finding the writes rather than making
      // them again.
      await query(
        `update filings set number = null, link = null,
           claimed_at = now() - interval '10 minutes'`,
      );
      const refiled = await run("file_ticket", filing, false);
      console.log(refiled);
      expect(refiled).toMatch(
        new RegExp(
          `^Filed #${number} under ${key}, found in the ticketing system`,
        ),
      );
      const recommented = await run(
        "comment_on_ticket",
        { number, text: "A comment from the live test.", key },
        false,
      );
      console.log(recommented);
      expect(recommented).toContain(
        `found in the ticketing system after a write whose answer was lost: ${/https:\S+#issuecomment-\d+/.exec(commented)?.[0]}`,
      );
    } finally {
      await withMcp(githubConnect, async (mcp) => {
        if (number === undefined) {
          // At most 5 pages of the issues changed since the test began.
          let pages = 0;
          for await (const { issues } of issuePages(mcp, repository, {
            since: started,
          })) {
            number = issues.find((issue) =>
              signedWith(issue.body, "ticket", key),
            )?.number;
            pages += 1;
            if (number !== undefined || pages === 5) break;
          }
        }
        if (number === undefined) return;
        await mcp.call("issue_write", {
          method: "update",
          ...repository,
          issue_number: number,
          state: "closed",
          state_reason: "completed",
        });
      });
    }
  });
});
