import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, test } from "vitest";
import {
  parseRuleText,
  printRules,
  type RuleObject,
} from "@/lib/rule-language";
import { loadRules, rules } from "@/lib/rules";

const one = (text: string) => {
  const [rule] = parseRuleText(text);
  return rule;
};

const head = `rule r1 on ticket "A rule."`;

describe("the rule language's productions", () => {
  test("a rule: its id, kind and description", () => {
    expect(one(`${head} when team missing then set team "finance"`)).toEqual({
      id: "r1",
      on: "ticket",
      description: "A rule.",
      when: [{ field: "team", missing: true }],
      then: [{ set: { team: "finance" } }],
    });
  });

  test("matches", () => {
    expect(
      one(`${head} when title matches "printer" then set team "x"`).when,
    ).toEqual([{ field: "title", matches: "printer" }]);
  });

  test("over, with a whole number and a decimal", () => {
    expect(
      one(
        `rule r on invoice "R." when total over 5000 then flag total for finance "big"`,
      ).when,
    ).toEqual([{ field: "total", over: 5000 }]);
    expect(
      one(
        `rule r on invoice "R." when total over 99.5 then flag total for finance "big"`,
      ).when,
    ).toEqual([{ field: "total", over: 99.5 }]);
  });

  test("in, a currency", () => {
    expect(
      one(
        `rule r on invoice "R." when currency in "USD" then flag total for finance "big"`,
      ).when,
    ).toEqual([{ field: "currency", currency: "USD" }]);
  });

  test("conditions and actions joined by and", () => {
    const rule = one(
      `${head} when team missing and title matches "a" then set team "x" and set priority "high"`,
    );
    expect(rule.when).toHaveLength(2);
    expect(rule.then).toEqual([
      { set: { team: "x" } },
      { set: { priority: "high" } },
    ]);
  });

  test("normalize", () => {
    expect(
      one(`rule r on contact "R." when phone matches "1" then normalize phone`)
        .then,
    ).toEqual([{ normalizePhone: "phone" }]);
  });

  test("a company from an email, with and without except", () => {
    expect(
      one(`rule r on contact "R." when company missing then company from email`)
        .then,
    ).toEqual([
      { companyFromEmail: { from: "email", to: "company", except: [] } },
    ]);
    expect(
      one(
        `rule r on contact "R." when company missing then company from email except "gmail.com", "aol.com"`,
      ).then,
    ).toEqual([
      {
        companyFromEmail: {
          from: "email",
          to: "company",
          except: ["gmail.com", "aol.com"],
        },
      },
    ]);
  });

  test("flag", () => {
    expect(
      one(
        `rule r on invoice "R." when total over 1 then flag total for finance "over $1"`,
      ).then,
    ).toEqual([
      { flag: { field: "total", for: "finance", reason: "over $1" } },
    ]);
  });

  test("comments, blank lines and any spacing", () => {
    const rules = parseRuleText(
      `# a comment\n\n${head}\n   # another\n  when team missing\n\n  then set team "x"  # trailing\n${head.replace("r1", "r2")} when team missing then set team "y"`,
    );
    expect(rules.map((rule) => rule.id)).toEqual(["r1", "r2"]);
  });

  test("the empty text is no rules", () => {
    expect(parseRuleText("")).toEqual([]);
    expect(parseRuleText("# only a comment\n")).toEqual([]);
  });

  test("ids with digits and hyphens", () => {
    expect(
      one(
        `rule invoice-over-5000 on ticket "R." when team missing then set team "x"`,
      ).id,
    ).toBe("invoice-over-5000");
  });
});

describe("the rule language's strings", () => {
  test("decodes an escaped quote and backslash", () => {
    expect(
      one(
        `rule r on ticket "Say \\"hi\\" to C:\\\\" when team missing then set team "x"`,
      ).description,
    ).toBe('Say "hi" to C:\\');
  });

  test("keeps any other escape's backslash, so a pattern reads as written", () => {
    expect(
      one(`${head} when title matches "\\b(a|b)\\d" then set team "x"`).when,
    ).toEqual([{ field: "title", matches: "\\b(a|b)\\d" }]);
  });
});

describe("the rule language's errors", () => {
  test("a typo fails with its line and column", () => {
    expect(() =>
      parseRuleText(
        `${head}\n  when team mising\n  then set team "x"`,
        "content/rules.rules",
      ),
    ).toThrow(/^content\/rules\.rules: Line 2, col 13:/);
  });

  test("a keyword is refused as a field's name", () => {
    expect(() =>
      parseRuleText(`${head} when rule missing then set team "x"`),
    ).toThrow(/Line 1/);
    expect(() =>
      parseRuleText(`${head} when team missing then set for "x"`),
    ).toThrow(/Line 1/);
  });

  test("a keyword is refused as an id, a name that starts with one is not", () => {
    expect(() =>
      parseRuleText(
        `rule then on ticket "R." when team missing then set team "x"`,
      ),
    ).toThrow(/Line 1/);
    expect(
      one(`rule on-call on ticket "R." when onCall missing then set team "x"`)
        .when,
    ).toEqual([{ field: "onCall", missing: true }]);
  });

  test("a rule needs a condition and an action, and a known kind", () => {
    expect(() => parseRuleText(`${head} when then set team "x"`)).toThrow(
      /Line 1/,
    );
    expect(() => parseRuleText(`${head} when team missing then`)).toThrow(
      /Line 1/,
    );
    expect(() =>
      parseRuleText(`rule r on deal "R." when team missing then set team "x"`),
    ).toThrow(/Line 1/);
  });

  test("an unclosed string fails", () => {
    expect(() =>
      parseRuleText(`rule r on ticket "R. when team missing then set team "x"`),
    ).toThrow(/Line 1/);
  });
});

describe("printRules", () => {
  test("prints the Day 28 table, which parses back as the same table", () => {
    const table = [...rules] as RuleObject[];
    expect(parseRuleText(printRules(table))).toEqual(table);
  });

  test("escapes quotes and backslashes", () => {
    const rule: RuleObject = {
      id: "r",
      on: "ticket",
      description: 'A "quoted" \\ word',
      when: [{ field: "title", matches: '\\b\\\\"' }],
      then: [{ set: { team: "x" } }],
    };
    expect(parseRuleText(printRules([rule]))).toEqual([rule]);
  });
});

describe("the rule files", () => {
  test("the product's and each customer's parse, and the product's name no team", () => {
    const product = parseRuleText(
      readFileSync(path.join(process.cwd(), "content", "rules.rules"), "utf8"),
    );
    expect(product.map((rule) => rule.id)).toEqual([
      "phone-e164",
      "company-from-email",
    ]);
    expect(JSON.stringify(product)).not.toMatch(/"(set|for)"/);
    expect(
      loadRules(
        // Harbor Dental's teams, from its file.
        JSON.parse(
          readFileSync(
            path.join(
              process.cwd(),
              "content",
              "customers",
              "harbor-dental.json",
            ),
            "utf8",
          ),
        ),
        "harbor-dental",
      ).map((rule) => rule.id),
    ).toEqual([
      "phone-e164",
      "company-from-email",
      "route-billing",
      "route-frontdesk",
      "invoice-over-2000",
    ]);
  });
});
