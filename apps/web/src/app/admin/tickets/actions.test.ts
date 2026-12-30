import { StreamableHTTPError } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { refresh } from "next/cache";
import { beforeEach, describe, expect, test, vi } from "vitest";
import {
  reconcileNow as reconcileAtOnce,
  syncNow,
} from "@/app/admin/tickets/actions";
import { query } from "@/lib/db";
import { FAKE_REPOSITORY, fakeGithub } from "@/lib/fixtures/fake-github";
import { githubConnect, githubEnabled } from "@/lib/github";
import { listContacts } from "@/lib/contacts";
import { saveDocument } from "@/lib/document-store";
import { createRequest } from "@/lib/requests";
import { listTickets, sourceOf } from "@/lib/tickets";
import { WORKBOT } from "@/lib/unified";

vi.mock("next/cache", () => ({ refresh: vi.fn() }));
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
  await query("delete from reconciliations");
  await query("delete from reconcile_seen");
  await query("delete from requests");
  await query("delete from contacts");
  await query("delete from documents");
  vi.mocked(refresh).mockReset();
  vi.mocked(githubEnabled).mockReturnValue(true);
  vi.mocked(githubConnect).mockReset();
});

// The tests' database clock reads to the millisecond, and a reconciliation
// keeps a row written in the millisecond its chain began: a moment passes
// before each, as between any 2 real runs.
const reconcileNow = async () => {
  await new Promise((resolve) => setTimeout(resolve, 3));
  return reconcileAtOnce();
};

// Another pull holds the source.
async function held() {
  await query(
    `insert into syncs (source, lease, lease_until)
     values ($1, 'another', now() + interval '1 minute')`,
    [sourceOf(FAKE_REPOSITORY)],
  );
}

describe("syncNow", () => {
  test("pulls the changes on a read-only connection, then refreshes the page", async () => {
    const github = fakeGithub();
    github.add({ title: "Label printer jams" });
    vi.mocked(githubConnect).mockResolvedValue(github.connection);

    expect(await syncNow()).toEqual({
      done: "Pulled 1 change from the ticketing system.",
    });
    expect(githubConnect).toHaveBeenCalledWith({ readOnly: true });
    expect(refresh).toHaveBeenCalledOnce();
    expect(await listTickets()).toHaveLength(1);
  });

  test("says when more changes remain for the next pull", async () => {
    // A page of one issue, so 101 issues take one page past the limit.
    const github = fakeGithub({ pageSize: 1 });
    for (let index = 1; index <= 101; index += 1) {
      github.add({ title: `Ticket ${index}` });
    }
    vi.mocked(githubConnect).mockResolvedValue(github.connection);

    expect((await syncNow()).done).toBe(
      "Pulled 100 changes from the ticketing system. More remain, and the next pull reads on from where this one stopped.",
    );
  });

  test("maps the requests and the contacts too", async () => {
    await createRequest({
      title: "Replace the badge reader",
      details: "",
      team: "operations",
      priority: "high",
    });
    const github = fakeGithub();
    github.add({ title: "Label printer jams" });
    vi.mocked(githubConnect).mockResolvedValue(github.connection);

    await syncNow();

    expect((await listTickets()).map((ticket) => ticket.source).sort()).toEqual(
      [sourceOf(FAKE_REPOSITORY), WORKBOT].sort(),
    );
    // The issue's author, from the fake.
    expect(await listContacts()).toHaveLength(1);
  });

  test("says when no ticketing system is configured", async () => {
    vi.mocked(githubEnabled).mockReturnValue(false);

    expect(await syncNow()).toEqual({
      error:
        "No ticketing system is configured: set GITHUB_TOKEN, and GITHUB_REPO as owner/name.",
    });
    expect(githubConnect).not.toHaveBeenCalled();
  });

  test("says a refused token is a token to replace, and shows the requests mapped", async () => {
    vi.mocked(githubConnect).mockRejectedValue(
      new StreamableHTTPError(401, "Bad credentials"),
    );

    expect((await syncNow()).error).toBe(
      "GitHub refused the token, which may have expired: the issues stay as they were until GITHUB_TOKEN is replaced, and the requests are up to date.",
    );
    expect(refresh).toHaveBeenCalledOnce();
  });

  test("maps the requests and the documents' senders though the pull fails", async () => {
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
    vi.mocked(githubConnect).mockRejectedValue(new Error("fetch failed"));

    expect((await syncNow()).error).toBe(
      "The requests are up to date, but WorkBot couldn't pull the issues: fetch failed",
    );
    expect(await listTickets()).toHaveLength(1);
    expect((await listContacts()).map((contact) => contact.name)).toEqual([
      "Ana Costa",
    ]);
  });

  test("says when another pull is running, and changes nothing", async () => {
    const github = fakeGithub();
    github.add({ title: "Label printer jams" });
    vi.mocked(githubConnect).mockResolvedValue(github.connection);
    await held();

    expect((await syncNow()).error).toBe(
      "A pull is already running, by the schedule or another person: the requests are up to date, and reloading the page in a minute shows the issues' changes.",
    );
    expect(await listTickets()).toEqual([]);
  });

  test("says what else failed", async () => {
    vi.mocked(githubConnect).mockRejectedValue(new Error("fetch failed"));

    expect((await syncNow()).error).toBe(
      "The requests are up to date, but WorkBot couldn't pull the issues: fetch failed",
    );
  });
});

describe("reconcileNow", () => {
  test("fixes the copy on a read-only connection, says what it found, and refreshes", async () => {
    const github = fakeGithub();
    github.add({ title: "Label printer jams" });
    github.add({ title: "Lights flicker" });
    vi.mocked(githubConnect).mockResolvedValue(github.connection);
    await syncNow();
    vi.mocked(refresh).mockReset();
    github.edit(1, { title: "Label printer fixed" });
    github.remove(2);

    expect(await reconcileNow()).toEqual({
      done: "Read 1 issue: 1 missed and 1 gone, now fixed.",
    });
    // Again, it finds the copy as GitHub has it.
    expect(await reconcileNow()).toEqual({
      done: "Read 1 issue: the copy matched them.",
    });
    expect(githubConnect).toHaveBeenLastCalledWith({ readOnly: true });
    // Once for each.
    expect(refresh).toHaveBeenCalledTimes(2);
    expect(
      (await listTickets({ sources: [sourceOf(FAKE_REPOSITORY)] })).map(
        (ticket) => ticket.title,
      ),
    ).toEqual(["Label printer fixed"]);
  });

  test("says when the chain isn't done, as when more rows remain to check", async () => {
    const github = fakeGithub();
    github.add({ title: "Label printer jams" });
    vi.mocked(githubConnect).mockResolvedValue(github.connection);
    await syncNow();
    // 101 rows of issues GitHub no longer has: a run checks 100.
    await query(
      `insert into tickets (id, source, key, number, title, state, link,
         raw, updated_at, synced_at)
       select $1 || '#' || n, $1, n::text, n, 'Gone', 'open',
         'https://github.com/fieldstone/tickets/issues/' || n,
         '{"number": 1}', now() - interval '1 day', now() - interval '1 day'
       from generate_series(100, 200) n`,
      [sourceOf(FAKE_REPOSITORY)],
    );

    expect((await reconcileNow()).done).toBe(
      "Read 1 issue: 0 missed and 100 gone, now fixed. The chain isn't done: the next run reads on from where this one stopped.",
    );
    expect((await reconcileNow()).done).toBe(
      "Read 1 issue: 0 missed and 101 gone, now fixed.",
    );
  });

  test("says a run on a copy no pull nor reconciliation filled is no match", async () => {
    const github = fakeGithub();
    github.add({ title: "Label printer jams" });
    vi.mocked(githubConnect).mockResolvedValue(github.connection);

    expect((await reconcileNow()).done).toBe(
      "Read 1 issue into the copy, which no pull nor reconciliation had filled yet, so an issue it lacked isn't counted as missed: 0 missed and 0 gone, now fixed.",
    );
  });

  test("says when no ticketing system is configured", async () => {
    vi.mocked(githubEnabled).mockReturnValue(false);

    expect((await reconcileNow()).error).toBe(
      "No ticketing system is configured: set GITHUB_TOKEN, and GITHUB_REPO as owner/name.",
    );
  });

  test("says when a pull is running, and when the token is refused", async () => {
    vi.mocked(githubConnect).mockResolvedValue(fakeGithub().connection);
    await held();
    expect((await reconcileNow()).error).toBe(
      "A pull is running, by the schedule or another person: reconcile again in a minute.",
    );

    vi.mocked(githubConnect).mockRejectedValue(
      new StreamableHTTPError(401, "Bad credentials"),
    );
    await query("delete from syncs");
    expect((await reconcileNow()).error).toBe(
      "GitHub refused the token, which may have expired: the reconciliation keeps what it fixed before, and reads on once GITHUB_TOKEN is replaced.",
    );
    expect(refresh).toHaveBeenCalledOnce();
  });

  test("keeps the pages a run fixed before a later one failed, and says so", async () => {
    const github = fakeGithub({ pageSize: 1 });
    github.add({ title: "Label printer jams" });
    github.add({ title: "Lights flicker" });
    vi.mocked(githubConnect).mockResolvedValue(github.connection);
    await syncNow();
    vi.mocked(refresh).mockReset();
    github.edit(1, { title: "Label printer fixed" });
    // The open issues' second page fails.
    github.replace("list_issues", (args) => {
      if (args.after) throw new Error("fetch failed");
      return github.original.list_issues(args);
    });

    expect((await reconcileNow()).error).toBe(
      "WorkBot couldn't finish reconciling the tickets: fetch failed. What it fixed before stays, and the next run reads on.",
    );
    expect(refresh).toHaveBeenCalledOnce();
  });
});
