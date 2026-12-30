import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { describe, expect, test, vi } from "vitest";
import {
  type Customer,
  parseCustomer,
  phrase,
  teamLabel,
  teamList,
} from "@/lib/customer";
import { chunksOf, getDocument, grep, listDocuments } from "@/lib/knowledge";
import { SECTIONS } from "@/lib/knowledge-model";
import { asPattern } from "@/lib/knowledge-tools";

// A customer that isn't the deployed one, so the checks hold whatever
// content/customer.json says. Each test changes one thing in a copy.
function harbor(): Customer {
  return {
    company: { name: "Harbor Labs", about: "a shipping company in Oslo" },
    assistant: "Harbor",
    teams: [
      { id: "docks", label: "Docks", owns: "the cranes and the berths" },
      { id: "accounts", label: "Accounts", owns: "invoices and pay" },
      { id: "help", label: "Help desk", owns: "laptops and accounts" },
    ],
    handles: {
      security: "help",
      hr: "accounts",
      customers: "docks",
      research: ["docks", "accounts"],
    },
    filing: {
      invoice: "accounts",
      email: {
        complaint: "docks",
        request: "docks",
        question: "help",
        information: "docks",
      },
      letter: "docks",
      contract: "accounts",
      job: "accounts",
    },
    examples: {
      title: "Crane 3 on the north berth won't lift",
      team: "docks",
      document: "faq/berths",
      section: "policies/cranes#Who may run a crane",
      phrases: ["40 tonnes"],
    },
    customerSections: ["faq", "policies"],
  };
}

// The deployed customer, as the app reads it: the other tests run on a fixed
// one (vitest.setup.ts).
const deployed = async () =>
  (await vi.importActual<typeof import("@/lib/customer")>("@/lib/customer"))
    .customer;

describe("parseCustomer", () => {
  test("parses CUSTOMER's file, the customer the code reads", async () => {
    const file = JSON.parse(
      readFileSync(
        path.join(
          process.cwd(),
          "content",
          "customers",
          "fieldstone-supply.json",
        ),
        "utf8",
      ),
    );
    expect(parseCustomer(file)).toEqual(await deployed());
  });

  test("parses every customer's file in content/customers/", () => {
    const folder = path.join(process.cwd(), "content", "customers");
    for (const name of readdirSync(folder).filter((f) => f.endsWith(".json"))) {
      expect(() =>
        parseCustomer(
          JSON.parse(readFileSync(path.join(folder, name), "utf8")),
        ),
      ).not.toThrow();
    }
  });

  test("names example documents and phrases the knowledge tools can read", async () => {
    // Through the tools' own lookups, on the sections a customer may read:
    // ls's document, cat's section and grep's phrases, each as the public
    // chat would ask for it.
    const customer = await deployed();
    const { document, section, phrases } = customer.examples;
    const sections = customer.customerSections;
    expect(await getDocument(document, sections)).toBeDefined();
    const [page, heading] = section.split("#");
    const found = await getDocument(page, sections);
    expect(found && chunksOf(found).map((chunk) => chunk.heading)).toContain(
      heading,
    );
    for (const phrase of phrases) {
      const { matches } = await grep(asPattern(phrase), undefined, sections);
      expect(matches.length, phrase).toBeGreaterThan(0);
    }
  });

  test("names only its own teams in the deployed knowledge base and triage cases", async () => {
    const ids = (await deployed()).teams.map((team) => team.id);
    // Through the app's own parser, which reads YAML front matter only.
    const owners = (await listDocuments(SECTIONS)).map(({ path, owner }) => ({
      document: path,
      owner,
    }));
    expect(owners.filter(({ owner }) => !ids.includes(owner))).toEqual([]);

    const cases: { id: string; team: string }[] = JSON.parse(
      readFileSync(
        path.join(process.cwd(), "content", "eval", "intake.json"),
        "utf8",
      ),
    );
    expect(cases.filter(({ team }) => !ids.includes(team))).toEqual([]);
  });

  test("refuses an example in a section customers can't read", () => {
    const wrong = harbor();
    wrong.customerSections = ["faq"];
    expect(() => parseCustomer(wrong)).toThrow(
      /"policies\/cranes" is in policies, which customers can't read[\s\S]*examples\.section/,
    );
  });

  test("refuses an example document or section outside the knowledge base", () => {
    const document = harbor();
    document.examples.document = "pricing/berths";
    expect(() => parseCustomer(document)).toThrow(/examples\.document/);

    const section = harbor();
    section.examples.section = "policies/cranes";
    expect(() => parseCustomer(section)).toThrow(/examples\.section/);
  });

  test("takes a customer whose rules all name its teams", () => {
    expect(parseCustomer(harbor())).toEqual(harbor());
  });

  test("refuses a filing rule that names no team", () => {
    const wrong = harbor();
    wrong.filing.letter = "legal";
    expect(() => parseCustomer(wrong)).toThrow(
      /"legal" names no team; the teams are docks, accounts, help\.[\s\S]*filing\.letter/,
    );
  });

  test("refuses an email intent that names no team, or has no rule", () => {
    const wrong = harbor();
    wrong.filing.email.question = "helpdesk";
    expect(() => parseCustomer(wrong)).toThrow(/filing\.email\.question/);

    const missing: { filing: { email: Record<string, string> } } = harbor();
    delete missing.filing.email.question;
    expect(() => parseCustomer(missing)).toThrow(/filing\.email\.question/);
  });

  test("refuses a team named twice", () => {
    const wrong = harbor();
    wrong.teams.push({ ...wrong.teams[1], label: "Accounts again" });
    expect(() => parseCustomer(wrong)).toThrow(
      /The team "accounts" is named twice\.[\s\S]*teams\[3\]\.id/,
    );
  });

  test("refuses a section or a research team named twice", () => {
    const sections = harbor();
    sections.customerSections = ["faq", "policies", "faq"];
    expect(() => parseCustomer(sections)).toThrow(
      /The section "faq" is named twice\.[\s\S]*customerSections\[2\]/,
    );

    const research = harbor();
    research.handles.research = ["docks", "docks"];
    expect(() => parseCustomer(research)).toThrow(
      /The research team "docks" is named twice\.[\s\S]*handles\.research\[1\]/,
    );
  });

  test("refuses a team id that isn't lowercase letters a to z", () => {
    for (const id of ["Docks", "help-desk", "team2", ""]) {
      const wrong = harbor();
      wrong.teams[0].id = id;
      expect(() => parseCustomer(wrong)).toThrow(
        /The customer's file doesn't parse/,
      );
    }
  });

  test("refuses a team for what's handed on that isn't one of the teams", () => {
    const wrong = harbor();
    wrong.handles.research = ["docks", "sales"];
    expect(() => parseCustomer(wrong)).toThrow(/handles\.research\[1\]/);
  });

  test("refuses a customer section the knowledge base doesn't have", () => {
    const wrong: { customerSections: string[] } = harbor();
    wrong.customerSections = ["faq", "pricing"];
    expect(() => parseCustomer(wrong)).toThrow(/customerSections\[1\]/);
  });
});

describe("the prompts' phrases", () => {
  test("phrase joins words as a sentence does", () => {
    expect(phrase([])).toBe("");
    expect(phrase(["Docks"])).toBe("Docks");
    expect(phrase(["Docks", "Accounts"])).toBe("Docks and Accounts");
    expect(phrase(["a", "b", "c"])).toBe("a, b and c");
  });

  test("teamList names the teams by label, in the file's order", () => {
    expect(teamList(harbor())).toBe("Docks, Accounts and Help desk");
  });

  test("teamLabel gives a team's label, or the id of one the file doesn't have", () => {
    expect(teamLabel(harbor(), "help")).toBe("Help desk");
    expect(teamLabel(harbor(), "legal")).toBe("legal");
  });
});
