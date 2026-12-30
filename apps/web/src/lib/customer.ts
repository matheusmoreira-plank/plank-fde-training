import { z } from "zod";
import { EMAIL_INTENTS } from "@/lib/document-model";
import { SECTIONS } from "@/lib/knowledge-model";
// content/ sits beside src/, outside the @/ alias.
import { config } from "@/lib/config";
import { CUSTOMER_FILES } from "@/lib/generated/customers";

// What varies from one customer to the next, in one file the code reads:
// content/customer.json. The prompts, triage, the request model and the
// filing rules take the company, its teams and the assistant's name from it,
// so a new customer is a new file, not an edit to the code. The schema
// parses the file when this module loads, so a wrong file fails at start,
// not at the first request. Configuration is for what varies, not for
// logic: the tools, the document schemas, the workflows and the request's
// columns stay code. Components import this module through the request
// model, so the file goes into the browser bundle too: it holds nothing
// secret.

// A knowledge base document's path, its section and slug, such as one in
// faq.
const DOCUMENT = `(?:${SECTIONS.join("|")})/[a-z0-9-]+`;
const documentPath = z
  .string()
  .regex(
    new RegExp(`^${DOCUMENT}$`),
    "A document is a knowledge base section and a slug, such as faq/a-slug.",
  );

// A team's id, as requests store it and triage writes it.
const teamId = z
  .string()
  .regex(/^[a-z]+$/, "A team id is lowercase letters a to z only.");

export const customerSchema = z
  .object({
    company: z.object({
      name: z.string().min(1),
      // What the company is, as a phrase after its name, such as "a
      // software company with 2 offices".
      about: z.string().min(1),
    }),
    // The assistant's name, as the models are told it, its replies are
    // labeled in their prompts and the pages show it.
    assistant: z.string().min(1),
    // The teams a request goes to, in the order the prompts name them, each
    // with what gets filed to it, as triage reads it.
    teams: z
      .array(
        z.object({
          id: teamId,
          label: z.string().min(1),
          owns: z.string().min(1),
        }),
      )
      .min(1),
    // The team for what the assistant hands on: security incidents, HR
    // matters and pay, the replies to customers, and the questions the
    // research analyst answers.
    handles: z.object({
      security: teamId,
      hr: teamId,
      customers: teamId,
      research: z.array(teamId).min(1),
    }),
    // Where a document of each kind is filed, and an email by what it asks.
    filing: z.object({
      invoice: teamId,
      email: z.record(z.enum(EMAIL_INTENTS), teamId),
      letter: teamId,
      job: teamId,
      contract: teamId,
    }),
    // The examples the prompts and the knowledge tools give, in the
    // customer's own terms: a request's title, a team someone works on, a
    // document and a section of its knowledge base, and phrases its
    // documents hold, for grep.
    examples: z.object({
      title: z.string().min(1).max(120),
      team: teamId,
      document: documentPath,
      section: z
        .string()
        .regex(
          new RegExp(`^${DOCUMENT}#\\S.*$`),
          "A section is a document's path, #, and one of its headings.",
        ),
      phrases: z.array(z.string().min(1)).min(1),
    }),
    // The knowledge base's sections a customer may read, through the public
    // web chat.
    customerSections: z.array(z.enum(SECTIONS)).min(1),
    // What the customer overrides of the product's settings
    // (content/defaults.json), which src/lib/settings.ts parses and resolves.
    settings: z.record(z.string(), z.unknown()).optional(),
  })
  .superRefine((customer, context) => {
    // A team, a research team or a section listed twice would be read
    // twice, such as a section's documents in the knowledge tools.
    const once = (
      values: readonly string[],
      path: (index: number) => (string | number)[],
      what: string,
    ) =>
      values.forEach((value, index) => {
        if (values.indexOf(value) !== index) {
          context.addIssue({
            code: "custom",
            path: path(index),
            message: `${what} "${value}" is named twice.`,
          });
        }
      });
    const ids = customer.teams.map((team) => team.id);
    once(ids, (index) => ["teams", index, "id"], "The team");
    once(
      customer.handles.research,
      (index) => ["handles", "research", index],
      "The research team",
    );
    once(
      customer.customerSections,
      (index) => ["customerSections", index],
      "The section",
    );
    // Every rule that names a team names one of the teams.
    const rules: [(string | number)[], string][] = [
      [["handles", "security"], customer.handles.security],
      [["handles", "hr"], customer.handles.hr],
      [["handles", "customers"], customer.handles.customers],
      ...customer.handles.research.map(
        (id, index): [(string | number)[], string] => [
          ["handles", "research", index],
          id,
        ],
      ),
      [["filing", "invoice"], customer.filing.invoice],
      ...Object.entries(customer.filing.email).map(
        ([intent, id]): [(string | number)[], string] => [
          ["filing", "email", intent],
          id,
        ],
      ),
      [["filing", "letter"], customer.filing.letter],
      [["filing", "job"], customer.filing.job],
      [["filing", "contract"], customer.filing.contract],
      [["examples", "team"], customer.examples.team],
    ];
    // The public chat's tools show the examples, so each is in a section a
    // customer may read.
    const examples: [string, string][] = [
      ["document", customer.examples.document],
      ["section", documentOf(customer.examples.section)],
    ];
    for (const [key, document] of examples) {
      const section = document.split("/")[0];
      if (!(customer.customerSections as string[]).includes(section)) {
        context.addIssue({
          code: "custom",
          path: ["examples", key],
          message: `"${document}" is in ${section}, which customers can't read; the customer sections are ${customer.customerSections.join(", ")}.`,
        });
      }
    }
    for (const [path, id] of rules) {
      if (!ids.includes(id)) {
        context.addIssue({
          code: "custom",
          path,
          message: `"${id}" names no team; the teams are ${ids.join(", ")}.`,
        });
      }
    }
  });

export type Customer = z.infer<typeof customerSchema>;

// Parses a customer's configuration, or throws with every problem in it.
export function parseCustomer(input: unknown): Customer {
  const parsed = customerSchema.safeParse(input);
  if (!parsed.success) {
    throw new Error(
      `The customer's file doesn't parse:\n${z.prettifyError(parsed.error)}`,
    );
  }
  return parsed.data;
}

// A customer's file in content/customers/, by its id, as CUSTOMER names it.
export function customerFile(id: string): unknown {
  const file = CUSTOMER_FILES[id];
  if (file === undefined) {
    throw new Error(
      `CUSTOMER names "${id}", and content/customers/ holds ${Object.keys(CUSTOMER_FILES).join(", ")}.`,
    );
  }
  return file;
}

// This deployment's customer: CUSTOMER's file, read when the app is built,
// so a tenant is a build (next.config.ts).
export const customer: Customer = parseCustomer(customerFile(config.customer));

// Words in a list, as a sentence joins them: "a", "a and b", "a, b and c".
export function phrase(words: readonly string[]): string {
  if (words.length <= 1) return words.join("");
  return `${words.slice(0, -1).join(", ")} and ${words.at(-1)}`;
}

// A team's label, by its id; the id itself for a team the configuration
// doesn't have.
export function teamLabel(of: Customer, id: string): string {
  return of.teams.find((team) => team.id === id)?.label ?? id;
}

// The document a section of the knowledge base belongs to: its path before
// the #.
export function documentOf(section: string): string {
  return section.split("#")[0];
}

// The teams' labels as one phrase, for the prompts, in the file's order.
export function teamList(of: Customer): string {
  return phrase(of.teams.map((team) => team.label));
}
