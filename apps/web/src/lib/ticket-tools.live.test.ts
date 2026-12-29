import { describe, expect, test } from "vitest";
import { githubConnect, githubEnabled, githubRepository } from "@/lib/github";
import { withMcp } from "@/lib/mcp";
import { ticketTools } from "@/lib/ticket-tools";

// Calls GitHub's real MCP server (pnpm test:live), with GITHUB_TOKEN and
// GITHUB_REPO from the app's env file, and calls no model. It files an issue
// under a key of its own, files again under the same key, comments, then
// closes the issue through the server's own issue_write, which no product
// tool exposes. Without a ticketing system configured, it is skipped, and
// the live suite leaves it out unless GITHUB_LIVE_WRITES names GITHUB_REPO,
// as a repository kept for tests (vitest.live.config.mts).

const run = (name: string, input: object) => {
  const tool = ticketTools(githubConnect, {
    confirm: async () => true,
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

    const filed = await run("file_ticket", filing);
    console.log(filed);
    // The number, from a filing made or found after a lost answer, so the
    // issue closes whatever fails from here, and a failed run leaves no
    // open test ticket.
    const number = Number(/^Filed #(\d+)/.exec(filed)?.[1]);
    expect(number).toBeGreaterThan(0);

    try {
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
    } finally {
      const repository = githubRepository();
      if (!repository) throw new Error("No repository");
      await withMcp(githubConnect, (mcp) =>
        mcp.call("issue_write", {
          method: "update",
          ...repository,
          issue_number: number,
          state: "closed",
          state_reason: "completed",
        }),
      );
    }
  });
});
