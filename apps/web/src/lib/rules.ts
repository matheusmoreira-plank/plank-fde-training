import { z } from "zod";
import { type Customer, customer } from "@/lib/customer";
import { schemas } from "@/lib/document-model";
import type { RuleChange } from "@/lib/ticket-model";
// content/ sits beside src/, outside the @/ alias.
import { config } from "@/lib/config";
import { CUSTOMER_RULES, PRODUCT_RULES } from "@/lib/generated/rules";
import { parseRuleText } from "@/lib/rule-language";

// Rules before the model: what has a right answer, such as a phone's form,
// a company from an email's domain, a team from a title's words or an
// invoice a person must see, is an ordered table of conditions and actions
// in content/rules.rules and the customer's own, which runs on a record before the model reads it.
// Each rule sees the record as the rules before it left it, and every
// change it makes is kept with the record as its audit (RuleChange): the
// rule, the field, and the value before and after. A rule that fires and
// changes nothing writes nothing. The table parses when this module loads,
// so a wrong one fails at start: an id names one rule, and a team is one of
// content/customer.json's.

// What a rule runs on: a ticket, a contact, or an invoice's record with the
// fields to check beside it, as review.
export const RULE_TARGETS = ["ticket", "contact", "invoice"] as const;
export type RuleTarget = (typeof RULE_TARGETS)[number];

const field = z.string().min(1);

// A pattern, matched with no regard to case; one that isn't a regular
// expression fails the parse.
const pattern = z
  .string()
  .min(1)
  .refine((source) => {
    try {
      new RegExp(source, "i");
      return true;
    } catch {
      return false;
    }
  }, "Not a regular expression.");

// A field that matches a pattern, is missing (none, or blank), is a number
// over a bound, or is in a currency: that ISO 4217 code, or a reading no
// currency's code, as US Dollars or a misread UDS, so a reading in doubt
// counts as that currency and the rule holds.
const condition = z.union([
  z.strictObject({ field, matches: pattern }),
  z.strictObject({ field, missing: z.literal(true) }),
  z.strictObject({ field, over: z.number() }),
  z.strictObject({
    field,
    currency: z
      .string()
      .refine(
        (code) =>
          Intl.supportedValuesOf("currency").includes(code.toUpperCase()),
        "Not a currency's ISO 4217 code.",
      ),
  }),
]);

// Fields set to values; a phone in E.164; a company from an email's domain,
// unless the domain is one of the mail providers named; and a field flagged
// for a person, which joins the record's review list, for a team.
const action = z.union([
  z.strictObject({ set: z.record(field, z.string()) }),
  z.strictObject({ normalizePhone: field }),
  z.strictObject({
    companyFromEmail: z.strictObject({
      from: field,
      to: field,
      except: z.array(z.string().min(1)).default([]),
    }),
  }),
  z.strictObject({
    flag: z.strictObject({
      field,
      for: z.string().min(1),
      reason: z.string().min(1),
    }),
  }),
]);

const rule = z.strictObject({
  id: z
    .string()
    .regex(/^[a-z0-9-]+$/, "An id is lowercase letters, digits and hyphens."),
  on: z.enum(RULE_TARGETS),
  description: z.string().min(1),
  when: z.array(condition).min(1),
  then: z.array(action).min(1),
});
export type Rule = z.infer<typeof rule>;

// The fields a kind of record has, which a rule reads and writes: a
// ticket's and a contact's shapes (src/lib/unified.ts), and an invoice's
// schema with its fields to check, review. A rule naming another, as a
// misspelled totla, would never hold, and fails the parse.
export const FIELDS: Record<RuleTarget, readonly string[]> = {
  ticket: [
    "source",
    "key",
    "title",
    "body",
    "state",
    "assignee",
    "labels",
    "team",
    "link",
    "updatedAt",
  ],
  contact: ["source", "key", "name", "email", "phone", "company"],
  invoice: [...Object.keys(schemas.invoice.shape), "review"],
};

// The fields each action may write, by kind: a ticket's team, which the
// parse checks is the customer's, and a contact's text, its phone in E.164
// and its company from its email. Each holds text, as the actions write;
// an invoice's rules only flag.
const WRITABLE: Record<
  RuleTarget,
  {
    set: string[];
    normalizePhone: string[];
    companyFromEmail: { from: string[]; to: string[] };
  }
> = {
  ticket: {
    set: ["team"],
    normalizePhone: [],
    companyFromEmail: { from: [], to: [] },
  },
  contact: {
    set: ["name", "email", "phone", "company"],
    normalizePhone: ["phone"],
    companyFromEmail: { from: ["email"], to: ["company"] },
  },
  invoice: {
    set: [],
    normalizePhone: [],
    companyFromEmail: { from: [], to: [] },
  },
};

// The fields an action writes that its kind doesn't let it.
function unwritable(on: RuleTarget, act: Action): string[] {
  const allowed = WRITABLE[on];
  if ("set" in act) {
    return Object.keys(act.set).filter((name) => !allowed.set.includes(name));
  }
  if ("normalizePhone" in act) {
    return allowed.normalizePhone.includes(act.normalizePhone)
      ? []
      : [act.normalizePhone];
  }
  if ("companyFromEmail" in act) {
    const { from, to } = act.companyFromEmail;
    return [
      ...(allowed.companyFromEmail.from.includes(from) ? [] : [from]),
      ...(allowed.companyFromEmail.to.includes(to) ? [] : [to]),
    ];
  }
  return [];
}

// A field's kind, which a condition must fit: a number, text, or another
// (a list, as a ticket's labels or an invoice's lines). An invoice's comes
// from its schema; a ticket's and a contact's fields are text, but labels.
type Kind = "number" | "text" | "other";

function kindOf(type: z.ZodType): Kind {
  const base =
    type instanceof z.ZodNullable || type instanceof z.ZodOptional
      ? kindOf(type.unwrap() as z.ZodType)
      : undefined;
  if (base) return base;
  if (type instanceof z.ZodNumber) return "number";
  if (type instanceof z.ZodString || type instanceof z.ZodEnum) return "text";
  return "other";
}

function fieldKind(on: RuleTarget, name: string): Kind {
  if (on === "invoice") {
    const type = (schemas.invoice.shape as Record<string, z.ZodType>)[name];
    return type ? kindOf(type) : "other";
  }
  return name === "labels" ? "other" : "text";
}

// The conditions a kind of field can hold: a number over a bound, text in
// a currency, and either matched; any can be missing.
function fits(test: Condition, kind: Kind): boolean {
  if ("over" in test) return kind === "number";
  if ("currency" in test) return kind === "text";
  if ("matches" in test) return kind !== "other";
  return true;
}

// The fields a rule's conditions and actions name.
function fieldsOf(entry: Rule): string[] {
  return [
    ...entry.when.map((test) => test.field),
    ...entry.then.flatMap((act) =>
      "set" in act
        ? Object.keys(act.set)
        : "normalizePhone" in act
          ? [act.normalizePhone]
          : "companyFromEmail" in act
            ? [act.companyFromEmail.from, act.companyFromEmail.to]
            : [act.flag.field],
    ),
  ];
}

// The teams a rule's actions name: a team it sets, and the one a flag is
// for.
function teamsOf(entry: Rule): { team: string; at: number }[] {
  return entry.then.flatMap((act, at) =>
    "set" in act && act.set.team !== undefined
      ? [{ team: act.set.team, at }]
      : "flag" in act
        ? [{ team: act.flag.for, at }]
        : [],
  );
}

// Parses a rule table, or throws with every problem in it: an id named
// twice, a team the customer doesn't have, an invoice rule that does more
// than flag, or a flag on anything but an invoice.
export function parseRules(input: unknown, of: Customer = customer): Rule[] {
  const ids = of.teams.map((team) => team.id);
  const parsed = z
    .strictObject({ rules: z.array(rule) })
    .superRefine((table, context) => {
      const seen = new Set<string>();
      table.rules.forEach((entry, index) => {
        if (seen.has(entry.id)) {
          context.addIssue({
            code: "custom",
            path: ["rules", index, "id"],
            message: `"${entry.id}" names 2 rules; each id names one.`,
          });
        }
        seen.add(entry.id);
        for (const name of fieldsOf(entry)) {
          if (!FIELDS[entry.on].includes(name)) {
            context.addIssue({
              code: "custom",
              path: ["rules", index],
              message: `"${entry.id}" names "${name}", a field no ${entry.on} has; its fields are ${FIELDS[entry.on].join(", ")}.`,
            });
          }
        }
        for (const { team, at } of teamsOf(entry)) {
          if (!ids.includes(team)) {
            context.addIssue({
              code: "custom",
              path: ["rules", index, "then", at],
              message: `"${team}" names no team; the teams are ${ids.join(", ")}.`,
            });
          }
        }
        entry.when.forEach((test, at) => {
          const kind = fieldKind(entry.on, test.field);
          if (FIELDS[entry.on].includes(test.field) && !fits(test, kind)) {
            context.addIssue({
              code: "custom",
              path: ["rules", index, "when", at],
              message: `"${entry.id}" tests "${test.field}", a ${kind === "other" ? "list" : kind} field, in a way it can't hold.`,
            });
          }
        });
        entry.then.forEach((act, at) => {
          for (const name of unwritable(entry.on, act)) {
            context.addIssue({
              code: "custom",
              path: ["rules", index, "then", at],
              message: `"${entry.id}" writes "${name}", which this action can't write on a ${entry.on}.`,
            });
          }
        });
        // A flag names a field of the invoice's own, which the review form
        // shows, not its list of fields to check.
        entry.then.forEach((act, at) => {
          if ("flag" in act && !(act.flag.field in schemas.invoice.shape)) {
            context.addIssue({
              code: "custom",
              path: ["rules", index, "then", at],
              message: `"${entry.id}" flags "${act.flag.field}", which is no field of an invoice's to check.`,
            });
          }
        });
        // Only an invoice has a review a flag can join: a flag on a ticket
        // or a contact would be kept as a change no one acts on.
        if (entry.on !== "invoice") {
          entry.then.forEach((act, at) => {
            if ("flag" in act) {
              context.addIssue({
                code: "custom",
                path: ["rules", index, "then", at],
                message: `"${entry.id}" flags a ${entry.on}, which has no review; only an invoice's rules flag.`,
              });
            }
          });
        }
        // An invoice's rules only flag: the record a reader extracted is
        // the one filed, so a rule that changed it would be read and not
        // filed.
        if (entry.on === "invoice") {
          entry.then.forEach((act, at) => {
            if (!("flag" in act)) {
              context.addIssue({
                code: "custom",
                path: ["rules", index, "then", at],
                message: `"${entry.id}" changes an invoice, whose rules only flag a field.`,
              });
            }
          });
        }
      });
    })
    .safeParse(input);
  if (!parsed.success) {
    throw new Error(`The rules don't parse:\n${z.prettifyError(parsed.error)}`);
  }
  return parsed.data.rules;
}

// A customer's rules: the product's, which name no team, then the
// customer's own, read in the language and checked against its teams.
export function loadRules(of: Customer, id: string): Rule[] {
  return parseRules(
    {
      rules: [
        ...parseRuleText(PRODUCT_RULES, "content/rules.rules"),
        ...parseRuleText(
          CUSTOMER_RULES[id] ?? "",
          `content/customers/${id}.rules`,
        ),
      ],
    },
    of,
  );
}

// This deployment's rules.
export const rules: readonly Rule[] = loadRules(customer, config.customer);

// A phone in E.164: a plus sign, the country's code and the number, up to
// 15 digits. One written with its country's code, after a + or 00, keeps
// it; one of 10 digits in North America's shape, an area code and an
// exchange that each start from 2 to 9, is North American, with or without
// its leading 1. Any other names no country, so it has no E.164 form. An
// extension after the number isn't part of it, and a phone with anything
// else beside its digits, spaces, dots, dashes and brackets, or a plus sign
// past its start, has no form either, rather than one made of what it
// holds: a slash, as in +1 415 555 0132 / 0133, may join 2 numbers.
// An extension after a phone's number, as ext. 42, x7 or #3, after a
// comma, in brackets or with a closing bracket after it too, as in
// 415-555-0132, ext. 4, (415 555 0132 ext. 42) or 415 555 0132 (ext. 42).
const EXTENSION =
  /\s*,?\s*\(?\s*(?:ext\.?|extension|x|#)\s*[:.]?\s*(\d{1,6})\s*\)?\s*$/i;

// A phone's extension, or none.
export function extensionOf(phone: string): string | null {
  return EXTENSION.exec(plainHyphens(phone))?.[1] ?? null;
}

// A trunk 0 in brackets right after a country's code, as in +44 (0)20,
// +44-(0)20 or +(44) (0)20, and the code before it: a 0 in brackets
// anywhere else is the number's.
const TRUNK = /^(\s*\(?\s*(?:\+|00)\s*\(?\s*\d{1,3}\s*\)?)[\s.-]*\(\s*0\s*\)/;

// The hyphens a document's text may hold in a phone, as a non-breaking or
// an en dash, each read as a plain one.
const HYPHENS = /[\u2010-\u2015\u2212]/g;
export const plainHyphens = (text: string) => text.replace(HYPHENS, "-");

export function e164(given: string): string | undefined {
  const phone = plainHyphens(given);
  // A trunk 0 in brackets right after a country's code, as in +44 (0)20,
  // is dialed only at home; with no code, as (0)20 7946 0958, it names no
  // country, and stays, as does a 0 in brackets past the code's place.
  const number = phone.replace(TRUNK, "$1").replace(EXTENSION, "");
  if (/[^\d\s().+-]/.test(number)) return undefined;
  // A plus sign comes once, before the country's code, or the text holds
  // more than one phone.
  if (/\+/.test(number.replace(/^\s*\(?\s*\+/, ""))) return undefined;
  const digits = number.replace(/\D/g, "");
  // A country's code may sit in brackets, as in (+351) 912 345 678.
  const international = /^\s*\(?\s*(\+|00)/.exec(number);
  if (international) {
    const rest = international[1] === "00" ? digits.slice(2) : digits;
    // North America's code, 1, takes its 10 digits in their shape alone.
    if (rest.startsWith("1")) {
      return /^1[2-9]\d{2}[2-9]\d{6}$/.test(rest) ? `+${rest}` : undefined;
    }
    return rest.length >= 7 && rest.length <= 15 && !rest.startsWith("0")
      ? `+${rest}`
      : undefined;
  }
  const national =
    digits.length === 11 && digits.startsWith("1") ? digits.slice(1) : digits;
  return /^[2-9]\d{2}[2-9]\d{6}$/.test(national) ? `+1${national}` : undefined;
}

// A run of digits and the separators e164 reads (spaces, dots, dashes and
// brackets), 7 digits or more, that stands alone, not inside a word, nor
// joined to one by a hyphen, as a login's agent-4155550132 or
// 4155550132-agent, with an extension after it.
const PHONE_SPAN =
  /(?<![\w@.+(\u2010-\u2015\u2212-])\(?\s*\+?\s*\(?\s*\d[\d\s().\u2010-\u2015\u2212-]{5,}\d\)?(?:\s*,?\s*\(?\s*(?:ext\.?|extension|x|#)\s*[:.]?\s*\d{1,6})?\)?(?![\w@]|[\u2010-\u2015\u2212-]\w)/giu;

// A span's phone in E.164, and the words around it that aren't the
// phone's: a span may hold a number of its own before it or after it, as
// Studio 54 (415) 555-0132, or (415) 555-0132 54 Studio, so each run of
// its words is tried, the longest first, from the start. A bracket the
// phone closes goes with it; one it never opened stays.
function phoneOf(span: string):
  | {
      phone: string;
      typed: string;
      whole: string;
      before: string;
      after: string;
    }
  | undefined {
  const words = span.trim().split(/\s+/);
  for (let length = words.length; length > 0; length -= 1) {
    for (let start = 0; start + length <= words.length; start += 1) {
      // A number led by 0 before the run is a trunk prefix, as in 0 20 7946
      // 0958, a home number with no country: the run is part of it.
      if (/^\(?0[\d()]*$/.test(words[start - 1] ?? "")) continue;
      // As typed, its document's hyphens read as plain, as a stored phone
      // is matched with them.
      const typed = plainHyphens(words.slice(start, start + length).join(" "));
      const phone = e164(typed);
      if (!phone) continue;
      const unopened =
        (typed.match(/\)/g)?.length ?? 0) - (typed.match(/\(/g)?.length ?? 0);
      return {
        phone,
        typed,
        // The whole span as typed, for a phone stored as it, as 44 20 7946
        // 0958, of which a part alone reads as a phone.
        whole: plainHyphens(words.join(" ")),
        before: words.slice(0, start).join(" "),
        after: [
          ")".repeat(Math.max(0, unopened)),
          ...words.slice(start + length),
        ].join(" "),
      };
    }
  }
  return undefined;
}

// A text's phones in E.164, as the phone rule stores them, and the text
// without them, for a search that matches each phone whole and the rest
// as words. An email stays whole, a phone's digits before its @ too, so
// each is split off first and the rest read for phones.
// Where a phone was taken out of a text, so the punctuation it left after
// it, and only that, goes too.
const TAKEN = "\u0000";

export function phonesIn(text: string): {
  phones: string[];
  typed: string[];
  spans: string[];
  rest: string;
} {
  const phones: string[] = [];
  // Each phone as typed too, for one stored in a form with no E.164, and
  // the whole span it was read from.
  const typed: string[] = [];
  const spans: string[] = [];
  // Each span's phone, and the phones in the words around it, as a span may
  // hold 2 side by side, each matched whole.
  const take = (part: string): string =>
    part.replace(PHONE_SPAN, (span) => {
      const found = phoneOf(span);
      if (!found) return span;
      const before = take(found.before);
      phones.push(found.phone);
      typed.push(found.typed);
      spans.push(found.whole);
      return ` ${before} ${TAKEN} ${take(found.after)} `;
    });
  const rest = text
    .split(/(\S*@\S*)/)
    .map((part, index) => (index % 2 === 1 ? part : take(part)))
    .join("");
  // Punctuation alone that a phone left after it, as its full stop or a
  // bracket, isn't searched for; any other word is, as typed.
  const words = rest.split(/\s+/).filter(Boolean);
  return {
    phones,
    typed,
    spans,
    rest: words
      .filter(
        (word, index) =>
          word !== TAKEN &&
          !(!/[\p{L}\p{N}]/u.test(word) && words[index - 1] === TAKEN),
      )
      .join(" "),
  };
}

// The labels of a domain that say whose it is: a country's second level,
// as co.uk, ltd.uk or com.br, names no one. A short list, not the public
// suffix list, so a second level it lacks reads as the company.
const SECOND_LEVELS = new Set([
  "ac",
  "co",
  "com",
  "edu",
  "gov",
  "ltd",
  "net",
  "org",
  "plc",
]);

// A company's name from an email's domain, as a label, not a name: the
// domain's own label, its words split at hyphens and capitalized, so
// billing@brightline-retail.com is Brightline Retail, and
// cascadiamillwork.com Cascadiamillwork. None for a mail provider's domain,
// or one of its subdomains.
export function companyFromDomain(
  email: string,
  except: readonly string[] = [],
): string | undefined {
  const domain = email.split("@").at(-1)?.trim().toLowerCase();
  if (!domain || !email.includes("@")) return undefined;
  if (except.some((name) => domain === name || domain.endsWith(`.${name}`))) {
    return undefined;
  }
  const labels = domain.split(".").filter(Boolean);
  const top = labels.pop() ?? "";
  // A second level names no one only under a country's domain, as co.uk
  // or com.br: billing.net.com is net's.
  if (
    top.length === 2 &&
    labels.length > 1 &&
    SECOND_LEVELS.has(labels.at(-1) ?? "")
  ) {
    labels.pop();
  }
  const own = labels.at(-1);
  if (!own) return undefined;
  const words = own.split(/[-_]+/).filter(Boolean);
  return words.length > 0
    ? words.map((word) => word[0].toUpperCase() + word.slice(1)).join(" ")
    : undefined;
}

type Condition = z.infer<typeof condition>;
type Action = z.infer<typeof action>;

function missing(value: unknown): boolean {
  return (
    value === null ||
    value === undefined ||
    (typeof value === "string" && value.trim() === "")
  );
}

// The ISO 4217 codes the runtime knows, each a currency of its own.
const CURRENCIES = new Set(Intl.supportedValuesOf("currency"));

function holds(test: Condition, record: Record<string, unknown>): boolean {
  const value = record[test.field];
  if ("missing" in test) return missing(value);
  if ("over" in test) return typeof value === "number" && value > test.over;
  if ("currency" in test) {
    const code = typeof value === "string" ? value.trim().toUpperCase() : "";
    return code === test.currency.toUpperCase() || !CURRENCIES.has(code);
  }
  // A value is matched as written, less the space around it, as a model's
  // reading can leave some.
  return (
    (typeof value === "string" || typeof value === "number") &&
    new RegExp(test.matches, "i").test(String(value).trim())
  );
}

// The fields an action sets, and their new values, on the record as it is.
function outcome(
  act: Action,
  record: Record<string, unknown>,
): [string, unknown][] {
  if ("set" in act) return Object.entries(act.set);
  if ("normalizePhone" in act) {
    const value = record[act.normalizePhone];
    const normal = typeof value === "string" ? e164(value) : undefined;
    if (!normal || typeof value !== "string") return [];
    // An extension, which E.164 has no place for, stays after the number,
    // so lines on one switchboard stay apart.
    const extension = extensionOf(value);
    return [
      [act.normalizePhone, extension ? `${normal} ext. ${extension}` : normal],
    ];
  }
  if ("companyFromEmail" in act) {
    const { from, to, except } = act.companyFromEmail;
    const value = record[from];
    const company =
      typeof value === "string" ? companyFromDomain(value, except) : undefined;
    return company ? [[to, company]] : [];
  }
  const review = Array.isArray(record.review) ? record.review : [];
  return review.includes(act.flag.field)
    ? []
    : [["review", [...review, act.flag.field]]];
}

const same = (a: unknown, b: unknown) =>
  JSON.stringify(a) === JSON.stringify(b);

// A field a rule flagged for a person: the team it is for, and why.
export type Flag = { rule: string; field: string; for: string; reason: string };

// Runs the rules for a kind of record in their order, each on the record
// as the ones before it left it, and gives the record and each change. A
// rule fires when all its conditions hold; an action that leaves a field
// as it was is no change. Each flag a rule raised comes apart, with its
// team and reason, a field already to check too, which changes nothing.
export function applyRules<T extends Record<string, unknown>>(
  on: RuleTarget,
  record: T,
  table: readonly Rule[] = rules,
): { record: T; changes: RuleChange[]; flags: Flag[] } {
  let current: Record<string, unknown> = { ...record };
  const changes: RuleChange[] = [];
  const flags: Flag[] = [];
  for (const entry of table) {
    if (entry.on !== on || !entry.when.every((test) => holds(test, current))) {
      continue;
    }
    for (const act of entry.then) {
      if ("flag" in act) flags.push({ rule: entry.id, ...act.flag });
      for (const [name, to] of outcome(act, current)) {
        const from = current[name] ?? null;
        if (same(from, to)) continue;
        changes.push({ rule: entry.id, field: name, from, to });
        current = { ...current, [name]: to };
      }
    }
  }
  return { record: current as T, changes, flags };
}
