import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, test } from "vitest";
import { parseCustomer } from "@/lib/customer";
import {
  defaults,
  ModelSetupError,
  overridesSchema,
  resolve,
  settingsSchema,
} from "@/lib/settings";
import { systemPromptFor } from "@/lib/system-prompt";

const customerFile = (id: string) =>
  JSON.parse(
    readFileSync(
      path.join(process.cwd(), "content", "customers", `${id}.json`),
      "utf8",
    ),
  );

describe("resolve", () => {
  test("gives the product's defaults with nothing overridden", () => {
    expect(resolve(defaults, {}, {})).toEqual(defaults);
    expect(defaults.pageCacheMinutes).toBe(60);
  });

  test("lets a customer's value replace the default's, field by field", () => {
    const resolved = resolve(
      defaults,
      { routes: { chat: ["anthropic/large"] } },
      {},
    );

    expect(resolved.routes.chat).toEqual(["anthropic/large"]);
    // Every other task, and the page's age, keep the defaults.
    expect(resolved.routes.extract).toEqual(defaults.routes.extract);
    expect(resolved.pageCacheMinutes).toBe(60);
    expect(
      resolve(defaults, { pageCacheMinutes: 5 }, {}).pageCacheMinutes,
    ).toBe(5);
  });

  test("puts a route from ROUTES first, over the customer's", () => {
    const resolved = resolve(
      defaults,
      { routes: { chat: ["anthropic/large", "anthropic/small"] } },
      { routes: "chat=openai/small" },
    );

    expect(resolved.routes.chat).toEqual(["openai/small", "anthropic/small"]);
  });

  test("refuses a ROUTES pair that names no task or no route", () => {
    expect(() =>
      resolve(defaults, {}, { routes: "chats=anthropic/small" }),
    ).toThrow(ModelSetupError);
    expect(() =>
      resolve(defaults, {}, { routes: "chat=anthropic/medium" }),
    ).toThrow(/The tasks are chat, generate/);
  });
});

describe("the levels' schemas", () => {
  test("refuse a customer's route, task or field the product lacks", () => {
    expect(
      overridesSchema.safeParse({ routes: { chat: ["anthropic/medium"] } })
        .success,
    ).toBe(false);
    expect(
      overridesSchema.safeParse({ routes: { chats: ["anthropic/small"] } })
        .success,
    ).toBe(false);
    expect(overridesSchema.safeParse({ pageAge: 5 }).success).toBe(false);
  });

  test("refuse defaults without every task's routes", () => {
    const rest = Object.fromEntries(
      Object.entries(defaults.routes).filter(([task]) => task !== "chat"),
    );
    expect(
      settingsSchema.safeParse({ ...defaults, routes: rest }).success,
    ).toBe(false);
  });
});

describe("Harbor Dental, a second tenant from its file alone", () => {
  test("has its own name, teams, prompt and chat route", () => {
    const harbor = parseCustomer(customerFile("harbor-dental"));
    const resolved = resolve(
      defaults,
      overridesSchema.parse(harbor.settings ?? {}),
      {},
    );
    const prompt = systemPromptFor(harbor);

    expect(harbor.assistant).toBe("Molar");
    expect(harbor.teams.map((team) => team.id)).toEqual([
      "frontdesk",
      "billing",
      "clinical",
      "it",
    ]);
    expect(prompt).toContain("Molar");
    expect(prompt).toContain("Front desk, Billing, Clinical and IT");
    expect(prompt).not.toContain("Fieldstone");
    expect(resolved.routes.chat).toEqual([
      "anthropic/large",
      "anthropic/small",
    ]);
    expect(resolved.routes.extract).toEqual(defaults.routes.extract);
    expect(resolved.pageCacheMinutes).toBe(30);
  });

  test("Fieldstone Supply overrides nothing", () => {
    const fieldstone = parseCustomer(customerFile("fieldstone-supply"));

    expect(
      resolve(defaults, overridesSchema.parse(fieldstone.settings ?? {}), {}),
    ).toEqual(defaults);
  });
});
