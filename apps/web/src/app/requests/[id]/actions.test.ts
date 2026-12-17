import { refresh } from "next/cache";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { setStatus } from "@/app/requests/[id]/actions";
import type { WorkRequest } from "@/lib/request-model";
import { createRequest, listRequests } from "@/lib/requests";

// refresh() only works inside a Server Action that Next.js runs. The store
// still needs the real io().
vi.mock("next/cache", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/cache")>()),
  refresh: vi.fn(),
}));

const store = globalThis as typeof globalThis & {
  __workbotRequests?: WorkRequest[];
};

async function filed() {
  const result = await createRequest({ title: "Refund", team: "finance" });
  if (!result.ok) throw new Error("The request was not filed.");
  return result.request;
}

beforeEach(() => {
  store.__workbotRequests = [];
  vi.mocked(refresh).mockReset();
});

describe("setStatus", () => {
  test("updates the status, then refreshes the page", async () => {
    const { id } = await filed();
    let statusAtRefresh: string | undefined;
    vi.mocked(refresh).mockImplementation(() => {
      statusAtRefresh = store.__workbotRequests?.[0]?.status;
    });

    await setStatus(id, "done");

    expect(refresh).toHaveBeenCalledOnce();
    expect(statusAtRefresh).toBe("done");
  });

  test.each([
    ["an unknown id", () => crypto.randomUUID(), "done"],
    ["an unknown status", (id: string) => id, "archived"],
  ])("doesn't refresh or change anything for %s", async (_, pickId, status) => {
    const request = await filed();

    await setStatus(pickId(request.id), status);

    expect(refresh).not.toHaveBeenCalled();
    expect((await listRequests())[0].status).toBe("open");
  });
});
