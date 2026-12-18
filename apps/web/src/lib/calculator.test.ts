import { describe, expect, test } from "vitest";
import { calculate } from "@/lib/calculator";

describe("calculate", () => {
  test.each([
    ["1234 * 5678", 7_006_652],
    ["2 + 3 * 4", 14],
    ["(2 + 3) * 4", 20],
    ["10 - 4 - 3", 3],
    ["100 / 10 / 5", 2],
    ["7 / 2", 3.5],
    ["10 % 4 + 1", 3],
    ["2 ^ 3 ^ 2", 512],
    ["-2 ^ 2", -4],
    ["2 ^ -1", 0.5],
    ["-(3 - 5) * 2", 4],
    ["--3", 3],
    ["0.1 + 0.2", 0.3],
    ["1000000000000001 + 0", 1_000_000_000_000_001],
    ["100000000000000.5 + 0", 100_000_000_000_000.5],
    ["8000000000000001 + 0", 8_000_000_000_000_001],
    ["9007199254740991 - 2", 9_007_199_254_740_989],
    ["10000000000000002 + 0", 10_000_000_000_000_002],
    ["1.1 * 3", 3.3],
    ["9007199254740991 - 1", 9_007_199_254_740_990],
    ["1.5e3 / .5", 3_000],
    ["  42  ", 42],
  ])("%s = %d", (expression, result) => {
    expect(calculate(expression)).toBe(result);
  });

  test.each([
    ["", "The expression is empty."],
    ["2 +", "ends where a number should be"],
    ["(1 + 2", "never closed"],
    ["1 + 2)", 'Unexpected ")"'],
    ["2 * * 3", 'found "*"'],
    ["1,234 * 2", 'Can\'t read ","'],
    ["sqrt(4)", 'Can\'t read "s"'],
    ["1 / 0", "no finite result"],
    ["10 ^ 400", "no finite result"],
    ["(".repeat(600) + "1" + ")".repeat(600), "over 1,000 characters"],
  ])("refuses %j", (expression, message) => {
    expect(() => calculate(expression)).toThrow(message);
  });
});
