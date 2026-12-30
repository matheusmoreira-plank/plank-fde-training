import { InngestTestEngine, mockCtx } from "@inngest/test";
import { StreamableHTTPError } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { reconcile } from "@/inngest/reconcile-tickets";
import { query } from "@/lib/db";
import { FAKE_REPOSITORY, fakeGithub } from "@/lib/fixtures/fake-github";
import { githubConnect, githubEnabled } from "@/lib/github";
import {
  listTickets,
  PullRunning,
  pullTickets,
  reconcileTickets,
  sourceOf,
} from "@/lib/tickets";

// The reconciliation on @inngest/test's engine, against the fake GitHub:
// the tests have no ticketing system configured, so each says whether it
// has one.
vi.mock("@/lib/github", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/github")>()),
  githubEnabled: vi.fn(() => false),
  githubConnect: vi.fn(),
  githubRepository: vi.fn(() => FAKE_REPOSITORY),
}));

// The reconciliation runs as it is, unless a test says how a run ends.
vi.mock("@/lib/tickets", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/tickets")>();
  return { ...actual, reconcileTickets: vi.fn(actual.reconcileTickets) };
});

beforeEach(async () => {
  await query("delete from tickets");
  await query("delete from ticket_tombstones");
  await query("delete from syncs");
  await query("delete from ticket_log");
  await query("delete from reconciliations");
  vi.mocked(githubEnabled).mockReturnValue(false);
  vi.mocked(githubConnect).mockReset();
  // Reset, so no answer a test queued and didn't use reaches the next.
  const actual =
    await vi.importActual<typeof import("@/lib/tickets")>("@/lib/tickets");
  vi.mocked(reconcileTickets)
    .mockReset()
    .mockImplementation(actual.reconcileTickets);
});

// A night's run, with its waits for a pull stubbed: in @inngest/test
// 1.0.0 a sleep doesn't resolve by itself. mockCtx keeps the other spies.
// A moment passes first, as the tests' database clock reads to the
// millisecond, and a reconciliation keeps a row written in the millisecond
// its chain began.
const run = async (data?: { readOns?: number }) => {
  await new Promise((resolve) => setTimeout(resolve, 3));
  return runAtOnce(data);
};
const runAtOnce = (data?: { readOns?: number }) =>
  new InngestTestEngine({ function: reconcile }).execute({
    ...(data
      ? { events: [{ name: "tickets/reconcile.requested", data }] }
      : {}),
    transformCtx: (ctx) => {
      const mocked = mockCtx(ctx);
      mocked.step.sleep = vi.fn(async () => undefined) as never;
      mocked.step.sendEvent = vi.fn(async () => ({ ids: [] })) as never;
      return mocked;
    },
  });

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
      backfill: false,
    });
    expect(githubConnect).toHaveBeenCalledWith({ readOnly: true });
    expect((await listTickets()).map((ticket) => ticket.key)).toEqual(["1"]);
  });

  test("runs again until the chain ends, as a repository too big for one run", async () => {
    const github = fakeGithub();
    github.add({ title: "Label printer jams" });
    vi.mocked(githubEnabled).mockReturnValue(true);
    vi.mocked(githubConnect).mockResolvedValue(github.connection);
    const stopped = {
      source: sourceOf(FAKE_REPOSITORY),
      listed: 0,
      missed: 0,
      gone: 0,
      complete: false,
      backfill: false,
    };
    vi.mocked(reconcileTickets)
      .mockResolvedValueOnce(stopped)
      .mockResolvedValueOnce(stopped);

    const { result } = await run();

    expect(result).toMatchObject({ listed: 1, complete: true });
    expect(reconcileTickets).toHaveBeenCalledTimes(3);
  });

  test("pulls after its runs when no pull ran in the quarter hour", async () => {
    const github = fakeGithub();
    github.add({ title: "Label printer jams" });
    vi.mocked(githubEnabled).mockReturnValue(true);
    vi.mocked(githubConnect).mockResolvedValue(github.connection);
    await pullTickets(github.connection, FAKE_REPOSITORY);
    // A long night, in which GitHub files #2 and no delivery comes.
    github.add({ title: "Lights flicker" });
    const stopped = {
      source: sourceOf(FAKE_REPOSITORY),
      listed: 0,
      missed: 0,
      gone: 0,
      complete: false,
      backfill: false,
    };
    vi.mocked(reconcileTickets)
      .mockResolvedValueOnce(stopped)
      .mockResolvedValueOnce(stopped)
      .mockResolvedValueOnce({ ...stopped, complete: true });

    // At 04:00:20, as the night holds the source in the 04:00 pull's
    // minute, which skips.
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-29T04:00:20Z"));
    try {
      // The last pull ran in this quarter hour: the night doesn't pull.
      await query(`update syncs set pulled_at = '2026-12-29T04:00:05Z'`);
      await run();
      expect(await listTickets()).toHaveLength(1);

      // It ran at 03:45:30, under 15 minutes ago but in the quarter hour
      // before: the night pulls after its runs.
      await query(`update syncs set pulled_at = '2026-12-29T03:45:30Z'`);
      vi.mocked(reconcileTickets)
        .mockResolvedValueOnce(stopped)
        .mockResolvedValueOnce(stopped)
        .mockResolvedValueOnce({ ...stopped, complete: true });
      const { ctx } = await run();
      expect((await listTickets()).map((ticket) => ticket.key).sort()).toEqual([
        "1",
        "2",
      ]);
      expect(ctx.step.run).toHaveBeenCalledWith("pull-1", expect.any(Function));
    } finally {
      vi.useRealTimers();
    }
  });

  test("pulls after a night of one run too, once a pull is due", async () => {
    const github = fakeGithub();
    github.add({ title: "Label printer jams" });
    vi.mocked(githubEnabled).mockReturnValue(true);
    vi.mocked(githubConnect).mockResolvedValue(github.connection);
    await pullTickets(github.connection, FAKE_REPOSITORY);
    github.add({ title: "Lights flicker" });
    await query(`update syncs set pulled_at = now() - interval '15 minutes'`);
    // A chain that only had its checks left, which lists nothing new.
    vi.mocked(reconcileTickets).mockResolvedValueOnce({
      source: sourceOf(FAKE_REPOSITORY),
      listed: 1,
      missed: 0,
      gone: 0,
      complete: true,
      backfill: false,
    });

    await run();

    expect((await listTickets()).map((ticket) => ticket.key).sort()).toEqual([
      "1",
      "2",
    ]);
  });

  test("starts a new run to read on when its runs end before the chain", async () => {
    vi.mocked(githubEnabled).mockReturnValue(true);
    vi.mocked(githubConnect).mockResolvedValue(fakeGithub().connection);
    vi.mocked(reconcileTickets).mockResolvedValue({
      source: sourceOf(FAKE_REPOSITORY),
      listed: 100,
      missed: 0,
      gone: 0,
      complete: false,
      backfill: false,
    });

    const { result, ctx } = await run();

    expect(reconcileTickets).toHaveBeenCalledTimes(20);
    expect(result).toMatchObject({ complete: false });
    expect(ctx.step.sendEvent).toHaveBeenCalledWith(
      "read-on",
      expect.objectContaining({
        name: "tickets/reconcile.requested",
        data: { readOns: 1 },
      }),
    );
  });

  test("reads on 4 times a night at most, as for a chain that gets no further", async () => {
    vi.mocked(githubEnabled).mockReturnValue(true);
    vi.mocked(githubConnect).mockResolvedValue(fakeGithub().connection);
    vi.mocked(reconcileTickets).mockResolvedValue({
      source: sourceOf(FAKE_REPOSITORY),
      listed: 0,
      missed: 0,
      gone: 0,
      complete: false,
      backfill: false,
    });

    const third = await run({ readOns: 3 });
    const fourth = await run({ readOns: 4 });

    expect(third.ctx.step.sendEvent).toHaveBeenCalledWith(
      "read-on",
      expect.objectContaining({ data: { readOns: 4 } }),
    );
    expect(fourth.result).toMatchObject({ complete: false });
    expect(fourth.ctx.step.sendEvent).not.toHaveBeenCalled();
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

  test("waits for a pull that holds the source, then runs", async () => {
    const github = fakeGithub();
    github.add({ title: "Label printer jams" });
    vi.mocked(githubEnabled).mockReturnValue(true);
    vi.mocked(githubConnect).mockResolvedValue(github.connection);
    vi.mocked(reconcileTickets).mockRejectedValueOnce(
      new PullRunning(sourceOf(FAKE_REPOSITORY)),
    );

    const { result, ctx } = await run();

    expect(ctx.step.sleep).toHaveBeenCalledWith("wait-for-pull-1", "2m");
    expect(result).toMatchObject({ listed: 1, complete: true });
  });

  test("stops for the night after waiting 5 times", async () => {
    vi.mocked(githubEnabled).mockReturnValue(true);
    vi.mocked(githubConnect).mockResolvedValue(fakeGithub().connection);
    vi.mocked(reconcileTickets).mockRejectedValue(
      new PullRunning(sourceOf(FAKE_REPOSITORY)),
    );

    const { error } = await run();

    expect(error).toMatchObject({ name: "NonRetriableError" });
    expect((error as Error).message).toBe(
      `Another pull of ${sourceOf(FAKE_REPOSITORY)} is running. The reconciliation waited 5 times, and the next night reads again.`,
    );
  });
});
