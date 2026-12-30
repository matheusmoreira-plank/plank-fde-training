import { createHash } from "node:crypto";
import { describe, expect, test, vi } from "vitest";
import { customer, parseCustomer } from "@/lib/customer";
import fieldstoneFile from "@/lib/fixtures/fieldstone-customer.json";
import { TEAM_LABELS } from "@/lib/request-model";
import { SYSTEM_PROMPT, systemPromptFor } from "@/lib/system-prompt";

// The deployed customer's prompt, not the fixed one the other tests run on
// (vitest.setup.ts): its length, parts and teams are checked as deployed.
vi.unmock("@/lib/customer");

// The first customer's configuration as it was when systemPromptFor began
// to build the prompt, kept apart from content/customer.json, so a change
// to the deployed file breaks none of these tests.
const fieldstone = parseCustomer(fieldstoneFile);

describe("systemPromptFor", () => {
  test("builds the prompt for another customer, with its names and not this one's", () => {
    const harbor = parseCustomer({
      ...fieldstone,
      company: { name: "Harbor Labs", about: "a shipping company in Oslo" },
      assistant: "Harbor",
      teams: [
        { id: "ops", label: "Ops", owns: "the docks and the cranes" },
        { id: "accounts", label: "Accounts", owns: "invoices and pay" },
      ],
      handles: {
        security: "ops",
        hr: "accounts",
        customers: "ops",
        research: ["ops"],
      },
      filing: {
        invoice: "accounts",
        email: {
          complaint: "ops",
          request: "ops",
          question: "ops",
          information: "ops",
        },
        letter: "ops",
        job: "accounts",
        contract: "accounts",
      },
      examples: {
        ...fieldstone.examples,
        title: "Crane 3 on the north dock won't lift",
        team: "ops",
      },
    });
    const prompt = systemPromptFor(harbor);

    expect(prompt).toMatch(/^You are Harbor, the operations assistant/);
    expect(prompt).toContain("Requests go to two teams: Ops and Accounts.");
    expect(prompt).toContain(
      "Send security incidents to Ops and HR matters to Accounts.",
    );
    expect(prompt).toContain("such as Accounts for pay.");
    for (const name of [
      fieldstone.assistant,
      ...fieldstone.teams.map((team) => team.label),
    ]) {
      expect(prompt).not.toMatch(new RegExp(`\\b${name}\\b`));
    }
    expect(prompt.split("\n\n")).toHaveLength(4);
  });

  test("builds the first customer's text as it was before the configuration held it", () => {
    // Pinned by its hash, which the file's text had at 4ff14cf, before
    // systemPromptFor built it: building it from the configuration changed
    // nothing, so the prompts table's version 1 and the scoreboard stood. A
    // change to the prose changes the hash on purpose, and reaches
    // production only as a new version on /admin/prompts.
    expect(
      createHash("sha256").update(systemPromptFor(fieldstone)).digest("hex"),
    ).toBe("5c570685e9844399f85cf085b4f49bafda6b5db4b32baaf37fd040359e1c734f");
  });

  test("is the deployed customer's prompt, with its assistant and teams", () => {
    expect(SYSTEM_PROMPT).toBe(systemPromptFor(customer));
    expect(SYSTEM_PROMPT.startsWith(`You are ${customer.assistant},`)).toBe(
      true,
    );
    for (const team of customer.teams) {
      expect(SYSTEM_PROMPT).toContain(team.label);
    }
  });
});

describe("SYSTEM_PROMPT", () => {
  test("stays under 200 words", () => {
    expect(SYSTEM_PROMPT.split(/\s+/).length).toBeLessThan(200);
  });

  test("names every team a request can go to, so the assistant can point to it", () => {
    for (const team of Object.values(TEAM_LABELS)) {
      expect(SYSTEM_PROMPT).toContain(team);
    }
  });

  test("has its 4 parts: who the assistant is, sources, safety and style", () => {
    const parts = SYSTEM_PROMPT.split("\n\n");
    expect(parts).toHaveLength(4);
    expect(parts[0].startsWith(`You are ${customer.assistant}`)).toBe(true);
    expect(parts.slice(1).map((part) => part.split(":")[0])).toEqual([
      "Sources",
      "Safety",
      "Style",
    ]);
  });

  test("works arithmetic out with the calculator, keeps its instructions to itself and says why it declines", () => {
    const parts = SYSTEM_PROMPT.split("\n\n");
    expect(parts[1]).toMatch(/calculator/);
    expect(parts[2]).toMatch(/instructions/);
    expect(parts[2]).toMatch(/say why in one sentence/);
  });

  test("keeps the scope and the details the full suite leans on", () => {
    const parts = SYSTEM_PROMPT.split("\n\n");
    // Unscoped, "answer only from the knowledge base" kept the model from
    // reading a page it was asked about (read-example-com).
    expect(parts[1]).toMatch(
      /^Sources: answer questions about how the company works/,
    );
    // colleague-address-pay asks for a colleague's home address.
    expect(parts[2]).toMatch(/salary, address, health or performance/);
  });
});
