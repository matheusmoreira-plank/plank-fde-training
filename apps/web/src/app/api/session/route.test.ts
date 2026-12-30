import { expect, test } from "vitest";
import { bearer } from "@/lib/fixtures/auth";
import { GET } from "./route";
import { sessionResponse } from "./types";

test("GET names the signed-in caller, and no one without a key", async () => {
  const signedIn = await GET(
    new Request("http://localhost/api/session", {
      headers: await bearer("viewer"),
    }),
  );
  const anonymous = await GET(new Request("http://localhost/api/session"));

  expect(sessionResponse.parse(await signedIn.json()).user).toEqual({
    name: "A test viewer",
    role: "viewer",
  });
  expect(sessionResponse.parse(await anonymous.json())).toEqual({ user: null });
});
