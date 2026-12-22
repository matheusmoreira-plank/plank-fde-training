import { beforeEach, describe, expect, test } from "vitest";
import { query } from "@/lib/db";
import { latestReport, saveReport } from "@/lib/reports";
import { createRequest } from "@/lib/requests";

async function filed() {
  const result = await createRequest({ title: "Refund", team: "support" });
  if (!result.ok) throw new Error("The request was not filed.");
  return result.request;
}

const source = "policies/customer-refunds#Refund approval limits";

beforeEach(async () => {
  await query("delete from requests");
});

describe("reports", () => {
  test("returns the latest report on a request, with its findings parsed", async () => {
    const request = await filed();
    const other = await filed();
    await saveReport({
      requestId: request.id,
      report: "The first report.",
      findings: [],
      dollars: 0.004,
    });
    const saved = await saveReport({
      requestId: request.id,
      report: `Yes, up to $500. [${source}]`,
      findings: [{ text: "Any support agent can approve up to $500.", source }],
      dollars: 0.0123,
    });
    await saveReport({
      requestId: other.id,
      report: "Another request's report.",
      findings: [],
      dollars: 0.001,
    });

    const latest = await latestReport(request.id);

    expect(latest).toEqual(saved);
    expect(latest).toMatchObject({
      requestId: request.id,
      report: `Yes, up to $500. [${source}]`,
      findings: [{ text: "Any support agent can approve up to $500.", source }],
      dollars: 0.0123,
    });
    // Stored as a JSON array, not a string holding one.
    expect(
      await query(
        "select jsonb_typeof(findings) as type from reports where id = $1",
        [saved.id],
      ),
    ).toEqual([{ type: "array" }]);
    expect(latest?.createdAt).toMatch(
      /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/,
    );
  });

  test("has no report for a request nobody has investigated", async () => {
    const request = await filed();

    expect(await latestReport(request.id)).toBeUndefined();
    expect(await latestReport("not-a-request")).toBeUndefined();
  });

  test("deletes a request's reports with the request", async () => {
    const request = await filed();
    await saveReport({
      requestId: request.id,
      report: "A report.",
      findings: [],
      dollars: 0,
    });

    await query("delete from requests where id = $1", [request.id]);

    expect(await latestReport(request.id)).toBeUndefined();
    expect(await query("select id from reports")).toEqual([]);
  });
});
