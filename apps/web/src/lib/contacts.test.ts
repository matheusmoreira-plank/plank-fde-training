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
        phone: "+351 912 345 678",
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
      "Ana Costa (Brightline Audits), <ana@brightline.example>",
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
      "Ana Costa, <ana@new.example>",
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
        phone: "+351 912 345 678",
        company: "X",
      }),
    ]);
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
      "rita, <rita@x.example>",
    ]);
    // With no repository configured, WorkBot's own alone.
    vi.mocked(githubRepository).mockReturnValueOnce(undefined);
    expect(await findContact.run({ words: "rita" })).toBe(
      "rita, <rita@x.example>",
    );
    // And with the repository but no token, as the system is off then.
    vi.mocked(githubEnabled).mockReturnValueOnce(false);
    expect(await findContact.run({ words: "rita" })).toBe(
      "rita, <rita@x.example>",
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

    expect(await findContact.run({ words: "ana" })).toBe("<ana@x.example>");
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
