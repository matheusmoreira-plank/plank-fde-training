import { describe, expect, test } from "vitest";
import { z } from "zod";
import {
  DOCUMENT_KINDS,
  EMAIL_INTENTS,
  type DocumentKind,
  schemas,
  WORKPLACES,
} from "@/lib/document-model";

type JsonSchema = {
  type?: string | string[];
  description?: string;
  properties?: Record<string, JsonSchema>;
  required?: string[];
  additionalProperties?: boolean;
  items?: JsonSchema;
  anyOf?: JsonSchema[];
};

// Every object node in a JSON Schema, with its path.
function objects(node: JsonSchema, path = "$"): [string, JsonSchema][] {
  const found: [string, JsonSchema][] = [];
  if (node.properties) found.push([path, node]);
  for (const [key, child] of Object.entries(node.properties ?? {})) {
    found.push(...objects(child, `${path}.${key}`));
  }
  if (node.items) found.push(...objects(node.items, `${path}[]`));
  for (const option of node.anyOf ?? []) found.push(...objects(option, path));
  return found;
}

function described(node: JsonSchema): boolean {
  return Boolean(node.description) || (node.anyOf ?? []).some(described);
}

// A document of each kind, as the model might return it.
const samples: Record<DocumentKind, unknown> = {
  invoice: {
    vendor: "Acme Supplies Co.",
    vendorEmail: "billing@acme.example",
    vendorPhone: null,
    number: "INV-4471",
    issued: "2026-11-02",
    due: "2026-12-02",
    currency: "USD",
    lines: [
      { description: "Toner", quantity: 4, unitPrice: 89.5, amount: 358 },
      { description: "Delivery", quantity: null, unitPrice: null, amount: 25 },
    ],
    subtotal: 383,
    tax: 30.64,
    total: 413.64,
    terms: "Net 30",
    paid: false,
  },
  email: {
    from: "Dana Ortiz <dana@example.com>",
    to: ["support@workbot.example"],
    subject: "Order 4471 arrived damaged",
    intent: "complaint",
    actions: ["Send 2 replacement monitors"],
    urgency: "high",
  },
  letter: {
    from: "Maria Lopes",
    to: null,
    date: "2026-12-01",
    subject: "Visitor registration form",
    summary: "A visitor registers for a site visit.",
    fields: [{ name: "Visitor name", value: "Maria Lopes" }],
    requested: ["A visitor badge for 3 December"],
  },
  job: {
    title: "Warehouse associate",
    company: "Fernsby Supply Co.",
    location: "Porto",
    salary: { min: 18, max: 21, currency: "EUR", period: "hour" },
    requirements: ["Forklift licence"],
    responsibilities: ["Pick and pack orders"],
    workplace: "onsite",
  },
  contract: {
    title: "Subscription Agreement",
    parties: [
      { name: "Fernsby Supply Co.", role: "customer" },
      { name: "Lumen Analytics Inc.", role: "provider" },
    ],
    effective: "2027-01-01",
    end: "2027-12-31",
    renewal: "For 1-year terms unless either party gives notice",
    obligations: [
      { party: "Lumen Analytics Inc.", obligation: "Keep the service up" },
    ],
    termination: { noticeDays: 60, causes: ["Material breach"] },
    governingLaw: "California",
    changes: [
      { kind: "deletion", text: "Delaware" },
      { kind: "insertion", text: "California" },
    ],
  },
};

describe("the document schemas", () => {
  test("cover the 5 kinds", () => {
    expect(Object.keys(schemas)).toEqual([...DOCUMENT_KINDS]);
  });

  test.each(DOCUMENT_KINDS)(
    "%s: every field required and described, and every object closed, as OpenAI's strict mode needs",
    (kind) => {
      const json = z.toJSONSchema(schemas[kind]) as JsonSchema;

      for (const [path, node] of objects(json)) {
        const keys = Object.keys(node.properties ?? {});
        expect(node.required, path).toEqual(keys);
        expect(node.additionalProperties, path).toBe(false);
        for (const key of keys) {
          expect(described(node.properties![key]), `${path}.${key}`).toBe(true);
        }
      }
    },
  );

  test.each(DOCUMENT_KINDS)("%s: a sample record parses", (kind) => {
    expect(schemas[kind].parse(samples[kind])).toEqual(samples[kind]);
  });

  test("describe each enum value in words the model can apply", () => {
    const json = z.toJSONSchema(schemas.email) as JsonSchema;
    const intent = json.properties!.intent.description ?? "";
    for (const value of EMAIL_INTENTS) expect(intent).toContain(`${value}:`);
    // A complaint stays a complaint when it asks for a fix.
    expect(intent).toMatch(
      /complaint: something went wrong.*even when they ask for a fix/,
    );
    const workplace =
      (z.toJSONSchema(schemas.job) as JsonSchema).properties!.workplace
        .description ?? "";
    for (const value of WORKPLACES) expect(workplace).toContain(`${value}:`);
  });

  test("take a job posting that doesn't say where the work happens", () => {
    const unsaid = { ...(samples.job as object), workplace: null };

    expect(schemas.job.parse(unsaid)).toEqual(unsaid);
  });

  test("turn down a record that breaks the schema", () => {
    const wrong = { ...(samples.email as object), intent: "angry" };

    expect(schemas.email.safeParse(wrong).success).toBe(false);
  });
});
