import { describe, expect, test } from "vitest";
import { plainReason } from "@/lib/failure-reasons";

describe("plainReason", () => {
  test("says what a provider's error means for the person who handles it", () => {
    expect(
      plainReason(
        "messages.0.content.1.pdf.source.base64.data: The PDF specified was not valid.",
      ),
    ).toMatch(/isn't a PDF the reader can open.*Ask the sender/);
    expect(plainReason("Overloaded (529)")).toMatch(/busy or down/);
    expect(plainReason("Could not process image")).toMatch(/clearer copy/);
  });

  test("leaves an error that already says it, or one it doesn't know, as it is", () => {
    expect(
      plainReason(
        "The document's text is 300,000 characters, and WorkBot reads up to 200,000 without cutting it.",
      ),
    ).toBeUndefined();
    expect(plainReason("Something else broke")).toBeUndefined();
    // A number in WorkBot's own error is no status code.
    expect(
      plainReason(
        "The document's text is 500,529 characters, and WorkBot reads up to 200,000 without cutting it.",
      ),
    ).toBeUndefined();
    expect(plainReason("Provider answered status 503")).toMatch(/busy or down/);
  });
});
