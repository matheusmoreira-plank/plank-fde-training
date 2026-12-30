import { describe, expect, test } from "vitest";
import { channelOf, render } from "@/lib/channel-model";

describe("render", () => {
  const reply =
    "## Your order\n\nIt ships **Thursday**, see [the policy](https://x.example/p).\n\n- Track it with `SO-1`";

  test("strips Markdown for SMS and turns bold into WhatsApp's", () => {
    expect(render("sms", reply)).toBe(
      "Your order\n\nIt ships Thursday, see the policy (https://x.example/p).\n\n- Track it with SO-1",
    );
    expect(render("whatsapp", reply)).toContain("It ships *Thursday*");
    expect(render("web", reply)).toBe(reply);
  });

  test("holds each channel's length limit", () => {
    expect(render("sms", "a".repeat(2_000))).toHaveLength(1_600);
  });

  test("a stored message names its channel, and one from the browser is the web's", () => {
    expect(channelOf({ metadata: { channel: "whatsapp" } })).toBe("whatsapp");
    expect(channelOf({ metadata: undefined })).toBe("web");
  });
});
