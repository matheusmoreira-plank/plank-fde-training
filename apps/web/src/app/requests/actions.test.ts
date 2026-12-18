import { beforeEach, describe, expect, test } from "vitest";
import { submitRequest } from "@/app/requests/actions";
import type { RequestFormState } from "@/components/organisms/request-form";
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

beforeEach(async () => {
  await query("delete from requests");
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
    expect((await listRequests()).map((request) => request.title)).toEqual([
      "Desk chair",
    ]);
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
  });
});
