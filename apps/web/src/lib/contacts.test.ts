import { beforeEach, describe, expect, test, vi } from "vitest";
import { findContact } from "@/lib/contact-tools";
import {
  findContacts,
  listContacts,
  mapContacts,
  mapPeople,
  upsertContacts,
} from "@/lib/contacts";
import { query } from "@/lib/db";
import { saveDocument } from "@/lib/document-store";
import { FAKE_REPOSITORY, fakeGithub } from "@/lib/fixtures/fake-github";
import { githubEnabled, githubRepository } from "@/lib/github";
import { createRequest } from "@/lib/requests";
import { pullTickets } from "@/lib/tickets";
import { fromLogin, sourceOf, WORKBOT } from "@/lib/unified";

// The configured repository, which find_contact reads the people of.
vi.mock("@/lib/github", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/github")>()),
  githubEnabled: vi.fn(() => true),
  githubRepository: vi.fn(() => FAKE_REPOSITORY),
}));

beforeEach(async () => {
  await query("delete from contacts");
  await query("delete from documents");
  await query("delete from tickets");
  await query("delete from ticket_tombstones");
  await query("delete from syncs");
});

// Files a document on a request of its own.
async function filed(
  type: "invoice" | "email" | "letter" | "job",
  data: object,
) {
  const request = await createRequest({
    title: `A ${type}`,
    details: "",
    team: "finance",
    priority: "normal",
  });
  if (!request.ok) throw new Error("No request");
  return saveDocument({
    requestId: request.request.id,
    type,
    name: `${type}.pdf`,
    data,
    confidence: {},
    review: [],
  });
}

describe("mapContacts", () => {
  test("maps each document's sender, and a sender seen twice as one contact", async () => {
    await filed("invoice", {
      vendor: "Acme Supplies Co.",
      vendorEmail: "billing@acme.example",
      vendorPhone: null,
    });
    // The same sender again, now with a phone, and an email from another.
    await filed("invoice", {
      vendor: "Acme Supplies Co.",
      vendorEmail: "Billing@Acme.example",
      vendorPhone: "(555) 010-2030",
    });
    await filed("email", { from: "Ana Costa <ana@brightline-retail.example>" });
    await filed("job", { title: "Driver" });

    expect(await mapContacts()).toBe(2);

    expect(await listContacts()).toEqual([
      expect.objectContaining({
        id: `${WORKBOT}#billing@acme.example`,
        name: "Acme Supplies Co.",
        email: "billing@acme.example",
        phone: "(555) 010-2030",
        company: "Acme Supplies Co.",
      }),
      expect.objectContaining({
        id: `${WORKBOT}#ana@brightline-retail.example`,
        name: "Ana Costa",
      }),
    ]);
    // Mapped again, nothing changes.
    expect(await mapContacts()).toBe(0);
  });

  test("maps one sender for an address written 2 ways in 2 documents", async () => {
    await filed("email", { from: "Ana Costa <ana@brightline-retail.example>" });
    await filed("letter", {
      from: "Ana Costa (ana@brightline-retail.example)",
      fields: [{ name: "Phone", value: "+351 912 345 678" }],
    });

    await mapContacts();

    expect(await listContacts()).toEqual([
      expect.objectContaining({
        key: "ana@brightline-retail.example",
        name: "Ana Costa",
        phone: "+351912345678",
      }),
    ]);
  });

  test("finds a letter's writer by the organization in parentheses", async () => {
    await filed("letter", {
      from: "Ana Costa (Brightline Audits)",
      fields: [{ name: "Email", value: "ana@brightline.example" }],
    });
    await mapContacts();

    expect(await findContact.run({ words: "brightline audits" })).toBe(
      "Ana Costa (Brightline Audits), <ana@brightline.example>, at Brightline",
    );
  });

  test("finds no one by a former address in a sender's comment", async () => {
    await filed("email", {
      from: "Ana Costa (formerly ana@old.example) <ana@new.example>",
    });
    await mapContacts();

    expect(await findContact.run({ words: "ana@old.example" })).toBe(
      'No contact holds every word of "ana@old.example".',
    );
    expect(await findContact.run({ words: "ana costa" })).toBe(
      "Ana Costa, <ana@new.example>, at New",
    );
  });

  test("keeps 2 senders apart when one's address ends as the other's", async () => {
    await filed("email", { from: "Desk <sales&support@acme.example>" });
    await filed("email", { from: "Support <support@acme.example>" });
    await filed("email", { from: "José Ana <joséana@acme.example>" });
    await filed("email", { from: "Ana <ana@acme.example>" });
    await filed("email", { from: "Desk <'sales@acme.example>" });
    await filed("email", { from: "Sales <sales@acme.example>" });
    // The desk's mailbox again, bare: the same contact.
    await filed("email", { from: "'sales@acme.example" });

    expect(await mapContacts()).toBe(6);
    expect((await listContacts()).map((contact) => contact.key).sort()).toEqual(
      [
        "'sales@acme.example",
        "ana@acme.example",
        "joséana@acme.example",
        "sales&support@acme.example",
        "sales@acme.example",
        "support@acme.example",
      ],
    );
  });

  test("passes over a document whose record isn't one, and maps the rest", async () => {
    const broken = await filed("email", { from: "Ana <ana@x.example>" });
    // A record stored as a JSON string, as the column allows.
    await query(`update documents set data = '"text"'::jsonb where id = $1`, [
      broken.id,
    ]);
    await filed("email", { from: "Rui <rui@x.example>" });

    expect(await mapContacts({ batch: 1 })).toBe(1);
    expect((await listContacts()).map((entry) => entry.name)).toEqual(["Rui"]);
  });

  test("keys an invoice read before vendorEmail by the address in its vendor", async () => {
    await filed("invoice", { vendor: "Acme Supplies <billing@acme.example>" });
    await filed("email", { from: "Billing <billing@acme.example>" });
    await filed("invoice", {
      vendor: "Tejo (Portugal), Lda",
      vendorEmail: null,
    });

    await mapContacts();

    expect(await listContacts()).toEqual([
      expect.objectContaining({
        key: "billing@acme.example",
        name: "Acme Supplies",
        company: "Acme Supplies",
      }),
      expect.objectContaining({ company: "Tejo (Portugal), Lda" }),
    ]);
  });

  test("keys a sender by its document when its address is too long to be one", async () => {
    const document = await filed("email", {
      from: `Spam <${"a".repeat(400)}@x.example>`,
    });

    expect(await mapContacts()).toBe(1);
    expect((await listContacts())[0]?.id).toBe(`${WORKBOT}#${document.id}`);
  });

  test("maps in batches, keeping the first sighting across them", async () => {
    for (const vendor of ["Acme Supplies Co.", "ACME Corp", "Acme Again"]) {
      await filed("invoice", {
        vendor,
        vendorEmail: "billing@acme.example",
        vendorPhone: vendor === "Acme Again" ? "+15550102030" : null,
      });
    }
    await filed("email", { from: "Ana <ana@brightline-retail.example>" });

    // Batches of one document, so every sighting is a batch of its own.
    expect(await mapContacts({ batch: 1 })).toBe(3);
    expect(await listContacts()).toEqual([
      expect.objectContaining({
        name: "Acme Supplies Co.",
        phone: "+15550102030",
      }),
      expect.objectContaining({ name: "Ana" }),
    ]);
  });

  test("names a sender first seen with no name by a later sighting", async () => {
    for (const batch of [1, 500]) {
      await query("delete from contacts");
      await query("delete from documents");
      // A form with an email field and no writer, an email from the bare
      // address, then one with the name.
      await filed("letter", {
        from: "",
        fields: [{ name: "Email", value: "ana@brightline-retail.example" }],
      });
      await filed("email", { from: "ana@brightline-retail.example" });
      await filed("email", {
        from: "Ana Costa <ana@brightline-retail.example>",
      });

      // In one batch, and across 2.
      await mapContacts({ batch });

      expect((await listContacts()).map((entry) => entry.name)).toEqual([
        "Ana Costa",
      ]);
    }
  });

  test("fills a company an invoice with a blank vendor left out", async () => {
    await filed("invoice", {
      vendor: "  ",
      vendorEmail: "billing@acme.example",
      vendorPhone: null,
    });
    await filed("invoice", {
      vendor: "Acme Supplies Co.",
      vendorEmail: "billing@acme.example",
      vendorPhone: null,
    });

    await mapContacts({ batch: 1 });

    expect(await listContacts()).toEqual([
      expect.objectContaining({
        name: "Acme Supplies Co.",
        company: "Acme Supplies Co.",
      }),
    ]);
  });

  test("keeps the first filed sighting's name for a sender", async () => {
    await filed("invoice", {
      vendor: "Acme Supplies Co.",
      vendorEmail: "billing@acme.example",
      vendorPhone: null,
    });
    await filed("invoice", {
      vendor: "ACME Corp",
      vendorEmail: "billing@acme.example",
      vendorPhone: null,
    });

    await mapContacts();

    expect((await listContacts())[0]?.name).toBe("Acme Supplies Co.");
  });

  test("maps the assignee of an issue Day 27 stored and GitHub no longer lists", async () => {
    await query(
      `insert into tickets (id, source, key, number, title, state, assignee,
         link, raw, updated_at)
       values ($1, $2, '5', 5, 'Old issue', 'closed', 'Rita', $3,
         '{"unlisted": true}', now())`,
      [
        `${sourceOf(FAKE_REPOSITORY)}#5`,
        sourceOf(FAKE_REPOSITORY),
        "https://github.com/fieldstone/tickets/issues/5",
      ],
    );

    expect(await mapPeople()).toBe(1);
    expect(await listContacts()).toEqual([
      expect.objectContaining({ key: "rita", name: "Rita" }),
    ]);
  });

  test("maps the people on the issues in the copy", async () => {
    const github = fakeGithub();
    github.add({ title: "Lights flicker", assignees: ["Rita"] });
    await pullTickets(github.connection, FAKE_REPOSITORY);

    await mapContacts();

    // The fake's author and the assignee, keyed by login in lower case.
    expect((await listContacts()).map((entry) => entry.key)).toEqual([
      "fieldstone-bot",
      "rita",
    ]);
    // Each keeps the person's record as the source sent it.
    const [author] = await query(
      `select raw from contacts where key = 'fieldstone-bot'`,
    );
    expect(author?.raw).toEqual({ login: "fieldstone-bot" });
    // A listed assignee is a bare login, kept as listed.
    const [assignee] = await query(
      `select raw from contacts where key = 'rita'`,
    );
    expect(assignee?.raw).toBe("Rita");
  });
});

describe("upsertContacts", () => {
  test("fills a stored contact's missing fields, and keeps the rest", async () => {
    const ana = {
      source: WORKBOT,
      key: "ana@x.example",
      name: "Ana",
      email: "ana@x.example",
      phone: null,
      company: "X",
      raw: {},
    };
    await upsertContacts([ana]);

    expect(
      await upsertContacts([
        { ...ana, name: "Ana Costa", phone: "+351 912 345 678", company: "Y" },
      ]),
    ).toBe(1);
    expect(await listContacts()).toEqual([
      expect.objectContaining({
        name: "Ana",
        phone: "+351912345678",
        company: "X",
      }),
    ]);
  });
});

describe("the contact rules", () => {
  const sender = {
    source: WORKBOT,
    key: "ap@brightline-retail.com",
    name: "Brightline AP",
    email: "ap@brightline-retail.com",
    phone: "(415) 555-0132",
    company: null,
    raw: {},
  };

  test("run on a contact's write, each change kept as its audit", async () => {
    expect(await upsertContacts([sender])).toBe(1);

    expect(await listContacts()).toEqual([
      expect.objectContaining({
        phone: "+14155550132",
        company: "Brightline Retail",
        applied: [
          {
            rule: "phone-e164",
            field: "phone",
            from: "(415) 555-0132",
            to: "+14155550132",
          },
          {
            rule: "company-from-email",
            field: "company",
            from: null,
            to: "Brightline Retail",
          },
        ],
      }),
    ]);
    // Seen again, it changes nothing.
    expect(await upsertContacts([sender])).toBe(0);
  });

  test("write the rules' phone over the one a row stored before them holds", async () => {
    await query(
      `insert into contacts (id, source, key, name, email, phone, company)
       values ($1, $2, $3, 'Brightline AP', $3, '(415) 555-0132',
         'Brightline Retail Ltd')`,
      [`${WORKBOT}#${sender.key}`, WORKBOT, sender.key],
    );

    expect(await upsertContacts([sender])).toBe(1);
    expect(await listContacts()).toEqual([
      expect.objectContaining({
        phone: "+14155550132",
        // Its own company stays, and no rule derived one.
        company: "Brightline Retail Ltd",
        applied: [expect.objectContaining({ rule: "phone-e164" })],
      }),
    ]);
  });

  test("keep a row's phone of another number, with its own changes", async () => {
    await upsertContacts([{ ...sender, name: "", phone: "+351 912 345 678" }]);

    // A sighting that names the contact, with another phone: the row takes
    // the name, and keeps its phone and the changes beside its fields.
    expect(await upsertContacts([sender])).toBe(1);

    const [stored] = await listContacts();
    expect(stored?.name).toBe("Brightline AP");
    expect(stored?.phone).toBe("+351912345678");
    expect(stored?.applied).toEqual([
      expect.objectContaining({ rule: "phone-e164", to: "+351912345678" }),
      expect.objectContaining({ rule: "company-from-email" }),
    ]);
  });

  test("keep a company a later record names in the words a domain gave", async () => {
    await upsertContacts([{ ...sender, phone: null }]);

    // An invoice names the company as the domain gave it: it stands named.
    expect(
      await upsertContacts([
        { ...sender, phone: null, company: "Brightline Retail" },
      ]),
    ).toBe(1);
    expect((await listContacts())[0]?.applied).toEqual([]);
    // So one naming another company later keeps it.
    await upsertContacts([{ ...sender, phone: null, company: "Other Co" }]);
    expect((await listContacts())[0]?.company).toBe("Brightline Retail");
  });

  test("take a company a later record names over the one a domain gave", async () => {
    await upsertContacts([{ ...sender, phone: null }]);

    expect(
      await upsertContacts([
        { ...sender, phone: null, company: "Brightline Retail Group" },
      ]),
    ).toBe(1);
    const [stored] = await listContacts();
    expect(stored?.company).toBe("Brightline Retail Group");
    // The derived company went, and its change with it.
    expect(stored?.applied).toEqual([]);
    // A later sighting with no company keeps the named one.
    expect(await upsertContacts([{ ...sender, phone: null }])).toBe(0);
  });
});

describe("a GitHub person's record", () => {
  test("is the richer sighting's, in one batch and across 2", async () => {
    const source = sourceOf(FAKE_REPOSITORY);
    const listed = fromLogin(source, "rita", "rita");
    const delivered = fromLogin(source, "rita", { login: "rita", id: 7 });
    const raw = async () =>
      (await query(`select raw from contacts where key = 'rita'`))[0]?.raw;

    await upsertContacts([listed, delivered]);
    expect(await raw()).toEqual({ login: "rita", id: 7 });

    await query("delete from contacts");
    await upsertContacts([listed]);
    expect(await upsertContacts([delivered])).toBe(1);
    expect(await raw()).toEqual({ login: "rita", id: 7 });
    // A poorer one after it changes nothing.
    expect(await upsertContacts([listed])).toBe(0);
    expect(await raw()).toEqual({ login: "rita", id: 7 });
  });
});

describe("find_contact", () => {
  test("finds WorkBot's contacts and the configured repository's people alone", async () => {
    const rita = (source: string) => ({
      source,
      key: "rita",
      name: "rita",
      email: null,
      phone: null,
      company: null,
      raw: {},
    });
    await upsertContacts([
      rita(sourceOf(FAKE_REPOSITORY)),
      rita("github:fieldstone/archive"),
      { ...rita(WORKBOT), key: "rita@x.example", email: "rita@x.example" },
    ]);

    expect((await findContact.run({ words: "rita" })).split("\n")).toEqual([
      "rita",
      "rita, <rita@x.example>, at X",
    ]);
    // With no repository configured, WorkBot's own alone.
    vi.mocked(githubRepository).mockReturnValueOnce(undefined);
    expect(await findContact.run({ words: "rita" })).toBe(
      "rita, <rita@x.example>, at X",
    );
    // And with the repository but no token, as the system is off then.
    vi.mocked(githubEnabled).mockReturnValueOnce(false);
    expect(await findContact.run({ words: "rita" })).toBe(
      "rita, <rita@x.example>, at X",
    );
  });

  test("takes the longest address a contact can have as its words", () => {
    const address = `${"a".repeat(64)}@${"b".repeat(181)}.example`;
    expect(address).toHaveLength(254);

    expect(findContact.input.safeParse({ words: address }).success).toBe(true);
  });

  test("shows a contact with no name by its email", async () => {
    await upsertContacts([
      {
        source: WORKBOT,
        key: "ana@x.example",
        name: "",
        email: "ana@x.example",
        phone: null,
        company: null,
        raw: {},
      },
    ]);

    expect(await findContact.run({ words: "ana" })).toBe(
      "<ana@x.example>, at X",
    );
  });

  test("finds a contact by a phone typed in another form than the stored one", async () => {
    await upsertContacts([
      {
        source: WORKBOT,
        key: "ap@brightline-retail.com",
        name: "Brightline AP",
        email: "ap@brightline-retail.com",
        phone: "415.555.0132",
        company: null,
        raw: {},
      },
    ]);

    for (const words of [
      "(415) 555-0132",
      "415 555 0132",
      "+1 415-555-0132",
      "1 (415) 555 0132",
      "(415) 555-0132 ext. 42",
      "(+1) 415 555 0132",
      "(+1 415 555 0132)",
      // With a non-breaking hyphen, as copied from a document.
      "+1 (415) 555\u20110132",
      "( 415 ) 555-0132",
      "( +1 ) 415 555 0132",
      // More words as typed than a search takes, one in E.164.
      "+ 1 - 4 1 5 - 5 5 5 - 0 1 3 2",
    ]) {
      expect(await findContact.run({ words })).toBe(
        "Brightline AP, <ap@brightline-retail.com>, phone +14155550132, at Brightline Retail",
      );
    }
  });

  test("keeps the extension of each line on one switchboard, and finds them all", async () => {
    const line = (key: string, name: string, phone: string) => ({
      source: WORKBOT,
      key,
      name,
      email: key,
      phone,
      company: "Acme",
      raw: {},
    });
    await upsertContacts([
      line("ana@acme.example", "Ana Costa", "(415) 555-0132 ext. 42"),
      line("rui@acme.example", "Rui Lima", "415.555.0132 x7"),
    ]);

    expect(
      (await findContact.run({ words: "(415) 555-0132" })).split("\n"),
    ).toEqual([
      "Ana Costa, <ana@acme.example>, phone +14155550132 ext. 42, at Acme",
      "Rui Lima, <rui@acme.example>, phone +14155550132 ext. 7, at Acme",
    ]);
    // An extension typed finds its own line alone, in brackets too.
    for (const words of [
      "(415) 555-0132 ext. 42",
      "(415 555 0132 ext. 42)",
      "(415 555 0132) ext. 42",
      "415 555 0132 (ext. 42)",
    ]) {
      expect(await findContact.run({ words })).toBe(
        "Ana Costa, <ana@acme.example>, phone +14155550132 ext. 42, at Acme",
      );
    }
    expect(await findContact.run({ words: "(415 555 0132) x7" })).toBe(
      "Rui Lima, <rui@acme.example>, phone +14155550132 ext. 7, at Acme",
    );
    // An extension after a comma is one whole: 4 isn't 42.
    await upsertContacts([
      line("eva@acme.example", "Eva Reis", "415-555-0132, ext. 4"),
    ]);
    expect(await findContact.run({ words: "415-555-0132, ext. 4" })).toBe(
      "Eva Reis, <eva@acme.example>, phone +14155550132 ext. 4, at Acme",
    );
  });

  test("finds a phone with no E.164 form by its text, and no other by its digits", async () => {
    await upsertContacts([
      {
        source: WORKBOT,
        key: "line@acme.example",
        name: "Acme line",
        email: "line@acme.example",
        phone: "415-555-0132 option 4",
        company: "Acme",
        raw: {},
      },
    ]);

    expect(await findContact.run({ words: "415-555-0132 option 4" })).toBe(
      "Acme line, <line@acme.example>, phone 415-555-0132 option 4, at Acme",
    );
    // Stored with 2 spaces, it is found as copied.
    await upsertContacts([
      {
        source: WORKBOT,
        key: "wide@acme.example",
        name: "Wide line",
        email: "wide@acme.example",
        phone: "646  555 0199 option 3",
        company: "Acme",
        raw: {},
      },
    ]);
    expect(await findContact.run({ words: "646  555 0199 option 3" })).toBe(
      "Wide line, <wide@acme.example>, phone 646  555 0199 option 3, at Acme",
    );
    // Nor is a longer number that ends with its digits.
    await upsertContacts([
      {
        source: WORKBOT,
        key: "long@other.example",
        name: "Long line",
        email: "long@other.example",
        phone: "94155550132 option 4",
        company: null,
        raw: {},
      },
    ]);
    expect(await findContact.run({ words: "4155550132" })).toBe(
      'No contact holds every word of "4155550132".',
    );
    // Nor a home number led by a trunk 0, its digits after the 0 typed.
    await query(
      `insert into contacts (id, source, key, name, phone)
       values ($1, $2, 'uk-home', 'UK home line', '0 20 7946 0958 option 2')`,
      [`${WORKBOT}#uk-home`, WORKBOT],
    );
    expect(await findContact.run({ words: "20 7946 0958" })).toBe(
      'No contact holds every word of "20 7946 0958".',
    );
    // Its digits run together aren't a phone of its own.
    expect(await findContact.run({ words: "+41 555 501 324" })).toBe(
      'No contact holds every word of "+41 555 501 324".',
    );
  });

  test("keeps a phone with a slash as written, and finds it so", async () => {
    await upsertContacts([
      {
        source: WORKBOT,
        key: "front@acme.example",
        name: "Acme front desk",
        email: "front@acme.example",
        phone: "+1 415 555 0132 / 0133",
        company: "Acme",
        raw: {},
      },
    ]);

    expect(await findContact.run({ words: "+1 415 555 0132 / 0133" })).toBe(
      "Acme front desk, <front@acme.example>, phone +1 415 555 0132 / 0133, at Acme",
    );
  });

  test("finds a contact stored before the phone rule by its phone as typed", async () => {
    await query(
      `insert into contacts (id, source, key, name, email, phone)
       values ($1, $2, 'ap@acme.example', 'Acme AP', 'ap@acme.example',
         '(415) 555-0132')`,
      [`${WORKBOT}#ap@acme.example`, WORKBOT],
    );

    expect(await findContact.run({ words: "(415) 555-0132" })).toBe(
      "Acme AP, <ap@acme.example>, phone (415) 555-0132",
    );
    // And its extension, after a non-breaking space, is its own.
    await query(
      `insert into contacts (id, source, key, name, phone)
       values ($1, $2, 'line-42', 'Line 42', '(646) 555-0123\u00a0ext.\u00a042')`,
      [`${WORKBOT}#line-42`, WORKBOT],
    );
    expect(await findContact.run({ words: "(646) 555-0123 ext. 7" })).toBe(
      'No contact holds every word of "(646) 555-0123 ext. 7".',
    );
    // One stored with a document's spaces is found by plain ones.
    await query(
      `insert into contacts (id, source, key, name, phone)
       values ($1, $2, 'spaced', 'Spaced line', '+44\u00a020\u00a07946\u202f0958')`,
      [`${WORKBOT}#spaced`, WORKBOT],
    );
    expect(await findContact.run({ words: "+44 20 7946 0958" })).toContain(
      "Spaced line",
    );
    // One stored with a document's hyphen is found by a plain one.
    await query(
      `insert into contacts (id, source, key, name, phone)
       values ($1, $2, 'copied', 'Copied line', '(212) 555\u20110175')`,
      [`${WORKBOT}#copied`, WORKBOT],
    );
    expect(await findContact.run({ words: "(212) 555-0175" })).toBe(
      "Copied line, phone (212) 555\u20110175",
    );
    // A contact the rule wrote shares the number: both are found.
    await upsertContacts([
      {
        source: WORKBOT,
        key: "front@acme.example",
        name: "Acme front desk",
        email: "front@acme.example",
        phone: "(415) 555-0132",
        company: "Acme",
        raw: {},
      },
    ]);
    expect(
      (await findContact.run({ words: "(415) 555-0132" })).split("\n"),
    ).toEqual([
      "Acme AP, <ap@acme.example>, phone (415) 555-0132",
      "Acme front desk, <front@acme.example>, phone +14155550132, at Acme",
    ]);
  });

  test("finds a phone whole, not another holding its parts in another order", async () => {
    const contact = (key: string, name: string, phone: string) => ({
      source: WORKBOT,
      key,
      name,
      email: key,
      phone,
      company: null,
      raw: {},
    });
    await upsertContacts([
      contact("ap@brightline-retail.com", "Brightline AP", "(415) 555-0132"),
      contact("ops@other.example", "Other ops", "+1 555 415 0132"),
      contact("desk@studio54.example", "Studio 54", "415-555-0132"),
      // Singapore's, whose digits are a North American one's without its 1.
      contact("sg@other.example", "Singapore desk", "+65 6234 5678"),
    ]);
    expect(await findContact.run({ words: "+1 656 234 5678" })).toBe(
      'No contact holds every word of "+1 656 234 5678".',
    );
    // And a North American one stored before the rule, with no code, is
    // no Singapore number.
    await query(
      `insert into contacts (id, source, key, name, phone)
       values ($1, $2, 'na-desk', 'North America desk', '(656) 234-5678')`,
      [`${WORKBOT}#na-desk`, WORKBOT],
    );
    expect(await findContact.run({ words: "+65 6234 5678" })).toBe(
      "Singapore desk, <sg@other.example>, phone +6562345678, at Other",
    );
    // A trunk 0 with no country's code names no country, so a home UK
    // number is no North American one.
    await query(
      `insert into contacts (id, source, key, name, phone)
       values ($1, $2, 'uk-desk', 'London desk', '(0)20 7946 0958')`,
      [`${WORKBOT}#uk-desk`, WORKBOT],
    );
    expect(await findContact.run({ words: "+1 207 946 0958" })).toBe(
      'No contact holds every word of "+1 207 946 0958".',
    );
    // A 0 in brackets past a code's place is the number's, stored before
    // the rule as after it.
    await query(
      `insert into contacts (id, source, key, name, phone)
       values ($1, $2, 'uk-office', 'London office', '+44 20 7946 (0)958')`,
      [`${WORKBOT}#uk-office`, WORKBOT],
    );
    expect(await findContact.run({ words: "+44 20 7946 0958" })).toBe(
      "London office, phone +44 20 7946 (0)958",
    );
    // So is one after a code in brackets.
    await query(
      `insert into contacts (id, source, key, name, phone)
       values ($1, $2, 'uk-desk-3', 'York desk', '+(44) (0)1904 496000')`,
      [`${WORKBOT}#uk-desk-3`, WORKBOT],
    );
    expect(await findContact.run({ words: "+44 1904 496000" })).toBe(
      "York desk, phone +(44) (0)1904 496000",
    );
    // A trunk 0 after a dash, stored before the rule, is dropped too.
    await query(
      `insert into contacts (id, source, key, name, phone)
       values ($1, $2, 'uk-desk-2', 'Leeds desk', '+44-(0)113-496-0000')`,
      [`${WORKBOT}#uk-desk-2`, WORKBOT],
    );
    expect(await findContact.run({ words: "+44 113 496 0000" })).toBe(
      "Leeds desk, phone +44-(0)113-496-0000",
    );
    // One stored with no + before its code is found by its own text,
    // though a part of it alone reads as North America's.
    await query(
      `insert into contacts (id, source, key, name, phone)
       values ($1, $2, 'uk-raw', 'Raw London line', '44 20 7946 0958')`,
      [`${WORKBOT}#uk-raw`, WORKBOT],
    );
    expect(await findContact.run({ words: "44 20 7946 0958" })).toBe(
      "Raw London line, phone 44 20 7946 0958",
    );
    // A phone stored with no country is no other country's.
    await query(
      `insert into contacts (id, source, key, name, phone)
       values ($1, $2, 'dk-desk', 'Local desk', '45 20 12 34 56')`,
      [`${WORKBOT}#dk-desk`, WORKBOT],
    );
    expect(await findContact.run({ words: "+45 20 12 34 56" })).toBe(
      'No contact holds every word of "+45 20 12 34 56".',
    );
    // A North American number typed whole holds Singapore's as text: no
    // match, as Singapore's has its own form.
    expect(await findContact.run({ words: "6562345678" })).toBe(
      "North America desk, phone (656) 234-5678",
    );
    expect(await findContact.run({ words: "+1 656 234 5678" })).toBe(
      "North America desk, phone (656) 234-5678",
    );

    expect(
      (await findContact.run({ words: "415 555 0132" })).split("\n"),
    ).toEqual([
      "Brightline AP, <ap@brightline-retail.com>, phone +14155550132, at Brightline Retail",
      "Studio 54, <desk@studio54.example>, phone +14155550132, at Studio54",
    ]);
    // A phone's full stop is no word to search for, for a contact with
    // none in its name, email or company.
    await upsertContacts([
      {
        source: WORKBOT,
        key: "rita",
        name: "Rita",
        email: null,
        phone: "(212) 555-0175",
        company: null,
        raw: {},
      },
    ]);
    expect(await findContact.run({ words: "212.555.0175." })).toBe(
      "Rita, phone +12125550175",
    );
    // 2 phones are 2 phones a contact must both have, not one and its
    // parts.
    expect(await findContact.run({ words: "415 555 0132 555 415 0132" })).toBe(
      'No contact holds every word of "415 555 0132 555 415 0132".',
    );
    // A number of the name before or after the phone stays a word of the
    // search.
    for (const words of [
      "Studio 54 (415) 555-0132",
      "+1 415 555 0132 54 Studio",
    ]) {
      expect(await findContact.run({ words })).toBe(
        "Studio 54, <desk@studio54.example>, phone +14155550132, at Studio54",
      );
    }
  });

  test("finds a login of a phone's digits, or with them beside a hyphen", async () => {
    for (const login of [
      "agent-4155550132",
      "4155550132-agent",
      "4155550132",
    ]) {
      await upsertContacts([fromLogin(sourceOf(FAKE_REPOSITORY), login)]);

      expect(await findContact.run({ words: login })).toBe(login);
    }
  });

  test("finds a name with a document's hyphen as copied", async () => {
    await upsertContacts([fromLogin(WORKBOT, "Smith\u2013Jones")]);

    expect(await findContact.run({ words: "Smith\u2013Jones" })).toBe(
      "Smith\u2013Jones",
    );
  });

  test("finds a contact by an email whose name is a phone's digits", async () => {
    await upsertContacts([
      {
        source: WORKBOT,
        key: "4155550132@fax.example",
        name: "Fax line",
        email: "4155550132@fax.example",
        phone: null,
        company: null,
        raw: {},
      },
    ]);

    expect(await findContact.run({ words: "4155550132@fax.example" })).toBe(
      "Fax line, <4155550132@fax.example>, at Fax",
    );
    await upsertContacts([
      {
        source: WORKBOT,
        key: "4155550132.sales@fax.example",
        name: "Sales line",
        email: "4155550132.sales@fax.example",
        phone: null,
        company: null,
        raw: {},
      },
    ]);
    expect(
      await findContact.run({ words: "4155550132.sales@fax.example" }),
    ).toBe("Sales line, <4155550132.sales@fax.example>, at Fax");
  });

  test("finds a contact by every word, with its email, phone and company", async () => {
    await upsertContacts([
      {
        source: WORKBOT,
        key: "billing@acme.example",
        name: "Billing team",
        email: "billing@acme.example",
        phone: "+15550102030",
        company: "Acme Supplies Co.",
        raw: {},
      },
    ]);

    expect(await findContacts("acme billing")).toHaveLength(1);
    expect(await findContact.run({ words: "acme" })).toBe(
      "Billing team, <billing@acme.example>, phone +15550102030, at Acme Supplies Co.",
    );
    expect(await findContact.run({ words: "nobody" })).toBe(
      'No contact holds every word of "nobody".',
    );
  });
});
