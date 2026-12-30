import { describe, expect, test } from "vitest";
import { docxFrom, docxText } from "@/lib/docx";
import {
  answerRight,
  labeledContracts,
  salesQuestions,
  scoreContract,
  states,
} from "@/lib/formats";
import { salesOrders } from "@/lib/sales-export";

describe("states", () => {
  test("reads a figure to the precision it is written in", () => {
    expect(states("about $2.2 million", 2_199_846)).toBe(true);
    expect(states("2,199,846.20 dollars", 2_199_846.2)).toBe(true);
    expect(states("2,785 orders", 2_784)).toBe(false);
    expect(states("$15.9M in all", 15_923_959.99)).toBe(true);
    expect(states("in 5 months", 5_000_000)).toBe(false);
  });

  test("an answer names what the code found as well", () => {
    const question = { question: "Who?", name: "Ana Ribeiro", figure: 120 };
    expect(answerRight(question, "Ana Ribeiro, with $120.")).toBe(true);
    expect(answerRight(question, "Bruno Costa, with $120.")).toBe(false);
  });
});

describe("the contracts set", () => {
  test("holds 10 contracts whose Word files read back with every change", async () => {
    const contracts = await labeledContracts();

    expect(contracts).toHaveLength(10);
    for (const contract of contracts) {
      const text = docxText(docxFrom(contract.blocks));
      for (const change of contract.expected.changes) {
        const mark = change.kind === "insertion" ? "+" : "-";
        expect(text).toContain(`[${mark}${change.text}${mark}]`);
      }
    }
  });

  test("scores a record field by field, and its changes in order with their exact text", async () => {
    const [contract] = await labeledContracts();
    const { expected } = contract;
    const record = {
      title: expected.title,
      parties: expected.parties.map((name) => ({ name, role: "party" })),
      effective: expected.effective,
      end: expected.end,
      renewal: null,
      obligations: [],
      termination: { noticeDays: expected.noticeDays, causes: [] },
      governingLaw: expected.governingLaw,
      changes: expected.changes,
    };

    expect(scoreContract(expected, record)).toEqual({
      scored: 7 + expected.changes.length,
      wrong: [],
    });
    // 300 is not 30, and a change it adds counts against it.
    expect(
      scoreContract(expected, {
        ...record,
        governingLaw: "Delaware",
        changes: [
          { kind: "deletion", text: "300" },
          ...expected.changes.slice(1),
        ],
      }).wrong,
    ).toEqual([
      "governingLaw",
      `deletion "${expected.changes[0].text}"`,
      'extra deletion "300"',
    ]);
  });
});

describe("the export's questions", () => {
  test("the orders fall on every day of each month, the same on every run", () => {
    const orders = salesOrders();
    const days = new Set(orders.map((order) => order.date));

    expect(days.size).toBe(365);
    expect(salesOrders(10)).toEqual(orders.slice(0, 10));
    expect(salesQuestions(orders)).toHaveLength(5);
  });
});
