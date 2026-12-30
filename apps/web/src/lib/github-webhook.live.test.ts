import { describe, expect, test } from "vitest";
import { githubConnect, githubEnabled, githubRepository } from "@/lib/github";
import { receiveDelivery, signatureOf } from "@/lib/github-webhook";
import { McpToolError, withMcp } from "@/lib/mcp";
import { issueOf } from "@/lib/unified";
import {
  copyFreshness,
  issuePages,
  MISSING,
  listTickets,
  pullTickets,
  reconcileTickets,
  sourceOf,
} from "@/lib/tickets";

// Reads GitHub's real MCP server (pnpm test:live) on a reader's connection,
// with GITHUB_TOKEN and GITHUB_REPO from the app's env file, and writes
// nothing to GitHub. WorkBot has no public address for a real delivery, so
// the webhook takes a copy of a real issue, as GitHub's server reads it,
// signed as GitHub signs a delivery, with a secret of the test's own. The
// reconciliation reads the real repository. Without a ticketing system
// configured, it is skipped.

const SECRET = "the-live-test's-own-secret";

describe.skipIf(!githubEnabled())("the copy's paths, live", () => {
  test("a signed copy of a real issue replaces its row", async (context) => {
    const repository = githubRepository();
    if (!repository) throw new Error("No repository");
    const issue = await withMcp(
      () => githubConnect({ readOnly: true }),
      async (mcp) => {
        const first = await issuePages(mcp, repository, { perPage: 1 }).next();
        const number = first.value?.issues[0]?.number;
        // A repository with no issue yet has none to copy.
        if (!number) return undefined;
        // Bare or wrapped, as the server answers (issueOf).
        return issueOf(
          JSON.parse(
            await mcp.call("issue_read", {
              method: "get",
              owner: repository.owner,
              repo: repository.repo,
              issue_number: number,
            }),
          ),
        ) as { number: number; title: string };
      },
    );
    if (!issue) {
      context.skip("The repository has no issue to copy yet.");
      return;
    }
    const body = new TextEncoder().encode(
      JSON.stringify({
        action: "edited",
        issue,
        repository: { full_name: `${repository.owner}/${repository.repo}` },
      }),
    );

    const result = await receiveDelivery(
      { body, signature: signatureOf(body, SECRET), event: "issues" },
      { secret: SECRET, repository },
    );

    console.log(result);
    expect(result).toEqual({
      status: 200,
      body: { ticket: `#${issue.number}`, changed: true },
    });
    expect(
      (await listTickets({ sources: [sourceOf(repository)] })).find(
        (ticket) => ticket.key === String(issue.number),
      )?.title,
    ).toBe(issue.title);
    // The same copy signed with another secret is refused.
    expect(
      (
        await receiveDelivery(
          { body, signature: signatureOf(body, "another"), event: "issues" },
          { secret: SECRET, repository },
        )
      ).status,
    ).toBe(401);
  });

  test("GitHub answers a number the repository doesn't hold as the check reads it", async (context) => {
    const repository = githubRepository();
    if (!repository) throw new Error("No repository");

    const answer = await withMcp(
      () => githubConnect({ readOnly: true }),
      (mcp) =>
        mcp
          .call("issue_read", {
            method: "get",
            owner: repository.owner,
            repo: repository.repo,
            issue_number: 999_999,
          })
          .then(
            () => "an issue",
            (error: unknown) => error,
          ),
    );

    console.log(answer);
    // A repository that has reached the number has no answer to probe.
    if (answer === "an issue") {
      context.skip("The repository holds #999999, so it answers as an issue.");
      return;
    }
    // As issueNow in src/lib/tickets.ts reads a deleted issue.
    expect(answer).toBeInstanceOf(McpToolError);
    expect((answer as Error).message).toMatch(MISSING);
  });

  // Runs as a night does: the backfill, then the reconciliation's runs
  // until its chain ends, each up to 2 minutes of reading, so a large
  // repository takes several.
  test(
    "the reconciliation reads the real repository",
    { timeout: 30 * 60_000 },
    async () => {
      const found = await withMcp(
        () => githubConnect({ readOnly: true }),
        async (mcp) => {
          for (let pull = 0; pull < 10; pull += 1) {
            if ((await pullTickets(mcp)).complete) break;
          }
          let run = await reconcileTickets(mcp);
          for (let more = 1; more < 20 && !run.complete; more += 1) {
            run = await reconcileTickets(mcp);
          }
          return run;
        },
      );

      console.log(found);
      // Every issue listed, none on a repository with none yet.
      expect(found).toMatchObject({ complete: true, gone: 0 });
      expect((await copyFreshness(found.source)).issues).toBe(found.listed);
    },
  );
});
