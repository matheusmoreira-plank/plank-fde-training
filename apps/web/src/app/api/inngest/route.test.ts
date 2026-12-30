import { NextRequest } from "next/server";
import { expect, test } from "vitest";
import { GET } from "./route";

// GET is how the engine learns what the app serves. With no signing key, as
// in the tests, the client is in dev mode, so the route answers without a
// signature. It serves 6: the approval workflow and its failure handler,
// which the engine runs as a function of its own, the reminders, the watch
// over the traces, the tickets' sync and their nightly reconciliation.
test("GET describes the app and the functions it serves", async () => {
  const response = await GET(new NextRequest("http://localhost/api/inngest"), {
    params: Promise.resolve({}),
  });

  expect(response.status).toBe(200);
  const body = await response.json();
  expect(body).toMatchObject({ mode: "dev", function_count: 10 });
});
