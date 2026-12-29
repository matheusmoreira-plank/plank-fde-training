import { describe, expect, test } from "vitest";
import { freeId, nextNumber, pairOf } from "@/lib/eval-names";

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

describe("pairOf", () => {
  const teams = ["operations", "finance", "support", "people", "it"];
  const priorities = ["low", "normal", "high", "urgent"];
  const turns = (from: number, count: number) =>
    Array.from({ length: count }, (_, index) =>
      pairOf(from + index, teams, priorities),
    );

  test("gives every pair once in any 20 turns in a row", () => {
    for (const from of [0, 7]) {
      const seen = new Set(
        turns(from, 20).map(({ team, priority }) => `${team}/${priority}`),
      );
      expect(seen.size).toBe(20);
    }
  });

  test("gives every pair once for any number of teams and priorities", () => {
    for (const count of [1, 2, 4, 6, 8]) {
      const some = Array.from({ length: count }, (_, index) => `team${index}`);
      const pairs = count * priorities.length;
      for (const from of [0, 5, pairs + 3]) {
        const seen = new Set(
          Array.from({ length: pairs }, (_, index) => {
            const { team, priority } = pairOf(from + index, some, priorities);
            return `${team}/${priority}`;
          }),
        );
        expect(seen.size).toBe(pairs);
      }
    }
  });

  test("covers every team twice and every priority 3 times in 12 turns", () => {
    for (const from of [0, 12, 5]) {
      const batch = turns(from, 12);
      for (const team of teams) {
        expect(
          batch.filter((pair) => pair.team === team).length,
        ).toBeGreaterThanOrEqual(2);
      }
      for (const priority of priorities) {
        expect(batch.filter((pair) => pair.priority === priority)).toHaveLength(
          3,
        );
      }
    }
  });
});
