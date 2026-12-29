import { InngestTestEngine } from "@inngest/test";
import { StreamableHTTPError } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { reconcile } from "@/inngest/reconcile-tickets";
import { query } from "@/lib/db";
import { FAKE_REPOSITORY, fakeGithub } from "@/lib/fixtures/fake-github";
import { githubConnect, githubEnabled } from "@/lib/github";
import { listTickets, pullTickets, sourceOf } from "@/lib/tickets";

// The reconciliation on @inngest/test's engine, against the fake GitHub:
// the tests have no ticketing system configured, so each says whether it
// has one.
vi.mock("@/lib/github", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/github")>()),
  githubEnabled: vi.fn(() => false),
  githubConnect: vi.fn(),
  githubRepository: vi.fn(() => FAKE_REPOSITORY),
}));

beforeEach(async () => {
  await query("delete from tickets");
  await query("delete from syncs");
  await query("delete from ticket_log");
  await query("delete from reconciliations");
  vi.mocked(githubEnabled).mockReturnValue(false);
  vi.mocked(githubConnect).mockReset();
});

const run = () => new InngestTestEngine({ function: reconcile }).execute();

describe("reconcile", () => {
  test("skips without a ticketing system", async () => {
    expect((await run()).result).toEqual({
      skipped: "No ticketing system is configured.",
    });
    expect(githubConnect).not.toHaveBeenCalled();
  });

  test("fixes the copy on a read-only connection", async () => {
    const github = fakeGithub();
    github.add({ title: "Label printer jams" });
    github.add({ title: "Lights flicker" });
    await pullTickets(github.connection, FAKE_REPOSITORY);
    github.remove(2);
    vi.mocked(githubEnabled).mockReturnValue(true);
    vi.mocked(githubConnect).mockResolvedValue(github.connection);

    const { result } = await run();

    expect(result).toEqual({
      source: sourceOf(FAKE_REPOSITORY),
      listed: 1,
      missed: 0,
      gone: 1,
      complete: true,
    });
    expect(githubConnect).toHaveBeenCalledWith({ readOnly: true });
    expect((await listTickets()).map((ticket) => ticket.key)).toEqual(["1"]);
  });

  test("fails without retrying when GitHub refuses the token", async () => {
    vi.mocked(githubEnabled).mockReturnValue(true);
    vi.mocked(githubConnect).mockRejectedValue(
      new StreamableHTTPError(401, "Bad credentials"),
    );

    const { error } = await run();

    expect(error).toMatchObject({ name: "NonRetriableError" });
    expect((error as Error).message).toContain("replace GITHUB_TOKEN");
  });

  test("leaves a running pull's source to the engine's retries", async () => {
    vi.mocked(githubEnabled).mockReturnValue(true);
    vi.mocked(githubConnect).mockResolvedValue(fakeGithub().connection);
    await query(
      `insert into syncs (source, lease, lease_until)
       values ($1, 'another', now() + interval '1 minute')`,
      [sourceOf(FAKE_REPOSITORY)],
    );

    const { error } = await run();

    expect(error).not.toMatchObject({ name: "NonRetriableError" });
    expect((error as Error).message).toBe(
      `Another pull of ${sourceOf(FAKE_REPOSITORY)} is running. The reconciliation runs once it ends.`,
    );
  });
});
