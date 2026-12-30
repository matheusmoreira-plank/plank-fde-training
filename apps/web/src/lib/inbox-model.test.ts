import { describe, expect, test } from "vitest";
import { type InboxItem, isUnderWay } from "@/lib/inbox-model";

const item = (overrides: Partial<InboxItem>): InboxItem => ({
  id: "4e63b3d1-027c-4c2b-891a-fd3c1e69ea6c",
  name: "invoice-1.pdf",
  mediaType: "application/pdf",
  uploader: null,
  status: "stored",
  type: "invoice",
  data: {},
  confidence: {},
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
  createdAt: "2026-12-23T18:00:00.000Z",
  updatedAt: "2026-12-23T18:00:00.000Z",
  ...overrides,
});

describe("isUnderWay", () => {
  test("follows a run that is reading its document", () => {
    expect(isUnderWay(item({ status: "received" }))).toBe(true);
    expect(isUnderWay(item({ status: "extracted" }))).toBe(true);
  });

  test("follows an answer on its way to the run, not one that waits on the row", () => {
    const answered = item({ status: "awaiting_review", decision: "approve" });

    expect(
      isUnderWay({ ...answered, reviewSentAt: "2026-12-23T18:00:00.000Z" }),
    ).toBe(true);
    expect(isUnderWay({ ...answered, answerWaiting: true })).toBe(false);
    expect(isUnderWay(item({ status: "awaiting_review" }))).toBe(false);
  });

  test("lets a finished document go", () => {
    expect(isUnderWay(item({}))).toBe(false);
  });
});
