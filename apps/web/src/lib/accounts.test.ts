import { describe, expect, test } from "vitest";
import { type Account, MAX_SCORE, rank, score } from "@/lib/accounts";
import { ACCOUNTS } from "@/lib/growth";

const proof = (path: string) => ({
  url: `https://dealer.example/${path}`,
  quote: `As the ${path} page says.`,
});

const dealer = (
  facts: Partial<Account["facts"]>,
  name = "Dealer",
): Account => ({
  id: name.toLowerCase().replace(/\s+/g, "-"),
  name,
  website: "https://dealer.example",
  state: "OR",
  facts: {
    independentDealer: { value: true, evidence: proof("about") },
    employees: { value: 80, evidence: proof("about") },
    locations: null,
    contractorCredit: null,
    onlineAccounts: null,
    hiringBackOffice: null,
    delivery: null,
    buyingGroup: null,
    ...facts,
  },
  notes: "",
});

describe("score", () => {
  test("adds each criterion's points from the facts, and an unknown fact scores nothing", () => {
    expect(score(dealer({})).score).toBe(0);
    const scored = score(
      dealer({
        locations: { value: 3, evidence: proof("locations") },
        contractorCredit: { value: true, evidence: proof("credit") },
        delivery: { value: true, evidence: proof("delivery") },
        buyingGroup: { value: "Do it Best", evidence: proof("about") },
      }),
    );
    expect(scored).toMatchObject({
      qualifies: true,
      score: 6,
      met: ["locations", "contractor-credit", "delivery", "buying-group"],
    });
    const full = score(
      dealer({
        locations: { value: 2, evidence: proof("locations") },
        contractorCredit: { value: true, evidence: proof("credit") },
        onlineAccounts: { value: true, evidence: proof("pay") },
        hiringBackOffice: { value: true, evidence: proof("jobs") },
        delivery: { value: true, evidence: proof("delivery") },
        buyingGroup: { value: "LMC", evidence: proof("about") },
      }),
    );
    expect(full.score).toBe(MAX_SCORE);
    expect(MAX_SCORE).toBe(10);
  });

  test("ranks only an account that meets both required criteria, with evidence", () => {
    expect(
      score(dealer({ employees: { value: 900, evidence: proof("about") } })),
    ).toMatchObject({ qualifies: false, score: 0 });
    expect(score(dealer({ employees: null }))).toMatchObject({
      qualifies: false,
    });
    expect(
      score(
        dealer({
          independentDealer: { value: false, evidence: proof("about") },
        }),
      ),
    ).toMatchObject({ qualifies: false });
  });

  test("ranks the kept qualifying accounts first, the highest score first, then by name", () => {
    const ranked = rank([
      dealer({ employees: null }, "No size"),
      dealer({ delivery: { value: true, evidence: proof("d") } }, "Beta"),
      {
        ...dealer({ locations: { value: 5, evidence: proof("l") } }, "Held"),
        review: { kept: false, reason: "Acquired this year.", by: "person" },
      },
      dealer({ delivery: { value: true, evidence: proof("d") } }, "Alpha"),
    ]);
    expect(ranked.map((each) => each.account.name)).toEqual([
      "Alpha",
      "Beta",
      "Held",
      "No size",
    ]);
  });
});

describe("the list on file", () => {
  test("parses, every fact with its page and quote, and each score recomputes from them", () => {
    for (const each of ACCOUNTS) {
      for (const fact of Object.values(each.facts)) {
        if (fact === null) continue;
        expect(fact.evidence.url, each.id).toMatch(/^https?:\/\//);
        expect(fact.evidence.quote.length, each.id).toBeGreaterThan(0);
      }
      const { score: points } = score(each);
      expect(points).toBeGreaterThanOrEqual(0);
      expect(points).toBeLessThanOrEqual(MAX_SCORE);
    }
    expect(new Set(ACCOUNTS.map((each) => each.id)).size).toBe(ACCOUNTS.length);
  });

  test("holds companies, never people: no personal email in any evidence", () => {
    const personal =
      /\b[a-z]+\.[a-z]+@|\b[a-z]{2,}[0-9]*@(?!.*\b(info|sales|office|contact|support|ap|accounting|credit)\b)/i;
    for (const each of ACCOUNTS) {
      expect(JSON.stringify(each), each.id).not.toMatch(personal);
    }
  });
});
