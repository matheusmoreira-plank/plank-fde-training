import { appendFile, readFile } from "node:fs/promises";
import { generateText, type LanguageModel } from "ai";
import { z } from "zod";
import type { Customer } from "@/lib/customer";
import { query } from "@/lib/db";
import {
  parseRuleText,
  printRule,
  printRules,
  RULE_GRAMMAR,
} from "@/lib/rule-language";
import {
  applyRules,
  FIELDS,
  parseRules,
  RULE_TARGETS,
  type Rule,
  type RuleTarget,
} from "@/lib/rules";
import type { RuleChange } from "@/lib/ticket-model";

// Configuration as the agent's workspace: the model proposes one rule in
// the language (src/lib/rule-language.ts), the parser and a dry run check
// it, and a person approves it into the customer's rules file. Nothing is
// written before the person's yes.

export type Proposal = { line: string; rule: Rule };

function instructions(of: Customer, table: readonly Rule[]): string {
  return [
    "You write one rule for WorkBot's rule table, in its rule language, from what the person asks.",
    "Answer with the rule alone, on one line: no explanation, no code fence.",
    `The language's grammar, in Ohm:\n${RULE_GRAMMAR}`,
    `The fields of each kind of record:\n${RULE_TARGETS.map((on) => `- ${on}: ${FIELDS[on].join(", ")}`).join("\n")}`,
    `A team is one of: ${of.teams.map((team) => `${team.id} (${team.label}: ${team.owns})`).join("; ")}.`,
    "A routing rule sets a ticket's team only when its team is missing, and matches the title's words with \\b around them.",
    `The rules so far, which a new id must not repeat:\n${printRules(table as never)}`,
  ].join("\n\n");
}

// The model's line parsed and checked against the rules so far: one rule,
// an id not taken, teams the customer has, fields its kind has.
function checked(line: string, of: Customer, table: readonly Rule[]): Rule {
  const parsed = parseRuleText(line, "The proposed rule");
  if (parsed.length !== 1) {
    throw new Error(`The proposed text holds ${parsed.length} rules, not 1.`);
  }
  const all = parseRules({ rules: [...table, ...parsed] }, of);
  return all[all.length - 1];
}

// Asks the model for one rule. A line that doesn't parse, repeats an id or
// names a team the customer lacks goes back to the model once, with the
// error; a second refusal throws it.
export async function proposeRule(
  ask: string,
  options: { model: LanguageModel; of: Customer; table: readonly Rule[] },
): Promise<Proposal> {
  const system = instructions(options.of, options.table);
  const messages: { role: "user" | "assistant"; content: string }[] = [
    { role: "user", content: ask },
  ];
  for (let attempt = 1; ; attempt += 1) {
    const { text } = await generateText({
      model: options.model,
      system,
      messages,
    });
    const line = text
      .trim()
      .replace(/^`+|`+$/g, "")
      .trim();
    try {
      return { line, rule: checked(line, options.of, options.table) };
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      if (attempt === 2) {
        throw new Error(`The model's rule was refused twice: ${reason}`);
      }
      messages.push(
        { role: "assistant", content: line },
        {
          role: "user",
          content: `That rule was refused: ${reason}\nAnswer with the corrected rule alone, on one line.`,
        },
      );
    }
  }
}

// Up to 100 stored records of a kind, as the rules see them: rows the
// rules already shaped.
export async function storedRecords(
  on: RuleTarget,
  limit = 100,
): Promise<Record<string, unknown>[]> {
  const text = {
    ticket: `select source, key, title, body, state, team, link from tickets
      order by updated_at desc limit $1`,
    contact: `select source, key, name, email, phone, company from contacts
      order by updated_at desc limit $1`,
    invoice: `select data from documents where type = 'invoice'
      order by created_at desc limit $1`,
  }[on];
  const rows = await query(text, [limit]);
  return on === "invoice"
    ? rows.map((row) => z.record(z.string(), z.unknown()).parse(row.data))
    : rows.map((row) => ({ ...row }));
}

export type DryRun = {
  record: Record<string, unknown>;
  changes: RuleChange[];
  flags: string[];
}[];

// The rule alone on the records, and what it would change on each: only
// the records it would change or flag.
export function dryRun(
  rule: Rule,
  records: readonly Record<string, unknown>[],
): DryRun {
  return records
    .map((record) => {
      const { changes, flags } = applyRules(rule.on, record, [rule]);
      return {
        record,
        changes,
        flags: flags.map((flag) => `${flag.field} for ${flag.for}`),
      };
    })
    .filter((entry) => entry.changes.length > 0 || entry.flags.length > 0);
}

// Appends an approved rule to the customer's rules file, on one line, as
// the language prints it, so the file is one line longer.
export async function approve(rule: Rule, file: string): Promise<void> {
  const current = await readFile(file, "utf8").catch(() => "");
  const line = printRule(rule).replace(/\n\s+/g, " ");
  await appendFile(
    file,
    `${current === "" || current.endsWith("\n") ? "" : "\n"}${line}\n`,
  );
}
