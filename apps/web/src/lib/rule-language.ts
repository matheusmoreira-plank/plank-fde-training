import { grammar as ohmGrammar, type Node } from "ohm-js";

// The rule language: the Day 28 rule table as text a person reads in a diff
// and a model can write in one line. Its BNF is in docs/config.md, and this
// Ohm grammar is the same grammar, run. Its semantics build the objects the
// engine in src/lib/rules.ts already runs, which its schema then checks, so
// the engine doesn't change. A rule reads:
//
//   rule route-finance on ticket "A ticket about money goes to finance."
//     when team missing and title matches "\b(invoices?|payments?)\b"
//     then set team "finance"
//
// In a quoted string, \" and \\ are a quote and a backslash, and any other
// escape keeps its backslash, so "\d" is the pattern \d. # starts a comment.

export const RULE_GRAMMAR = String.raw`
Rules {
  File = Rule*
  Rule = "rule" id "on" target string "when" NonemptyListOf<Condition, "and"> "then" NonemptyListOf<Action, "and">
  Condition = name "matches" string  -- matches
            | name "missing"         -- missing
            | name "over" number     -- over
            | name "in" string       -- currency
  Action = "set" name string               -- set
         | "normalize" name                -- normalize
         | name "from" name Except?        -- company
         | "flag" name "for" name string   -- flag
  Except = "except" NonemptyListOf<string, ",">

  target = ("ticket" | "contact" | "invoice") ~idChar
  keyword = ("rule" | "on" | "when" | "then" | "and" | "matches" | "missing"
            | "over" | "in" | "set" | "normalize" | "from" | "except"
            | "flag" | "for" | "ticket" | "contact" | "invoice") ~idChar
  name = ~keyword letter alnum*
  id = ~keyword lower idChar*
  idChar = alnum | "-"
  string = "\"" strChar* "\""
  strChar = "\\" any         -- escape
          | ~"\"" ~"\n" any  -- plain
  number = digit+ ("." digit+)?
  space += comment
  comment = "#" (~"\n" any)*
}
`;

const grammar = ohmGrammar(RULE_GRAMMAR);

// What the semantics build: a rule as src/lib/rules.ts's schema reads it.
export type RuleObject = {
  id: string;
  on: string;
  description: string;
  when: Record<string, unknown>[];
  then: Record<string, unknown>[];
};

const listOf = (node: Node) =>
  node.asIteration().children.map((child: Node) => child.value());

// Ohm checks each action's arity against its production, so every child is
// named, used or not.
const semantics = grammar.createSemantics().addOperation<unknown>("value", {
  File(rules) {
    return rules.children.map((rule) => rule.value());
  },
  Rule(_rule, id, _on, target, description, _when, conditions, _then, actions) {
    return {
      id: id.sourceString,
      on: target.sourceString,
      description: description.value(),
      when: listOf(conditions),
      then: listOf(actions),
    };
  },
  Condition_matches(field, _matches, pattern) {
    return { field: field.sourceString, matches: pattern.value() };
  },
  // eslint-disable-next-line @typescript-eslint/no-unused-vars -- Ohm counts it
  Condition_missing(field, _missing) {
    return { field: field.sourceString, missing: true };
  },
  Condition_over(field, _over, number) {
    return { field: field.sourceString, over: Number(number.sourceString) };
  },
  Condition_currency(field, _in, code) {
    return { field: field.sourceString, currency: code.value() };
  },
  Action_set(_set, field, value) {
    return { set: { [field.sourceString]: value.value() } };
  },
  Action_normalize(_normalize, field) {
    return { normalizePhone: field.sourceString };
  },
  Action_company(to, _from, from, except) {
    return {
      companyFromEmail: {
        from: from.sourceString,
        to: to.sourceString,
        except: except.children[0]?.value() ?? [],
      },
    };
  },
  Except(_except, domains) {
    return listOf(domains);
  },
  Action_flag(_flag, field, _for, team, reason) {
    return {
      flag: {
        field: field.sourceString,
        for: team.sourceString,
        reason: reason.value(),
      },
    };
  },
  // eslint-disable-next-line @typescript-eslint/no-unused-vars -- Ohm counts it
  string(_open, chars, _close) {
    return chars.children.map((char) => char.value()).join("");
  },
  strChar_escape(_backslash, char) {
    const escaped = char.sourceString;
    return escaped === '"' || escaped === "\\" ? escaped : `\\${escaped}`;
  },
  strChar_plain(char) {
    return char.sourceString;
  },
});

// Parses rules written in the language, or throws with the line and the
// column where the text stops being a rule, after the file's name.
export function parseRuleText(
  text: string,
  source = "the rules",
): RuleObject[] {
  const match = grammar.match(text);
  if (match.failed()) throw new Error(`${source}: ${match.shortMessage}`);
  return semantics(match).value() as RuleObject[];
}

// A string as the language quotes it: a quote and a backslash escaped.
const quoted = (text: string) =>
  `"${text.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;

function condition(entry: Record<string, unknown>): string {
  const field = String(entry.field);
  if ("matches" in entry)
    return `${field} matches ${quoted(String(entry.matches))}`;
  if ("missing" in entry) return `${field} missing`;
  if ("over" in entry) return `${field} over ${String(entry.over)}`;
  if ("currency" in entry)
    return `${field} in ${quoted(String(entry.currency))}`;
  throw new Error(
    `No condition of the language reads ${JSON.stringify(entry)}.`,
  );
}

function action(entry: Record<string, unknown>): string {
  if ("set" in entry) {
    return Object.entries(entry.set as Record<string, string>)
      .map(([field, value]) => `set ${field} ${quoted(value)}`)
      .join(" and ");
  }
  if ("normalizePhone" in entry)
    return `normalize ${String(entry.normalizePhone)}`;
  if ("companyFromEmail" in entry) {
    const {
      from,
      to,
      except = [],
    } = entry.companyFromEmail as {
      from: string;
      to: string;
      except?: string[];
    };
    return `${to} from ${from}${except.length > 0 ? ` except ${except.map(quoted).join(", ")}` : ""}`;
  }
  if ("flag" in entry) {
    const flag = entry.flag as { field: string; for: string; reason: string };
    return `flag ${flag.field} for ${flag.for} ${quoted(flag.reason)}`;
  }
  throw new Error(`No action of the language reads ${JSON.stringify(entry)}.`);
}

// One rule written back as the language, on 3 lines.
export function printRule(rule: RuleObject): string {
  return [
    `rule ${rule.id} on ${rule.on} ${quoted(rule.description)}`,
    `  when ${rule.when.map(condition).join(" and ")}`,
    `  then ${rule.then.map(action).join(" and ")}`,
  ].join("\n");
}

// A table written back as the language, a blank line between rules, which
// parseRuleText reads back as the same table.
export function printRules(rules: readonly RuleObject[]): string {
  return rules.length === 0 ? "" : `${rules.map(printRule).join("\n\n")}\n`;
}
