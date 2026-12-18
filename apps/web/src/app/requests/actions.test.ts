import { beforeEach, describe, expect, test, vi } from "vitest";
import { submitRequest } from "@/app/requests/actions";
import type { RequestFormState } from "@/components/organisms/request-form";
import { track } from "@/lib/analytics";
import { query } from "@/lib/db";
import { listRequests } from "@/lib/requests";

const initial: RequestFormState = {
  errors: {},
  values: { title: "", details: "", team: "", priority: "normal" },
};

function form(fields: Record<string, string>) {
  const data = new FormData();
  for (const [name, value] of Object.entries(fields)) data.set(name, value);
  return data;
}

// track() posts to PostHog after a real response, which a test doesn't have.
vi.mock("@/lib/analytics", () => ({ track: vi.fn() }));

beforeEach(async () => {
  await query("delete from requests");
  vi.mocked(track).mockClear();
});

describe("submitRequest", () => {
  test("files a valid request and redirects to the list", async () => {
    const submit = submitRequest(
      initial,
      form({
        title: "Desk chair",
        details: "",
        team: "operations",
        priority: "low",
      }),
    );

    // redirect() throws a NEXT_REDIRECT error that Next.js turns into a 303.
    await expect(submit).rejects.toMatchObject({
      digest: expect.stringContaining(";/requests;"),
    });
    const [request] = await listRequests();
    expect(request.title).toBe("Desk chair");
    expect(track).toHaveBeenCalledExactlyOnceWith("request_submitted", {
      requestId: request.id,
      team: "operations",
      priority: "low",
    });
  });

  test("returns field errors and the typed values for invalid input", async () => {
    const state = await submitRequest(
      initial,
      form({
        title: "  ",
        details: "Some context",
        team: "",
        priority: "normal",
      }),
    );

    expect(state.errors.title).toEqual(["Enter a title."]);
    expect(state.errors.team).toEqual(["Pick a team."]);
    expect(state.values).toEqual({
      title: "  ",
      details: "Some context",
      team: "",
      priority: "normal",
    });
    expect(await listRequests()).toEqual([]);
    // The field names only, never the typed values.
    expect(track).toHaveBeenCalledExactlyOnceWith("request_submit_failed", {
      fields: "team,title",
      priority: "normal",
    });
  });

  test("sends the team and priority with a failure when they passed", async () => {
    await submitRequest(
      initial,
      form({ title: "   ", details: "", team: "it", priority: "high" }),
    );

    expect(track).toHaveBeenCalledExactlyOnceWith("request_submit_failed", {
      fields: "title",
      team: "it",
      priority: "high",
    });
  });
});
