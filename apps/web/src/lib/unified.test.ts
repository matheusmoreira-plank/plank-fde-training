import { describe, expect, test } from "vitest";
import {
  emailIn,
  fromDocument,
  fromIssue,
  fromLogin,
  fromRequest,
  githubIssue,
  idOf,
  peopleOf,
  WORKBOT,
} from "@/lib/unified";

const REPOSITORY = { owner: "Fieldstone", repo: "Tickets" };

// The same issue as GitHub's MCP server lists it, and as a webhook delivers
// it.
const listed = {
  number: 164,
  title: "Label printer jams",
  body: "Every label jams at station 2.",
  state: "OPEN",
  assignees: ["rita"],
  labels: ["facilities"],
  user: { login: "Ana" },
  created_at: "2026-12-28T09:00:00Z",
  updated_at: "2026-12-29T10:00:00Z",
};
const delivered = {
  number: 164,
  title: "Label printer jams",
  body: "Every label jams at station 2.",
  state: "open",
  assignees: [{ login: "rita", id: 7 }],
  labels: [{ name: "facilities", color: "ededed" }],
  user: { login: "Ana", id: 3 },
  html_url: "https://github.com/Fieldstone/Tickets/issues/164",
  created_at: "2026-12-28T09:00:00Z",
  updated_at: "2026-12-29T10:00:00Z",
};

describe("fromIssue", () => {
  test("maps an issue listed and the same issue delivered equal", () => {
    const fromList = fromIssue(REPOSITORY, githubIssue.parse(listed), listed);
    const fromDelivery = fromIssue(
      REPOSITORY,
      githubIssue.parse(delivered),
      delivered,
    );

    // Everything but raw, which keeps each record as its source sent it.
    const shape = { ...fromList, raw: undefined };
    expect(shape).toEqual({ ...fromDelivery, raw: undefined });
    expect(shape).toEqual({
      source: "github:fieldstone/tickets",
      key: "164",
      title: "Label printer jams",
      body: "Every label jams at station 2.",
      state: "open",
      assignee: "rita",
      labels: ["facilities"],
      team: null,
      link: "https://github.com/Fieldstone/Tickets/issues/164",
      updatedAt: "2026-12-29T10:00:00Z",
      raw: undefined,
    });
    expect(fromList.raw).toBe(listed);
    expect(fromDelivery.raw).toBe(delivered);
  });

  test("reads an issue with no body, labels or assignees", () => {
    const bare = {
      number: 3,
      title: "VPN drops",
      body: null,
      state: "CLOSED",
      updated_at: "2026-12-29T10:00:00Z",
    };

    expect(fromIssue(REPOSITORY, githubIssue.parse(bare), bare)).toMatchObject({
      body: "",
      state: "closed",
      assignee: null,
      labels: [],
    });
  });
});

describe("fromRequest", () => {
  test("maps a request with its team, and closes a done one", () => {
    const request = {
      id: "6f1c3c5e-6d1b-4c55-9a8f-3c1d9b7a2e10",
      title: "Replace the badge reader",
      details: "It rejects every card.",
      team: "operations",
      priority: "high" as const,
      status: "done" as const,
      createdAt: "2026-12-29T08:00:00.000Z",
    };

    expect(fromRequest(request, "https://workbot.example")).toEqual({
      source: WORKBOT,
      key: request.id,
      title: "Replace the badge reader",
      body: "It rejects every card.",
      state: "closed",
      assignee: null,
      labels: ["high"],
      team: "operations",
      link: `https://workbot.example/requests/${request.id}`,
      updatedAt: "2026-12-29T08:00:00.000Z",
      raw: request,
    });
  });
});

describe("fromLogin", () => {
  test("keys a person by their login in lower case", () => {
    expect(fromLogin("github:fieldstone/tickets", "Ana")).toEqual({
      source: "github:fieldstone/tickets",
      key: "ana",
      name: "Ana",
      email: null,
      phone: null,
      company: null,
      raw: { login: "Ana" },
    });
  });
});

describe("peopleOf", () => {
  test("gives each person on an issue with the record the source sent", () => {
    expect(peopleOf(delivered)).toEqual([
      { login: "Ana", raw: { login: "Ana", id: 3 } },
      { login: "rita", raw: { login: "rita", id: 7 } },
    ]);
    expect(peopleOf(listed)).toEqual([
      { login: "Ana", raw: { login: "Ana" } },
      { login: "rita", raw: "rita" },
    ]);
    expect(peopleOf({})).toEqual([]);
  });
});

describe("fromDocument", () => {
  const id = "0d9e2f1a-4b6c-4e8f-9a1b-2c3d4e5f6a7b";

  test("maps an invoice's vendor, with its email and phone", () => {
    const data = {
      vendor: "Acme Supplies Co.",
      vendorEmail: "Billing <Billing@Acme.example>",
      vendorPhone: "(555) 010-2030",
      number: "INV-4471",
    };

    expect(fromDocument({ id, type: "invoice", data })).toEqual({
      source: WORKBOT,
      key: "billing@acme.example",
      name: "Acme Supplies Co.",
      email: "billing@acme.example",
      phone: "(555) 010-2030",
      company: "Acme Supplies Co.",
      raw: data,
    });
  });

  test("keys a sender with no email by its document", () => {
    const data = { vendor: "Acme Supplies Co.", vendorEmail: null };

    expect(fromDocument({ id, type: "invoice", data })).toMatchObject({
      key: id,
      email: null,
      phone: null,
    });
  });

  test("keys an email's sender by its mailbox, not a display name like one", () => {
    const data = { from: '"sales@old.example" <billing@new.example>' };

    expect(fromDocument({ id, type: "email", data })).toMatchObject({
      key: "billing@new.example",
      name: "sales@old.example",
    });
  });

  test("leaves a sender's name empty when the From is a bare address", () => {
    // With the marks around it too.
    for (const from of [
      "ana@x.example",
      '"ana@x.example",',
      "[ana@x.example].",
    ]) {
      expect(fromDocument({ id, type: "email", data: { from } })).toMatchObject(
        { key: "ana@x.example", name: "" },
      );
    }
  });

  test("leaves a comment, a former address in it too, out of the name", () => {
    expect(
      fromDocument({
        id,
        type: "email",
        data: {
          from: "Ana 📦 Costa (formerly ana@old.example) <ana@new.example>",
        },
      }),
    ).toMatchObject({ key: "ana@new.example", name: "Ana 📦 Costa" });
  });

  test("maps an email's sender, by the name before the address", () => {
    const data = { from: '"Ana Costa" <ana@brightline-retail.example>' };

    expect(fromDocument({ id, type: "email", data })).toMatchObject({
      key: "ana@brightline-retail.example",
      name: "Ana Costa",
      email: "ana@brightline-retail.example",
      company: null,
    });
  });

  test("maps a letter's writer, with the email and phone its form carries", () => {
    const data = {
      from: "João Silva, Cascadia Millwork",
      fields: [
        { name: "E-mail", value: "joao@cascadiamillwork.example" },
        { name: "Phone number", value: "+351 912 345 678" },
      ],
    };

    expect(fromDocument({ id, type: "letter", data })).toMatchObject({
      key: "joao@cascadiamillwork.example",
      name: "João Silva, Cascadia Millwork",
      email: "joao@cascadiamillwork.example",
      phone: "+351 912 345 678",
    });
  });

  test("keys a letter's writer by its Email field over a former address", () => {
    for (const from of [
      "Ana Costa (formerly ana@old.example)",
      'Ana Costa (formerly "ana@old.example")',
    ]) {
      const data = {
        from,
        fields: [{ name: "Email", value: "ana@new.example" }],
      };

      expect(fromDocument({ id, type: "letter", data })).toMatchObject({
        key: "ana@new.example",
      });
    }
  });

  test("takes a form's first email and phone with a value", () => {
    const data = {
      from: "Ana Costa",
      fields: [
        { name: "Email", value: " " },
        { name: "Contact email", value: "ana@x.example" },
        { name: "Phone", value: "" },
        { name: "Mobile", value: "+351 912 345 678" },
      ],
    };

    expect(fromDocument({ id, type: "letter", data })).toMatchObject({
      key: "ana@x.example",
      phone: "+351 912 345 678",
    });
  });

  test("takes no one else's field for a letter's writer", () => {
    const data = {
      from: "Rui Lopes <rui@fieldstone.example>",
      fields: [
        { name: "Manager email", value: "boss@fieldstone.example" },
        { name: "Hotel name", value: "Hotel Lisboa" },
        { name: "Mobile number", value: "+351 913 000 111" },
      ],
    };

    expect(fromDocument({ id, type: "letter", data })).toMatchObject({
      key: "rui@fieldstone.example",
      email: "rui@fieldstone.example",
      phone: "+351 913 000 111",
    });
  });

  test("reads a letter's writer by the name before an address", () => {
    const data = { from: "Ana Costa (ana@x.example)", fields: [] };

    expect(fromDocument({ id, type: "letter", data })).toMatchObject({
      key: "ana@x.example",
      name: "Ana Costa",
    });
    expect(
      fromDocument({
        id,
        type: "letter",
        data: { from: "Seán O'Brien, Cascadia Millwork", fields: [] },
      })?.name,
    ).toBe("Seán O'Brien, Cascadia Millwork");
  });

  test("maps a job posting to nothing", () => {
    expect(
      fromDocument({ id, type: "job", data: { title: "Driver" } }),
    ).toBeUndefined();
  });
});

describe("idOf and emailIn", () => {
  test("give a record's id by its source, and an address in lower case", () => {
    expect(idOf({ source: WORKBOT, key: "ana@x.example" })).toBe(
      "workbot#ana@x.example",
    );
    expect(emailIn("Ana <Ana@X.Example>")).toBe("ana@x.example");
    expect(emailIn("no address here")).toBeNull();
    // Without the marks a document wrote around it.
    for (const text of [
      "Ana Costa (ana@x.example)",
      '"ana@x.example",',
      "[ana@x.example].",
    ]) {
      expect(emailIn(text)).toBe("ana@x.example");
    }
    expect(emailIn("o'brien@x.example")).toBe("o'brien@x.example");
    expect(emailIn("'ana@x.example'")).toBe("ana@x.example");
    // The mailbox in angle brackets whole, a leading apostrophe too, and
    // the same mailbox bare; a pair of quotes around one is no part of it.
    expect(emailIn("Desk <'sales@x.example>")).toBe("'sales@x.example");
    expect(emailIn("'sales@x.example")).toBe("'sales@x.example");
    expect(emailIn("sales'@x.example")).toBe("sales'@x.example");
    expect(emailIn("<sales'@x.example>")).toBe("sales'@x.example");
    expect(emailIn("'sales@x.example' wrote")).toBe("sales@x.example");
    expect(emailIn("It's from ana@x.example")).toBe("ana@x.example");
    // An address with a character no pattern reads is none, never its end,
    // nor another address beside it.
    for (const text of [
      "Desk <📦sales@x.example>",
      "📦sales@x.example",
      '"sales@old.example" <📦billing@new.example>',
      "ana@x.example_extra",
      "ana@x.example.uk_extra",
      "<ana@x.example_extra>",
    ]) {
      expect(emailIn(text)).toBeNull();
    }
    expect(emailIn("Write to ana@x.example.")).toBe("ana@x.example");
    // The mailbox, not one in angle brackets in a quoted display name.
    expect(emailIn('"Sales <sales@old.example>" <billing@new.example>')).toBe(
      "billing@new.example",
    );
    expect(
      emailIn(
        '"The \\"Sales <sales@old.example>\\" team" <billing@new.example>',
      ),
    ).toBe("billing@new.example");
    // Nor one in a comment, a comment within a comment too.
    expect(emailIn("Ana (formerly <ana@old.example>) <ana@new.example>")).toBe(
      "ana@new.example",
    );
    expect(emailIn("(formerly ana@old.example) ana@new.example")).toBe(
      "ana@new.example",
    );
    // An address among a comment's words is none, unlike one alone in it.
    expect(emailIn("Ana Costa (formerly ana@old.example)")).toBeNull();
    expect(emailIn('Ana Costa (formerly "ana@old.example")')).toBeNull();
    // A quoted local part, a known limit, reads as no address, never as
    // the address its quotes hold.
    expect(emailIn('"sales@old.example"@new.example')).toBeNull();
    expect(emailIn('Billing <"sales team"@x.example>')).toBeNull();
    // So does an encoded word, and a mailbox beside one still reads.
    expect(emailIn("=?UTF-8?Q?ana@example.com?=")).toBeNull();
    expect(emailIn("=?UTF-8?Q?Ana_Costa?= <ana@x.example>")).toBe(
      "ana@x.example",
    );
    // So does an address group, which names no one sender.
    expect(emailIn("Billing: ana@x.example, bob@x.example;")).toBeNull();
    expect(emailIn("Attn: ana@x.example")).toBe("ana@x.example");
    expect(emailIn("Ana Costa ( ana@x.example )")).toBe("ana@x.example");
    expect(
      emailIn("Ana (was <ana@old.example> (until May)) <ana@new.example>"),
    ).toBe("ana@new.example");
    // The mailbox in angle brackets, not an address in the display name.
    expect(emailIn('"sales@old.example" <Billing@New.example>')).toBe(
      "billing@new.example",
    );
    // An address whole, never the end of one, so 2 senders stay 2.
    for (const address of [
      "sales&support@x.example",
      "a.b+c@x.example",
      "first/last@x.example",
      "joséana@x.example",
      "ana@correio.exemplo-ç.pt",
    ]) {
      expect(emailIn(`Desk <${address}>`)).toBe(address);
    }
    expect(emailIn(`${"a".repeat(250)}@x.example`)).toBeNull();
  });
});
