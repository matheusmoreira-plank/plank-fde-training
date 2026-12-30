import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test } from "vitest";
import { InboxTable } from "@/components/organisms/inbox-table";
import type { InboxItem } from "@/lib/inbox-model";

const answer = async () => ({});

const item = (overrides: Partial<InboxItem>): InboxItem => ({
  id: "4e63b3d1-027c-4c2b-891a-fd3c1e69ea6c",
  name: "invoice-1.pdf",
  mediaType: "application/pdf",
  uploader: null,
  status: "received",
  type: null,
  data: null,
  confidence: null,
  review: [],
  held: [],
  reviewRound: 1,
  applied: [],
  requestId: null,
  error: null,
  waitingSince: null,
  decision: null,
  corrections: null,
  reviewSentAt: null,
  answerWaiting: false,
  createdAt: "2026-12-23T18:05:35.000Z",
  updatedAt: "2026-12-23T18:05:35.000Z",
  ...overrides,
});

const invoice = {
  vendor: "Acme Supplies Co.",
  number: "INV-4471",
  issued: "2026-12-01",
  due: "2026-12-31",
  currency: "USD",
  lines: [],
  subtotal: 1449.86,
  tax: 101.49,
  total: 1551.35,
  terms: "Net 30",
  paid: false,
};

describe("InboxTable", () => {
  test("says how to start when the inbox is empty", () => {
    const html = renderToStaticMarkup(
      <InboxTable items={[]} review={answer} />,
    );

    expect(html).toContain("No documents yet");
  });

  test("shows each document's status, kind and fields to check", () => {
    const html = renderToStaticMarkup(
      <InboxTable
        items={[
          item({}),
          item({
            id: "5eb5fc00-d1c4-42cb-a4cf-3ce84d347f01",
            name: "filed.pdf",
            status: "stored",
            type: "invoice",
            data: invoice,
            requestId: "a3f9d766-e278-4395-91de-7472953bde0c",
          }),
          item({
            id: "6eb5fc00-d1c4-42cb-a4cf-3ce84d347f01",
            name: "broken.pdf",
            status: "failed",
            error: "The model is overloaded.",
          }),
        ]}
        review={answer}
      />,
    );

    expect(html).toContain("Received");
    expect(html).toContain("Not read yet");
    expect(html).toMatch(
      /href="\/requests\/a3f9d766-e278-4395-91de-7472953bde0c"[^>]*>filed\.pdf</,
    );
    expect(html).toContain(">Filed<");
    expect(html).toContain(">Nothing<");
    expect(html).toContain("The model is overloaded.");
    expect(html).toContain(">Failed<");
    expect(html).toContain("23 Dec 2026, 18:05");
    expect(html).not.toContain("Approve");
  });

  test("says why the rules flagged a document that waits", () => {
    const html = renderToStaticMarkup(
      <InboxTable
        items={[
          item({
            status: "awaiting_review",
            type: "invoice",
            data: invoice,
            review: ["total"],
            held: [
              {
                rule: "invoice-over-5000",
                field: "total",
                for: "finance",
                reason: "over $5,000, which the finance lead approves",
              },
            ],
          }),
        ]}
        review={answer}
      />,
    );

    expect(html).toContain(
      "Total is flagged for Finance: over $5,000, which the finance lead approves.",
    );
  });

  test("shows both a flag and its changed reason, side by side", () => {
    const flag = {
      rule: "invoice-over-5000",
      field: "total",
      for: "finance",
      reason: "over $5,000, which the finance lead approves",
    };
    const html = renderToStaticMarkup(
      <InboxTable
        items={[
          item({
            status: "awaiting_review",
            type: "invoice",
            data: invoice,
            review: ["total"],
            held: [{ ...flag, reason: "over $5,000" }, flag],
          }),
        ]}
        review={answer}
      />,
    );

    expect(html).toContain("Total is flagged for Finance: over $5,000.");
    expect(html).toContain("which the finance lead approves.");
  });

  test("puts a review under a document that waits, and the answer once given", () => {
    const waiting = item({
      status: "awaiting_review",
      type: "invoice",
      data: invoice,
      review: ["due", "total"],
    });
    const html = renderToStaticMarkup(
      <InboxTable
        items={[
          waiting,
          item({
            ...waiting,
            id: "5eb5fc00-d1c4-42cb-a4cf-3ce84d347f01",
            decision: "approve",
            reviewSentAt: "2026-12-23T18:06:00.000Z",
          }),
          item({
            ...waiting,
            id: "6eb5fc00-d1c4-42cb-a4cf-3ce84d347f01",
            decision: "reject",
            waitingSince: "2026-12-23T18:05:40.000Z",
            answerWaiting: true,
          }),
        ]}
        review={answer}
      />,
    );

    expect(html).toContain(">Needs review<");
    expect(html).toContain("Due, Total");
    expect(html.match(/>Approve</g)).toHaveLength(1);
    expect(html).toMatch(
      /name="field\.due"[^>]*value="2026-12-31"|value="2026-12-31"[^>]*name="field\.due"/,
    );
    expect(html).toContain("Approved; WorkBot is filing it.");
    // An answer whose event didn't go out says when the run acts on it.
    expect(html).toContain(
      "Rejected, but the run hasn&#x27;t taken the answer, so it acts on it when the wait ends, by",
    );
    expect(html).toContain("26 Dec 2026, 18:05");
  });
});
