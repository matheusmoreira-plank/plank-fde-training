import { beforeEach, describe, expect, test, vi } from "vitest";
import { query } from "@/lib/db";
import {
  countByStatus,
  filterRequests,
  requestFilters,
  TEAMS,
  workRequest,
} from "@/lib/request-model";
import {
  createRequest,
  getRequest,
  listRequests,
  requestSummary,
  updateRequestStatus,
} from "@/lib/requests";

beforeEach(async () => {
  await query("delete from requests");
});

describe("createRequest", () => {
  test("trims the title and details", async () => {
    const result = await createRequest({
      title: "  Laptop for the new hire  ",
      details: "\n Starts Monday. \n",
      team: "it",
      priority: "high",
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.request.title).toBe("Laptop for the new hire");
    expect(result.request.details).toBe("Starts Monday.");
  });

  test("defaults the priority to normal and the details to empty", async () => {
    const result = await createRequest({ title: "Refund", team: "finance" });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.request.priority).toBe("normal");
    expect(result.request.details).toBe("");
  });

  test("gives the request an id, the status open and a creation time", async () => {
    const result = await createRequest({ title: "Refund", team: "finance" });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(workRequest.parse(result.request)).toEqual(result.request);
    expect(result.request.status).toBe("open");
  });

  test.each([
    ["an empty title", { title: "   ", team: "support" }, "title"],
    ["a missing title", { team: "support" }, "title"],
    [
      "a title over 120 characters",
      { title: "x".repeat(121), team: "support" },
      "title",
    ],
    [
      "details over 2000 characters",
      { title: "Refund", details: "x".repeat(2001), team: "support" },
      "details",
    ],
    ["an unknown team", { title: "Refund", team: "no-such-team" }, "team"],
    [
      "an unknown priority",
      { title: "Refund", team: "support", priority: "asap" },
      "priority",
    ],
  ])(
    "rejects %s with a field error and stores nothing",
    async (_, input, field) => {
      const result = await createRequest(input);

      expect(result.ok).toBe(false);
      if (result.ok) return;
      expect(result.errors).toHaveProperty(field);
      expect(await listRequests()).toEqual([]);
    },
  );
});

describe("listRequests", () => {
  test("returns every request, newest first", async () => {
    await createRequest({ title: "First", team: "operations" });
    await createRequest({ title: "Second", team: "people" });

    const titles = (await listRequests()).map((request) => request.title);

    expect(titles).toEqual(["Second", "First"]);
  });

  test("parses every row, so a row the schema rejects fails loudly", async () => {
    await query(
      "insert into requests (title, team, priority) values ('', 'it', 'low')",
    );

    await expect(listRequests()).rejects.toThrow("title");
  });

  test("keeps the filing order for requests filed in the same millisecond", async () => {
    const titles = Array.from({ length: 20 }, (_, i) => `Request ${i}`);
    for (const title of titles) await createRequest({ title, team: "it" });

    expect((await listRequests()).map((request) => request.title)).toEqual(
      titles.toReversed(),
    );
  });

  test("shares one database across module instances", async () => {
    await createRequest({ title: "Shared", team: "operations" });

    // Each Next.js route bundles its own copy of the module.
    vi.resetModules();
    const fresh = await import("@/lib/requests");

    expect((await fresh.listRequests()).map((r) => r.title)).toEqual([
      "Shared",
    ]);
  });
});

describe("countByStatus", () => {
  test("counts each status, with 0 for statuses no request has", () => {
    expect(
      countByStatus([
        { status: "open" },
        { status: "done" },
        { status: "open" },
      ]),
    ).toEqual({ open: 2, in_progress: 0, done: 1 });
  });

  test("returns every status at 0 for an empty list", () => {
    expect(countByStatus([])).toEqual({ open: 0, in_progress: 0, done: 0 });
  });
});

describe("getRequest", () => {
  test("returns the request with that id", async () => {
    const created = await createRequest({ title: "Refund", team: "finance" });
    await createRequest({ title: "Other", team: "support" });

    expect(created.ok).toBe(true);
    if (!created.ok) return;
    expect(await getRequest(created.request.id)).toEqual(created.request);
  });

  test("returns undefined for an id no request has", async () => {
    await createRequest({ title: "Refund", team: "finance" });

    expect(
      await getRequest("6c1f2e4a-1b2c-4d3e-8f90-123456789abc"),
    ).toBeUndefined();
  });

  test("returns undefined for an id that isn't a UUID", async () => {
    await createRequest({ title: "Refund", team: "finance" });

    expect(await getRequest("not-a-uuid")).toBeUndefined();
  });
});

describe("updateRequestStatus", () => {
  async function filed() {
    const result = await createRequest({ title: "Refund", team: "finance" });
    if (!result.ok) throw new Error("The request was not filed.");
    return result.request;
  }

  test("changes the status and returns the updated request", async () => {
    const { id } = await filed();

    const updated = await updateRequestStatus(id, "in_progress");

    expect(updated).toMatchObject({ id, status: "in_progress" });
    expect((await listRequests())[0].status).toBe("in_progress");
  });

  test.each([
    ["an id no request has", () => crypto.randomUUID(), "done"],
    ["an id that isn't a UUID", () => "not-a-uuid", "done"],
    ["an unknown status", (id: string) => id, "archived"],
  ])("rejects %s and changes nothing", async (_, pickId, status) => {
    const request = await filed();

    expect(await updateRequestStatus(pickId(request.id), status)).toBe(
      undefined,
    );
    expect(await listRequests()).toEqual([request]);
  });
});

describe("requestFilters", () => {
  test("reads a team and a status", () => {
    expect(requestFilters.parse({ team: "it", status: "done" })).toEqual({
      team: "it",
      status: "done",
    });
  });

  test("ignores unknown values instead of failing", () => {
    expect(
      requestFilters.parse({ team: "no-such-team", status: "archived" }),
    ).toEqual({ team: undefined, status: undefined });
  });

  test("ignores a repeated value", () => {
    expect(requestFilters.parse({ team: ["it", "finance"] }).team).toBe(
      undefined,
    );
  });

  test("leaves missing filters unset", () => {
    expect(requestFilters.parse({})).toEqual({});
  });
});

describe("filterRequests", () => {
  const list = [
    { title: "A", team: "it", status: "open" },
    { title: "B", team: "it", status: "done" },
    { title: "C", team: "finance", status: "open" },
  ] as const;
  const titles = (filters: Parameters<typeof filterRequests>[1]) =>
    filterRequests([...list], filters).map((request) => request.title);

  test("keeps every request when no filter is set", () => {
    expect(titles({})).toEqual(["A", "B", "C"]);
  });

  test("keeps the requests that match one filter", () => {
    expect(titles({ team: "it" })).toEqual(["A", "B"]);
    expect(titles({ status: "open" })).toEqual(["A", "C"]);
  });

  test("keeps the requests that match both filters", () => {
    expect(titles({ team: "it", status: "open" })).toEqual(["A"]);
    expect(titles({ team: "finance", status: "done" })).toEqual([]);
  });
});

describe("requestSummary", () => {
  test("counts every status, team and priority, with 0 for none", async () => {
    await createRequest({ title: "Laptop", team: "it", priority: "high" });
    await createRequest({ title: "VPN", team: "it", priority: "urgent" });
    const refund = await createRequest({ title: "Refund", team: "finance" });
    if (!refund.ok) throw new Error("refund not filed");
    await updateRequestStatus(refund.request.id, "done");

    const summary = await requestSummary();

    expect(summary.total).toBe(3);
    expect(summary.byStatus).toEqual({ open: 2, in_progress: 0, done: 1 });
    // Every configured team, at 0 when no request has it.
    expect(summary.byTeam).toEqual({
      ...Object.fromEntries(TEAMS.map((team) => [team, 0])),
      finance: 1,
      it: 2,
    });
    expect(summary.byPriority).toEqual({
      low: 0,
      normal: 1,
      high: 1,
      urgent: 1,
    });
  });

  test("holds the 10 latest requests, newest first", async () => {
    for (let n = 1; n <= 12; n += 1) {
      await createRequest({ title: `Request ${n}`, team: "support" });
    }

    const { total, latest } = await requestSummary();

    expect(total).toBe(12);
    expect(latest.map((request) => request.title)).toEqual(
      Array.from({ length: 10 }, (_, i) => `Request ${12 - i}`),
    );
    expect(() =>
      latest.map((request) => workRequest.parse(request)),
    ).not.toThrow();
  });

  test("is all zeros with no requests", async () => {
    const summary = await requestSummary();

    expect(summary.total).toBe(0);
    expect(summary.latest).toEqual([]);
    expect(Object.values(summary.byTeam).every((n) => n === 0)).toBe(true);
  });
});
