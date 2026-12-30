import { StreamableHTTPError } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { config } from "@/lib/config";
import { customer } from "@/lib/customer";
import { ownerQuery, query } from "@/lib/db";
import { createRequest, updateRequestStatus } from "@/lib/requests";
import { schema } from "@/lib/schema";
import { FAKE_REPOSITORY, fakeGithub } from "@/lib/fixtures/fake-github";
import { McpToolError } from "@/lib/mcp";
import {
  copyFreshness,
  dropTicket,
  findTickets,
  lastSync,
  mapRequests,
  linkOf,
  listTickets,
  PullRunning,
  pullTickets as pullAtOnce,
  reconcileTickets as reconcileAtOnce,
  searchCopy,
  signature,
  signedWith,
  sourceOf,
  ticketsView,
  upsertTickets,
} from "@/lib/tickets";
import { fromIssue, fromRequest, githubIssue, WORKBOT } from "@/lib/unified";
import { z } from "zod";

const SOURCE = sourceOf(FAKE_REPOSITORY);

// The tests' database clock reads to the millisecond, and a reconciliation
// keeps a row written in the millisecond its chain began: a moment passes
// before each, as between any 2 real runs.
const aMoment = () => new Promise((resolve) => setTimeout(resolve, 3));
const reconcileTickets: typeof reconcileAtOnce = async (...args) => {
  await aMoment();
  return reconcileAtOnce(...args);
};
// A pull too: a version of a row's own second replaces it only when the
// row was written before the pull began.
const pullTickets: typeof pullAtOnce = async (...args) => {
  await aMoment();
  return pullAtOnce(...args);
};

// The database as it is, but where a test steps between 2 statements.
vi.mock("@/lib/db", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/db")>();
  return { ...actual, query: vi.fn(actual.query) };
});

beforeEach(async () => {
  await query("delete from tickets");
  await query("delete from ticket_tombstones");
  await query("delete from syncs");
  await query("delete from ticket_log");
  await query("delete from reconciliations");
  await query("delete from reconcile_seen");
});

// The log's rows, oldest first, without their ids and times.
const logged = () =>
  query(
    `select source, key, path, kind, lag_seconds from ticket_log order by id`,
  );

// The fake pages by 2, so 3 issues take 2 pages.
function seeded() {
  const github = fakeGithub({ pageSize: 2 });
  github.add({
    title: "Label printer in the Porto warehouse jams",
    body: "Every shipping label jams at station 2.",
    labels: ["facilities"],
    assignees: ["rita"],
  });
  github.add({ title: "Lights flicker in the Tejo room" });
  github.add({ title: "Payroll export is late for the support team" });
  return github;
}

const listCalls = (github: ReturnType<typeof fakeGithub>) =>
  github.calls.filter((call) => call.name === "list_issues");

// A pull whose first page waits until the test lets it go.
function gated(github: ReturnType<typeof fakeGithub>) {
  let release = () => {};
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  github.replace("list_issues", async (args) => {
    const page = github.original.list_issues(args);
    await gate;
    return page;
  });
  return release;
}

describe("pullTickets", () => {
  test("backfills every issue over the pages, with no since", async () => {
    const github = seeded();

    const pull = await pullTickets(github.connection, FAKE_REPOSITORY);

    expect(pull).toEqual({
      source: SOURCE,
      since: null,
      pulled: 3,
      complete: true,
    });
    const calls = listCalls(github);
    expect(calls).toHaveLength(2);
    expect(calls[0].args).not.toHaveProperty("since");
    expect(calls[0].args).not.toHaveProperty("after");
    expect(calls[1].args).toHaveProperty("after");
    expect(calls[0].args).toMatchObject({
      owner: "fieldstone",
      repo: "tickets",
      orderBy: "UPDATED_AT",
      direction: "ASC",
    });

    const tickets = await listTickets();
    expect(tickets.map((entry) => entry.key)).toEqual(["3", "2", "1"]);
    // The issue's number for Day 27's reader too.
    const [legacy] = await query(`select number from tickets where key = '1'`);
    expect(legacy?.number).toBe(1);
    expect(tickets.at(-1)).toEqual({
      id: `${SOURCE}#1`,
      source: SOURCE,
      key: "1",
      title: "Label printer in the Porto warehouse jams",
      body: "Every shipping label jams at station 2.",
      state: "open",
      assignee: "rita",
      labels: ["facilities"],
      // The team the rules gave it by its title, beside the rule.
      team: "operations",
      link: linkOf(FAKE_REPOSITORY, 1),
      updatedAt: github.issues[0].updated_at.replace("Z", ".000Z"),
      applied: [
        {
          rule: "route-operations",
          field: "team",
          from: null,
          to: "operations",
        },
      ],
    });
    // A title that names no team's words keeps none.
    expect(tickets[0]).toMatchObject({
      assignee: null,
      labels: [],
      team: null,
      applied: [],
    });
  });

  test("pulls what changed since the last pull began, a closure included", async () => {
    const github = seeded();
    const before = Date.now();
    await pullTickets(github.connection, FAKE_REPOSITORY);
    github.calls.length = 0;
    github.close(2);

    const pull = await pullTickets(github.connection, FAKE_REPOSITORY);

    // since is when the last pull began, less 5 minutes for the clocks'
    // difference: the rows the last pull stored come again, unchanged, with
    // the closed one, and only the closure counts.
    const since = Date.parse(pull.since ?? "");
    expect(before - since).toBeGreaterThanOrEqual(5 * 60_000 - 1000);
    expect(before - since).toBeLessThan(5 * 60_000 + 60_000);
    expect(listCalls(github)[0].args.since).toBe(pull.since);
    expect(pull.pulled).toBe(1);
    const tickets = await listTickets();
    expect(tickets).toHaveLength(3);
    expect(tickets.find((entry) => entry.key === "2")?.state).toBe("closed");
    expect(tickets[0].key).toBe("2");
  });

  test("skips a pull while another of the source runs, and the next takes its changes", async () => {
    const github = seeded();
    await pullTickets(github.connection, FAKE_REPOSITORY);
    // A slow pull reads #3 as it is now, open, and waits.
    const slow = fakeGithub({ pageSize: 2 });
    for (const issue of github.issues) slow.issues.push({ ...issue });
    const release = gated(slow);
    const slowPull = pullTickets(slow.connection, FAKE_REPOSITORY);
    await vi.waitFor(() => expect(slow.calls).toHaveLength(1));

    // Meanwhile #3 closes within the same second, and a second pull skips.
    github.issues[2].state = "CLOSED";
    await expect(
      pullTickets(github.connection, FAKE_REPOSITORY),
    ).rejects.toBeInstanceOf(PullRunning);
    release();
    await slowPull;

    // The slow pull wrote #3 open; the next pull reads the closure.
    await pullTickets(github.connection, FAKE_REPOSITORY);
    const tickets = await listTickets();
    expect(tickets.find((entry) => entry.key === "3")?.state).toBe("closed");
  });

  test("writes nothing once another pull took its lapsed lease", async () => {
    const github = seeded();
    const release = gated(github);
    const slowPull = pullTickets(github.connection, FAKE_REPOSITORY);
    await vi.waitFor(() => expect(github.calls).toHaveLength(1));
    // The slow pull's lease lapses, and another pull takes the source.
    await query(
      `update syncs set lease = 'another', lease_until = now() + interval '1 minute'
       where source = $1`,
      [SOURCE],
    );
    release();

    await expect(slowPull).rejects.toThrow("stalled past its lease");
    expect(await listTickets()).toEqual([]);
  });

  test("takes the source of a pull whose lease lapsed", async () => {
    const github = seeded();
    // A pull that crashed holds a lease that ended.
    await query(
      `insert into syncs (source, lease, lease_until)
       values ($1, 'crashed', now() - interval '1 second')`,
      [SOURCE],
    );

    expect(await pullTickets(github.connection, FAKE_REPOSITORY)).toMatchObject(
      { pulled: 3, complete: true },
    );
    const [row] = await query(`select lease from syncs where source = $1`, [
      SOURCE,
    ]);
    expect(row?.lease).toBeNull();
  });

  test("gives its lease back when it fails", async () => {
    const github = seeded();
    github.replace("list_issues", () => {
      throw new StreamableHTTPError(401, "Bad credentials");
    });
    await expect(
      pullTickets(github.connection, FAKE_REPOSITORY),
    ).rejects.toThrow("Bad credentials");

    const healthy = seeded();
    expect(
      await pullTickets(healthy.connection, FAKE_REPOSITORY),
    ).toMatchObject({ pulled: 3 });
  });

  test("takes a same-second change made behind the cursor while a pull read", async () => {
    const github = seeded();
    // While the first page is read, #1, on it, closes within its second,
    // behind the cursor, and the second page brings a newer change.
    let pages = 0;
    github.replace("list_issues", (args) => {
      pages += 1;
      const page = github.original.list_issues(args);
      if (pages === 1) github.issues[0].state = "CLOSED";
      return page;
    });
    await pullTickets(github.connection, FAKE_REPOSITORY);
    github.replace("list_issues", github.original.list_issues);

    const pull = await pullTickets(github.connection, FAKE_REPOSITORY);

    expect(pull.pulled).toBe(1);
    const tickets = await listTickets();
    expect(tickets.find((entry) => entry.key === "1")?.state).toBe("closed");
  });

  test("keeps an issue's newest version when it comes on 2 pages", async () => {
    const github = seeded();
    // #1 changes while the pull reads, so its new version comes on page 2.
    let pages = 0;
    github.replace("list_issues", (args) => {
      pages += 1;
      const page = github.original.list_issues(args);
      if (pages === 1) github.close(1);
      return page;
    });

    await pullTickets(github.connection, FAKE_REPOSITORY);

    expect(pages).toBe(2);
    const tickets = await listTickets();
    expect(tickets).toHaveLength(3);
    expect(tickets.find((entry) => entry.key === "1")?.state).toBe("closed");
  });

  test("takes a change made in the same second as the stored version", async () => {
    const github = seeded();
    await pullTickets(github.connection, FAKE_REPOSITORY);
    // #3 closes within the second its stored version was made.
    github.issues[2].state = "CLOSED";

    const pull = await pullTickets(github.connection, FAKE_REPOSITORY);

    expect(pull.pulled).toBe(1);
    const tickets = await listTickets();
    expect(tickets.find((entry) => entry.key === "3")?.state).toBe("closed");
  });

  test("leaves a delivery of the listing's second, stored as it read, to the next listing", async () => {
    const github = seeded();
    await pullTickets(github.connection, FAKE_REPOSITORY);
    github.edit(1, { title: "Label printer jams at station 3" });
    const [issue] = github.issues;
    let delivered = false;
    github.replace("list_issues", async (args) => {
      const page = github.original.list_issues(args) as {
        issues: { number: number }[];
      };
      if (
        !delivered &&
        issue &&
        page.issues.some((listed) => listed.number === 1)
      ) {
        delivered = true;
        // GitHub edits #1 again within the second, after the page that
        // lists it, and the edit's delivery lands before the pull writes.
        issue.title = "Label printer fixed";
        await aMoment();
        const raw = { ...issue, user: { login: "fieldstone-bot" } };
        await upsertTickets(
          [fromIssue(FAKE_REPOSITORY, githubIssue.parse(raw), raw)],
          { path: "webhook" },
        );
      }
      return page;
    });

    await pullTickets(github.connection, FAKE_REPOSITORY);

    expect(delivered).toBe(true);
    expect(
      (await listTickets()).find((ticket) => ticket.key === "1")?.title,
    ).toBe("Label printer fixed");
  });

  test("leaves a delivery stored in the very instant the pull began to the next listing", async () => {
    const github = seeded();
    await pullTickets(github.connection, FAKE_REPOSITORY);
    github.edit(1, { title: "Label printer jams at station 3" });
    const [issue] = github.issues;
    let delivered = false;
    github.replace("list_issues", async (args) => {
      const page = github.original.list_issues(args) as {
        issues: { number: number }[];
      };
      if (
        !delivered &&
        issue &&
        page.issues.some((listed) => listed.number === 1)
      ) {
        delivered = true;
        issue.title = "Label printer fixed";
        const raw = { ...issue, user: { login: "fieldstone-bot" } };
        await upsertTickets(
          [fromIssue(FAKE_REPOSITORY, githubIssue.parse(raw), raw)],
          { path: "webhook" },
        );
      }
      return page;
    });
    // The delivery's write lands in the instant the pull began, as the
    // database's clock reads it: the pull's write takes that instant last.
    const actual = await vi.importActual<typeof import("@/lib/db")>("@/lib/db");
    vi.mocked(query).mockImplementation(async (text, params) => {
      if (text.includes("resume_after = $3::text") && params?.[8]) {
        await actual.query(
          `update tickets set synced_at = $1::text::timestamptz where id = $2`,
          [params[8], `${SOURCE}#1`],
        );
      }
      return actual.query(text, params);
    });
    try {
      await pullTickets(github.connection, FAKE_REPOSITORY);
    } finally {
      vi.mocked(query).mockImplementation(actual.query);
    }

    expect(delivered).toBe(true);
    expect(
      (await listTickets()).find((ticket) => ticket.key === "1")?.title,
    ).toBe("Label printer fixed");
  });

  test("reads on from where a pull stopped, though every issue shares one second", async () => {
    const github = fakeGithub({ pageSize: 2 });
    for (let index = 1; index <= 5; index += 1) {
      github.add({ title: `Ticket ${index}` });
    }
    for (const issue of github.issues) {
      issue.updated_at = github.issues[0].updated_at;
    }
    // One page of 2 a pull: from its latest change alone, each pull would
    // read the same first page again.
    const pull = () =>
      pullTickets(github.connection, FAKE_REPOSITORY, { maxPages: 1 });

    expect(await pull()).toMatchObject({ pulled: 2, complete: false });
    expect(await pull()).toMatchObject({ pulled: 2, complete: false });
    expect(await lastSync(SOURCE)).toMatchObject({ complete: false });
    expect(await pull()).toMatchObject({ pulled: 1, complete: true });
    expect(await lastSync(SOURCE)).toMatchObject({ complete: true });
    expect(await listTickets()).toHaveLength(5);
  });

  test("stops at its time budget, and the next pull reads on", async () => {
    const github = seeded();

    expect(
      await pullTickets(github.connection, FAKE_REPOSITORY, { budgetMs: 0 }),
    ).toMatchObject({ pulled: 2, complete: false });
    expect(listCalls(github)).toHaveLength(1);
    expect(await pullTickets(github.connection, FAKE_REPOSITORY)).toMatchObject(
      { pulled: 1, complete: true },
    );
    expect(await listTickets()).toHaveLength(3);
  });

  test("stops at the page that passes its byte budget, and the next reads on", async () => {
    const github = seeded();

    expect(
      await pullTickets(github.connection, FAKE_REPOSITORY, { maxBytes: 1 }),
    ).toMatchObject({ pulled: 2, complete: false });
    expect(listCalls(github)).toHaveLength(1);
    expect(await pullTickets(github.connection, FAKE_REPOSITORY)).toMatchObject(
      { pulled: 1, complete: true },
    );
  });

  // GitHub's answer to a cursor it doesn't take.
  const refusal = (cursor: unknown) =>
    `failed to list issues: \`${String(cursor)}\` does not appear to be a valid cursor.`;

  // The cursor a pull that stopped at its limit left.
  async function storedCursor() {
    const [row] = await query(
      `select resume_after from syncs where source = $1`,
      [SOURCE],
    );
    return row?.resume_after;
  }

  test("starts afresh when its stored cursor is refused", async () => {
    const github = fakeGithub({ pageSize: 2 });
    for (let index = 1; index <= 3; index += 1) {
      github.add({ title: `Ticket ${index}` });
    }
    await pullTickets(github.connection, FAKE_REPOSITORY, { maxPages: 1 });
    // The stored cursor went stale: the server refuses it once, and takes
    // the one a fresh read gives.
    const stale = await storedCursor();
    let refused = false;
    github.replace("list_issues", (args) => {
      if (args.after === stale && !refused) {
        refused = true;
        throw new McpToolError("list_issues", refusal(stale));
      }
      return github.original.list_issues(args);
    });

    expect(await pullTickets(github.connection, FAKE_REPOSITORY)).toMatchObject(
      { complete: true },
    );
    expect(refused).toBe(true);
    expect(await listTickets()).toHaveLength(3);
  });

  test("reads every unread issue, however old, when its stored cursor is refused", async () => {
    const github = fakeGithub({ pageSize: 2 });
    for (let index = 1; index <= 5; index += 1) {
      github.add({ title: `Ticket ${index}` });
    }
    // A backfill of issues changed 3 days ago, well before any pull began.
    const days = Date.now() - 3 * 24 * 60 * 60_000;
    for (const [index, issue] of github.issues.entries()) {
      issue.updated_at = new Date(Math.floor(days / 1000) * 1000 + index * 1000)
        .toISOString()
        .replace(".000Z", "Z");
    }
    await pullTickets(github.connection, FAKE_REPOSITORY, { maxPages: 1 });
    const stale = await storedCursor();
    let refused = false;
    github.replace("list_issues", (args) => {
      if (args.after === stale && !refused) {
        refused = true;
        throw new McpToolError("list_issues", refusal(stale));
      }
      return github.original.list_issues(args);
    });

    expect(await pullTickets(github.connection, FAKE_REPOSITORY)).toMatchObject(
      { complete: true },
    );
    expect(await listTickets()).toHaveLength(5);
  });

  test("starts a chain again from its own lower bound when its cursor is refused", async () => {
    const github = fakeGithub({ pageSize: 2 });
    for (let index = 1; index <= 5; index += 1) {
      github.add({ title: `Ticket ${index}` });
    }
    await pullTickets(github.connection, FAKE_REPOSITORY);
    // The last chain ended long ago, so the next reads from then.
    await query(
      `update syncs set read_from = '2026-01-01T00:00:00Z' where source = $1`,
      [SOURCE],
    );
    // A chain stops at its page limit, and keeps that lower bound.
    await pullTickets(github.connection, FAKE_REPOSITORY, { maxPages: 1 });
    const [record] = await query(
      `select to_char(read_from at time zone 'UTC',
         'YYYY-MM-DD"T"HH24:MI:SS"Z"') as "readFrom",
         to_char(resume_since at time zone 'UTC',
         'YYYY-MM-DD"T"HH24:MI:SS"Z"') as "resumeSince"
       from syncs where source = $1`,
      [SOURCE],
    );
    expect(record).toEqual({
      readFrom: "2026-01-01T00:00:00Z",
      resumeSince: "2026-01-01T00:00:00Z",
    });
    const stale = await storedCursor();
    let refused = false;
    github.replace("list_issues", (args) => {
      if (args.after === stale && !refused) {
        refused = true;
        throw new McpToolError("list_issues", refusal(stale));
      }
      return github.original.list_issues(args);
    });
    github.calls.length = 0;

    expect(await pullTickets(github.connection, FAKE_REPOSITORY)).toMatchObject(
      { complete: true },
    );
    // The chain starts again from its lower bound, not from a later time.
    const calls = listCalls(github);
    expect(calls[1].args).not.toHaveProperty("after");
    expect(Date.parse(String(calls[1].args.since))).toBe(
      Date.parse("2026-01-01T00:00:00Z"),
    );
    // And, having ended, the chain moves the lower bound to its start.
    const [after] = await query(
      `select read_from > now() - interval '10 minutes' as moved
       from syncs where source = $1`,
      [SOURCE],
    );
    expect(after?.moved).toBe(true);
  });

  test("fails, and keeps its stored cursor, when the server fails otherwise", async () => {
    const github = fakeGithub({ pageSize: 2 });
    for (let index = 1; index <= 3; index += 1) {
      github.add({ title: `Ticket ${index}` });
    }
    await pullTickets(github.connection, FAKE_REPOSITORY, { maxPages: 1 });
    const stale = await storedCursor();
    github.calls.length = 0;
    github.replace("list_issues", () => {
      throw new McpToolError("list_issues", "API rate limit exceeded");
    });

    await expect(
      pullTickets(github.connection, FAKE_REPOSITORY),
    ).rejects.toThrow("rate limit");
    expect(listCalls(github)).toHaveLength(1);
    expect(await storedCursor()).toBe(stale);
  });

  test("fails, rather than starting again, when a later page of a resumed pull fails", async () => {
    const github = fakeGithub({ pageSize: 2 });
    for (let index = 1; index <= 7; index += 1) {
      github.add({ title: `Ticket ${index}` });
    }
    await pullTickets(github.connection, FAKE_REPOSITORY, { maxPages: 1 });
    const stale = await storedCursor();
    github.calls.length = 0;
    // The stored cursor reads, and the cursor after it is refused.
    github.replace("list_issues", (args) => {
      if (args.after && args.after !== stale) {
        throw new McpToolError("list_issues", "Server error");
      }
      return github.original.list_issues(args);
    });

    await expect(
      pullTickets(github.connection, FAKE_REPOSITORY),
    ).rejects.toThrow("Server error");
    expect(listCalls(github)).toHaveLength(2);
    expect(await storedCursor()).toBe(stale);
  });

  test("fails, and changes nothing, on a page that says more come with no cursor", async () => {
    const github = seeded();
    github.replace("list_issues", (args) => {
      const page = github.original.list_issues(args) as {
        pageInfo: { endCursor: string | null };
      };
      return { ...page, pageInfo: { ...page.pageInfo, endCursor: null } };
    });

    await expect(
      pullTickets(github.connection, FAKE_REPOSITORY),
    ).rejects.toThrow("gave no new cursor");
    expect(await listTickets()).toEqual([]);
    expect(await lastSync(SOURCE)).toBeUndefined();
  });

  test("leaves the copy as it was when a later page is refused", async () => {
    const github = seeded();
    await pullTickets(github.connection, FAKE_REPOSITORY);
    const before = await listTickets();
    const synced = await lastSync(SOURCE);
    github.close(3);
    github.add({ title: "Printer out of toner" });
    github.add({ title: "Wi-Fi drops in the Porto office" });
    // The token expires after the first page of the next pull.
    let pages = 0;
    github.replace("list_issues", (args) => {
      pages += 1;
      if (pages === 2) throw new StreamableHTTPError(401, "Bad credentials");
      return github.original.list_issues(args);
    });

    await expect(
      pullTickets(github.connection, FAKE_REPOSITORY),
    ).rejects.toThrow("Bad credentials");

    expect(await listTickets()).toEqual(before);
    expect(await lastSync(SOURCE)).toEqual(synced);
  });

  test("counts nothing when nothing changed, though the boundary's row comes again", async () => {
    const github = seeded();
    await pullTickets(github.connection, FAKE_REPOSITORY);

    const again = await pullTickets(github.connection, FAKE_REPOSITORY);

    expect(again.pulled).toBe(0);
    expect((await lastSync(SOURCE))?.pulled).toBe(0);
  });

  test("records a pull's time, even with nothing to pull", async () => {
    const github = fakeGithub();

    const pull = await pullTickets(github.connection, FAKE_REPOSITORY);

    expect(pull.pulled).toBe(0);
    const sync = await lastSync(SOURCE);
    expect(sync).toMatchObject({ source: SOURCE, pulled: 0 });
    expect(Date.now() - Date.parse(sync?.pulledAt ?? "")).toBeLessThan(60_000);
  });

  test("keeps one copy of a repository whatever the case of its name", async () => {
    const github = seeded();
    await pullTickets(github.connection, {
      owner: "Fieldstone",
      repo: "Tickets",
    });
    github.close(2);

    await pullTickets(github.connection, FAKE_REPOSITORY);

    const tickets = await listTickets();
    expect(tickets).toHaveLength(3);
    expect(new Set(tickets.map((entry) => entry.source))).toEqual(
      new Set([SOURCE]),
    );
    expect(tickets.find((entry) => entry.key === "2")).toMatchObject({
      id: `${SOURCE}#2`,
      state: "closed",
    });
  });

  test("reads every issue again while a row has no record of its source", async () => {
    const github = seeded();
    await pullTickets(github.connection, FAKE_REPOSITORY);
    // A row stored before Day 28, with no record, in a source not yet read
    // in full since.
    await query(`update tickets set raw = '{}'::jsonb where key = '1'`);
    github.calls.length = 0;

    await pullTickets(github.connection, FAKE_REPOSITORY);

    expect(listCalls(github)[0]?.args).not.toHaveProperty("since");
    const [row] = await query(
      `select raw->>'title' as title from tickets where key = '1'`,
    );
    expect(row?.title).toBe("Label printer in the Porto warehouse jams");
    // Filled, the next pull reads from the last one's start again.
    github.calls.length = 0;
    await pullTickets(github.connection, FAKE_REPOSITORY);
    expect(listCalls(github)[0]?.args).toHaveProperty("since");
  });

  test("reads in full once, though a row of an issue gone keeps no record", async () => {
    const github = seeded();
    await pullTickets(github.connection, FAKE_REPOSITORY);
    // A row stored before Day 28 of an issue GitHub no longer lists.
    await query(
      `insert into tickets (id, source, key, number, title, state, link,
         updated_at)
       values ($1, $2, '99', 99, 'Gone', 'open',
         'https://github.com/fieldstone/tickets/issues/99', now())`,
      [`${SOURCE}#99`, SOURCE],
    );
    github.calls.length = 0;

    await pullTickets(github.connection, FAKE_REPOSITORY);
    expect(listCalls(github)[0]?.args).not.toHaveProperty("since");

    github.calls.length = 0;
    await pullTickets(github.connection, FAKE_REPOSITORY);
    expect(listCalls(github)[0]?.args).toHaveProperty("since");
    // The gone issue's row is marked as unlisted.
    const [gone] = await query(`select raw from tickets where key = '99'`);
    expect(gone?.raw).toEqual({ unlisted: true });
  });

  test("sets aside a cursor Day 27 left, for a chain that reads every issue", async () => {
    const github = seeded();
    await pullTickets(github.connection, FAKE_REPOSITORY);
    // Day 27 stopped a backfill at its limit: its cursor, past #1 and #2,
    // whose rows have no record.
    await query(`update tickets set raw = '{}'::jsonb where key in ('1', '2')`);
    await query(
      `update syncs set resume_after = 'a-cursor-past-2', full_after = null`,
    );
    github.calls.length = 0;

    await pullTickets(github.connection, FAKE_REPOSITORY);

    expect(listCalls(github)[0]?.args).not.toHaveProperty("after");
    expect(listCalls(github)[0]?.args).not.toHaveProperty("since");
    const empty = await query(
      `select count(*)::int as count from tickets where raw = '{}'::jsonb`,
    );
    expect(empty[0]?.count).toBe(0);
  });

  test("logs no lag for a backfill Day 27 stopped, read on once every row has its record", async () => {
    const github = fakeGithub({ pageSize: 1 });
    const [first] = ["Label printer jams", "Lights flicker", "VPN drops"].map(
      (title) => github.add({ title }),
    );
    for (let pull = 0; pull < 5; pull += 1) {
      if ((await pullTickets(github.connection, FAKE_REPOSITORY)).complete) {
        break;
      }
    }
    // Day 27 stopped a backfill past #1, with no lower bound, and the
    // rows took their records since, by deliveries; #2 and #3 changed.
    await query(
      `update syncs set resume_after = $1, resume_since = null,
         full_after = null, read_from = null, chain_began = null`,
      [Buffer.from(`${first?.updated_at}|1`).toString("base64")],
    );
    github.edit(2, { title: "Lights flicker in the Tejo room" });
    github.edit(3, { title: "VPN drops for the support team" });
    await query(`delete from ticket_log`);
    github.calls.length = 0;

    for (let pull = 0; pull < 5; pull += 1) {
      if ((await pullTickets(github.connection, FAKE_REPOSITORY)).complete) {
        break;
      }
    }

    // It read on from the cursor, and wrote both, as a backfill.
    expect(listCalls(github)[0]?.args).toHaveProperty("after");
    expect(
      (await listTickets()).map((ticket) => ticket.title).sort(),
    ).toContain("VPN drops for the support team");
    expect(await query(`select key from ticket_log`)).toEqual([]);
  });

  test("reads on from its own checkpoint while Day 27's pull moves the cursor", async () => {
    const github = fakeGithub({ pageSize: 1 });
    const issues = [
      "Label printer jams",
      "Lights flicker",
      "VPN drops",
      "Badge reader",
    ].map((title) => github.add({ title }));
    // Day 27's pull reads on from the cursor, a page further: it writes
    // the issue with no record, and moves the cursor past it.
    const day27 = async (issue: (typeof issues)[number]) => {
      await query(
        `insert into tickets (id, source, number, title, state, link, labels,
           updated_at)
         values ($1, $2, $3, $4, 'open', $5, '[]', $6)`,
        [
          `fieldstone/tickets#${issue.number}`,
          SOURCE,
          issue.number,
          issue.title,
          linkOf(FAKE_REPOSITORY, issue.number),
          issue.updated_at,
        ],
      );
      await query(`update syncs set resume_after = $1`, [
        Buffer.from(`${issue.updated_at}|${issue.number}`).toString("base64"),
      ]);
    };

    // The 2 pulls take turns, a page each, as on the database previews
    // share.
    let complete = false;
    for (let turn = 0; turn < issues.length && !complete; turn += 1) {
      ({ complete } = await pullTickets(github.connection, FAKE_REPOSITORY, {
        maxPages: 1,
      }));
      const next = issues[turn + 1];
      if (!complete && next) await day27(next);
    }

    // The chain ended, a pull per issue, and every row has its record.
    expect(complete).toBe(true);
    expect(
      await query(
        `select key from tickets
         where raw = '{}'::jsonb or raw = '{"unlisted": true}'::jsonb`,
      ),
    ).toEqual([]);
  });

  test("ends a chain read on from its checkpoint with the chain's own start", async () => {
    const github = fakeGithub({ pageSize: 1 });
    github.add({ title: "Label printer jams" });
    github.add({ title: "Lights flicker" });
    await pullTickets(github.connection, FAKE_REPOSITORY, { maxPages: 1 });
    // The chain began long before the pull that ends it.
    await query(`update syncs set full_began = '2026-12-01T00:00:00Z'`);

    const { complete } = await pullTickets(github.connection, FAKE_REPOSITORY);

    expect(complete).toBe(true);
    const [record] = await query(
      `select read_from = '2026-12-01T00:00:00Z' as "fromStart", full_after,
         full_began from syncs`,
    );
    expect(record).toEqual({
      fromStart: true,
      full_after: null,
      full_began: null,
    });
  });

  test("empties a record Day 27's pull leaves behind, and reads it again", async () => {
    const github = seeded();
    await pullTickets(github.connection, FAKE_REPOSITORY);
    // Day 27's pull changes #1, with no record of the issue.
    await query(
      `insert into tickets (id, source, number, title, state, link, labels,
         updated_at)
       values ('fieldstone/tickets#1', $1, 1, 'Label printer fixed',
         'closed', $2, '[]', now() + interval '1 day')
       on conflict (id) do update set title = excluded.title,
         state = excluded.state, updated_at = excluded.updated_at`,
      [SOURCE, linkOf(FAKE_REPOSITORY, 1)],
    );
    const [row] = await query(`select raw from tickets where key = '1'`);
    expect(row?.raw).toEqual({});
    github.calls.length = 0;

    await pullTickets(github.connection, FAKE_REPOSITORY);

    expect(listCalls(github)[0]?.args).not.toHaveProperty("since");
  });

  test("re-keys Day 27's rows by their source and key, once, and keys its next ones", async () => {
    // The database as Day 27 left it, before the trigger that keys a row on
    // insert, with a row as Day 27 stored it: keyed by its number under the
    // repository, with no key.
    await ownerQuery(`alter table tickets alter column key drop not null`);
    await ownerQuery(`drop trigger tickets_keyed on tickets`);
    const day27 = (number: number) =>
      query(
        `insert into tickets (id, source, number, title, state, link,
           updated_at)
         values ($1, $2, $3, 'Lights flicker', 'open', $4, now())`,
        [
          `fieldstone/tickets#${number}`,
          SOURCE,
          number,
          linkOf(FAKE_REPOSITORY, number),
        ],
      );
    await day27(7);
    const rekey = schema.find((statement) => statement.startsWith("do $$"));
    if (!rekey) throw new Error("No re-keying block in the schema");

    await ownerQuery(rekey);
    // A second run finds every row keyed, and changes nothing.
    await ownerQuery(rekey);
    // Day 27's pull writes on after the block, and its row is keyed too.
    await day27(8);
    await ownerQuery(`alter table tickets alter column key set not null`);

    expect((await listTickets()).map(({ id, key }) => ({ id, key }))).toEqual(
      expect.arrayContaining([
        { id: `${SOURCE}#7`, key: "7" },
        { id: `${SOURCE}#8`, key: "8" },
      ]),
    );
    expect(await listTickets()).toHaveLength(2);
  });

  test("skips the re-key, and its lock, once the key is required", async () => {
    const rekey = schema.find((statement) => statement.startsWith("do $$"));
    if (!rekey) throw new Error("No re-keying block in the schema");
    const installed = async () =>
      (
        await query(
          `select count(*)::int as count from pg_trigger
           where tgname = 'tickets_keyed'`,
        )
      )[0]?.count;
    await ownerQuery(`drop trigger tickets_keyed on tickets`);

    // The migration is done, so the block finds nothing to do.
    await ownerQuery(rekey);
    expect(await installed()).toBe(0);

    // Before the key was required, it puts the trigger back.
    await ownerQuery(`alter table tickets alter column key drop not null`);
    await ownerQuery(rekey);
    await ownerQuery(`alter table tickets alter column key set not null`);
    expect(await installed()).toBe(1);
  });

  test("skips Day 27's write of an issue's older version over its row", async () => {
    const github = seeded();
    await pullTickets(github.connection, FAKE_REPOSITORY);
    // Day 27's pull upserts #1 at a version older than the copy's, as its
    // check of versions, on its own ids, finds no row to compare with.
    await query(
      `insert into tickets (id, source, number, title, body, state,
         assignee, labels, link, updated_at, synced_at)
       values ('fieldstone/tickets#1', $1, 1, 'An old title', '', 'closed',
         null, '[]', $2, now() - interval '1 day', now())
       on conflict (id) do update set number = excluded.number,
         title = excluded.title, state = excluded.state,
         updated_at = excluded.updated_at`,
      [SOURCE, linkOf(FAKE_REPOSITORY, 1)],
    );

    expect(
      (await listTickets()).find((entry) => entry.key === "1"),
    ).toMatchObject({
      title: "Label printer in the Porto warehouse jams",
      state: "open",
    });
    const [row] = await query(`select raw from tickets where key = '1'`);
    expect(row?.raw).toMatchObject({ number: 1 });
  });

  test("keys a row Day 27's pull writes, and lands its upsert on the issue's row", async () => {
    const github = seeded();
    await pullTickets(github.connection, FAKE_REPOSITORY);
    // Day 27's pull upserts issue #1 and a new #9 as it did: numbered, keyed
    // by the repository's name, with no key.
    const day27 = (number: number, title: string) =>
      query(
        `insert into tickets (id, source, number, title, body, state,
           assignee, labels, link, updated_at, synced_at)
         values ($1, $2, $3, $4, '', 'closed', null, '[]', $5,
           now() + interval '1 day', now())
         on conflict (id) do update set number = excluded.number,
           title = excluded.title, state = excluded.state,
           updated_at = excluded.updated_at`,
        [
          `fieldstone/tickets#${number}`,
          SOURCE,
          number,
          title,
          linkOf(FAKE_REPOSITORY, number),
        ],
      );

    await day27(1, "Label printer fixed");
    await day27(9, "Badge reader rejects cards");

    const tickets = await listTickets();
    expect(tickets).toHaveLength(4);
    expect(tickets.find((entry) => entry.key === "1")).toMatchObject({
      id: `${SOURCE}#1`,
      title: "Label printer fixed",
      state: "closed",
    });
    expect(tickets.find((entry) => entry.key === "9")?.id).toBe(`${SOURCE}#9`);
  });

  test("keeps a newer version another writer stored, and counts only what changed", async () => {
    const github = fakeGithub();
    github.add({ title: "Label printer jams" });
    github.add({ title: "Lights flicker" });
    // Issue #1, delivered as changed after the version the pull reads.
    await upsertTickets([
      {
        source: SOURCE,
        key: "1",
        title: "Label printer fixed",
        body: "",
        state: "closed",
        assignee: null,
        labels: [],
        team: null,
        link: linkOf(FAKE_REPOSITORY, 1),
        updatedAt: "2099-01-01T00:00:00.000Z",
        raw: { number: 1 },
      },
    ]);

    const pull = await pullTickets(github.connection, FAKE_REPOSITORY);

    expect(pull.pulled).toBe(1);
    const [record] = await query(`select pulled from syncs`);
    expect(record?.pulled).toBe(1);
    expect(
      (await listTickets()).find((ticket) => ticket.key === "1")?.title,
    ).toBe("Label printer fixed");
  });

  test("refuses to pull without a repository", async () => {
    await expect(
      pullTickets(fakeGithub().connection, undefined),
    ).rejects.toThrow("No ticketing system");
  });
});

describe("mapRequests and upsertTickets", () => {
  test("maps every request as a ticket with its team, and its status change", async () => {
    await query("delete from requests");
    const filed = await createRequest({
      title: "Replace the badge reader at the Lisbon dock",
      details: "It rejects every card.",
      team: "operations",
      priority: "high",
    });
    if (!filed.ok) throw new Error("No request");

    expect(await mapRequests()).toBe(1);
    expect(await listTickets({ sources: [WORKBOT] })).toEqual([
      expect.objectContaining({
        id: `${WORKBOT}#${filed.request.id}`,
        key: filed.request.id,
        team: "operations",
        state: "open",
        link: `${config.appUrl}/requests/${filed.request.id}`,
      }),
    ]);
    // A number for Day 27's reader, from the request's sequence.
    const [legacy] = await query(`select number from tickets`);
    expect(legacy?.number).toBeGreaterThan(0);
    // The same requests again write nothing.
    expect(await mapRequests()).toBe(0);

    // In progress is open in the shape, and its record still changes.
    await updateRequestStatus(filed.request.id, "in_progress");
    expect(await mapRequests()).toBe(1);
    expect(
      (await query(`select raw->>'status' as status from tickets`))[0]?.status,
    ).toBe("in_progress");

    await updateRequestStatus(filed.request.id, "done");
    expect(await mapRequests()).toBe(1);
    expect((await listTickets({ sources: [WORKBOT] }))[0]?.state).toBe(
      "closed",
    );
  });

  test("keeps a request's version for its own status, and its record for a newer one", async () => {
    await query("delete from requests");
    const filed = await createRequest({
      title: "Badge reader",
      details: "",
      team: "it",
      priority: "low",
    });
    if (!filed.ok) throw new Error("No request");
    await mapRequests();

    // The status it has is no change, and keeps its version.
    await updateRequestStatus(filed.request.id, "open");
    expect(await mapRequests()).toBe(0);
    // A newer version with the same record, as a writer may make.
    await query(
      `update requests set updated_at = updated_at + interval '1 second'`,
    );
    expect(await mapRequests()).toBe(1);

    const [row] = await query(`select raw->>'id' as id from tickets`);
    expect(row?.id).toBe(filed.request.id);
  });

  test("versions a status change that doesn't move updated_at itself", async () => {
    await query("delete from requests");
    const filed = await createRequest({
      title: "Badge reader",
      details: "",
      team: "it",
      priority: "low",
    });
    if (!filed.ok) throw new Error("No request");
    await mapRequests();
    const stale = fromRequest(
      filed.request,
      config.appUrl,
      z.string().parse(
        (
          await query(
            `select to_char(updated_at at time zone 'UTC',
                 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as version from requests`,
          )
        )[0]?.version,
      ),
    );

    // As Day 27's code changes a status.
    await query(`update requests set status = 'done' where id = $1`, [
      filed.request.id,
    ]);
    expect(await mapRequests()).toBe(1);

    expect(await upsertTickets([stale])).toBe(0);
    expect((await listTickets({ sources: [WORKBOT] }))[0]?.state).toBe(
      "closed",
    );
  });

  test("keeps a request's newer status from a sync that read it before", async () => {
    await query("delete from requests");
    const filed = await createRequest({
      title: "Badge reader",
      details: "",
      team: "it",
      priority: "low",
    });
    if (!filed.ok) throw new Error("No request");
    // An overlapping sync's snapshot, read before the status changed.
    const [read] = await query(
      `select to_char(updated_at at time zone 'UTC',
         'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as version from requests`,
    );
    const stale = fromRequest(
      filed.request,
      config.appUrl,
      z.string().parse(read?.version),
    );

    await updateRequestStatus(filed.request.id, "done");
    expect(await mapRequests()).toBe(1);

    expect(await upsertTickets([stale])).toBe(0);
    expect((await listTickets({ sources: [WORKBOT] }))[0]?.state).toBe(
      "closed",
    );
  });

  test("writes a request's link under a new address at the same version", async () => {
    const ticket = {
      source: WORKBOT,
      key: "8",
      title: "Badge reader",
      body: "",
      state: "open" as const,
      assignee: null,
      labels: [],
      team: "it",
      link: "http://localhost:3000/requests/8",
      updatedAt: "2026-12-29T10:00:00.000Z",
      raw: {},
    };
    await upsertTickets([ticket]);

    expect(
      await upsertTickets([
        { ...ticket, link: "https://workbot.example/requests/8" },
      ]),
    ).toBe(1);
  });

  test("maps the requests in batches", async () => {
    await query("delete from requests");
    for (const title of ["Badge reader", "Printer", "VPN"]) {
      await createRequest({ title, details: "", team: "it", priority: "low" });
    }

    expect(await mapRequests({ batch: 2 })).toBe(3);
    expect(await listTickets({ sources: [WORKBOT] })).toHaveLength(3);
  });

  test("writes a ticket that comes twice in a batch at its newest version", async () => {
    const ticket = {
      source: WORKBOT,
      key: "9",
      title: "Badge reader",
      body: "",
      state: "open" as const,
      assignee: null,
      labels: [],
      team: "it",
      link: "/requests/9",
      updatedAt: "2026-12-29T10:00:00.000Z",
      raw: {},
    };
    const newer = {
      ...ticket,
      state: "closed" as const,
      updatedAt: "2026-12-29T11:00:00.000Z",
    };

    // In either order.
    expect(await upsertTickets([ticket, newer])).toBe(1);
    await query("delete from tickets");
    expect(await upsertTickets([newer, ticket])).toBe(1);
    expect((await listTickets())[0]?.state).toBe("closed");

    // And a microsecond apart, as a request's versions can be.
    await query("delete from tickets");
    await upsertTickets([
      { ...newer, updatedAt: "2026-12-29T11:00:00.123456Z" },
      { ...ticket, updatedAt: "2026-12-29T11:00:00.123455Z" },
    ]);
    expect((await listTickets())[0]?.state).toBe("closed");
  });

  test("drops a version older than the row's", async () => {
    const ticket = {
      source: WORKBOT,
      key: "7",
      title: "Newer title",
      body: "",
      state: "open" as const,
      assignee: null,
      labels: [],
      team: "it",
      link: "/requests/7",
      updatedAt: "2026-12-29T10:00:00.000Z",
      raw: {},
    };
    expect(await upsertTickets([ticket])).toBe(1);

    expect(
      await upsertTickets([
        {
          ...ticket,
          title: "Older title",
          updatedAt: "2026-12-29T09:00:00.000Z",
        },
      ]),
    ).toBe(0);
    expect((await listTickets({ sources: [WORKBOT] }))[0]?.title).toBe(
      "Newer title",
    );
  });
});

describe("ticketsView", () => {
  test("reads one source's newest tickets, their count and its last pull", async () => {
    await pullTickets(seeded().connection, FAKE_REPOSITORY);
    const other = { owner: "fieldstone", repo: "archive" };
    const archive = fakeGithub();
    archive.add({ title: "Old archive ticket" });
    await pullTickets(archive.connection, other);

    const view = await ticketsView({ sources: [SOURCE], limit: 2 });

    expect(view.tickets.map((entry) => entry.key)).toEqual(["3", "2"]);
    expect(view.tickets[0]).toMatchObject({ source: SOURCE, labels: [] });
    expect(view.tickets[0]).not.toHaveProperty("body");
    expect(view.total).toBe(3);
    expect(view.syncs).toEqual([
      expect.objectContaining({ source: SOURCE, pulled: 3, complete: true }),
    ]);
  });

  test("reads every source's, with each pulled source's last pull", async () => {
    await pullTickets(seeded().connection, FAKE_REPOSITORY);
    const other = { owner: "fieldstone", repo: "archive" };
    await pullTickets(fakeGithub().connection, other);
    // A source whose first pull is running has no last pull yet.
    await query(
      `insert into syncs (source, lease, lease_until)
       values ('github:fieldstone/new', 'running', now() + interval '1 minute')`,
    );

    const view = await ticketsView();

    expect(view.total).toBe(3);
    expect(view.tickets.at(-1)).toMatchObject({
      key: "1",
      labels: ["facilities"],
      assignee: "rita",
    });
    expect(view.syncs).toEqual([
      expect.objectContaining({ source: sourceOf(other), pulled: 0 }),
      expect.objectContaining({ source: SOURCE, pulled: 3 }),
    ]);
  });

  test("reads an empty copy", async () => {
    expect(await ticketsView()).toEqual({
      tickets: [],
      total: 0,
      syncs: [],
      freshness: null,
    });
  });
});

describe("searchCopy", () => {
  test("reads a source's matches and its last pull together", async () => {
    await pullTickets(seeded().connection, FAKE_REPOSITORY);

    const { tickets, syncs } = await searchCopy("printer porto", {
      sources: [SOURCE],
    });

    expect(tickets.map((entry) => entry.key)).toEqual(["1"]);
    expect(syncs).toEqual([
      expect.objectContaining({ source: SOURCE, pulled: 3, complete: true }),
    ]);
  });

  test("says no pull before the first, and matches nothing without words", async () => {
    expect(await searchCopy("  ", { sources: [SOURCE] })).toEqual({
      tickets: [],
      syncs: [],
    });
  });
});

describe("signature", () => {
  test("keeps the line whole, and found, whatever the assistant's name holds", () => {
    const name = customer.assistant;
    customer.assistant = "Work\nBot  Desk";
    try {
      const line = signature("ticket", "REQ-88");

      expect(line).toBe("Filed by Work Bot Desk (REQ-88).");
      expect(signedWith(`A body.\n\n${line}`, "ticket", "REQ-88")).toBe(true);
    } finally {
      customer.assistant = name;
    }
  });
});

describe("findTickets", () => {
  test("finds the tickets whose title or body holds every word", async () => {
    await pullTickets(seeded().connection, FAKE_REPOSITORY);

    expect(
      (await findTickets("printer jams")).map((entry) => entry.key),
    ).toEqual(["1"]);
    expect(
      (await findTickets("station label")).map((entry) => entry.key),
    ).toEqual(["1"]);
    expect(await findTickets("printer tejo")).toEqual([]);
    expect(await findTickets("   ")).toEqual([]);
  });

  test("keeps to one source when asked, and reads every source otherwise", async () => {
    await pullTickets(seeded().connection, FAKE_REPOSITORY);
    const other = { owner: "fieldstone", repo: "old-tickets" };
    const old = fakeGithub();
    old.add({ title: "Label printer in the old warehouse jams" });
    await pullTickets(old.connection, other);

    expect(
      (await findTickets("printer", { sources: [SOURCE] })).map(
        (entry) => entry.id,
      ),
    ).toEqual([`${SOURCE}#1`]);
    expect(await findTickets("printer")).toHaveLength(2);
    expect(await listTickets({ sources: [sourceOf(other)] })).toHaveLength(1);
    expect(await listTickets()).toHaveLength(4);
  });

  test("matches every word, and refuses a search past its words' limit", async () => {
    await pullTickets(seeded().connection, FAKE_REPOSITORY);
    // The first 8 words are all in #1; the 9th, tejo, isn't.
    const words = "label printer porto warehouse jams every shipping station";

    expect((await findTickets(words)).map((entry) => entry.key)).toEqual(["1"]);
    expect(await findTickets(`${words} tejo`)).toEqual([]);
    await expect(findTickets("a b c d e f g h i j k l m")).rejects.toThrow(
      "at most 12 words; this has 13",
    );
  });

  test("matches % and _ as written, not as wildcards", async () => {
    const github = fakeGithub();
    github.add({ title: "Refund 100% of order_42" });
    github.add({ title: "Refund 1000 of order 42" });
    await pullTickets(github.connection, FAKE_REPOSITORY);

    expect(
      (await findTickets("100% order_42")).map((entry) => entry.key),
    ).toEqual(["1"]);
  });
});

describe("the lag log", () => {
  test("logs each change a pull from a lower bound writes, and none of a backfill", async () => {
    const github = seeded();
    // The backfill: its issues' age says nothing of the pull.
    await pullTickets(github.connection, FAKE_REPOSITORY);
    expect(await logged()).toEqual([]);

    github.close(2);
    await pullTickets(github.connection, FAKE_REPOSITORY);

    // Issue #2, changed a moment ago, as the fake's clock runs.
    const rows = await logged();
    expect(rows).toEqual([
      {
        source: SOURCE,
        key: "2",
        path: "pull",
        kind: "change",
        lag_seconds: expect.any(Number),
      },
    ]);
    expect(rows[0]?.lag_seconds).toBeLessThan(600);
    // Pulled again, nothing changed, and nothing more is logged.
    await pullTickets(github.connection, FAKE_REPOSITORY);
    expect(await logged()).toHaveLength(1);
  });

  test("logs no lag for a pull that rewrites only the links", async () => {
    const github = seeded();
    await pullTickets(github.connection, FAKE_REPOSITORY);
    // The repository named in another case: every link changes, and
    // nothing in GitHub.
    const renamed = { owner: "Fieldstone", repo: "Tickets" };

    expect((await pullTickets(github.connection, renamed)).pulled).toBe(3);

    expect(await logged()).toEqual([]);
  });

  test("logs a webhook's change once, and a replay of it not again", async () => {
    const ticket = {
      source: SOURCE,
      key: "4",
      title: "Badge reader",
      body: "",
      state: "open" as const,
      assignee: null,
      labels: [],
      team: null,
      link: linkOf(FAKE_REPOSITORY, 4),
      updatedAt: new Date(Date.now() - 90_000).toISOString(),
      raw: { number: 4 },
    };

    expect(await upsertTickets([ticket], { path: "webhook" })).toBe(1);
    expect(await upsertTickets([ticket], { path: "webhook" })).toBe(0);

    const rows = await logged();
    expect(rows).toEqual([
      expect.objectContaining({ key: "4", path: "webhook", kind: "change" }),
    ]);
    // 90 seconds, give or take the test's own.
    expect(rows[0]?.lag_seconds).toBeGreaterThanOrEqual(89);
    expect(rows[0]?.lag_seconds).toBeLessThan(120);
    // Written without a path, as the requests are mapped, nothing is.
    await upsertTickets([{ ...ticket, title: "Badge reader fixed" }]);
    expect(await logged()).toHaveLength(1);
  });

  test("counts a version once, delivered and then listed", async () => {
    const github = seeded();
    await pullTickets(github.connection, FAKE_REPOSITORY);
    github.close(2);
    // The webhook delivers #2's new version, in a delivery's form.
    const listed = github.issues.find((issue) => issue.number === 2);
    if (!listed) throw new Error("No #2");
    const delivered = {
      ...listed,
      state: "closed",
      labels: [],
      assignees: [],
      user: { login: "fieldstone-bot", id: 1 },
      html_url: linkOf(FAKE_REPOSITORY, 2),
      comments: 0,
    };
    const deliver = () =>
      upsertTickets(
        [fromIssue(FAKE_REPOSITORY, githubIssue.parse(delivered), delivered)],
        { path: "webhook" },
      );
    expect(await deliver()).toBe(1);

    // The pull lists the same version in its own form: nothing to write.
    expect((await pullTickets(github.connection, FAKE_REPOSITORY)).pulled).toBe(
      0,
    );
    expect(await deliver()).toBe(0);
    expect(await logged()).toEqual([
      expect.objectContaining({ key: "2", path: "webhook", kind: "change" }),
    ]);
  });

  test("writes no issue back once a delivery dropped it", async () => {
    const github = seeded();
    await pullTickets(github.connection, FAKE_REPOSITORY);
    github.close(2);
    // A pull reads #2's new version, and its deletion lands before the
    // pull writes.
    const release = gated(github);
    const pull = pullTickets(github.connection, FAKE_REPOSITORY);
    await vi.waitFor(() => expect(listCalls(github)).toHaveLength(2));
    await dropTicket(SOURCE, "2");
    release();
    await pull;

    expect((await listTickets()).map((entry) => entry.key).sort()).toEqual([
      "1",
      "3",
    ]);
    // Nor does a late delivery of an edit, nor a reconciliation's write.
    const late = {
      source: SOURCE,
      key: "2",
      title: "Edited before the deletion",
      body: "",
      state: "open" as const,
      assignee: null,
      labels: [],
      team: null,
      link: linkOf(FAKE_REPOSITORY, 2),
      updatedAt: new Date(Date.now() + 60_000).toISOString(),
      raw: { number: 2 },
    };
    expect(await upsertTickets([late], { path: "webhook" })).toBe(0);
    await reconcileTickets(github.connection, FAKE_REPOSITORY);
    expect((await listTickets()).map((entry) => entry.key)).not.toContain("2");
  });

  test("skips any insert of a dropped issue, Day 27's too", async () => {
    await dropTicket(SOURCE, "7");

    // As Day 27's pull inserts, keyed by the number under the repository.
    await query(
      `insert into tickets (id, source, number, title, state, link, labels,
         updated_at)
       values ('fieldstone/tickets#7', $1, 7, 'Lights flicker', 'open', $2,
         '[]', now())`,
      [SOURCE, linkOf(FAKE_REPOSITORY, 7)],
    );

    expect(await listTickets()).toEqual([]);
  });

  test("writes 20,000 issues in one statement within the lock table", async () => {
    await query(
      `insert into tickets (id, source, key, number, title, state, link,
         updated_at)
       select $1 || '#' || n, $1, n::text, n, 'An issue', 'open', 'l', now()
       from generate_series(1, 20000) n`,
      [SOURCE],
    );

    const [row] = await query(`select count(*)::int as count from tickets`);
    expect(row?.count).toBe(20_000);
  });

  test("times an issue's write when it lands, after its lock", async () => {
    const before = new Date().toISOString();
    // A write whose transaction began long ago, as one that waited.
    await query(
      `insert into tickets (id, source, key, number, title, state, link,
         updated_at, synced_at)
       values ($1, $2, '7', 7, 'Lights flicker', 'open', 'l', now(),
         '2026-01-01T00:00:00Z')`,
      [`${SOURCE}#7`, SOURCE],
    );

    const [row] = await query(
      `select synced_at >= $1::text::timestamptz as landed from tickets`,
      [before],
    );
    expect(row?.landed).toBe(true);
  });

  test("keeps a delivered deletion though the copy has no row yet", async () => {
    expect(await dropTicket(SOURCE, "5")).toBe(false);

    const github = fakeGithub();
    for (let index = 1; index <= 5; index += 1) {
      github.add({ title: `Ticket ${index}` });
    }
    await pullTickets(github.connection, FAKE_REPOSITORY);

    expect((await listTickets()).map((entry) => entry.key)).not.toContain("5");
  });

  test("drops a deleted issue's row and logs it gone", async () => {
    const github = seeded();
    await pullTickets(github.connection, FAKE_REPOSITORY);

    expect(await dropTicket(SOURCE, "2")).toBe(true);
    expect(await dropTicket(SOURCE, "2")).toBe(false);

    expect((await listTickets()).map((entry) => entry.key).sort()).toEqual([
      "1",
      "3",
    ]);
    expect(await logged()).toEqual([
      {
        source: SOURCE,
        key: "2",
        path: "webhook",
        kind: "gone",
        lag_seconds: null,
      },
    ]);
  });
});

describe("reconcileTickets", () => {
  test("fixes an issue changed behind the copy and one that vanished, and logs both", async () => {
    const github = seeded();
    await pullTickets(github.connection, FAKE_REPOSITORY);
    // A change no pull or webhook brought, and an issue deleted in GitHub.
    github.edit(1, { title: "Label printer fixed", state: "CLOSED" });
    github.remove(3);
    github.calls.length = 0;

    const found = await reconcileTickets(github.connection, FAKE_REPOSITORY);

    expect(found).toEqual({
      source: SOURCE,
      listed: 2,
      missed: 1,
      gone: 1,
      complete: true,
      backfill: false,
    });
    // Open and closed each asked for by name, then the changes since the
    // chain began, and the repository read before and after the rows not
    // listed are checked.
    const calls = listCalls(github).map((call) => call.args);
    expect(calls.map((args) => args.state)).toEqual([
      "OPEN",
      "CLOSED",
      undefined,
      undefined,
      undefined,
    ]);
    expect(calls[2]).toHaveProperty("since");
    const tickets = await listTickets();
    expect(tickets.map((entry) => entry.key).sort()).toEqual(["1", "2"]);
    expect(tickets.find((entry) => entry.key === "1")).toMatchObject({
      title: "Label printer fixed",
      state: "closed",
    });
    expect(await logged()).toEqual([
      {
        source: SOURCE,
        key: "1",
        path: "reconcile",
        kind: "missed",
        lag_seconds: expect.any(Number),
      },
      {
        source: SOURCE,
        key: "3",
        path: "reconcile",
        kind: "gone",
        lag_seconds: null,
      },
    ]);
    const [record] = await query(
      `select listed, missed, gone, complete from reconciliations`,
    );
    expect(record).toEqual({ listed: 2, missed: 1, gone: 1, complete: true });
    // The lease went back.
    await expect(
      pullTickets(github.connection, FAKE_REPOSITORY),
    ).resolves.toBeDefined();
  });

  test("counts an issue missed once, though it closed between the listings", async () => {
    const github = seeded();
    await pullTickets(github.connection, FAKE_REPOSITORY);
    // #1 changed behind the copy, and closes after the open listing.
    github.edit(1, { title: "Label printer fixed" });
    let closed = false;
    github.replace("list_issues", (args) => {
      if (args.state === "CLOSED" && !closed) {
        closed = true;
        github.close(1);
      }
      return github.original.list_issues(args);
    });

    expect(
      await reconcileTickets(github.connection, FAKE_REPOSITORY),
    ).toMatchObject({ listed: 3, missed: 1 });
    // Both versions it wrote are logged, each with its lag.
    expect(await logged()).toHaveLength(2);
  });

  test("counts a change made within the second the copy has as missed", async () => {
    const github = seeded();
    await pullTickets(github.connection, FAKE_REPOSITORY);
    // #1 changed again within the second of the version the copy holds.
    const issue = github.issues.find((entry) => entry.number === 1);
    if (!issue) throw new Error("No #1");
    issue.title = "Label printer fixed";

    expect(
      await reconcileTickets(github.connection, FAKE_REPOSITORY),
    ).toMatchObject({ missed: 1, gone: 0 });
    expect(
      (await listTickets()).find((entry) => entry.key === "1")?.title,
    ).toBe("Label printer fixed");
  });

  test("records a new chain before it writes its first page", async () => {
    const github = seeded();
    await pullTickets(github.connection, FAKE_REPOSITORY);
    const chains: unknown[] = [];
    github.replace("list_issues", async (args) => {
      const [row] = await query(`select reconcile_chain from syncs`);
      chains.push(row?.reconcile_chain);
      return github.original.list_issues(args);
    });

    await reconcileTickets(github.connection, FAKE_REPOSITORY);

    expect(chains[0]).toEqual(expect.any(String));
  });

  test("counts no change in the same labels listed in another order", async () => {
    const github = fakeGithub();
    github.add({
      title: "Label printer jams",
      labels: ["urgent", "facilities"],
    });
    await pullTickets(github.connection, FAKE_REPOSITORY);
    github.replace("list_issues", (args) => {
      const page = github.original.list_issues(args) as {
        issues: { labels?: string[] }[];
      };
      return {
        ...page,
        issues: page.issues.map((issue) => ({
          ...issue,
          labels: [...(issue.labels ?? [])].reverse(),
        })),
      };
    });

    expect((await pullTickets(github.connection, FAKE_REPOSITORY)).pulled).toBe(
      0,
    );
    expect(
      await reconcileTickets(github.connection, FAKE_REPOSITORY),
    ).toMatchObject({ missed: 0 });
  });

  test("takes a second assignee added within the second the copy has", async () => {
    const github = seeded();
    await pullTickets(github.connection, FAKE_REPOSITORY);
    // #1 gets a second assignee in the second of its stored version.
    const issue = github.issues.find((entry) => entry.number === 1);
    if (!issue) throw new Error("No #1");
    issue.assignees = ["rita", "Ana"];

    await pullTickets(github.connection, FAKE_REPOSITORY);

    const [row] = await query(
      `select assignees, raw -> 'assignees' as listed from tickets
       where key = '1'`,
    );
    expect(row).toEqual({
      assignees: ["ana", "rita"],
      listed: ["rita", "Ana"],
    });
  });

  test("takes an author's renamed login, which changes no time", async () => {
    const github = seeded();
    await pullTickets(github.connection, FAKE_REPOSITORY);
    github.replace("list_issues", (args) => {
      const page = github.original.list_issues(args) as {
        issues: { user: { login: string } }[];
      };
      return {
        ...page,
        issues: page.issues.map((issue) => ({
          ...issue,
          user: { login: "Fieldstone-Desk" },
        })),
      };
    });

    expect((await pullTickets(github.connection, FAKE_REPOSITORY)).pulled).toBe(
      3,
    );
    const [row] = await query(
      `select author, raw -> 'user' ->> 'login' as login from tickets
       where key = '1'`,
    );
    expect(row).toEqual({
      author: "fieldstone-desk",
      login: "Fieldstone-Desk",
    });
    // Logged with no lag, as the issues' times didn't move.
    expect((await logged()).map((entry) => entry.lag_seconds)).toEqual([
      null,
      null,
      null,
    ]);
  });

  test("counts a renamed login as missed, with no lag", async () => {
    const github = seeded();
    await pullTickets(github.connection, FAKE_REPOSITORY);
    // #1's first assignee renames, and #2's author, which move no time.
    github.replace("list_issues", (args) => {
      const page = github.original.list_issues(args) as {
        issues: { number: number; user: { login: string } }[];
      };
      return {
        ...page,
        issues: page.issues.map((issue) =>
          issue.number === 1
            ? { ...issue, assignees: ["rita-lopes"] }
            : issue.number === 2
              ? { ...issue, user: { login: "Fieldstone-Desk" } }
              : issue,
        ),
      };
    });

    expect(
      await reconcileTickets(github.connection, FAKE_REPOSITORY),
    ).toMatchObject({ missed: 2 });
    expect(
      (await logged()).map(({ key, kind, lag_seconds }) => ({
        key,
        kind,
        lag_seconds,
      })),
    ).toEqual(
      expect.arrayContaining([
        { key: "1", kind: "missed", lag_seconds: null },
        { key: "2", kind: "missed", lag_seconds: null },
      ]),
    );
    expect(
      (await listTickets()).find((ticket) => ticket.key === "1"),
    ).toMatchObject({ assignee: "rita-lopes" });
  });

  test("gives the rows stored before it their assignees from their record", async () => {
    const github = seeded();
    await pullTickets(github.connection, FAKE_REPOSITORY);
    // As a database from before them, which has neither the columns nor
    // the trigger that fills them.
    await ownerQuery(`drop trigger tickets_people on tickets`);
    await ownerQuery(`alter table tickets drop column assignees`);
    await ownerQuery(`alter table tickets drop column author`);
    const added = schema.find(
      (statement) =>
        statement.startsWith("do $$") && statement.includes("assignees"),
    );
    if (!added) throw new Error("No block adds the assignees");

    await ownerQuery(added);
    for (const statement of schema.filter((text) =>
      text.includes("tickets_people"),
    )) {
      await ownerQuery(statement);
    }

    expect(
      await query(`select key, assignees, author from tickets order by key`),
    ).toEqual([
      { key: "1", assignees: ["rita"], author: "fieldstone-bot" },
      { key: "2", assignees: [], author: "fieldstone-bot" },
      { key: "3", assignees: [], author: "fieldstone-bot" },
    ]);
    // Listed again, the rows change nothing.
    expect((await pullTickets(github.connection, FAKE_REPOSITORY)).pulled).toBe(
      0,
    );
  });

  test("stamps nothing for a chain whose lease another run took", async () => {
    const github = seeded();
    await pullTickets(github.connection, FAKE_REPOSITORY);
    const actual = await vi.importActual<typeof import("@/lib/db")>("@/lib/db");
    // The lease lapses and another run takes it just before the stamp.
    vi.mocked(query).mockImplementation(async (text, params) => {
      if (text.includes("insert into reconcile_seen")) {
        await actual.query(`update syncs set lease = 'another'`);
      }
      return actual.query(text, params);
    });
    try {
      await expect(
        reconcileTickets(github.connection, FAKE_REPOSITORY),
      ).rejects.toThrow("stalled past its lease");
    } finally {
      vi.mocked(query).mockImplementation(actual.query);
    }

    expect(
      await query(`select count(*)::int as count from reconcile_seen`),
    ).toEqual([{ count: 0 }]);
  });

  test("counts no row missed it didn't count as listed, when a run stops as it writes", async () => {
    const github = seeded();
    await pullTickets(github.connection, FAKE_REPOSITORY);
    // #1 changes behind the copy, the newest, so the last page lists it.
    github.edit(1, { title: "Label printer jams at every station" });
    // Pages of one issue and no time: each run reads a page and stops, and
    // the chain reads on, until the run that stamps #1 stops as it does.
    const pages = { perPage: 1, budgetMs: 0 };
    const actual = await vi.importActual<typeof import("@/lib/db")>("@/lib/db");
    vi.mocked(query).mockImplementation(async (text, params) => {
      if (
        text.includes("insert into reconcile_seen") &&
        JSON.stringify(params).includes('\\"1\\"')
      ) {
        throw new Error("The process stopped");
      }
      return actual.query(text, params);
    });
    try {
      await reconcileTickets(github.connection, FAKE_REPOSITORY, pages);
      await reconcileTickets(github.connection, FAKE_REPOSITORY, pages);
      await expect(
        reconcileTickets(github.connection, FAKE_REPOSITORY, pages),
      ).rejects.toThrow("The process stopped");
    } finally {
      vi.mocked(query).mockImplementation(actual.query);
    }
    // Then GitHub deletes #1, before the chain reads on.
    github.remove(1);

    let run = await reconcileTickets(github.connection, FAKE_REPOSITORY);
    for (let more = 1; more < 5 && !run.complete; more += 1) {
      run = await reconcileTickets(github.connection, FAKE_REPOSITORY);
    }

    expect(run).toMatchObject({
      complete: true,
      listed: 2,
      missed: 0,
      gone: 1,
    });
    expect((await listTickets()).map((ticket) => ticket.key)).toEqual(
      expect.not.arrayContaining(["1"]),
    );
  });

  test("clears no other chain's keys once its lease is lost", async () => {
    const github = seeded();
    await pullTickets(github.connection, FAKE_REPOSITORY);
    await query(
      `insert into reconcile_seen (source, chain, key)
       values ($1, 'a-newer-chain', '1')`,
      [SOURCE],
    );
    const actual = await vi.importActual<typeof import("@/lib/db")>("@/lib/db");
    // The lease lapses and another run takes it just before the clearing.
    vi.mocked(query).mockImplementation(async (text, params) => {
      if (text.includes("delete from reconcile_seen")) {
        await actual.query(`update syncs set lease = 'another'`);
      }
      return actual.query(text, params);
    });
    try {
      await expect(
        reconcileTickets(github.connection, FAKE_REPOSITORY),
      ).rejects.toThrow("stalled past its lease");
    } finally {
      vi.mocked(query).mockImplementation(actual.query);
    }

    expect(await query(`select chain from reconcile_seen`)).toEqual([
      { chain: "a-newer-chain" },
    ]);
  });

  test("counts no drift after WB-113's pull writes a row's record alone", async () => {
    const github = seeded();
    await pullTickets(github.connection, FAKE_REPOSITORY);
    // GitHub gives #1 a second assignee and files #4, and WB-113's pull, on
    // the database previews share, writes each as it does: the fields and
    // the whole record, but neither the author nor the assignees.
    github.edit(1, { assignees: ["rita", "Ana"] });
    github.add({ title: "Badge reader rejects cards", assignees: ["Rita"] });
    const actual = await vi.importActual<typeof import("@/lib/db")>("@/lib/db");
    let stripped = 0;
    vi.mocked(query).mockImplementation(async (text, params) => {
      const asBefore = text
        .replace(/assignee,\s+assignees, author, labels/, "assignee, labels")
        .replace(/incoming\.assignees, incoming\.author,/, "")
        .replace(
          /assignees = excluded\.assignees,\s+author = excluded\.author,/,
          "",
        );
      if (asBefore !== text) stripped += 1;
      return actual.query(asBefore, params);
    });
    try {
      await pullTickets(github.connection, FAKE_REPOSITORY);
    } finally {
      vi.mocked(query).mockImplementation(actual.query);
    }

    expect(stripped).toBeGreaterThan(0);
    expect(
      await query(
        `select key, assignees, author from tickets
         where key in ('1', '4') order by key`,
      ),
    ).toEqual([
      { key: "1", assignees: ["ana", "rita"], author: "fieldstone-bot" },
      { key: "4", assignees: ["rita"], author: "fieldstone-bot" },
    ]);
    expect(
      await reconcileTickets(github.connection, FAKE_REPOSITORY),
    ).toMatchObject({ missed: 0 });
  });

  test("writes the rule that gave a row its team now, the team the same", async () => {
    const github = seeded();
    await pullTickets(github.connection, FAKE_REPOSITORY);
    // #1 as a rule since renamed routed it, to the same team.
    await query(
      `update tickets set applied = '[{"rule": "route-old", "field": "team",
         "from": null, "to": "operations"}]'::jsonb where key = '1'`,
    );
    await query(`delete from ticket_log`);

    await pullTickets(github.connection, FAKE_REPOSITORY);

    expect(
      (await listTickets()).find((ticket) => ticket.key === "1")?.applied,
    ).toEqual([expect.objectContaining({ rule: "route-operations" })]);
    // A change of the rules, not GitHub's: no lag to log.
    expect(await logged()).toEqual([]);
  });

  test("routes a row stored before the rules, and counts it no drift", async () => {
    const github = seeded();
    await pullTickets(github.connection, FAKE_REPOSITORY);
    // #1 as stored before the rules ran: no team, and no rule beside it.
    await query(
      `update tickets set team = null, applied = '[]'::jsonb where key = '1'`,
    );

    expect(
      await reconcileTickets(github.connection, FAKE_REPOSITORY),
    ).toMatchObject({ missed: 0 });
    expect(
      (await listTickets()).find((ticket) => ticket.key === "1"),
    ).toMatchObject({
      team: "operations",
      applied: [expect.objectContaining({ rule: "route-operations" })],
    });
    expect(await logged()).toEqual([]);
  });

  test("counts no drift after Day 27's pull writes a filled row", async () => {
    const github = seeded();
    await pullTickets(github.connection, FAKE_REPOSITORY);
    // GitHub gives #1 a new assignee, and Day 27's pull, on the database
    // previews share, writes it as it did: the fields, with no record nor
    // author or assignees.
    github.edit(1, { assignees: ["ana"] });
    const listed = github.issues.find((issue) => issue.number === 1);
    await query(
      `insert into tickets (id, source, number, title, body, state, assignee,
         labels, link, updated_at, synced_at)
       values ('fieldstone/tickets#1', $1, 1, $2, $3, 'open', 'ana', $4, $5,
         $6, now())
       on conflict (id) do update set assignee = excluded.assignee,
         updated_at = excluded.updated_at`,
      [
        SOURCE,
        listed?.title,
        listed?.body,
        JSON.stringify(listed?.labels ?? []),
        linkOf(FAKE_REPOSITORY, 1),
        listed?.updated_at,
      ],
    );
    // Its record goes, as the trigger empties one Day 27 changes.
    const [row] = await query(`select raw from tickets where key = '1'`);
    expect(row?.raw).toEqual({});

    expect(
      await reconcileTickets(github.connection, FAKE_REPOSITORY),
    ).toMatchObject({ missed: 0 });
    const [filled] = await query(
      `select assignees, author from tickets where key = '1'`,
    );
    expect(filled).toEqual({ assignees: ["ana"], author: "fieldstone-bot" });
  });

  test("counts no drift in filling a Day 27 row's author and assignees", async () => {
    const github = seeded();
    await pullTickets(github.connection, FAKE_REPOSITORY);
    // #1 as Day 27 stored it, unchanged since: no record, so no author or
    // assignees.
    await query(
      `update tickets set raw = '{}'::jsonb, author = null,
         assignees = '[]'::jsonb where key = '1'`,
    );

    expect(
      await reconcileTickets(github.connection, FAKE_REPOSITORY),
    ).toMatchObject({ missed: 0 });
    const [row] = await query(
      `select author, assignees from tickets where key = '1'`,
    );
    expect(row).toEqual({ author: "fieldstone-bot", assignees: ["rita"] });
  });

  test("counts no drift in links of a repository named in another case", async () => {
    const github = seeded();
    await pullTickets(github.connection, FAKE_REPOSITORY);
    const renamed = { owner: "Fieldstone", repo: "Tickets" };

    expect(await reconcileTickets(github.connection, renamed)).toMatchObject({
      missed: 0,
      listed: 3,
    });
    // The links follow the configuration.
    expect((await listTickets()).map((entry) => entry.link)).toContain(
      linkOf(renamed, 1),
    );
  });

  test("finds nothing on a copy that matches", async () => {
    const github = seeded();
    await pullTickets(github.connection, FAKE_REPOSITORY);

    expect(
      await reconcileTickets(github.connection, FAKE_REPOSITORY),
    ).toMatchObject({ listed: 3, missed: 0, gone: 0, complete: true });
    expect(await logged()).toEqual([]);
  });

  test("counts a row a delivery stored, then GitHub changed, as missed before any pull", async () => {
    const github = seeded();
    // A delivery stored #1 before any pull, and GitHub changed it since,
    // with no delivery of the change.
    const [first] = github.issues;
    if (!first) throw new Error("No #1");
    await upsertTickets(
      [fromIssue(FAKE_REPOSITORY, githubIssue.parse(first), first)],
      { path: "webhook" },
    );
    github.edit(1, { title: "Label printer fixed" });

    expect(
      await reconcileTickets(github.connection, FAKE_REPOSITORY),
    ).toMatchObject({ backfill: true, missed: 1, listed: 3 });
  });

  test("keeps a chain a backfill to its end, though a pull fills the copy meanwhile", async () => {
    const github = seeded();
    // A chain begins on an empty copy, and stops after a page.
    let found = await reconcileTickets(github.connection, FAKE_REPOSITORY, {
      perPage: 1,
      budgetMs: 0,
    });
    // A pull ends its backfill before the chain reads on.
    await pullTickets(github.connection, FAKE_REPOSITORY);
    for (let run = 0; run < 10 && !found.complete; run += 1) {
      found = await reconcileTickets(github.connection, FAKE_REPOSITORY, {
        perPage: 1,
        budgetMs: 0,
      });
    }

    expect(found).toMatchObject({ complete: true, backfill: true });
  });

  test("logs no drift on a copy no pull has filled, which it fills", async () => {
    const github = seeded();

    expect(
      await reconcileTickets(github.connection, FAKE_REPOSITORY),
    ).toMatchObject({ listed: 3, missed: 0, gone: 0 });
    expect(await listTickets()).toHaveLength(3);
    expect(await logged()).toEqual([]);
  });

  test("counts as missed an issue a copy it filled lacks, with no pull since", async () => {
    const github = seeded();
    await reconcileTickets(github.connection, FAKE_REPOSITORY);
    // GitHub files #4, whose delivery never comes, and no pull ends.
    github.add({ title: "Badge reader rejects cards" });

    expect(
      await reconcileTickets(github.connection, FAKE_REPOSITORY),
    ).toMatchObject({ listed: 4, missed: 1, complete: true });
    expect(await logged()).toEqual([
      expect.objectContaining({ key: "4", path: "reconcile", kind: "missed" }),
    ]);
  });

  test("leaves a delivery of its last listing's second, stored as it read, to the next listing", async () => {
    const github = seeded();
    await pullTickets(github.connection, FAKE_REPOSITORY);
    const [issue] = github.issues;
    let edited = false;
    let delivered = false;
    github.replace("list_issues", async (args) => {
      // GitHub edits #1 once the open issues are listed.
      if (args.state === "CLOSED" && !edited) {
        edited = true;
        github.edit(1, { title: "Label printer jams at station 3" });
      }
      const page = github.original.list_issues(args) as {
        issues: { number: number }[];
      };
      // As the issues changed since the chain began are listed, the last
      // listing, GitHub edits #1 again within its second, and the edit's
      // delivery lands before the page is written.
      if (
        typeof args.since === "string" &&
        !delivered &&
        issue &&
        page.issues.some((listed) => listed.number === 1)
      ) {
        delivered = true;
        issue.title = "Label printer fixed";
        await aMoment();
        const raw = { ...issue, user: { login: "fieldstone-bot" } };
        await upsertTickets(
          [fromIssue(FAKE_REPOSITORY, githubIssue.parse(raw), raw)],
          { path: "webhook" },
        );
      }
      return page;
    });

    await reconcileTickets(github.connection, FAKE_REPOSITORY);

    expect(delivered).toBe(true);
    expect(
      (await listTickets()).find((ticket) => ticket.key === "1")?.title,
    ).toBe("Label printer fixed");
  });

  test("takes a state changed within the second between 2 of its listings", async () => {
    const github = seeded();
    await pullTickets(github.connection, FAKE_REPOSITORY);
    // #1 changes behind the copy, so the open listing writes it, then
    // closes within that second, before the closed ones are listed.
    github.edit(1, { title: "Label printer jams at station 3" });
    github.replace("list_issues", (args) => {
      const [issue] = github.issues;
      if (args.state === "CLOSED" && issue) issue.state = "CLOSED";
      return github.original.list_issues(args);
    });
    // Each page's place is saved after its write, a moment later, as on a
    // database whose clock reads microseconds.
    const actual = await vi.importActual<typeof import("@/lib/db")>("@/lib/db");
    vi.mocked(query).mockImplementation(async (text, params) => {
      if (text.includes("update syncs set reconcile_state")) await aMoment();
      return actual.query(text, params);
    });
    try {
      await reconcileTickets(github.connection, FAKE_REPOSITORY);
    } finally {
      vi.mocked(query).mockImplementation(actual.query);
    }

    expect(
      (await listTickets()).find((ticket) => ticket.key === "1"),
    ).toMatchObject({
      title: "Label printer jams at station 3",
      state: "closed",
    });
  });

  test("finds an issue the copy lacked that changed state between the listings", async () => {
    const github = seeded();
    await pullTickets(github.connection, FAKE_REPOSITORY);
    // #4, filed after the pull, closes as the open issues are listed, and
    // opens again before the closed ones are: neither shows it.
    github.add({ title: "Badge reader rejects cards" });
    github.replace("list_issues", (args) => {
      if (args.state === "OPEN") github.edit(4, { state: "CLOSED" });
      if (args.state === "CLOSED") github.edit(4, { state: "OPEN" });
      return github.original.list_issues(args);
    });

    expect(
      await reconcileTickets(github.connection, FAKE_REPOSITORY),
    ).toMatchObject({ listed: 4, missed: 1, complete: true });
    expect(
      (await listTickets()).find((entry) => entry.key === "4"),
    ).toMatchObject({ state: "open" });
  });

  test("counts its budget from when its caller began, a connection's time in it", async () => {
    const github = fakeGithub({ pageSize: 1 });
    github.add({ title: "Label printer jams" });
    github.add({ title: "Lights flicker" });

    // Begun 2 minutes ago, as behind a slow connection: its budget is
    // spent after the first page.
    const found = await reconcileTickets(github.connection, FAKE_REPOSITORY, {
      startedAt: Date.now() - 120_000,
    });

    expect(found.complete).toBe(false);
    expect(listCalls(github)).toHaveLength(1);
  });

  test("leaves the rows to check to the next run when under a minute remains", async () => {
    const github = seeded();
    await pullTickets(github.connection, FAKE_REPOSITORY);
    github.remove(3);

    // 30 seconds: the listings fit, a minute for the checks doesn't.
    github.calls.length = 0;
    const first = await reconcileTickets(github.connection, FAKE_REPOSITORY, {
      budgetMs: 30_000,
    });

    // It listed, and asked GitHub about no row.
    expect(first).toMatchObject({ complete: false, gone: 0 });
    expect(github.calls.map((call) => call.name)).not.toContain("issue_read");

    const next = await reconcileTickets(github.connection, FAKE_REPOSITORY, {
      budgetMs: 30_000,
    });
    expect(next).toMatchObject({ complete: true, gone: 1 });
  });

  test("drops no row when it stops at its time limit", async () => {
    const github = seeded();
    await pullTickets(github.connection, FAKE_REPOSITORY);
    github.remove(3);

    // Pages of one issue and no time, so it stops after the first.
    const found = await reconcileTickets(github.connection, FAKE_REPOSITORY, {
      perPage: 1,
      budgetMs: 0,
    });

    expect(found).toMatchObject({ complete: false, gone: 0 });
    expect(await listTickets()).toHaveLength(3);
    const [record] = await query(`select complete from reconciliations`);
    expect(record?.complete).toBe(false);
  });

  test("keeps a row written since it began, as a delivered new issue", async () => {
    const github = seeded();
    await pullTickets(github.connection, FAKE_REPOSITORY);
    // An issue delivered while the reconciliation reads, after its listing.
    github.replace("list_issues", async (args) => {
      const page = github.original.list_issues(args);
      if (args.state === "CLOSED") {
        await upsertTickets(
          [
            {
              source: SOURCE,
              key: "9",
              title: "Delivered meanwhile",
              body: "",
              state: "open",
              assignee: null,
              labels: [],
              team: null,
              link: linkOf(FAKE_REPOSITORY, 9),
              updatedAt: new Date().toISOString(),
              raw: { number: 9 },
            },
          ],
          { path: "webhook" },
        );
      }
      return page;
    });

    expect(
      await reconcileTickets(github.connection, FAKE_REPOSITORY),
    ).toMatchObject({ gone: 0 });
    expect((await listTickets()).map((entry) => entry.key)).toContain("9");
  });

  test("leaves the source to a pull already running", async () => {
    const github = seeded();
    await query(
      `insert into syncs (source, lease, lease_until)
       values ($1, 'another', now() + interval '1 minute')`,
      [SOURCE],
    );

    await expect(
      reconcileTickets(github.connection, FAKE_REPOSITORY),
    ).rejects.toThrow(PullRunning);
  });

  test("keeps an issue closed and reopened between the 2 listings, which shows in neither", async () => {
    const github = seeded();
    await pullTickets(github.connection, FAKE_REPOSITORY);
    // #2 closes as the open issues are listed, and opens again before the
    // closed ones are.
    github.replace("list_issues", (args) => {
      github.edit(2, { state: args.state === "OPEN" ? "CLOSED" : "OPEN" });
      return github.original.list_issues(args);
    });

    // #2 changed since the copy's version, so the copy missed it.
    expect(
      await reconcileTickets(github.connection, FAKE_REPOSITORY),
    ).toMatchObject({ listed: 3, missed: 1, gone: 0, complete: true });
    expect(
      (await listTickets()).find((entry) => entry.key === "2"),
    ).toMatchObject({
      state: "open",
    });
  });

  test("reads on over several runs, each stopped at its time limit, and drops once done", async () => {
    const github = seeded();
    await pullTickets(github.connection, FAKE_REPOSITORY);
    github.close(1);
    github.remove(3);

    // Pages of one issue and no time: each run reads a page, or checks
    // the rows it didn't see, and stops.
    const runs = [];
    for (let run = 0; run < 10; run += 1) {
      const found = await reconcileTickets(github.connection, FAKE_REPOSITORY, {
        perPage: 1,
        budgetMs: 0,
      });
      runs.push(found);
      if (found.complete) break;
    }

    expect(runs.length).toBeGreaterThan(2);
    // A run that only listed drops nothing: a row is dropped once every
    // issue is listed, and GitHub has said it's gone.
    expect(runs[0]).toMatchObject({ complete: false, gone: 0 });
    expect(runs.at(-1)).toMatchObject({
      listed: 2,
      missed: 1,
      gone: 1,
      complete: true,
    });
    expect((await listTickets()).map((entry) => entry.key).sort()).toEqual([
      "1",
      "2",
    ]);
    // The chain is cleared: the next begins again.
    const [chain] = await query(`select reconcile_state from syncs`);
    expect(chain?.reconcile_state).toBeNull();
  });

  test("lists a state again from its start when GitHub refuses the saved cursor", async () => {
    const github = seeded();
    await pullTickets(github.connection, FAKE_REPOSITORY);
    // A chain stopped in the open issues, at a cursor GitHub no longer
    // takes.
    await query(
      `update syncs set reconcile_state = 'OPEN', reconcile_after = 'stale',
         reconcile_began = now(), reconcile_chain = 'a-chain'`,
    );
    github.calls.length = 0;
    github.replace("list_issues", (args) => {
      if (args.after === "stale") {
        throw new McpToolError(
          "list_issues",
          "failed to list issues: `stale` does not appear to be a valid cursor.",
        );
      }
      return github.original.list_issues(args);
    });

    expect(
      await reconcileTickets(github.connection, FAKE_REPOSITORY),
    ).toMatchObject({ listed: 3, gone: 0, complete: true });
    // The saved cursor was asked first, then the state from its start.
    expect(listCalls(github)[0]?.args.after).toBe("stale");
    expect(listCalls(github)[1]?.args).toMatchObject({ state: "OPEN" });
    expect(listCalls(github)[1]?.args).not.toHaveProperty("after");
  });

  test("drops an issue GitHub answers as gone, whatever its text", async () => {
    for (const status of ["410 Gone", "410 This issue has been deleted"]) {
      await query("delete from tickets");
      await query("delete from ticket_tombstones");
      await query("delete from syncs");
      const github = seeded();
      await pullTickets(github.connection, FAKE_REPOSITORY);
      github.remove(3);
      github.replace("issue_read", (args) => {
        if (args.issue_number === 3) {
          throw new McpToolError(
            "issue_read",
            `failed to get issue: GET https://api.github.com/repos/fieldstone/tickets/issues/3: ${status} []`,
          );
        }
        return github.original.issue_read(args);
      });

      expect(
        await reconcileTickets(github.connection, FAKE_REPOSITORY),
      ).toMatchObject({ gone: 1, complete: true });
    }
  });

  test("reads an issue GitHub answers wrapped, as { issue }", async () => {
    const github = seeded();
    await pullTickets(github.connection, FAKE_REPOSITORY);
    // #3 left the listings, and GitHub still has it, answered wrapped.
    github.replace("list_issues", (args) => {
      const page = github.original.list_issues(args) as {
        issues: { number: number }[];
      };
      return {
        ...page,
        issues: page.issues.filter((issue) => issue.number !== 3),
      };
    });
    github.replace("issue_read", (args) => ({
      issue: github.original.issue_read(args),
    }));

    expect(
      await reconcileTickets(github.connection, FAKE_REPOSITORY),
    ).toMatchObject({ listed: 3, gone: 0, complete: true });
  });

  test("counts an issue it listed though a delivery dropped it before the end", async () => {
    const github = seeded();
    await pullTickets(github.connection, FAKE_REPOSITORY);
    // Pages of one issue and no time: the first run lists one, then its
    // deletion is delivered, and the next runs end the chain.
    const first = await reconcileTickets(github.connection, FAKE_REPOSITORY, {
      perPage: 1,
      budgetMs: 0,
    });
    const [seen] = await query(`select key from reconcile_seen`);
    github.remove(Number(seen?.key));
    await dropTicket(SOURCE, String(seen?.key));
    let found = first;
    for (let run = 0; run < 10 && !found.complete; run += 1) {
      found = await reconcileTickets(github.connection, FAKE_REPOSITORY, {
        perPage: 1,
        budgetMs: 0,
      });
    }

    expect(found).toMatchObject({ complete: true, listed: 3 });
    // The ended chain forgets what it saw.
    expect(await query(`select key from reconcile_seen`)).toEqual([]);
  });

  test("drops an issue converted into a pull request", async () => {
    const github = seeded();
    await pullTickets(github.connection, FAKE_REPOSITORY);
    // #3 left the issue listings, and its page is a pull request's now.
    github.replace("list_issues", (args) => {
      const page = github.original.list_issues(args) as {
        issues: { number: number }[];
      };
      return {
        ...page,
        issues: page.issues.filter((issue) => issue.number !== 3),
      };
    });
    github.replace("issue_read", (args) => ({
      ...(github.original.issue_read(args) as object),
      html_url: "https://github.com/fieldstone/tickets/pull/3",
    }));

    expect(
      await reconcileTickets(github.connection, FAKE_REPOSITORY),
    ).toMatchObject({ gone: 1, complete: true });
    expect((await listTickets()).map((entry) => entry.key)).not.toContain("3");
  });

  test("drops an issue moved to another repository", async () => {
    const github = seeded();
    await pullTickets(github.connection, FAKE_REPOSITORY);
    // #3 left the listings, and GitHub answers it with its new place.
    github.replace("list_issues", (args) => {
      const page = github.original.list_issues(args) as {
        issues: { number: number }[];
      };
      return {
        ...page,
        issues: page.issues.filter((issue) => issue.number !== 3),
      };
    });
    // #3 is #1 in the repository it moved to, on that one's page.
    github.replace("issue_read", (args) => ({
      ...(github.original.issue_read(args) as object),
      number: 1,
      html_url: "https://github.com/fieldstone/archive/issues/1",
    }));

    expect(
      await reconcileTickets(github.connection, FAKE_REPOSITORY),
    ).toMatchObject({ gone: 1, complete: true });
    expect((await listTickets()).map((entry) => entry.key).sort()).toEqual([
      "1",
      "2",
    ]);
  });

  test("keeps a row written in the very instant its chain began", async () => {
    const github = seeded();
    await pullTickets(github.connection, FAKE_REPOSITORY);
    github.remove(3);
    // A chain listed everything but #3, and #3 was written in the instant
    // the chain began.
    await query(
      `update syncs set reconcile_state = 'VERIFY', reconcile_after = null,
         reconcile_began = '2026-12-29T12:00:00Z', reconcile_chain = 'a-chain',
         reconcile_backfill = false`,
    );
    await query(
      `update tickets set synced_at = '2026-12-29T12:00:00Z' where key = '3'`,
    );
    await query(
      `update tickets set synced_at = '2026-12-29T11:00:00Z' where key <> '3'`,
    );
    await query(
      `insert into reconcile_seen (source, chain, key)
       values ($1, 'a-chain', '1'), ($1, 'a-chain', '2')`,
      [SOURCE],
    );

    expect(
      await reconcileTickets(github.connection, FAKE_REPOSITORY),
    ).toMatchObject({ gone: 0, complete: true });
    expect((await listTickets()).map((entry) => entry.key)).toContain("3");
  });

  test("keeps a row a delivery writes while GitHub is asked about it", async () => {
    const github = seeded();
    await pullTickets(github.connection, FAKE_REPOSITORY);
    github.remove(3);
    // #3 is delivered again as the reconciliation asks for it alone.
    github.replace("issue_read", async (args) => {
      await upsertTickets(
        [
          {
            source: SOURCE,
            key: "3",
            title: "Delivered meanwhile",
            body: "",
            state: "open",
            assignee: null,
            labels: [],
            team: null,
            link: linkOf(FAKE_REPOSITORY, 3),
            updatedAt: new Date(Date.now() + 60_000).toISOString(),
            raw: { number: 3 },
          },
        ],
        { path: "webhook" },
      );
      return github.original.issue_read(args);
    });

    expect(
      await reconcileTickets(github.connection, FAKE_REPOSITORY),
    ).toMatchObject({ gone: 0 });
    expect(
      (await listTickets()).find((entry) => entry.key === "3")?.title,
    ).toBe("Delivered meanwhile");
  });

  test("drops nothing while the token can't read the repository, whose 404s say nothing", async () => {
    const github = seeded();
    await pullTickets(github.connection, FAKE_REPOSITORY);
    github.remove(3);
    // The token loses the repository after the listings: its first read
    // as it checks rows, or its read after them, fails.
    for (const failing of [1, 2]) {
      let reads = 0;
      await query(
        `update syncs set reconcile_state = 'VERIFY', reconcile_after = null,
           reconcile_began = now() + interval '1 second',
           reconcile_chain = 'a-chain'`,
      );
      github.replace("list_issues", (args) => {
        reads += 1;
        if (reads >= failing) {
          throw new McpToolError(
            "list_issues",
            "failed to list issues: GET https://api.github.com/repos/fieldstone/tickets/issues: 404 Not Found []",
          );
        }
        return github.original.list_issues(args);
      });

      await expect(
        reconcileTickets(github.connection, FAKE_REPOSITORY),
      ).rejects.toThrow("404 Not Found");
      expect(await listTickets()).toHaveLength(3);
      expect(await query(`select id from ticket_tombstones`)).toEqual([]);
    }
  });

  test("drops nothing for an answer that names no issue's page", async () => {
    const github = seeded();
    await pullTickets(github.connection, FAKE_REPOSITORY);
    // #3 left the listings, and GitHub's answer for it is incomplete.
    github.replace("list_issues", (args) => {
      const page = github.original.list_issues(args) as {
        issues: { number: number }[];
      };
      return {
        ...page,
        issues: page.issues.filter((issue) => issue.number !== 3),
      };
    });
    github.replace("issue_read", (args) => ({
      ...(github.original.issue_read(args) as object),
      html_url: "",
    }));

    await expect(
      reconcileTickets(github.connection, FAKE_REPOSITORY),
    ).rejects.toThrow("names no issue's page");
    expect(await listTickets()).toHaveLength(3);
    expect(await query(`select id from ticket_tombstones`)).toEqual([]);
  });

  test("buries nothing for an answer of another issue in this repository", async () => {
    const github = seeded();
    await pullTickets(github.connection, FAKE_REPOSITORY);
    github.replace("list_issues", (args) => {
      const page = github.original.list_issues(args) as {
        issues: { number: number }[];
      };
      return {
        ...page,
        issues: page.issues.filter((issue) => issue.number !== 3),
      };
    });
    // Asked for #3, GitHub answers #2, with #2's own page.
    github.replace("issue_read", () => ({
      ...(github.original.issue_read({
        method: "get",
        issue_number: 2,
      }) as object),
      html_url: linkOf(FAKE_REPOSITORY, 2),
    }));

    await expect(
      reconcileTickets(github.connection, FAKE_REPOSITORY),
    ).rejects.toThrow("GitHub answered #3 with #2");
    expect(await query(`select id from ticket_tombstones`)).toEqual([]);
  });

  test("buries nothing for an answer whose page names another number", async () => {
    const github = seeded();
    await pullTickets(github.connection, FAKE_REPOSITORY);
    github.replace("list_issues", (args) => {
      const page = github.original.list_issues(args) as {
        issues: { number: number }[];
      };
      return {
        ...page,
        issues: page.issues.filter((issue) => issue.number !== 3),
      };
    });
    // #3, on another repository's page of #4: no move it can rest on.
    github.replace("issue_read", (args) => ({
      ...(github.original.issue_read(args) as object),
      html_url: "https://github.com/fieldstone/archive/issues/4",
    }));

    await expect(
      reconcileTickets(github.connection, FAKE_REPOSITORY),
    ).rejects.toThrow("is #3 on the page of #4");
    expect(await query(`select id from ticket_tombstones`)).toEqual([]);
  });

  test("drops and writes nothing for an answer without its page", async () => {
    const github = seeded();
    await pullTickets(github.connection, FAKE_REPOSITORY);
    github.replace("list_issues", (args) => {
      const page = github.original.list_issues(args) as {
        issues: { number: number }[];
      };
      return {
        ...page,
        issues: page.issues.filter((issue) => issue.number !== 3),
      };
    });
    // Asked for #3, GitHub answers a #3 with no page to say which
    // repository holds it, as one moved to a number taken there.
    github.replace("issue_read", () => {
      const answer = github.original.issue_read({
        method: "get",
        issue_number: 3,
      }) as Record<string, unknown>;
      return Object.fromEntries(
        Object.entries(answer).filter(([name]) => name !== "html_url"),
      );
    });

    await expect(
      reconcileTickets(github.connection, FAKE_REPOSITORY),
    ).rejects.toThrow("GitHub's answer for #3 names no issue's page");
    expect((await listTickets()).map((entry) => entry.key).sort()).toEqual([
      "1",
      "2",
      "3",
    ]);
  });

  test("buries nothing for a missing answer about another issue", async () => {
    const github = seeded();
    await pullTickets(github.connection, FAKE_REPOSITORY);
    github.replace("list_issues", (args) => {
      const page = github.original.list_issues(args) as {
        issues: { number: number }[];
      };
      return {
        ...page,
        issues: page.issues.filter((issue) => issue.number !== 3),
      };
    });
    // Asked for #3, GitHub says #4, or another repository's #3, is gone.
    for (const address of [
      "repos/fieldstone/tickets/issues/4",
      "repos/fieldstone/archive/issues/3",
    ]) {
      github.replace("issue_read", () => {
        throw new McpToolError(
          "issue_read",
          `failed to get issue: GET https://api.github.com/${address}: 404 Not Found []`,
        );
      });

      await expect(
        reconcileTickets(github.connection, FAKE_REPOSITORY),
      ).rejects.toThrow(address);
      expect(await query(`select id from ticket_tombstones`)).toEqual([]);
    }
  });

  test("drops nothing when GitHub fails as a row is checked", async () => {
    const github = seeded();
    await pullTickets(github.connection, FAKE_REPOSITORY);
    github.remove(3);
    // A failure on issue 3, and one whose address holds a 404 but whose
    // status doesn't.
    for (const answer of [
      "failed to get issue: GET https://api.github.com/repos/fieldstone/tickets/issues/3: 502 Bad Gateway []",
      "failed to get issue: GET https://api.github.com/repos/fieldstone/tickets/issues/404: 503 Service Unavailable []",
    ]) {
      github.replace("issue_read", () => {
        throw new McpToolError("issue_read", answer);
      });

      await expect(
        reconcileTickets(github.connection, FAKE_REPOSITORY),
      ).rejects.toThrow(answer);
      expect(await listTickets()).toHaveLength(3);
    }
  });
});

describe("copyFreshness", () => {
  test("gives the copy's size, each path's median lag and the last reconciliation", async () => {
    const github = seeded();
    await pullTickets(github.connection, FAKE_REPOSITORY);
    await query(
      `insert into ticket_log (source, key, path, kind, lag_seconds)
       values ($1, '1', 'webhook', 'change', 2), ($1, '2', 'webhook', 'change', 4),
         ($1, '3', 'webhook', 'change', 30), ($1, '1', 'pull', 'change', 80),
         ($1, '2', 'webhook', 'gone', null),
         ($1, '3', 'pull', 'change', 9000),
         ($1, '2', 'pull', 'change', null)`,
      [SOURCE],
    );
    // A change older than a day counts no more.
    await query(
      `update ticket_log set logged_at = now() - interval '2 days'
       where lag_seconds = 9000`,
    );
    github.remove(3);
    await reconcileTickets(github.connection, FAKE_REPOSITORY);

    expect(await copyFreshness(SOURCE)).toEqual({
      issues: 2,
      requests: 0,
      lags: {
        webhook: { median: 4, changes: 3 },
        pull: { median: 80, changes: 1 },
      },
      dropped: { webhook: 1, reconcile: 1 },
      reconciliation: {
        reconciledAt: expect.any(String),
        listed: 2,
        missed: 0,
        gone: 1,
        complete: true,
      },
    });
  });

  test("comes with the tickets' view, in one statement, when asked", async () => {
    const github = seeded();
    await pullTickets(github.connection, FAKE_REPOSITORY);

    const view = await ticketsView({ sources: [SOURCE], freshness: SOURCE });

    expect(view.freshness).toEqual(await copyFreshness(SOURCE));
    expect(view.freshness?.issues).toBe(view.total);
    expect((await ticketsView({ sources: [SOURCE] })).freshness).toBeNull();
  });

  test("gives no lag and no reconciliation before any", async () => {
    expect(await copyFreshness(SOURCE)).toEqual({
      issues: 0,
      requests: 0,
      lags: {},
      dropped: {},
      reconciliation: null,
    });
  });
});
