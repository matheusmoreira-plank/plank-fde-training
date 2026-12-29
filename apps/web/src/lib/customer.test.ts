import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, test } from "vitest";
import {
  type Customer,
  customer,
  parseCustomer,
  phrase,
  teamLabel,
  teamList,
} from "@/lib/customer";

// The file as it is, so each test changes one thing in a copy.
function file(): Customer {
  return JSON.parse(
    readFileSync(path.join(process.cwd(), "content", "customer.json"), "utf8"),
  );
}

describe("parseCustomer", () => {
  test("parses content/customer.json, the customer the code reads", () => {
    expect(parseCustomer(file())).toEqual(customer);
    expect(customer.teams.map((team) => team.id)).toEqual([
      "operations",
      "finance",
      "support",
      "people",
      "it",
    ]);
  });

  test("refuses a filing rule that names no team", () => {
    const wrong = file();
    wrong.filing.letter = "legal";
    expect(() => parseCustomer(wrong)).toThrow(
      /"legal" names no team; the teams are operations, finance, support, people, it\.[\s\S]*filing\.letter/,
    );
  });

  test("refuses an email intent that names no team, or has no rule", () => {
    const wrong = file();
    wrong.filing.email.question = "helpdesk";
    expect(() => parseCustomer(wrong)).toThrow(/filing\.email\.question/);

    const missing: { filing: { email: Record<string, string> } } = file();
    delete missing.filing.email.question;
    expect(() => parseCustomer(missing)).toThrow(/filing\.email\.question/);
  });

  test("refuses a team named twice", () => {
    const wrong = file();
    wrong.teams.push({ ...wrong.teams[1], label: "Finance again" });
    expect(() => parseCustomer(wrong)).toThrow(
      /The team "finance" is named twice\.[\s\S]*teams\[5\]\.id/,
    );
  });

  test("refuses a team id that isn't lowercase letters a to z", () => {
    for (const id of ["Ops", "it-help", "team2", ""]) {
      const wrong = file();
      wrong.teams[0].id = id;
      expect(() => parseCustomer(wrong)).toThrow(/content\/customer\.json/);
    }
  });

  test("refuses a team for what's handed on that isn't one of the teams", () => {
    const wrong = file();
    wrong.handles.research = ["operations", "sales"];
    expect(() => parseCustomer(wrong)).toThrow(/handles\.research\[1\]/);
  });

  test("refuses a customer section the knowledge base doesn't have", () => {
    const wrong: { customerSections: string[] } = file();
    wrong.customerSections = ["faq", "pricing"];
    expect(() => parseCustomer(wrong)).toThrow(/customerSections\[1\]/);
  });
});

describe("the prompts' phrases", () => {
  test("phrase joins words as a sentence does", () => {
    expect(phrase([])).toBe("");
    expect(phrase(["IT"])).toBe("IT");
    expect(phrase(["Operations", "Support"])).toBe("Operations and Support");
    expect(phrase(["a", "b", "c"])).toBe("a, b and c");
  });

  test("teamList names the teams by label, in order", () => {
    expect(teamList(customer)).toBe(
      "Operations, Finance, Support, People and IT",
    );
  });

  test("teamLabel gives a team's label, or the id of one the file doesn't have", () => {
    expect(teamLabel(customer, "it")).toBe("IT");
    expect(teamLabel(customer, "legal")).toBe("legal");
  });
});
