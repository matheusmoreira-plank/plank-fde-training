import { InngestTestEngine } from "@inngest/test";
import { StreamableHTTPError } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { syncTickets } from "@/inngest/sync-tickets";
import { query } from "@/lib/db";
import { FAKE_REPOSITORY, fakeGithub } from "@/lib/fixtures/fake-github";
import { githubConnect, githubEnabled } from "@/lib/github";
import { createRequest } from "@/lib/requests";
import { listTickets, sourceOf } from "@/lib/tickets";
import { WORKBOT } from "@/lib/unified";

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
  await query("delete from contacts");
  await query("delete from requests");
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
  test("maps the requests and contacts, and pulls nothing, without a ticketing system", async () => {
    await query("delete from requests");
    await createRequest({
      title: "Replace the badge reader",
      details: "",
      team: "operations",
      priority: "high",
    });

    const { result } = await run();

    expect(result).toEqual({
      requests: 1,
      pull: { skipped: "No ticketing system is configured." },
      contacts: 0,
    });
    expect(githubConnect).not.toHaveBeenCalled();
    expect(await listTickets()).toEqual([
      expect.objectContaining({ source: WORKBOT, team: "operations" }),
    ]);
  });

  test("pulls the issues into the copy on a read-only connection", async () => {
    const github = fakeGithub({ pageSize: 2 });
    github.add({ title: "Label printer jams" });
    github.add({ title: "Lights flicker" });
    github.add({ title: "VPN drops" });
    vi.mocked(githubEnabled).mockReturnValue(true);
    vi.mocked(githubConnect).mockResolvedValue(github.connection);

    const { result } = await run();

    expect(result).toMatchObject({
      pull: { pulled: 3, since: null },
      // The fake's author of the 3 issues.
      contacts: 1,
    });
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

    expect(result).toMatchObject({
      pull: {
        skipped: `Another pull of ${sourceOf(FAKE_REPOSITORY)} is running.`,
      },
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
