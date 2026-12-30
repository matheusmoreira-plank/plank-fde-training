import { describe, expect, test } from "vitest";
import { FAKE_REPOSITORY } from "@/lib/fixtures/fake-github";
import { receiveDelivery, signatureOf, signedBy } from "@/lib/github-webhook";

const body = new TextEncoder().encode('{"action":"edited"}');

describe("signedBy", () => {
  test("takes the body's HMAC-SHA256 under the secret, and nothing else", () => {
    const signature = signatureOf(body, "secret");

    // GitHub's own example: the secret "It's a Secret to Everybody" over
    // "Hello, World!".
    expect(signatureOf("Hello, World!", "It's a Secret to Everybody")).toBe(
      "sha256=757107ea0eb2509fc211221cce984b8a37570b6d7586c22c46f4379c8b043e17",
    );
    expect(signedBy(body, signature, "secret")).toBe(true);
    expect(signedBy(body, signature, "another")).toBe(false);
    expect(
      signedBy(body, signature.replace("sha256=", "sha1="), "secret"),
    ).toBe(false);
    expect(signedBy(body, signature.slice(0, -2), "secret")).toBe(false);
    expect(signedBy(body, null, "secret")).toBe(false);
    // A right signature with a suffix the decoding would drop.
    expect(signedBy(body, `${signature}zz`, "secret")).toBe(false);
    expect(signedBy(body, `${signature}0`, "secret")).toBe(false);
  });
});

describe("receiveDelivery", () => {
  test("takes no delivery without a secret", async () => {
    expect(
      await receiveDelivery(
        { body, signature: signatureOf(body, ""), event: "issues" },
        { secret: undefined, repository: FAKE_REPOSITORY },
      ),
    ).toEqual({
      status: 503,
      body: {
        error: "No webhook secret is configured: set GITHUB_WEBHOOK_SECRET.",
        errors: {},
      },
    });
  });

  test("does nothing with no repository configured", async () => {
    const delivered = new TextEncoder().encode(
      JSON.stringify({
        action: "edited",
        issue: {},
        repository: { full_name: "fieldstone/tickets" },
      }),
    );

    expect(
      await receiveDelivery(
        {
          body: delivered,
          signature: signatureOf(delivered, "secret"),
          event: "issues",
        },
        { secret: "secret", repository: undefined },
      ),
    ).toEqual({ status: 204 });
  });
});
