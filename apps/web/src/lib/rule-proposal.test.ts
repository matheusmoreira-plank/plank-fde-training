import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { MockLanguageModelV4 } from "ai/test";
import { describe, expect, test } from "vitest";
import { customer } from "@/lib/customer";
import { parseRuleText } from "@/lib/rule-language";
import { approve, dryRun, proposeRule } from "@/lib/rule-proposal";
import { type Rule, rules } from "@/lib/rules";

const usage = {
  inputTokens: {
    total: 10,
    noCache: 10,
    cacheRead: undefined,
    cacheWrite: undefined,
  },
  outputTokens: { total: 10, text: 10, reasoning: undefined },
};

// A model that answers each call with the next line, keeping each call's
// prompt.
function scripted(...lines: string[]) {
  const prompts: unknown[] = [];
  let call = 0;
  const model = new MockLanguageModelV4({
    modelId: "scripted",
    doGenerate: async (options) => {
      prompts.push(options.prompt);
      return {
        content: [{ type: "text", text: lines[call++] ?? "" }],
        finishReason: { unified: "stop", raw: undefined },
        usage,
        warnings: [],
      };
    },
  });
  return { model, prompts };
}

const GOOD = `rule route-coffee on ticket "A ticket about the coffee machine goes to operations." when team missing and title matches "\\bcoffee\\b" then set team "operations"`;
const good = () => parseRuleText(GOOD)[0] as unknown as Rule;

describe("proposeRule", () => {
  test("takes a line that parses and checks", async () => {
    const { model } = scripted(GOOD);

    const proposal = await proposeRule("coffee to operations", {
      model,
      of: customer,
      table: rules,
    });

    expect(proposal.rule).toMatchObject({
      id: "route-coffee",
      then: [{ set: { team: "operations" } }],
    });
  });

  test("sends a refused line back once, with the error", async () => {
    const { model, prompts } = scripted(
      GOOD.replace('"operations"', '"facilities"'),
      GOOD,
    );

    const proposal = await proposeRule("coffee to operations", {
      model,
      of: customer,
      table: rules,
    });

    expect(proposal.rule.id).toBe("route-coffee");
    expect(JSON.stringify(prompts[1])).toContain("refused");
    expect(JSON.stringify(prompts[1])).toContain("facilities");
  });

  test("throws when the second line is refused too, as an id already taken", async () => {
    const taken = GOOD.replace("route-coffee", "route-finance");
    const { model } = scripted("not a rule", taken);

    await expect(
      proposeRule("coffee to operations", {
        model,
        of: customer,
        table: rules,
      }),
    ).rejects.toThrow(/refused twice: [\s\S]*route-finance/);
  });

  test("sends the grammar, the fields, the teams and the rules so far", async () => {
    const { model, prompts } = scripted(GOOD);

    await proposeRule("coffee to operations", {
      model,
      of: customer,
      table: rules,
    });

    const sent = JSON.stringify(prompts[0]);
    expect(sent).toContain("NonemptyListOf<Condition");
    expect(sent).toContain("ticket: source, key, title");
    expect(sent).toContain("operations (Operations:");
    expect(sent).toContain("rule route-finance on ticket");
  });
});

describe("dryRun", () => {
  test("lists only the 2 tickets the rule would change", () => {
    const tickets = [
      { key: "1", title: "The coffee machine leaks", team: null },
      { key: "2", title: "Coffee beans ran out", team: null },
      { key: "3", title: "Coffee for the finance offsite", team: "finance" },
      { key: "4", title: "VPN drops", team: null },
    ];

    const changed = dryRun(good(), tickets);

    expect(changed.map((entry) => entry.record.key)).toEqual(["1", "2"]);
    expect(changed[0].changes).toEqual([
      { rule: "route-coffee", field: "team", from: null, to: "operations" },
    ]);
  });
});

describe("approve", () => {
  test("appends the rule on one line, so the file is one line longer and parses", async () => {
    const file = path.join(
      mkdtempSync(path.join(tmpdir(), "rules-")),
      "acme.rules",
    );
    writeFileSync(file, "# Acme's rules\n");

    await approve(good(), file);

    const text = readFileSync(file, "utf8");
    expect(text.split("\n").filter(Boolean)).toHaveLength(2);
    expect(parseRuleText(text)).toEqual([good()]);
  });
});
