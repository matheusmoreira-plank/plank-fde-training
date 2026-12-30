import { InngestTestEngine, mockCtx } from "@inngest/test";
import { StreamableHTTPError } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { syncTickets } from "@/inngest/sync-tickets";
import { query } from "@/lib/db";
import { FAKE_REPOSITORY, fakeGithub } from "@/lib/fixtures/fake-github";
import { githubConnect, githubEnabled } from "@/lib/github";
import { listContacts } from "@/lib/contacts";
import { saveDocument } from "@/lib/document-store";
import { createRequest } from "@/lib/requests";
import { listTickets, pullTickets, sourceOf } from "@/lib/tickets";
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
  await query("delete from ticket_tombstones");
  await query("delete from syncs");
  await query("delete from contacts");
  await query("delete from documents");
  await query("delete from requests");
  vi.mocked(githubEnabled).mockReturnValue(false);
  vi.mocked(githubConnect).mockReset();
});

// A run whose waits for the source end at once, or do what the test asks,
// as in @inngest/test 1.0.0 a sleep doesn't resolve by itself.
const run = (
  onWait: () => Promise<unknown> = async () => undefined,
  { requested = false } = {},
) =>
  new InngestTestEngine({ function: syncTickets }).execute({
    ...(requested
      ? { events: [{ name: "tickets/sync.requested", data: {} }] }
      : {}),
    transformCtx: (ctx) => {
      const mocked = mockCtx(ctx);
      mocked.step.sleep = vi.fn(async () => {
        await onWait();
      }) as never;
      return mocked;
    },
  });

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
      senders: 0,
      pull: { skipped: "No ticketing system is configured." },
      people: 0,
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
      people: 1,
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

    const { result, ctx } = await run();

    // It waited 5 times for the source, which stayed held.
    expect(ctx.step.sleep).toHaveBeenCalledTimes(5);
    expect(result).toMatchObject({
      pull: {
        skipped: `Another pull of ${sourceOf(FAKE_REPOSITORY)} is running.`,
      },
    });
    expect(await listTickets()).toEqual([]);
  });

  test("waits for the source a reconciliation holds, then pulls", async () => {
    const github = fakeGithub();
    github.add({ title: "Label printer jams" });
    vi.mocked(githubEnabled).mockReturnValue(true);
    vi.mocked(githubConnect).mockResolvedValue(github.connection);
    await held();

    // The reconciliation's run ends while the pull waits.
    const { result } = await run(() =>
      query(`update syncs set lease = null, lease_until = null`),
    );

    expect(result).toMatchObject({ pull: { pulled: 1 } });
    expect((await listTickets()).map((ticket) => ticket.key)).toEqual(["1"]);
  });

  test("leaves a quarter hour the night pulled while it waited, unless asked by name", async () => {
    const github = fakeGithub();
    github.add({ title: "Label printer jams" });
    vi.mocked(githubEnabled).mockReturnValue(true);
    vi.mocked(githubConnect).mockResolvedValue(github.connection);
    // The night's run ends, and it pulls, while the scheduled one waits:
    // once, as the engine runs the function again after each step.
    let pulls = 0;
    const nightPulls = async () => {
      if (pulls > 0) return;
      pulls += 1;
      await query(`update syncs set lease = null, lease_until = null`);
      await pullTickets(github.connection, FAKE_REPOSITORY);
    };

    await held();
    const { result } = await run(nightPulls);
    expect(result).toMatchObject({
      pull: {
        skipped: "A pull ran in this quarter hour while this one waited.",
      },
    });
    const [record] = await query(`select pulled from syncs`);
    expect(record?.pulled).toBe(1);

    await query("delete from syncs");
    await held();
    pulls = 0;
    const asked = await run(nightPulls, { requested: true });
    expect(asked.result).toMatchObject({ pull: { pulled: 0 } });
  });

  test("fails without retrying when GitHub refuses the token, with WorkBot's own rows mapped", async () => {
    const filed = await createRequest({
      title: "Replace the badge reader",
      details: "",
      team: "operations",
      priority: "high",
    });
    if (!filed.ok) throw new Error("No request");
    await saveDocument({
      requestId: filed.request.id,
      type: "email",
      name: "email.eml",
      data: { from: "Ana Costa <ana@brightline-retail.example>" },
      confidence: {},
      review: [],
    });
    vi.mocked(githubEnabled).mockReturnValue(true);
    vi.mocked(githubConnect).mockRejectedValue(
      new StreamableHTTPError(401, "Bad credentials"),
    );

    const { error } = await run();

    // The engine gives the error back serialized, so by its name.
    expect(error).toMatchObject({ name: "NonRetriableError" });
    expect((error as Error).message).toContain("replace GITHUB_TOKEN");
    expect(await listTickets()).toHaveLength(1);
    expect((await listContacts()).map((contact) => contact.name)).toEqual([
      "Ana Costa",
    ]);
  });

  test("leaves another failure to the engine's retries", async () => {
    vi.mocked(githubEnabled).mockReturnValue(true);
    vi.mocked(githubConnect).mockRejectedValue(new Error("fetch failed"));

    const { error } = await run();

    expect(error).not.toMatchObject({ name: "NonRetriableError" });
    expect((error as Error).message).toBe("fetch failed");
  });
});
