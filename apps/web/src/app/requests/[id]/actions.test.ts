import { refresh } from "next/cache";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { investigateRequest, setStatus } from "@/app/requests/[id]/actions";
import { track } from "@/lib/analytics";
import { query } from "@/lib/db";
import { investigate } from "@/lib/investigate";
import { latestReport } from "@/lib/reports";
import { createRequest, getRequest, listRequests } from "@/lib/requests";

// refresh() only works inside a Server Action that Next.js runs. The
// queries still need the real io().
vi.mock("next/cache", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/cache")>()),
  refresh: vi.fn(),
}));

async function filed() {
  const result = await createRequest({ title: "Refund", team: "finance" });
  if (!result.ok) throw new Error("The request was not filed.");
  return result.request;
}

// track() posts to PostHog after a real response, which a test doesn't have.
vi.mock("@/lib/analytics", () => ({ track: vi.fn() }));

// The analyst's own tests script its models; here it stands in whole, on
// models named by size.
vi.mock("@/lib/chat", () => ({
  chatModel: vi.fn((options: { size?: string } = {}) =>
    options.size === "small" ? "small-model" : "large-model",
  ),
}));
vi.mock("@/lib/investigate", () => ({ investigate: vi.fn() }));

const source = "policies/customer-refunds#Refund approval limits";

beforeEach(async () => {
  await query("delete from requests");
  vi.mocked(refresh).mockReset();
  vi.mocked(track).mockClear();
  vi.mocked(investigate).mockReset();
  vi.mocked(investigate).mockResolvedValue({
    report: `Yes: up to $500, any support agent. [${source}]`,
    findings: [{ text: "Any support agent can approve up to $500.", source }],
    log: [],
    cost: { analyst: 0.01, knowledge: 0.002, web: 0 },
    total: 0.012,
    stopped: "answered",
  });
});

describe("setStatus", () => {
  test("updates the status, then refreshes the page", async () => {
    const { id } = await filed();
    // The read starts when refresh() runs, so it sees what was saved by then.
    let atRefresh: ReturnType<typeof getRequest> | undefined;
    vi.mocked(refresh).mockImplementation(() => {
      atRefresh = getRequest(id);
    });

    await setStatus(id, "done");

    expect(refresh).toHaveBeenCalledOnce();
    expect((await atRefresh)?.status).toBe("done");
    expect(track).toHaveBeenCalledExactlyOnceWith("request_status_changed", {
      requestId: id,
      team: "finance",
      status: "done",
    });
  });

  test.each([
    ["an unknown id", () => crypto.randomUUID(), "done"],
    ["an unknown status", (id: string) => id, "archived"],
  ])("doesn't refresh or change anything for %s", async (_, pickId, status) => {
    const request = await filed();

    await setStatus(pickId(request.id), status);

    expect(refresh).not.toHaveBeenCalled();
    expect(track).not.toHaveBeenCalled();
    expect((await listRequests())[0].status).toBe("open");
  });
});

describe("investigateRequest", () => {
  test("runs the analyst on the request, saves its report, then refreshes the page", async () => {
    const created = await createRequest({
      title: "Refund of $250",
      details: "Can I approve it alone?",
      team: "support",
    });
    if (!created.ok) throw new Error("The request was not filed.");
    const { id } = created.request;
    let atRefresh: ReturnType<typeof latestReport> | undefined;
    vi.mocked(refresh).mockImplementation(() => {
      atRefresh = latestReport(id);
    });

    await investigateRequest(id);

    // The customer sections only, and time left under the page's 300
    // seconds to save the report.
    expect(investigate).toHaveBeenCalledExactlyOnceWith(
      "Refund of $250\n\nCan I approve it alone?",
      { analyst: "large-model", specialist: "small-model" },
      { sections: ["faq", "policies"], limits: { analyst: { seconds: 270 } } },
    );
    expect(refresh).toHaveBeenCalledOnce();
    expect(await atRefresh).toMatchObject({
      requestId: id,
      report: `Yes: up to $500, any support agent. [${source}]`,
      findings: [{ text: "Any support agent can approve up to $500.", source }],
      dollars: 0.012,
    });
    expect(track).toHaveBeenCalledExactlyOnceWith("request_investigated", {
      requestId: id,
      team: "support",
      findings: 1,
      dollars: 0.012,
    });
  });

  test("asks the title alone for a request with no details", async () => {
    const { id } = await filed();

    await investigateRequest(id);

    expect(vi.mocked(investigate).mock.calls[0][0]).toBe("Refund");
  });

  test("doesn't run for an id no request has", async () => {
    await investigateRequest(crypto.randomUUID());

    expect(investigate).not.toHaveBeenCalled();
    expect(refresh).not.toHaveBeenCalled();
    expect(track).not.toHaveBeenCalled();
  });
});
