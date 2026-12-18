import { refresh } from "next/cache";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { setStatus } from "@/app/requests/[id]/actions";
import { track } from "@/lib/analytics";
import { query } from "@/lib/db";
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

beforeEach(async () => {
  await query("delete from requests");
  vi.mocked(refresh).mockReset();
  vi.mocked(track).mockClear();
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
