import { InngestTestEngine } from "@inngest/test";
import { StreamableHTTPError } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { syncTickets } from "@/inngest/sync-tickets";
import { query } from "@/lib/db";
import { FAKE_REPOSITORY, fakeGithub } from "@/lib/fixtures/fake-github";
import { githubConnect, githubEnabled } from "@/lib/github";
import { listTickets, sourceOf } from "@/lib/tickets";

// The sync on @inngest/test's engine, against the fake GitHub: the tests have
// no ticketing system configured, so each one says whether it has one.
vi.mock("@/lib/github", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/github")>()),
  githubEnabled: vi.fn(() => false),
  githubConnect: vi.fn(),
  githubRepository: vi.fn(() => FAKE_REPOSITORY),
}));

beforeEach(async () => {
  await query("delete from tickets");
  await query("delete from syncs");
  vi.mocked(githubEnabled).mockReturnValue(false);
  vi.mocked(githubConnect).mockReset();
});

const run = () => new InngestTestEngine({ function: syncTickets }).execute();

// Another pull holds the source.
async function held() {
  await query(
    `insert into syncs (source, lease, lease_until)
     values ($1, 'another', now() + interval '1 minute')`,
    [sourceOf(FAKE_REPOSITORY)],
  );
}

describe("syncTickets", () => {
  test("does nothing without a ticketing system", async () => {
    const { result } = await run();

    expect(result).toEqual({ skipped: "No ticketing system is configured." });
    expect(githubConnect).not.toHaveBeenCalled();
    expect(await listTickets()).toEqual([]);
  });

  test("pulls the issues into the copy on a read-only connection", async () => {
    const github = fakeGithub({ pageSize: 2 });
    github.add({ title: "Label printer jams" });
    github.add({ title: "Lights flicker" });
    github.add({ title: "VPN drops" });
    vi.mocked(githubEnabled).mockReturnValue(true);
    vi.mocked(githubConnect).mockResolvedValue(github.connection);

    const { result } = await run();

    expect(result).toMatchObject({ pulled: 3, since: null });
    expect(githubConnect).toHaveBeenCalledWith({ readOnly: true });
    expect((await listTickets()).map((ticket) => ticket.title)).toEqual([
      "VPN drops",
      "Lights flicker",
      "Label printer jams",
    ]);
  });

  test("leaves the source to a pull already running", async () => {
    const github = fakeGithub();
    github.add({ title: "Label printer jams" });
    vi.mocked(githubEnabled).mockReturnValue(true);
    vi.mocked(githubConnect).mockResolvedValue(github.connection);
    await held();

    const { result } = await run();

    expect(result).toEqual({
      skipped: `Another pull of ${sourceOf(FAKE_REPOSITORY)} is running.`,
    });
    expect(await listTickets()).toEqual([]);
  });

  test("fails without retrying when GitHub refuses the token", async () => {
    vi.mocked(githubEnabled).mockReturnValue(true);
    vi.mocked(githubConnect).mockRejectedValue(
      new StreamableHTTPError(401, "Bad credentials"),
    );

    const { error } = await run();

    // The engine gives the error back serialized, so by its name.
    expect(error).toMatchObject({ name: "NonRetriableError" });
    expect((error as Error).message).toContain("replace GITHUB_TOKEN");
  });

  test("leaves another failure to the engine's retries", async () => {
    vi.mocked(githubEnabled).mockReturnValue(true);
    vi.mocked(githubConnect).mockRejectedValue(new Error("fetch failed"));

    const { error } = await run();

    expect(error).not.toMatchObject({ name: "NonRetriableError" });
    expect((error as Error).message).toBe("fetch failed");
  });
});
