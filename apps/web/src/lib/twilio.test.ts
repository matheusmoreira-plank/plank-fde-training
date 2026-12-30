import { describe, expect, test } from "vitest";
import { formParams, twilioSignature, validTwilio } from "@/lib/twilio";

describe("Twilio's signature", () => {
  const url = "https://workbot.example/api/webhooks/twilio";
  const params = {
    MessageSid: "SM1",
    From: "whatsapp:+15105550142",
    Body: "Hi",
  };

  test("is the HMAC-SHA1 of the URL and each parameter sorted by name", () => {
    const signature = twilioSignature("token", url, params);

    expect(validTwilio("token", url, params, signature)).toBe(true);
    expect(
      validTwilio("token", url, { ...params, Body: "Hi!" }, signature),
    ).toBe(false);
    expect(validTwilio("other", url, params, signature)).toBe(false);
    expect(
      validTwilio(
        "token",
        "http://internal:3000/api/webhooks/twilio",
        params,
        signature,
      ),
    ).toBe(false);
    expect(validTwilio("token", url, params, null)).toBe(false);
  });

  test("reads a form body's fields", () => {
    expect(formParams("Body=Hello+there&From=%2B1510")).toEqual({
      Body: "Hello there",
      From: "+1510",
    });
  });
});
