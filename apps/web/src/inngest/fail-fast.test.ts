import { APICallError, RetryError } from "ai";
import { NonRetriableError } from "inngest";
import { describe, expect, test } from "vitest";
import { failFast, notRetryable } from "@/inngest/fail-fast";
import { NotAWordDocument } from "@/lib/docx";

const providerError = (statusCode: number) =>
  new APICallError({
    message: statusCode === 400 ? "The PDF is malformed." : "Overloaded",
    url: "https://api.anthropic.com/v1/messages",
    requestBodyValues: {},
    statusCode,
  });

describe("failFast", () => {
  test("ends at once on an error no retry fixes, and throws the rest on", async () => {
    expect(notRetryable(providerError(400))).toBe(true);
    expect(notRetryable(providerError(529))).toBe(false);
    expect(
      notRetryable(
        new RetryError({
          message: "Failed after 3 attempts.",
          reason: "maxRetriesExceeded",
          errors: [providerError(400)],
        }),
      ),
    ).toBe(true);
    expect(notRetryable(new NotAWordDocument())).toBe(true);

    await expect(
      failFast(async () => {
        throw providerError(400);
      }),
    ).rejects.toBeInstanceOf(NonRetriableError);
    await expect(
      failFast(async () => {
        throw providerError(503);
      }),
    ).rejects.toBeInstanceOf(APICallError);
  });
});
