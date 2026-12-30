import { describe, expect, test, vi } from "vitest";
import { customer } from "@/lib/customer";
import {
  applyRules,
  companyFromDomain,
  e164,
  loadRules,
  parseRules,
  phonesIn,
  rules,
} from "@/lib/rules";

// The deployed table as objects, as the old JSON file held it.
const file = { rules: structuredClone([...rules]) };

// The deployed table, run on the tests' fixed customer, whose teams the
// deployed customer's include (vitest.setup.ts).
const only = (id: string) => rules.filter((entry) => entry.id === id);

const contact = (fields: Record<string, unknown>) => ({
  name: "Ana Costa",
  email: null,
  phone: null,
  company: null,
  ...fields,
});

describe("the rule table", () => {
  test("holds 7 rules, each id once, each team the customer's", () => {
    expect(rules.map((entry) => entry.id)).toEqual([
      "phone-e164",
      "company-from-email",
      "route-finance",
      "route-support",
      "route-operations",
      "invoice-over-5000",
      // Proposed by the model with pnpm rule, and approved (Day 29).
      "route-it",
    ]);
    expect(new Set(rules.map((entry) => entry.id)).size).toBe(rules.length);
  });

  test("parses on the deployed customer too", async () => {
    const { customer: deployed } =
      await vi.importActual<typeof import("@/lib/customer")>("@/lib/customer");

    expect(loadRules(deployed, "fieldstone-supply")).toHaveLength(7);
  });

  // A team id is lowercase letters alone (src/lib/customer.ts), so one
  // with hyphens is no customer's.
  test("refuses an id named twice, or a team the customer doesn't have", () => {
    const [first, second] = file.rules;

    expect(() =>
      parseRules({ rules: [first, { ...second, id: first?.id }] }),
    ).toThrow(`"phone-e164" names 2 rules; each id names one.`);
    expect(() =>
      parseRules({
        rules: [
          {
            ...file.rules[2],
            then: [{ set: { team: "no-such-team" } }],
          },
        ],
      }),
    ).toThrow(
      `"no-such-team" names no team; the teams are ${customer.teams.map((team) => team.id).join(", ")}.`,
    );
    expect(() =>
      parseRules({
        rules: [
          {
            ...file.rules[5],
            then: [
              { flag: { field: "total", for: "no-such-team", reason: "x" } },
            ],
          },
        ],
      }),
    ).toThrow(`"no-such-team" names no team`);
    expect(() =>
      parseRules({
        rules: [{ ...first, when: [{ field: "phone", matches: "(unclosed" }] }],
      }),
    ).toThrow("Not a regular expression.");
    // An invoice's rules only flag, as the record extracted is the one filed.
    expect(() =>
      parseRules({
        rules: [{ ...file.rules[5], then: [{ set: { currency: "EUR" } }] }],
      }),
    ).toThrow(
      `"invoice-over-5000" changes an invoice, whose rules only flag a field.`,
    );
    // An action writes only what it rightly can: a ticket's labels are a
    // list, and its team comes from the customer's.
    expect(() =>
      parseRules({
        rules: [{ ...file.rules[2], then: [{ set: { labels: "urgent" } }] }],
      }),
    ).toThrow(
      `"route-finance" writes "labels", which this action can't write on a ticket.`,
    );
    expect(() =>
      parseRules({
        rules: [
          {
            ...file.rules[2],
            then: [{ companyFromEmail: { from: "title", to: "team" } }],
          },
        ],
      }),
    ).toThrow(
      `"route-finance" writes "team", which this action can't write on a ticket.`,
    );
    // A flag names a field the review form shows.
    expect(() =>
      parseRules({
        rules: [
          {
            ...file.rules[5],
            then: [{ flag: { field: "review", for: "finance", reason: "x" } }],
          },
        ],
      }),
    ).toThrow(
      `"invoice-over-5000" flags "review", which is no field of an invoice's to check.`,
    );
    // A condition fits its field: a number over a bound, a currency's text.
    expect(() =>
      parseRules({
        rules: [
          {
            ...file.rules[5],
            when: [{ field: "currency", over: 5000 }],
          },
        ],
      }),
    ).toThrow(
      `"invoice-over-5000" tests "currency", a text field, in a way it can't hold.`,
    );
    expect(() =>
      parseRules({
        rules: [
          {
            ...file.rules[5],
            when: [{ field: "total", currency: "USD" }],
          },
        ],
      }),
    ).toThrow(
      `"invoice-over-5000" tests "total", a number field, in a way it can't hold.`,
    );
    // A currency is a real one's code, or the rule would never hold.
    expect(() =>
      parseRules({
        rules: [
          {
            ...file.rules[5],
            when: [{ field: "currency", currency: "UDS" }],
          },
        ],
      }),
    ).toThrow("Not a currency's ISO 4217 code.");
    // A field a kind has no field of, as a misspelled total, fails.
    expect(() =>
      parseRules({
        rules: [
          {
            ...file.rules[5],
            when: [{ field: "totla", over: 5000 }],
          },
        ],
      }),
    ).toThrow(`"invoice-over-5000" names "totla", a field no invoice has`);
    // Only an invoice has a review for a flag to join.
    expect(() =>
      parseRules({
        rules: [
          {
            ...file.rules[2],
            then: [{ flag: { field: "title", for: "finance", reason: "x" } }],
          },
        ],
      }),
    ).toThrow(
      `"route-finance" flags a ticket, which has no review; only an invoice's rules flag.`,
    );
  });
});

describe("phone-e164", () => {
  test("writes a phone of 7 digits or more in E.164, and keeps the change", () => {
    const { record, changes } = applyRules(
      "contact",
      contact({ phone: "(415) 555-0132" }),
      only("phone-e164"),
    );

    expect(record.phone).toBe("+14155550132");
    expect(changes).toEqual([
      {
        rule: "phone-e164",
        field: "phone",
        from: "(415) 555-0132",
        to: "+14155550132",
      },
    ]);
  });

  test("keeps a phone's extension after its E.164 form", () => {
    expect(
      applyRules(
        "contact",
        contact({ phone: "(415) 555-0132 ext. 42" }),
        only("phone-e164"),
      ).record.phone,
    ).toBe("+14155550132 ext. 42");
  });

  test("leaves a phone with no country to read, or one in E.164 already", () => {
    for (const phone of ["912 345 678", "555-0132", "+351912345678", null]) {
      expect(
        applyRules("contact", contact({ phone }), only("phone-e164")).changes,
      ).toEqual([]);
    }
  });
});

describe("e164", () => {
  test("keeps a country's code, and reads 10 digits as North American", () => {
    expect(
      [
        "+351 912 345 678",
        "00351 912 345 678",
        "(415) 555-0132",
        "415.555.0132",
        "1-415-555-0132",
        "+1 (415) 555-0132 ext. 89",
        "+44 20 7946 0958",
        "+44 (0)20 7946 0958",
        "+44 (0) 20 7946 0958",
        "(+351) 912 345 678",
        "(00351) 912 345 678",
      ].map(e164),
    ).toEqual([
      "+351912345678",
      "+351912345678",
      "+14155550132",
      "+14155550132",
      "+14155550132",
      "+14155550132",
      "+442079460958",
      "+442079460958",
      "+442079460958",
      "+351912345678",
      "+351912345678",
    ]);
  });

  test("reads an extension after a colon, and gives no form to a phone with other text", () => {
    expect(e164("+1 (415) 555-0132 ext: 42")).toBe("+14155550132");
    expect(e164("+1 (415) 555-0132 x. 42")).toBe("+14155550132");
    expect(
      [
        "+1 (415) 555-0132 option 4",
        "+1 415 555 0132, or 0133",
        "call +1 415",
      ].map(e164),
    ).toEqual([undefined, undefined, undefined]);
  });

  test("gives North America's code its 10 digits alone", () => {
    expect(
      ["+1 415 555 0132 54", "+1 415 555", "+1 015 555 0132"].map(e164),
    ).toEqual([undefined, undefined, undefined]);
  });

  test("gives no form to a phone with a slash, which may join 2 numbers", () => {
    expect(["+1 415 555 0132 / 0133", "415/555/0132"].map(e164)).toEqual([
      undefined,
      undefined,
    ]);
  });

  test("gives no form to a text with a plus sign past its start", () => {
    expect(
      ["+351 912 345 678 / +123", "912 345 678 +1", "++351 912 345 678"].map(
        e164,
      ),
    ).toEqual([undefined, undefined, undefined]);
    expect(e164("(+351) 912 345 678")).toBe("+351912345678");
  });

  test("keeps a trunk 0 with no country's code before it", () => {
    expect(e164("(0)20 7946 0958")).toBeUndefined();
    expect(e164("+44 (0)20 7946 0958")).toBe("+442079460958");
    expect(e164("(+44) (0)20 7946 0958")).toBe("+442079460958");
    expect(e164("+44-(0)20-7946-0958")).toBe("+442079460958");
    expect(e164("+(44) (0)20 7946 0958")).toBe("+442079460958");
    expect(e164("+44.(0)20.7946.0958")).toBe("+442079460958");
    // A 0 in brackets past the code's place is a digit of the number.
    expect(e164("+44 20 7946 (0)958")).toBe("+442079460958");
  });

  test("reads a document's hyphens as plain ones", () => {
    expect(e164("+1 (415) 555\u20110132")).toBe("+14155550132");
    expect(e164("415\u2013555\u20130132")).toBe("+14155550132");
  });

  test("gives no form to a number that names no country", () => {
    expect(
      ["912 345 678", "0212 345 678", "555-0132", "+12", "+0 123 4567"].map(
        e164,
      ),
    ).toEqual([undefined, undefined, undefined, undefined, undefined]);
  });
});

describe("phonesIn", () => {
  const read = (text: string) => phonesIn(text);

  test("takes a text's phones in E.164, and leaves its dates and numbers", () => {
    expect(
      read("Acme (415) 555-0132, or +351 912 345 678 by 2026-12-30"),
    ).toMatchObject({
      phones: ["+14155550132", "+351912345678"],
      rest: "Acme or by 2026-12-30",
    });
    expect(read("INV-4471 for 912 345 678")).toMatchObject({
      phones: [],
      rest: "INV-4471 for 912 345 678",
    });
  });

  test("leaves digits inside an email or a word", () => {
    for (const text of [
      "4155550132@example.com",
      "ana.4155550132@example.com",
      "acct4155550132",
      // A login's digits after a hyphen are the login's.
      "agent-4155550132",
      "4155550132-agent",
      // A phone's digits that start an email's name stay the email's.
      "4155550132.sales@example.com",
    ]) {
      expect(read(text)).toMatchObject({ phones: [], rest: text });
    }
    expect(read("(415) 555-0132 or 4155550132.ap@x.example")).toMatchObject({
      phones: ["+14155550132"],
      rest: "or 4155550132.ap@x.example",
    });
    expect(read("call 415.555.0132.")).toMatchObject({
      phones: ["+14155550132"],
      rest: "call",
    });
  });

  test("takes a country's code in brackets, and the brackets around a whole phone", () => {
    expect(read("Rui (+351) 912 345 678").phones).toEqual(["+351912345678"]);
    expect(read("Rui (+351 912 345 678)")).toMatchObject({
      phones: ["+351912345678"],
      rest: "Rui",
    });
    expect(read("(call +351 912 345 678)")).toMatchObject({
      phones: ["+351912345678"],
      rest: "(call",
    });
  });

  test("takes an extension with its number, as the stored phone has none", () => {
    for (const text of [
      "(415 555 0132 ext. 42)",
      "(415) 555-0132 ext. 42",
      "415 555 0132 x7",
      "+1 (415) 555-0132 ext: 42",
    ]) {
      expect(read(text)).toMatchObject({ phones: ["+14155550132"], rest: "" });
    }
  });

  test("keeps a document's hyphen outside a phone as typed", () => {
    expect(read("Smith\u2013Jones +1 (415) 555\u20110132")).toMatchObject({
      phones: ["+14155550132"],
      rest: "Smith\u2013Jones",
    });
  });

  test("keeps punctuation a phone didn't leave", () => {
    expect(read("Smith & Jones")).toMatchObject({
      phones: [],
      rest: "Smith & Jones",
    });
    expect(read("_ (415) 555-0132.")).toMatchObject({
      phones: ["+14155550132"],
      rest: "_",
    });
  });

  test("takes 2 phones side by side, each whole", () => {
    expect(read("415 555 0132 555 415 0132")).toMatchObject({
      phones: ["+14155550132", "+15554150132"],
      rest: "",
    });
  });

  test("reads no phone in a home number led by its trunk 0", () => {
    expect(read("0 20 7946 0958")).toMatchObject({ phones: [] });
    expect(read("(0) 20 7946 0958")).toMatchObject({ phones: [] });
  });

  test("leaves a number before or after a phone its own", () => {
    expect(read("Studio 54 (415) 555-0132")).toMatchObject({
      phones: ["+14155550132"],
      rest: "Studio 54",
    });
    expect(read("+1 415 555 0132 54 Studio")).toMatchObject({
      phones: ["+14155550132"],
      typed: ["+1 415 555 0132"],
      rest: "54 Studio",
    });
  });
});

describe("company-from-email", () => {
  test("gives a contact without a company its email's domain, as a label", () => {
    const { record, changes } = applyRules(
      "contact",
      contact({ email: "billing@brightline-retail.com" }),
      only("company-from-email"),
    );

    expect(record.company).toBe("Brightline Retail");
    expect(changes).toEqual([
      {
        rule: "company-from-email",
        field: "company",
        from: null,
        to: "Brightline Retail",
      },
    ]);
  });

  test("keeps a company the record names, and gives none from a mail provider", () => {
    expect(
      applyRules(
        "contact",
        contact({ email: "ana@acme.example", company: "Acme Supplies" }),
        only("company-from-email"),
      ).changes,
    ).toEqual([]);
    expect(
      applyRules(
        "contact",
        contact({ email: "ana.costa@gmail.com" }),
        only("company-from-email"),
      ).changes,
    ).toEqual([]);
  });

  test("reads the domain's own label, past a country's second level", () => {
    expect(
      [
        "ap@cascadiamillwork.com",
        "ana@billing.acme.co.uk",
        "accounts@brightline.ltd.uk",
        "ana@billing.net.com",
        "rui@mail.sapo.pt",
        "no-domain",
      ].map((email) => companyFromDomain(email, ["sapo.pt"])),
    ).toEqual([
      "Cascadiamillwork",
      "Acme",
      "Brightline",
      "Net",
      undefined,
      undefined,
    ]);
  });
});

describe("the routing rules", () => {
  const ticket = (fields: Record<string, unknown>) => ({
    title: "",
    team: null,
    ...fields,
  });

  test("route a ticket without a team by its title's words, each alone", () => {
    expect(
      [
        ["route-finance", "Refund for order 1182 not received"],
        ["route-support", "Customer can't sign in to the portal"],
        ["route-operations", "Label printer in the Porto warehouse jams"],
      ].map(
        ([id, title]) =>
          applyRules("ticket", ticket({ title }), only(id ?? "")).record.team,
      ),
    ).toEqual(["finance", "support", "operations"]);
  });

  test("run in order, so the first that matches gives the team", () => {
    const { record, changes } = applyRules(
      "ticket",
      ticket({ title: "Invoice for the Porto warehouse's new printer" }),
    );

    expect(record.team).toBe("finance");
    expect(changes).toEqual([
      { rule: "route-finance", field: "team", from: null, to: "finance" },
    ]);
  });

  test("send no payroll to finance, as the customer gives payroll to People", () => {
    expect(
      applyRules("ticket", ticket({ title: "December payroll failed" }))
        .changes,
    ).toEqual([]);
  });

  test("leave a ticket that has a team, and one whose title names none", () => {
    expect(
      applyRules("ticket", ticket({ title: "Printer jams", team: "it" }))
        .changes,
    ).toEqual([]);
    expect(
      applyRules(
        "ticket",
        ticket({ title: "Payroll export is late for the support team" }),
      ).changes,
    ).toEqual([]);
  });

  test("read whole words, so a word inside another fires nothing", () => {
    expect(
      applyRules("ticket", ticket({ title: "Officeholder list is stale" }))
        .changes,
    ).toEqual([]);
  });
});

describe("invoice-over-5000", () => {
  const FLAG = {
    rule: "invoice-over-5000",
    field: "total",
    for: "finance",
    reason: "over $5,000, which the finance lead approves",
  };
  const invoice = (fields: Record<string, unknown>) => ({
    currency: "USD",
    total: 1200,
    review: [] as string[],
    ...fields,
  });

  test("flags an invoice over $5,000 for review, for finance", () => {
    const { record, changes, flags } = applyRules(
      "invoice",
      invoice({ total: 6200, review: ["due"] }),
    );

    expect(record.review).toEqual(["due", "total"]);
    expect(changes).toEqual([
      {
        rule: "invoice-over-5000",
        field: "review",
        from: ["due"],
        to: ["due", "total"],
      },
    ]);
    expect(flags).toEqual([FLAG]);
  });

  test("reads US dollars in any case, as $, and with space around", () => {
    for (const currency of [
      "usd",
      "USD ",
      " US$",
      "$",
      // A currency in no code of another is held: a reading in doubt.
      "US Dollars",
      "dollars",
      "UDS",
      "UNK",
    ]) {
      expect(
        applyRules("invoice", invoice({ total: 6000, currency })).flags,
      ).toHaveLength(1);
    }
  });

  test("leaves one at $5,000 or under, or in another currency", () => {
    for (const fields of [
      { total: 5000 },
      { total: 9000, currency: "EUR" },
      { total: 9000, currency: "gbp " },
    ]) {
      expect(applyRules("invoice", invoice(fields))).toMatchObject({
        changes: [],
        flags: [],
      });
    }
  });

  test("flags one whose total is to check already, with no change to the list", () => {
    expect(
      applyRules("invoice", invoice({ total: 9000, review: ["total"] })),
    ).toMatchObject({ changes: [], flags: [FLAG] });
  });
});

describe("applyRules", () => {
  test("runs only a kind's rules, and leaves the record it was given as it was", () => {
    const given = contact({ phone: "(415) 555-0132" });

    const { changes } = applyRules("ticket", given);

    expect(changes).toEqual([]);
    expect(applyRules("contact", given).record.phone).toBe("+14155550132");
    expect(given.phone).toBe("(415) 555-0132");
  });

  test("runs each rule on the record as the ones before it left it", () => {
    const table = parseRules({
      rules: [
        {
          id: "set-email",
          on: "contact",
          description: "An email for the next rule.",
          when: [{ field: "email", missing: true }],
          then: [{ set: { email: "ap@northwind-traders.com" } }],
        },
        file.rules[1],
      ],
    });

    expect(
      applyRules("contact", contact({}), table).changes.map(
        (change) => change.rule,
      ),
    ).toEqual(["set-email", "company-from-email"]);
  });
});
