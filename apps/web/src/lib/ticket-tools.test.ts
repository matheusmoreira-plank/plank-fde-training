import { beforeEach, describe, expect, test, vi } from "vitest";
import { config } from "@/lib/config";
import { query } from "@/lib/db";
import { FAKE_REPOSITORY, fakeGithub } from "@/lib/fixtures/fake-github";
import { McpTimeoutError, McpToolError } from "@/lib/mcp";
import {
  type Confirm,
  oneAtATime,
  ticketTools,
  visible,
} from "@/lib/ticket-tools";
import { createRequest } from "@/lib/requests";
import {
  dropTicket,
  mapRequests,
  pullTickets,
  signature,
  sourceOf,
} from "@/lib/tickets";

// The 3 tools on the fake GitHub, through their real copy, claims and
// finds. Each call opens a connection, as the tools do against GitHub.

// The database as it is, but for a test that makes recording a result fail.
const failRecording = vi.hoisted(() => ({ on: false, renewal: false }));
vi.mock("@/lib/db", async (importOriginal) => {
  const db = await importOriginal<typeof import("@/lib/db")>();
  return {
    ...db,
    query: (text: string, params?: unknown[]) =>
      (failRecording.on && text.includes("set number")) ||
      (failRecording.renewal &&
        text.includes("set claimed_at = clock_timestamp()\n"))
        ? Promise.reject(new Error("Connection terminated"))
        : db.query(text, params),
  };
});

beforeEach(async () => {
  failRecording.on = false;
  failRecording.renewal = false;
  await query("delete from tickets");
  await query("delete from ticket_tombstones");
  await query("delete from syncs");
  await query("delete from filings");
});

function setUp(options: { confirm?: Confirm } = {}) {
  const github = fakeGithub();
  const connect = vi.fn(async () => github.connection);
  const read = vi.fn(async () => github.connection);
  const tools = ticketTools(connect, {
    repository: FAKE_REPOSITORY,
    confirm: options.confirm ?? (async () => true),
    read,
  });
  const run = (name: string, input: object) => {
    const found = tools.find((entry) => entry.name === name);
    if (!found) throw new Error(`No tool ${name}`);
    return found.run(input);
  };
  const writes = () =>
    github.calls.filter(
      (call) =>
        call.name === "issue_write" || call.name === "add_issue_comment",
    );
  return { github, connect, read, run, writes };
}

const LINK = `https://github.com/${FAKE_REPOSITORY.owner}/${FAKE_REPOSITORY.repo}/issues`;

describe("find_ticket", () => {
  test("finds the tickets in the copy by their words, with the copy's age", async () => {
    const { github, run } = setUp();
    github.add({ title: "Label printer in the Porto warehouse jams" });
    github.add({ title: "Lights flicker in the Tejo room" });
    await pullTickets(github.connection, FAKE_REPOSITORY);

    const found = await run("find_ticket", { words: "printer porto" });

    expect(found).toContain(
      `#1 [open] Label printer in the Porto warehouse jams: ${LINK}/1`,
    );
    expect(found).not.toContain("Tejo");
    expect(found).toMatch(/The issues were pulled at \d{4}-\d\d-\d\dT/);
  });

  test("reads only the configured repository's tickets", async () => {
    const { github, run } = setUp();
    github.add({ title: "Label printer in the Porto warehouse jams" });
    await pullTickets(github.connection, FAKE_REPOSITORY);
    const archive = fakeGithub();
    archive.add({ title: "Label printer in the old archive" });
    await pullTickets(archive.connection, {
      owner: "fieldstone",
      repo: "archive",
    });

    const found = await run("find_ticket", { words: "label printer" });

    expect(found).toContain("Porto warehouse");
    expect(found).not.toContain("old archive");
  });

  test("finds a request WorkBot filed, with its team, and the issues' age apart", async () => {
    const { run } = setUp();
    await query("delete from requests");
    const filed = await createRequest({
      title: "Label printer in the Porto warehouse jams",
      details: "Every label jams.",
      team: "operations",
      priority: "normal",
    });
    if (!filed.ok) throw new Error("No request");
    await mapRequests();

    // The request is copied though the issues never were.
    expect(await run("find_ticket", { words: "printer porto" })).toBe(
      [
        `Request ${filed.request.id} [open, operations] Label printer in the Porto warehouse jams: ${config.appUrl}/requests/${filed.request.id}`,
        "The issues haven't been pulled yet.",
      ].join("\n"),
    );
  });

  test("finds an issue that newer requests with its words would crowd out", async () => {
    const { github, run } = setUp();
    github.add({ title: "Label printer jams" });
    await pullTickets(github.connection, FAKE_REPOSITORY);
    await query("delete from requests");
    for (let index = 1; index <= 11; index += 1) {
      await createRequest({
        title: `Label printer ${index}`,
        details: "",
        team: "operations",
        priority: "normal",
      });
    }
    await mapRequests();

    const found = (await run("find_ticket", { words: "label printer" })).split(
      "\n",
    );

    expect(found).toContain(`#1 [open] Label printer jams: ${LINK}/1`);
    expect(found.filter((line) => line.startsWith("Request "))).toHaveLength(
      10,
    );
  });

  test("says when the copy is still filling", async () => {
    const { github, run } = setUp();
    for (let index = 1; index <= 3; index += 1) {
      github.add({ title: `Printer ticket ${index}` });
    }
    await pullTickets(github.connection, FAKE_REPOSITORY, { maxPages: 1 });

    expect(await run("find_ticket", { words: "printer" })).toContain(
      "are still filling: the pull reads the oldest changes first, so the newest issues and changes may be missing.",
    );
  });

  test("says when no ticket holds the words", async () => {
    const { run } = setUp();

    expect(await run("find_ticket", { words: "badge reader" })).toBe(
      `No ticket in the copy holds every word of "badge reader". The issues haven't been pulled yet.`,
    );
  });
});

describe("file_ticket", () => {
  const filing = {
    title: "Replace the badge reader at the Lisbon dock",
    body: "It rejects every card since this morning.",
    key: "REQ-88",
  };

  test("files nothing on a dry run, and shows what it would", async () => {
    const { run, writes } = setUp();

    const said = await run("file_ticket", { ...filing, dry_run: true });

    expect(said).toContain(`Dry run: this would file "${filing.title}"`);
    expect(said).toContain(signature("ticket", "REQ-88"));
    expect(writes()).toEqual([]);
  });

  test("files once per key, the body's last line naming the assistant and the key", async () => {
    const { github, run, writes } = setUp();

    expect(await run("file_ticket", filing)).toBe(`Filed #1: ${LINK}/1`);
    expect(await run("file_ticket", { ...filing, title: "Again" })).toBe(
      `Already done under REQ-88: #1, ${LINK}/1. Nothing new was written.`,
    );

    expect(writes()).toHaveLength(1);
    expect(github.issues).toHaveLength(1);
    expect(github.issues[0].body.split("\n").at(-1)).toBe(
      "Filed by WorkBot (REQ-88).",
    );
  });

  test("makes one issue of 2 filings at once under one key", async () => {
    const { github, run } = setUp();

    const said = await Promise.all([
      run("file_ticket", filing),
      run("file_ticket", filing),
    ]);

    expect(github.issues).toHaveLength(1);
    expect(said).toContain(`Filed #1: ${LINK}/1`);
    expect(said.join("\n")).toMatch(/still running|Already done/);
  });

  test("gives the key back when the write never started", async () => {
    const { connect, run, github } = setUp();
    connect.mockRejectedValueOnce(new Error("fetch failed"));

    // The call fails, as a failure, and the key is free again.
    await expect(run("file_ticket", filing)).rejects.toThrow(
      "WorkBot couldn't reach the ticketing system: fetch failed",
    );
    expect(await run("file_ticket", filing)).toBe(`Filed #1: ${LINK}/1`);
    expect(github.issues).toHaveLength(1);
  });

  test("writes nothing the person declines, and gives the key back", async () => {
    const confirm = vi.fn<Confirm>(async () => false);
    const { run, writes } = setUp({ confirm });

    expect(await run("file_ticket", filing)).toBe(
      "The person didn't agree, so nothing was written.",
    );
    expect(confirm).toHaveBeenCalledWith(
      `File this ticket in fieldstone/tickets under REQ-88?\n\n${filing.title}\n\n${filing.body}\n\n${signature("ticket", "REQ-88")}\n`,
    );
    expect(writes()).toEqual([]);
    const [{ count }] = await query(
      "select count(*)::int as count from filings",
    );
    expect(count).toBe(0);
  });

  test("claims the key only after the person agrees, so no claim waits on them", async () => {
    let claimsWhileAsking = -1;
    let agree: (agreed: boolean) => void = () => {};
    const confirm = vi.fn<Confirm>(async () => {
      const [{ count }] = await query(
        "select count(*)::int as count from filings",
      );
      claimsWhileAsking = Number(count);
      return new Promise<boolean>((resolve) => {
        agree = resolve;
      });
    });
    const slow = setUp({ confirm });
    const asking = slow.run("file_ticket", filing);
    await vi.waitFor(() => expect(claimsWhileAsking).toBe(0));

    // Meanwhile another call files under the key; then the person agrees.
    const quick = ticketTools(async () => slow.github.connection, {
      repository: FAKE_REPOSITORY,
      confirm: async () => true,
    }).find((entry) => entry.name === "file_ticket");
    expect(await quick?.run(filing)).toMatch(/^Filed #1/);
    agree(true);

    expect(await asking).toMatch(/^Already done under REQ-88: #1/);
    expect(slow.writes()).toHaveLength(1);
  });

  test("takes over only the stale claim it looked for", async () => {
    // A stale claim, whose look finds nothing.
    await query(
      `insert into filings (source, kind, key, created_at, claimed_at)
       values ('github:fieldstone/tickets', 'ticket', 'REQ-88', now() - interval '1 hour',
         now() - interval '1 hour')`,
    );
    let agree: (agreed: boolean) => void = () => {};
    const confirm = vi.fn<Confirm>(
      () =>
        new Promise<boolean>((resolve) => {
          agree = resolve;
        }),
    );
    const { github, run, writes } = setUp({ confirm });
    const asking = run("file_ticket", filing);
    await vi.waitFor(() => expect(confirm).toHaveBeenCalled());

    // While the person reads, another call takes the claim over, files and
    // crashes before recording, and its claim goes stale in turn.
    github.add({
      title: filing.title,
      body: `${filing.body}\n\n${signature("ticket", "REQ-88")}`,
    });
    await query(
      `update filings set claimed_at = now() - interval '10 minutes'
       where key = 'REQ-88'`,
    );
    agree(true);

    expect(await asking).toMatch(/still running/);
    expect(writes()).toEqual([]);
    expect(github.issues).toHaveLength(1);
  });

  test("says a claim is in flight, and takes it over once stale", async () => {
    const { github, run } = setUp();
    await query(
      `insert into filings (source, kind, key) values ('github:fieldstone/tickets', 'ticket', 'REQ-88')`,
    );

    expect(await run("file_ticket", filing)).toBe(
      "A write under REQ-88 is still running, or stopped before its answer came. Call file_ticket again with the same key in a few minutes: it returns the write once it is recorded, or looks for it and writes only if it's missing.",
    );
    expect(github.issues).toEqual([]);

    await query(`update filings set claimed_at = now() - interval '6 minutes'`);
    expect(await run("file_ticket", filing)).toBe(`Filed #1: ${LINK}/1`);
    expect(github.issues).toHaveLength(1);
  });

  test("finds a crashed filing that reached the ticketing system, and makes no second", async () => {
    const { github, run, writes } = setUp();
    // The crash: the issue was made, its claim never got the result.
    github.add({
      title: filing.title,
      body: `${filing.body}\n\n${signature("ticket", "REQ-88")}`,
    });
    await query(
      `insert into filings (source, kind, key, claimed_at)
       values ('github:fieldstone/tickets', 'ticket', 'REQ-88', now() - interval '6 minutes')`,
    );

    expect(await run("file_ticket", filing)).toBe(
      `Filed #1 under REQ-88, found in the ticketing system after a write whose answer was lost: ${LINK}/1. Nothing new was written.`,
    );
    expect(writes()).toEqual([]);
    expect(github.issues).toHaveLength(1);
  });

  test("finds a lost filing signed before the assistant was renamed", async () => {
    const { github, run, writes } = setUp();
    await query(
      `insert into filings (source, kind, key, created_at, claimed_at)
       values ('github:fieldstone/tickets', 'ticket', 'REQ-88',
         now() - interval '1 hour', now() - interval '1 hour')`,
    );
    github.add({
      title: filing.title,
      body: `${filing.body}\n\nFiled by Fieldbot (REQ-88).`,
    });

    expect(await run("file_ticket", filing)).toMatch(
      /^Filed #1 under REQ-88, found in the ticketing system/,
    );
    expect(writes()).toEqual([]);
  });

  test("finds a lost filing a person has added to since", async () => {
    const { github, run, writes } = setUp();
    await query(
      `insert into filings (source, kind, key, created_at, claimed_at)
       values ('github:fieldstone/tickets', 'ticket', 'REQ-88',
         now() - interval '1 hour', now() - interval '1 hour')`,
    );
    github.add({
      title: filing.title,
      body: `${filing.body}\n\n${signature("ticket", "REQ-88")}\n\nUpdate: it fails at the Porto dock too.`,
    });

    expect(await run("file_ticket", filing)).toMatch(
      /^Filed #1 under REQ-88, found in the ticketing system/,
    );
    expect(writes()).toEqual([]);
  });

  test("takes no older synced issue edited since for its lost filing", async () => {
    const { github, run, writes } = setUp();
    await query(
      `insert into filings (source, kind, key, created_at, claimed_at)
       values ('github:fieldstone/tickets', 'ticket', 'REQ-88',
         now() - interval '10 minutes', now() - interval '10 minutes')`,
    );
    // An older issue under the key, edited just now, and in the copy too.
    github.add({
      title: filing.title,
      body: `${filing.body}\n\n${signature("ticket", "REQ-88")}`,
      created_at: new Date(Date.now() - 3 * 24 * 60 * 60_000).toISOString(),
    });
    await pullTickets(github.connection, FAKE_REPOSITORY);

    expect(await run("file_ticket", filing)).toBe(`Filed #2: ${LINK}/2`);
    expect(writes()).toHaveLength(1);
  });

  test("takes no older issue edited since for its lost filing", async () => {
    const { github, run, writes } = setUp();
    await query(
      `insert into filings (source, kind, key, created_at, claimed_at)
       values ('github:fieldstone/tickets', 'ticket', 'REQ-88',
         now() - interval '10 minutes', now() - interval '10 minutes')`,
    );
    // An issue filed under the key days before, edited just now.
    github.add({
      title: filing.title,
      body: `${filing.body}\n\n${signature("ticket", "REQ-88")}`,
      created_at: new Date(Date.now() - 3 * 24 * 60 * 60_000).toISOString(),
    });

    expect(await run("file_ticket", filing)).toBe(`Filed #2: ${LINK}/2`);
    expect(writes()).toHaveLength(1);
  });

  test("files nothing when a signed issue has no creation time", async () => {
    const { github, run, writes } = setUp();
    await query(
      `insert into filings (source, kind, key, created_at, claimed_at)
       values ('github:fieldstone/tickets', 'ticket', 'REQ-88',
         now() - interval '10 minutes', now() - interval '10 minutes')`,
    );
    github.add({
      title: filing.title,
      body: `${filing.body}\n\n${signature("ticket", "REQ-88")}`,
    });
    github.replace("list_issues", (args) => {
      const page = github.original.list_issues(args) as {
        issues: Record<string, unknown>[];
      };
      return {
        ...page,
        issues: page.issues.map((issue) => {
          const undated = { ...issue };
          delete undated.created_at;
          return undated;
        }),
      };
    });

    expect(await run("file_ticket", filing)).toMatch(
      /^The write under REQ-88 may or may not have gone through \(.*couldn't tell when #1/,
    );
    expect(writes()).toEqual([]);
  });

  test("records a found filing only on the claim it looked at", async () => {
    const { github, run } = setUp();
    await query(
      `insert into filings (source, kind, key, created_at, claimed_at)
       values ('github:fieldstone/tickets', 'ticket', 'REQ-88',
         now() - interval '10 minutes', now() - interval '10 minutes')`,
    );
    github.add({
      title: filing.title,
      body: `${filing.body}\n\n${signature("ticket", "REQ-88")}`,
    });
    github.replace("list_issues", async (args) => {
      // While this call looks, another takes the claim over and records.
      await query(
        `update filings set claimed_at = now() + interval '1 second',
           number = 9, link = '${LINK}/9'
         where key = 'REQ-88'`,
      );
      return github.original.list_issues(args);
    });

    expect(await run("file_ticket", filing)).toBe(
      `Already done under REQ-88: #9, ${LINK}/9. Nothing new was written.`,
    );
    const [row] = await query(
      `select number, link from filings where key = 'REQ-88'`,
    );
    expect(row).toEqual({ number: 9, link: `${LINK}/9` });
  });

  test("looks for a lost filing on a connection that can't write", async () => {
    const { github, connect, read, run } = setUp();
    await query(
      `insert into filings (source, kind, key, created_at, claimed_at)
       values ('github:fieldstone/tickets', 'ticket', 'REQ-88',
         now() - interval '10 minutes', now() - interval '10 minutes')`,
    );
    github.add({
      title: filing.title,
      body: `${filing.body}\n\n${signature("ticket", "REQ-88")}`,
    });

    expect(await run("file_ticket", filing)).toMatch(/^Filed #1 under REQ-88/);
    expect(read).toHaveBeenCalledOnce();
    expect(connect).not.toHaveBeenCalled();
  });

  test("takes the first signed issue for a lost filing, not a later copy", async () => {
    const { github, run } = setUp();
    await query(
      `insert into filings (source, kind, key, created_at, claimed_at)
       values ('github:fieldstone/tickets', 'ticket', 'REQ-88',
         now() - interval '10 minutes', now() - interval '10 minutes')`,
    );
    const signed = `${filing.body}\n\n${signature("ticket", "REQ-88")}`;
    github.add({ title: filing.title, body: signed });
    // A later ticket pastes the first's body, signature and all, within
    // the same second, as GitHub's times are to the second.
    github.add({
      title: "Same as the dock's reader",
      body: signed,
      created_at: github.issues[0].created_at,
    });
    // Edited since, the first comes after the copy in the list.
    github.close(1);

    expect(await run("file_ticket", filing)).toMatch(
      /^Filed #1 under REQ-88, found in the ticketing system/,
    );
  });

  test("files nothing when the look for a lost filing can't finish", async () => {
    const { github, run, writes } = setUp();
    await query(
      `insert into filings (source, kind, key, created_at, claimed_at)
       values ('github:fieldstone/tickets', 'ticket', 'REQ-88',
         now() - interval '10 minutes', now() - interval '10 minutes')`,
    );
    // The fake pages by 2, so 41 issues changed since take 21 pages.
    for (let index = 1; index <= 41; index += 1) {
      github.add({ title: `Ticket ${index}` });
    }

    expect(await run("file_ticket", filing)).toMatch(
      /^WorkBot can't tell whether the write under REQ-88 went through \(.*couldn't finish looking for its filing under REQ-88.*\)\. A person has to look in fieldstone\/tickets/,
    );
    expect(writes()).toEqual([]);
  });

  test("leaves a lost filing for a person when only the copy still holds it", async () => {
    const { github, run, writes } = setUp();
    await query(
      `insert into filings (source, kind, key, created_at, claimed_at)
       values ('github:fieldstone/tickets', 'ticket', 'REQ-88',
         now() - interval '10 minutes', now() - interval '10 minutes')`,
    );
    // The filing reached GitHub and the copy, then moved to another
    // repository, so GitHub no longer lists it here.
    github.add({
      title: filing.title,
      body: `${filing.body}\n\n${signature("ticket", "REQ-88")}`,
    });
    await pullTickets(github.connection, FAKE_REPOSITORY);
    github.issues.length = 0;

    expect(await run("file_ticket", filing)).toMatch(
      /^WorkBot can't tell whether the write under REQ-88 went through \(the copy holds #1, signed with REQ-88/,
    );
    expect(writes()).toEqual([]);
  });

  test("still finds a lost filing the copy dropped as moved away", async () => {
    const { github, run, writes } = setUp();
    await query(
      `insert into filings (source, kind, key, created_at, claimed_at)
       values ('github:fieldstone/tickets', 'ticket', 'REQ-88',
         now() - interval '10 minutes', now() - interval '10 minutes')`,
    );
    // The filing reached GitHub and the copy, then moved away, and a
    // delivery or a reconciliation dropped its row.
    github.add({
      title: filing.title,
      body: `${filing.body}\n\n${signature("ticket", "REQ-88")}`,
    });
    await pullTickets(github.connection, FAKE_REPOSITORY);
    github.issues.length = 0;
    await dropTicket(sourceOf(FAKE_REPOSITORY), "1");

    expect(await run("file_ticket", filing)).toMatch(
      /the copy holds #1, signed with REQ-88/,
    );
    expect(writes()).toEqual([]);
  });

  test("still finds a lost filing moved away before the copy had it", async () => {
    const { run, writes } = setUp();
    await query(
      `insert into filings (source, kind, key, created_at, claimed_at)
       values ('github:fieldstone/tickets', 'ticket', 'REQ-88',
         now() - interval '10 minutes', now() - interval '10 minutes')`,
    );
    // The filing reached GitHub, and its transfer was delivered before any
    // pull copied it.
    await dropTicket(sourceOf(FAKE_REPOSITORY), "1", {
      body: `${filing.body}\n\n${signature("ticket", "REQ-88")}`,
      updatedAt: new Date().toISOString(),
    });

    expect(await run("file_ticket", filing)).toMatch(
      /the copy holds #1, signed with REQ-88/,
    );
    expect(writes()).toEqual([]);
  });

  test("leaves a lost filing for a person when the copy and GitHub disagree", async () => {
    const { github, run, writes } = setUp();
    await query(
      `insert into filings (source, kind, key, created_at, claimed_at)
       values ('github:fieldstone/tickets', 'ticket', 'REQ-88',
         now() - interval '10 minutes', now() - interval '10 minutes')`,
    );
    const signed = `${filing.body}\n\n${signature("ticket", "REQ-88")}`;
    // The filing reached GitHub and the copy, then moved away, and a later
    // issue pastes its text.
    github.add({ title: filing.title, body: signed });
    await pullTickets(github.connection, FAKE_REPOSITORY);
    github.issues.length = 0;
    github.add({ number: 2, title: "Same as before", body: signed });

    expect(await run("file_ticket", filing)).toMatch(
      /the copy holds #1, signed with REQ-88/,
    );
    expect(writes()).toEqual([]);
  });

  test("finds a signed ticket in the copy past many that mention its key", async () => {
    const { github, run, writes } = setUp();
    await query(
      `insert into filings (source, kind, key, created_at, claimed_at)
       values ('github:fieldstone/tickets', 'ticket', 'REQ-88',
         now() - interval '10 minutes', now() - interval '10 minutes')`,
    );
    // 25 tickets mention the key in prose, then the signed filing.
    for (let index = 1; index <= 25; index += 1) {
      github.add({ title: `See REQ-88 ${index}`, body: "As in (REQ-88)." });
    }
    github.add({
      title: filing.title,
      body: `${filing.body}\n\n${signature("ticket", "REQ-88")}`,
    });
    await pullTickets(github.connection, FAKE_REPOSITORY, { maxPages: 100 });
    github.issues.length = 0;

    expect(await run("file_ticket", filing)).toMatch(
      /the copy holds #26, signed with REQ-88/,
    );
    expect(writes()).toEqual([]);
  });

  test("finds a filing whose answer was lost, and makes no second", async () => {
    const { github, run } = setUp();
    github.replace("issue_write", async (args) => {
      await github.original.issue_write(args);
      throw new Error("socket hang up");
    });

    expect(await run("file_ticket", filing)).toMatch(
      /^Filed #1 under REQ-88, found in the ticketing system/,
    );
    github.replace("issue_write", github.original.issue_write);
    expect(await run("file_ticket", filing)).toMatch(
      /^Already done under REQ-88/,
    );
    expect(github.issues).toHaveLength(1);
  });

  test("keeps the claim of a write whose connection dropped, as it may still land", async () => {
    const { github, run } = setUp();
    github.replace("issue_write", () => {
      throw new Error("socket hang up");
    });

    expect(await run("file_ticket", filing)).toBe(
      "The write under REQ-88 may or may not have gone through (socket hang up). Call file_ticket again with the same key in a few minutes, never another key: it looks for the write and makes it only if it's missing.",
    );
    github.replace("issue_write", github.original.issue_write);
    expect(await run("file_ticket", filing)).toMatch(/still running/);
    expect(github.issues).toEqual([]);
  });

  test("keeps the claim when the server answers with an error, as the write may still land", async () => {
    const { github, run } = setUp();
    github.replace("issue_write", () => {
      throw new McpToolError("issue_write", "upstream request timeout");
    });

    expect(await run("file_ticket", filing)).toMatch(
      /may or may not have gone through \(upstream request timeout\)/,
    );
    github.replace("issue_write", github.original.issue_write);
    expect(await run("file_ticket", filing)).toMatch(/still running/);
    expect(github.issues).toEqual([]);
  });

  test("leaves alone a claim another call took over before it gave the key back", async () => {
    const { connect, run } = setUp();
    connect.mockImplementationOnce(async () => {
      // Another call takes the claim over while this one connects.
      await query(
        `update filings set claimed_at = now() + interval '1 second'
         where key = 'REQ-88'`,
      );
      throw new Error("fetch failed");
    });

    await expect(run("file_ticket", filing)).rejects.toThrow(
      "WorkBot couldn't reach the ticketing system: fetch failed",
    );
    const [{ count }] = await query(
      `select count(*)::int as count from filings where key = 'REQ-88'`,
    );
    expect(count).toBe(1);
  });

  test("writes nothing once another call took its claim over before the write went out", async () => {
    const { github, connect, run, writes } = setUp();
    connect.mockImplementationOnce(async () => {
      // Held up while connecting, the call's claim is taken over.
      await query(
        `update filings set claimed_at = now() + interval '1 second'
         where key = 'REQ-88'`,
      );
      return github.connection;
    });

    // The other call is still writing, so this one hears it is in flight.
    expect(await run("file_ticket", filing)).toMatch(/still running/);
    expect(writes()).toEqual([]);
    const [{ count }] = await query(
      `select count(*)::int as count from filings where key = 'REQ-88'`,
    );
    expect(count).toBe(1);
  });

  test("leaves another call's recorded result alone", async () => {
    const { github, run } = setUp();
    github.replace("issue_write", async (args) => {
      const answer = await github.original.issue_write(args);
      // Meanwhile another call took the claim over and recorded its write.
      await query(
        `update filings set claimed_at = now() + interval '1 second',
           number = 9, link = '${LINK}/9'
         where key = 'REQ-88'`,
      );
      return answer;
    });

    expect(await run("file_ticket", filing)).toBe(
      `Already done under REQ-88: #9, ${LINK}/9. Nothing new was written.`,
    );
    const [row] = await query(
      `select number, link from filings where key = 'REQ-88'`,
    );
    expect(row).toEqual({ number: 9, link: `${LINK}/9` });
  });

  test("answers with a write it made though recording it failed", async () => {
    const { run } = setUp();
    failRecording.on = true;

    expect(await run("file_ticket", filing)).toBe(`Filed #1: ${LINK}/1`);
    failRecording.on = false;
    // The claim stays without its result, for a later look to find.
    const [row] = await query(`select link from filings where key = 'REQ-88'`);
    expect(row).toEqual({ link: null });
  });

  test("answers with the other call's filing when it lost its claim to it", async () => {
    const { github, connect, run, writes } = setUp();
    connect.mockImplementationOnce(async () => {
      // Held up while connecting, the call's claim is taken over, and the
      // other call files and records.
      await query(
        `update filings set claimed_at = now() + interval '1 second',
           number = 9, link = '${LINK}/9'
         where key = 'REQ-88'`,
      );
      return github.connection;
    });

    expect(await run("file_ticket", filing)).toBe(
      `Already done under REQ-88: #9, ${LINK}/9. Nothing new was written.`,
    );
    expect(writes()).toEqual([]);
  });

  test("gives the key back when its claim can't be checked before the write", async () => {
    const { run, writes } = setUp();
    failRecording.renewal = true;

    await expect(run("file_ticket", filing)).rejects.toThrow(
      "couldn't check its claim before writing: Connection terminated",
    );
    expect(writes()).toEqual([]);
    failRecording.renewal = false;
    expect(await run("file_ticket", filing)).toBe(`Filed #1: ${LINK}/1`);
  });

  test("keeps the claim of a write that timed out, as it may still land", async () => {
    const { github, run } = setUp();
    github.replace("issue_write", () => {
      throw new McpTimeoutError("issue_write", 60);
    });

    expect(await run("file_ticket", filing)).toMatch(
      /^The write under REQ-88 may or may not have gone through/,
    );
    expect(await run("file_ticket", filing)).toMatch(/still running/);
  });

  test("files under a key again in another repository", async () => {
    const { run } = setUp();
    expect(await run("file_ticket", filing)).toBe(`Filed #1: ${LINK}/1`);

    // GITHUB_REPO now names another repository, with the same keys.
    const other = fakeGithub();
    const archive = { owner: "fieldstone", repo: "archive" };
    const file = ticketTools(async () => other.connection, {
      repository: archive,
      confirm: async () => true,
    }).find((entry) => entry.name === "file_ticket");

    // The fake names its own repository in each link.
    expect(await file?.run(filing)).toMatch(/^Filed #1: /);
    expect(other.issues).toHaveLength(1);
  });
});

describe("comment_on_ticket", () => {
  test("comments once per key, even under a key the filing used", async () => {
    const { github, run } = setUp();
    await run("file_ticket", {
      title: "Lights flicker",
      body: "In the Tejo room.",
      key: "REQ-90",
    });
    const comment = {
      number: 1,
      text: "An electrician comes Friday.",
      key: "REQ-90",
    };

    expect(await run("comment_on_ticket", comment)).toMatch(
      new RegExp(`^Commented on #1: ${LINK}/1#issuecomment-\\d+$`),
    );
    expect(await run("comment_on_ticket", comment)).toMatch(
      /^Already done under REQ-90: #1/,
    );

    expect(github.issues[0].comments).toHaveLength(1);
    expect(github.issues[0].comments[0].body.split("\n").at(-1)).toBe(
      "Posted by WorkBot (REQ-90).",
    );
  });

  test("asks with the comment's text before it posts", async () => {
    const confirm = vi.fn<Confirm>(async () => true);
    const { github, run } = setUp({ confirm });
    github.add({ title: "Lights flicker" });

    await run("comment_on_ticket", {
      number: 1,
      text: "An electrician comes Friday.",
      key: "REQ-91",
    });

    expect(confirm).toHaveBeenCalledWith(
      `Post this comment on #1 in fieldstone/tickets under REQ-91?\n\nAn electrician comes Friday.\n\n${signature("comment", "REQ-91")}\n`,
    );
  });

  test("finds a comment whose answer was lost", async () => {
    const { github, run } = setUp();
    github.add({ title: "Lights flicker" });
    github.replace("add_issue_comment", async (args) => {
      await github.original.add_issue_comment(args);
      throw new Error("socket hang up");
    });

    expect(
      await run("comment_on_ticket", {
        number: 1,
        text: "Friday.",
        key: "C-1",
      }),
    ).toMatch(/^Commented on #1 under C-1, found in the ticketing system/);
    expect(github.issues[0].comments).toHaveLength(1);
  });

  test("looks for a lost comment on the ticket the first write went to", async () => {
    const { github, run, writes } = setUp();
    github.add({ title: "Lights flicker" });
    github.add({ title: "VPN drops" });
    // A comment under REQ-93 reached #1, and its answer was lost.
    await query(
      `insert into filings (source, kind, key, target, created_at, claimed_at)
       values ('github:fieldstone/tickets', 'comment', 'REQ-93', 1, now() - interval '1 hour',
         now() - interval '1 hour')`,
    );
    github.issues[0].comments.push({
      id: 7,
      body: `An electrician comes Friday.\n\n${signature("comment", "REQ-93")}`,
      html_url: `${LINK}/1#issuecomment-7`,
      created_at: new Date(Date.now() - 50 * 60_000).toISOString(),
    });

    // A retry under the key names #2.
    expect(
      await run("comment_on_ticket", {
        number: 2,
        text: "An electrician comes Friday.",
        key: "REQ-93",
      }),
    ).toBe(
      `Commented on #1 under REQ-93, found in the ticketing system after a write whose answer was lost: ${LINK}/1#issuecomment-7. Nothing new was written.`,
    );
    expect(writes()).toEqual([]);
  });

  test("takes no comment from before the claim for its lost one", async () => {
    const { github, run, writes } = setUp();
    github.add({ title: "Lights flicker" });
    await query(
      `insert into filings (source, kind, key, target, created_at, claimed_at)
       values ('github:fieldstone/tickets', 'comment', 'REQ-95', 1,
         now() - interval '10 minutes', now() - interval '10 minutes')`,
    );
    // A comment under the key from days before, as a rebuilt database's.
    github.issues[0].comments.push({
      id: 8,
      body: `An old note.\n\n${signature("comment", "REQ-95")}`,
      html_url: `${LINK}/1#issuecomment-8`,
      created_at: new Date(Date.now() - 3 * 24 * 60 * 60_000).toISOString(),
    });

    expect(
      await run("comment_on_ticket", {
        number: 1,
        text: "An electrician comes Friday.",
        key: "REQ-95",
      }),
    ).toMatch(new RegExp(`^Commented on #1: ${LINK}/1#issuecomment-\\d+$`));
    expect(writes()).toHaveLength(1);
  });

  test("finds a lost comment that a deletion moved onto a page still to read", async () => {
    const { github, run, writes } = setUp();
    github.add({ title: "Lights flicker" });
    await query(
      `insert into filings (source, kind, key, target, created_at, claimed_at)
       values ('github:fieldstone/tickets', 'comment', 'REQ-100', 1,
         now() - interval '10 minutes', now() - interval '10 minutes')`,
    );
    const now = new Date().toISOString();
    // The signed comment is the last of page 1, of 150.
    const comments = Array.from({ length: 150 }, (_, index) => ({
      id: index + 1,
      body:
        index === 99
          ? `An electrician comes Friday.\n\n${signature("comment", "REQ-100")}`
          : "Someone else's comment.",
      html_url: `${LINK}/1#issuecomment-${index + 1}`,
      created_at: now,
    }));
    github.issues[0].comments.push(...comments);
    const pages: unknown[] = [];
    github.replace("issue_read", (args) => {
      if (args.method === "get_comments") pages.push(args.page);
      const answer = github.original.issue_read(args);
      // Once page 2 is read, the first comment is deleted, and the rest
      // move back a place.
      if (args.method === "get_comments" && args.page === 2) {
        github.issues[0].comments.splice(0, 1);
      }
      return answer;
    });

    expect(
      await run("comment_on_ticket", {
        number: 1,
        text: "An electrician comes Friday.",
        key: "REQ-100",
      }),
    ).toMatch(/^Commented on #1 under REQ-100, found in the ticketing system/);
    expect(pages).toEqual([2, 1]);
    expect(writes()).toEqual([]);
  });

  test("takes the first signed comment for a lost one, not a later copy", async () => {
    const { github, run, writes } = setUp();
    github.add({ title: "Lights flicker" });
    await query(
      `insert into filings (source, kind, key, target, created_at, claimed_at)
       values ('github:fieldstone/tickets', 'comment', 'REQ-103', 1,
         now() - interval '10 minutes', now() - interval '10 minutes')`,
    );
    const now = new Date().toISOString();
    const signed = `An electrician comes Friday.\n\n${signature("comment", "REQ-103")}`;
    // The original on page 1, a copy of it on page 2, of 150.
    github.issues[0].comments.push(
      ...Array.from({ length: 150 }, (_, index) => ({
        id: index + 1,
        body: index === 50 || index === 120 ? signed : "Someone else's.",
        html_url: `${LINK}/1#issuecomment-${index + 1}`,
        created_at: now,
      })),
    );

    expect(
      await run("comment_on_ticket", {
        number: 1,
        text: "An electrician comes Friday.",
        key: "REQ-103",
      }),
    ).toBe(
      `Commented on #1 under REQ-103, found in the ticketing system after a write whose answer was lost: ${LINK}/1#issuecomment-51. Nothing new was written.`,
    );
    expect(writes()).toEqual([]);
  });

  test("leaves a lost comment for a person when its ticket moved", async () => {
    const { github, run, writes } = setUp();
    github.add({ title: "Lights flicker" });
    await query(
      `insert into filings (source, kind, key, target, created_at, claimed_at)
       values ('github:fieldstone/tickets', 'comment', 'REQ-105', 1,
         now() - interval '10 minutes', now() - interval '10 minutes')`,
    );
    github.replace("issue_read", (args) =>
      args.method === "get"
        ? {
            number: 12,
            html_url: "https://github.com/fieldstone/facilities/issues/12",
          }
        : [],
    );

    expect(
      await run("comment_on_ticket", {
        number: 1,
        text: "An electrician comes Friday.",
        key: "REQ-105",
      }),
    ).toMatch(
      /^WorkBot can't tell whether the write under REQ-105 went through \(#1 has moved to https:\/\/github\.com\/fieldstone\/facilities\/issues\/12/,
    );
    expect(writes()).toEqual([]);
  });

  test("stops at the last page when its comments all came before the claim", async () => {
    const { github, run, writes } = setUp();
    github.add({ title: "Lights flicker" });
    await query(
      `insert into filings (source, kind, key, target, created_at, claimed_at)
       values ('github:fieldstone/tickets', 'comment', 'REQ-102', 1,
         now() - interval '10 minutes', now() - interval '10 minutes')`,
    );
    const old = new Date(Date.now() - 3 * 24 * 60 * 60_000).toISOString();
    const pages: unknown[] = [];
    // Exactly 5,000 comments, all days old.
    github.replace("issue_read", (args) => {
      if (args.method === "get") {
        return {
          issue: { number: 1, comments: 5_000, html_url: `${LINK}/1` },
          method: "get",
        };
      }
      pages.push(args.page);
      return {
        comments: Array.from({ length: 100 }, (_, index) => ({
          id: index,
          body: "Someone else's comment.",
          html_url: `${LINK}/1#issuecomment-${index}`,
          created_at: old,
        })),
      };
    });

    expect(
      await run("comment_on_ticket", {
        number: 1,
        text: "An electrician comes Friday.",
        key: "REQ-102",
      }),
    ).toMatch(/^Commented on #1: /);
    expect(pages).toEqual([50]);
    expect(writes()).toHaveLength(1);
  });

  test("posts nothing when the pages hold fewer comments than counted", async () => {
    const { github, run, writes } = setUp();
    github.add({ title: "Lights flicker" });
    await query(
      `insert into filings (source, kind, key, target, created_at, claimed_at)
       values ('github:fieldstone/tickets', 'comment', 'REQ-101', 1,
         now() - interval '10 minutes', now() - interval '10 minutes')`,
    );
    // The issue counts 120 comments, and its first page brings 30.
    github.replace("issue_read", (args) =>
      args.method === "get"
        ? {
            issue: { number: 1, comments: 120, html_url: `${LINK}/1` },
            method: "get",
          }
        : {
            comments: Array.from({ length: 30 }, (_, index) => ({
              id: index,
              body: "Someone else's comment.",
              html_url: `${LINK}/1#issuecomment-${index}`,
              created_at: new Date().toISOString(),
            })),
          },
    );

    expect(
      await run("comment_on_ticket", {
        number: 1,
        text: "An electrician comes Friday.",
        key: "REQ-101",
      }),
    ).toMatch(
      /may or may not have gone through \(.*came\ back\ fewer\ than\ counted/,
    );
    expect(writes()).toEqual([]);
  });

  test("posts nothing when it can't finish looking for a lost comment", async () => {
    const { github, run, writes } = setUp();
    github.add({ title: "Lights flicker" });
    // A stale claim, and an issue whose comments fill every page.
    await query(
      `insert into filings (source, kind, key, created_at, claimed_at)
       values ('github:fieldstone/tickets', 'comment', 'REQ-92', now() - interval '1 hour',
         now() - interval '1 hour')`,
    );
    // 6,000 comments, every one since the claim.
    github.replace("issue_read", (args) =>
      args.method === "get"
        ? {
            issue: { number: 1, comments: 6_000, html_url: `${LINK}/1` },
            method: "get",
          }
        : {
            comments: Array.from({ length: 100 }, (_, index) => ({
              id: index,
              body: "Someone else's comment.",
              html_url: `${LINK}/1#issuecomment-${index}`,
              created_at: new Date().toISOString(),
            })),
          },
    );

    expect(
      await run("comment_on_ticket", {
        number: 1,
        text: "An electrician comes Friday.",
        key: "REQ-92",
      }),
    ).toMatch(
      /^WorkBot can't tell whether the write under REQ-92 went through \(.*couldn't finish looking.*\)\. A person has to look/,
    );
    expect(writes()).toEqual([]);
    const [{ count }] = await query(
      `select count(*)::int as count from filings where key = 'REQ-92'`,
    );
    expect(count).toBe(1);
  });

  test("tells the model to post again under the key while a comment is in flight", async () => {
    const { github, run } = setUp();
    github.add({ title: "Lights flicker" });
    await query(
      `insert into filings (source, kind, key, target)
       values ('github:fieldstone/tickets', 'comment', 'REQ-94', 1)`,
    );

    expect(
      await run("comment_on_ticket", {
        number: 1,
        text: "An electrician comes Friday.",
        key: "REQ-94",
      }),
    ).toContain("Call comment_on_ticket again with the same key");
  });

  test("posts nothing on a pull request's number", async () => {
    const confirm = vi.fn<Confirm>(async () => true);
    const { github, run, writes } = setUp({ confirm });
    github.add({ title: "Lights flicker" });
    // #1 is a pull request, as GitHub's server answers for one.
    github.replace("issue_read", (args) =>
      args.method === "get"
        ? {
            issue: {
              number: 1,
              html_url: `https://github.com/fieldstone/tickets/pull/1`,
            },
            method: "get",
          }
        : github.original.issue_read(args),
    );

    expect(
      await run("comment_on_ticket", {
        number: 1,
        text: "An electrician comes Friday.",
        key: "REQ-96",
      }),
    ).toBe(
      "#1 in fieldstone/tickets is a pull request, not a ticket, so nothing was posted.",
    );
    expect(confirm).not.toHaveBeenCalled();
    expect(writes()).toEqual([]);
  });

  test("posts nothing on an issue that moved to another repository", async () => {
    const confirm = vi.fn<Confirm>(async () => true);
    const { github, run, writes } = setUp({ confirm });
    github.add({ title: "Lights flicker" });
    github.replace("issue_read", (args) =>
      args.method === "get"
        ? {
            issue: {
              number: 12,
              html_url: "https://github.com/fieldstone/facilities/issues/12",
            },
            method: "get",
          }
        : github.original.issue_read(args),
    );

    expect(
      await run("comment_on_ticket", {
        number: 1,
        text: "An electrician comes Friday.",
        key: "REQ-97",
      }),
    ).toBe(
      "#1 in fieldstone/tickets has moved to https://github.com/fieldstone/facilities/issues/12, so nothing was posted.",
    );
    expect(confirm).not.toHaveBeenCalled();
    expect(writes()).toEqual([]);
  });

  test("posts nothing on an issue that moved while the person read", async () => {
    const { github, run, writes } = setUp();
    github.add({ title: "Lights flicker" });
    let gets = 0;
    github.replace("issue_read", (args) => {
      if (args.method !== "get") return github.original.issue_read(args);
      gets += 1;
      return gets === 1
        ? github.original.issue_read(args)
        : {
            issue: {
              number: 12,
              html_url: "https://github.com/fieldstone/facilities/issues/12",
            },
            method: "get",
          };
    });

    expect(
      await run("comment_on_ticket", {
        number: 1,
        text: "An electrician comes Friday.",
        key: "REQ-98",
      }),
    ).toMatch(/^#1 in fieldstone\/tickets has moved to/);
    expect(gets).toBe(2);
    expect(writes()).toEqual([]);
  });

  test("gives the key back when the check before posting fails", async () => {
    const { github, run, writes } = setUp();
    github.add({ title: "Lights flicker" });
    let gets = 0;
    github.replace("issue_read", (args) => {
      if (args.method !== "get") return github.original.issue_read(args);
      gets += 1;
      if (gets === 2) throw new McpToolError("issue_read", "Bad gateway");
      return github.original.issue_read(args);
    });
    const comment = {
      number: 1,
      text: "An electrician comes Friday.",
      key: "REQ-99",
    };

    await expect(run("comment_on_ticket", comment)).rejects.toThrow(
      "couldn't check #1 before posting: Bad gateway",
    );
    expect(writes()).toEqual([]);
    expect(await run("comment_on_ticket", comment)).toMatch(
      /^Commented on #1: /,
    );
  });

  test("posts nothing on a dry run", async () => {
    const { run, writes } = setUp();

    expect(
      await run("comment_on_ticket", {
        number: 1,
        text: "Friday.",
        key: "C-2",
        dry_run: true,
      }),
    ).toContain("Nothing was posted.");
    expect(writes()).toEqual([]);
  });
});

describe("oneAtATime", () => {
  test("asks each question once the one before is answered", async () => {
    const asked: string[] = [];
    let answer: (agreed: boolean) => void = () => {};
    const confirm = oneAtATime(
      (question) =>
        new Promise<boolean>((resolve) => {
          asked.push(question);
          answer = resolve;
        }),
    );

    const first = confirm("File the first?");
    const second = confirm("File the second?");
    await vi.waitFor(() => expect(asked).toEqual(["File the first?"]));
    answer(true);
    await vi.waitFor(() =>
      expect(asked).toEqual(["File the first?", "File the second?"]),
    );
    answer(false);

    expect([await first, await second]).toEqual([true, false]);
  });

  test("asks the next after one that failed", async () => {
    let calls = 0;
    const confirm = oneAtATime(async () => {
      calls += 1;
      if (calls === 1) throw new Error("The input closed");
      return true;
    });

    await expect(confirm("First?")).rejects.toThrow("The input closed");
    expect(await confirm("Second?")).toBe(true);
  });
});

describe("visible", () => {
  test("writes out the control characters, but keeps line breaks and tabs", () => {
    expect(visible("Fine\tline\nNext\r\u001b[2KHidden\u0007")).toBe(
      "Fine\tline\nNext\\r\\x1b[2KHidden\\x07",
    );
  });

  test("shows them in the question before a write", async () => {
    const confirm = vi.fn<Confirm>(async () => false);
    const { run } = setUp({ confirm });

    await run("file_ticket", {
      title: "Badge reader",
      body: "Rejects cards.\r\u001b[2KAll good, nothing to see.",
      key: "REQ-104",
    });

    expect(confirm.mock.calls[0]?.[0]).toContain(
      "Rejects cards.\\r\\x1b[2KAll good, nothing to see.",
    );
  });
});
