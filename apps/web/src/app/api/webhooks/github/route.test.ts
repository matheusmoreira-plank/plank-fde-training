import { beforeEach, describe, expect, test, vi } from "vitest";
import { query } from "@/lib/db";
import { FAKE_REPOSITORY } from "@/lib/fixtures/fake-github";
import { githubEnabled } from "@/lib/github";
import { signatureOf } from "@/lib/github-webhook";
import { listTickets, sourceOf } from "@/lib/tickets";
import { POST } from "./route";
import { deliveryResponse, errorResponse } from "./types";

// Hoisted, as the config's mock reads it.
const { SECRET } = vi.hoisted(() => ({ SECRET: "the-webhook-secret" }));

// The webhook's secret and the repository whose copy it keeps.
vi.mock("@/lib/config", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/config")>();
  return { config: { ...actual.config, githubWebhookSecret: SECRET } };
});
vi.mock("@/lib/github", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/github")>()),
  githubEnabled: vi.fn(() => true),
  githubRepository: vi.fn(() => FAKE_REPOSITORY),
}));

beforeEach(async () => {
  await query("delete from tickets");
  await query("delete from ticket_tombstones");
  await query("delete from ticket_log");
  await query("delete from ticket_tombstones");
});

// An issue as a webhook delivers it: labels and assignees as objects, a
// lower-case state, and its page.
function issue(fields: Record<string, unknown> = {}) {
  return {
    number: 164,
    title: "Label printer jams",
    body: "Every label jams at station 2.",
    state: "open",
    labels: [{ name: "facilities", color: "ededed" }],
    assignees: [{ login: "rita", id: 7 }],
    user: { login: "ana", id: 3 },
    html_url: "https://github.com/fieldstone/tickets/issues/164",
    created_at: "2026-12-28T09:00:00Z",
    updated_at: "2026-12-29T10:00:00Z",
    ...fields,
  };
}

// A delivery as GitHub sends it, signed with the secret unless told not to.
function delivery(
  payload: unknown,
  options: { event?: string; signature?: string | null } = {},
) {
  const body = typeof payload === "string" ? payload : JSON.stringify(payload);
  const headers: Record<string, string> = {
    "content-type": "application/json",
    "x-github-event": options.event ?? "issues",
  };
  const signature =
    options.signature === undefined
      ? signatureOf(body, SECRET)
      : options.signature;
  if (signature !== null) headers["x-hub-signature-256"] = signature;
  return POST(
    new Request("http://localhost/api/webhooks/github", {
      method: "POST",
      headers,
      body,
    }),
  );
}

const event = (action: string, fields: Record<string, unknown> = {}) => ({
  action,
  issue: issue(fields),
  repository: { full_name: "Fieldstone/Tickets" },
  sender: { login: "ana" },
});

describe("POST /api/webhooks/github", () => {
  test("replaces the issue's row from a signed delivery, and logs its lag", async () => {
    const response = await delivery(event("edited"));

    expect(response.status).toBe(200);
    expect(deliveryResponse.parse(await response.json())).toEqual({
      ticket: "#164",
      changed: true,
    });
    expect(await listTickets()).toEqual([
      expect.objectContaining({
        id: `${sourceOf(FAKE_REPOSITORY)}#164`,
        title: "Label printer jams",
        labels: ["facilities"],
        assignee: "rita",
        state: "open",
      }),
    ]);
    const [logged] = await query(`select path, kind from ticket_log`);
    expect(logged).toEqual({ path: "webhook", kind: "change" });
  });

  test("reads labels and assignees as names too, as the server lists them", async () => {
    const response = await delivery(
      event("labeled", {
        labels: ["facilities", "urgent"],
        assignees: ["rita"],
        state: "OPEN",
      }),
    );

    expect(response.status).toBe(200);
    expect((await listTickets())[0]).toMatchObject({
      labels: ["facilities", "urgent"],
      assignee: "rita",
      state: "open",
    });
  });

  test("changes nothing on a replay, nor on an older delivery after a newer", async () => {
    await delivery(event("edited", { updated_at: "2026-12-29T11:00:00Z" }));

    const replay = await delivery(
      event("edited", { updated_at: "2026-12-29T11:00:00Z" }),
    );
    const older = await delivery(
      event("edited", {
        title: "An older title",
        updated_at: "2026-12-29T10:00:00Z",
      }),
    );

    expect(await replay.json()).toEqual({ ticket: "#164", changed: false });
    expect(await older.json()).toEqual({ ticket: "#164", changed: false });
    expect((await listTickets())[0]?.title).toBe("Label printer jams");
    expect(await query(`select id from ticket_log`)).toHaveLength(1);
  });

  test("leaves a delivery of the row's own second to the pull", async () => {
    const at = "2026-12-29T11:00:00Z";
    await delivery(event("edited", { title: "B", updated_at: at }));

    // An edit of the same second, delivered after, though it may be older.
    const same = await delivery(
      event("edited", { title: "A", updated_at: at }),
    );

    expect(await same.json()).toEqual({ ticket: "#164", changed: false });
    expect((await listTickets())[0]?.title).toBe("B");
    expect(await query(`select id from ticket_log`)).toHaveLength(1);
  });

  test("leaves a row with no record yet, of the same second, to the pull", async () => {
    // As Day 27 stored #164, with no record, at the second of its last edit.
    await query(
      `insert into tickets (id, source, key, number, title, state, link,
         raw, updated_at)
       values ($1, $2, '164', 164, 'Label printer fixed', 'closed', 'l',
         '{}', '2026-12-29T10:00:00Z')`,
      [`${sourceOf(FAKE_REPOSITORY)}#164`, sourceOf(FAKE_REPOSITORY)],
    );

    // An earlier edit of that second, delivered late.
    const late = await delivery(event("edited"));

    expect(await late.json()).toEqual({ ticket: "#164", changed: false });
    const [row] = await query(`select title, raw from tickets`);
    expect(row).toEqual({ title: "Label printer fixed", raw: {} });
  });

  test("drops a deleted issue's row", async () => {
    await delivery(event("opened"));

    const response = await delivery(event("deleted"));

    expect(await response.json()).toEqual({ ticket: "#164", deleted: true });
    expect(await listTickets()).toEqual([]);
  });

  test("keeps a transfer's body when it arrives before the issue does", async () => {
    const response = await delivery(
      event("transferred", { body: "Filed by WorkBot (REQ-88)." }),
    );

    expect(await response.json()).toEqual({ ticket: "#164", deleted: false });
    expect(
      await query(`select source, key, body from ticket_tombstones`),
    ).toEqual([
      {
        source: sourceOf(FAKE_REPOSITORY),
        key: "164",
        body: "Filed by WorkBot (REQ-88).",
      },
    ]);
  });

  test("keeps the copy's body in the tombstone when the deletion comes again", async () => {
    await delivery(event("opened", { body: "Filed by WorkBot (REQ-88)." }));
    await delivery(event("deleted", { body: "Filed by WorkBot (REQ-88)." }));

    // Redelivered with the body edited before the deletion.
    await delivery(event("deleted", { body: "Edited." }));

    expect(await query(`select body from ticket_tombstones`)).toEqual([
      { body: "Filed by WorkBot (REQ-88)." },
    ]);
  });

  test("refuses a delivery whose signature doesn't match, or has none", async () => {
    for (const signature of [
      signatureOf("another body", SECRET),
      signatureOf(JSON.stringify(event("edited")), "another-secret"),
      "sha256=not-hex",
      null,
    ]) {
      const response = await delivery(event("edited"), { signature });

      expect(response.status).toBe(401);
      expect(errorResponse.parse(await response.json()).error).toBe(
        "The signature doesn't match the body.",
      );
    }
    expect(await listTickets()).toEqual([]);
  });

  test("changes nothing while the ticketing system is off", async () => {
    vi.mocked(githubEnabled).mockReturnValueOnce(false);

    const response = await delivery(event("edited"));

    expect(response.status).toBe(204);
    expect(await listTickets()).toEqual([]);
  });

  test("answers 204 to another event or another repository", async () => {
    const ping = await delivery({ zen: "Keep it simple." }, { event: "ping" });
    const elsewhere = await delivery({
      ...event("edited"),
      repository: { full_name: "fieldstone/archive" },
    });

    expect(ping.status).toBe(204);
    expect(elsewhere.status).toBe(204);
    expect(await elsewhere.text()).toBe("");
    expect(await listTickets()).toEqual([]);
  });

  test("answers 400 to a body that isn't JSON or holds no issue", async () => {
    const notJson = await delivery("{not json");
    const noIssue = await delivery({
      ...event("edited"),
      issue: { title: "No number" },
    });
    const noRepository = await delivery({ action: "edited", issue: issue() });
    // A number past what the copy stores.
    const tooLarge = await delivery({
      ...event("edited"),
      issue: { ...issue(), number: 2_147_483_648 },
    });

    expect(notJson.status).toBe(400);
    expect(errorResponse.parse(await notJson.json()).error).toBe(
      "The body isn't JSON.",
    );
    expect(noIssue.status).toBe(400);
    expect(errorResponse.parse(await noIssue.json()).errors).toHaveProperty(
      "number",
    );
    expect(noRepository.status).toBe(400);
    expect(tooLarge.status).toBe(400);
    expect(errorResponse.parse(await tooLarge.json()).errors).toHaveProperty(
      "number",
    );
    expect(await listTickets()).toEqual([]);
  });
});
