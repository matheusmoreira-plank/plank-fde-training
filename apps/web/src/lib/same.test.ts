import { describe, expect, test } from "vitest";
import { same } from "@/lib/same";

describe("same", () => {
  test("finds the expected text in the extracted string, ignoring case and spacing", () => {
    expect(
      same("Dana Ortiz", "Dana Ortiz <dana.ortiz@lisbonclinic.example>"),
    ).toBe(true);
    expect(same("PT50 0035 0123", "pt5000350123 4567")).toBe(true);
    expect(same("Dana Ortiz", "D. Ortiz")).toBe(false);
    expect(same("2026-12-31", null)).toBe(false);
  });

  test("wants an empty string to match only an empty one", () => {
    expect(same("", "Order 58214")).toBe(false);
    expect(same("", "")).toBe(true);
    expect(same("", "  ")).toBe(true);
    expect(same("", null)).toBe(false);
  });

  test("wants a boolean equal", () => {
    expect(same(true, true)).toBe(true);
    expect(same(false, false)).toBe(true);
    expect(same(true, false)).toBe(false);
    expect(same(false, null)).toBe(false);
    expect(same(true, "true")).toBe(false);
  });

  test("wants a number equal to the cent", () => {
    expect(same(1551.35, 1551.35)).toBe(true);
    expect(same(2880, 2880.004)).toBe(true);
    expect(same(1551.35, 1551.53)).toBe(false);
    expect(same(1551.35, "1551.35")).toBe(false);
  });

  test("wants every expected item in a list, and an empty list for an empty one", () => {
    expect(
      same(
        ["replacement"],
        ["Send 2 replacement monitors", "Say if the old ones go back"],
      ),
    ).toBe(true);
    expect(same(["pay", "invoice"], ["Arrange payment"])).toBe(false);
    expect(same([], [])).toBe(true);
    expect(same([], ["Reply"])).toBe(false);
  });

  test("wants every expected field of an object, nested ones included", () => {
    const salary = { min: 9.5, max: 11, currency: "EUR", period: "hour" };

    expect(same(salary, { ...salary, currency: "eur" })).toBe(true);
    expect(same(salary, { ...salary, period: "year" })).toBe(false);
    expect(
      same(
        [{ name: "Item", value: "monitor" }],
        [{ name: "Item requested", value: "27-inch monitor" }],
      ),
    ).toBe(true);
    expect(same(salary, null)).toBe(false);
    expect(same(null, null)).toBe(true);
  });
});
