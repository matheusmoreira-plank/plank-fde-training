import { describe, expect, test } from "vitest";
import { freeId } from "@/lib/eval-names";

describe("freeId", () => {
  test("keeps a free base, numbers a taken one, and reserves each", () => {
    const taken = new Set(["faq-refunds", "faq-refunds-2"]);

    expect(freeId("faq-plans", taken)).toBe("faq-plans");
    expect(freeId("faq-refunds", taken)).toBe("faq-refunds-3");
    expect(freeId("faq-refunds", taken)).toBe("faq-refunds-4");
    expect(freeId("faq-plans", taken)).toBe("faq-plans-2");
  });
});
