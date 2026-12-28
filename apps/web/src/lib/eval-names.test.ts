import { describe, expect, test } from "vitest";
import { freeId, nextNumber } from "@/lib/eval-names";

describe("freeId", () => {
  test("keeps a free base, numbers a taken one, and reserves each", () => {
    const taken = new Set(["faq-refunds", "faq-refunds-2"]);

    expect(freeId("faq-plans", taken)).toBe("faq-plans");
    expect(freeId("faq-refunds", taken)).toBe("faq-refunds-3");
    expect(freeId("faq-refunds", taken)).toBe("faq-refunds-4");
    expect(freeId("faq-plans", taken)).toBe("faq-plans-2");
  });
});

describe("nextNumber", () => {
  test("goes one past a kind's highest file, gaps and other kinds aside", () => {
    const files = ["invoice-8.html", "invoice-10.html", "email-12.txt"];

    expect(nextNumber("invoice", files)).toBe(11);
    expect(nextNumber("letter", files)).toBe(1);
    expect(nextNumber("email", [...files, "email-3.txt"])).toBe(13);
  });
});
