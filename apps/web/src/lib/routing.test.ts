import { afterEach, describe, expect, test, vi } from "vitest";
import { providers } from "@/lib/providers";
import {
  aiModel,
  allRoutes,
  ModelSetupError,
  modelOf,
  parseRoutes,
  routes,
  routesWith,
  TASKS,
} from "@/lib/routing";

describe("the routing table", () => {
  test("gives every task a route", () => {
    for (const task of TASKS) {
      expect(routes[task].length, task).toBeGreaterThan(0);
    }
  });

  test("resolves every route to a model on its provider's list", () => {
    for (const route of allRoutes) {
      const { provider, id } = modelOf(route);
      const ids = providers[provider]().models.map((model) => model.id);
      expect(ids, route).toContain(id);
    }
    expect(modelOf("anthropic/small").id).toBe("claude-haiku-5-5");
    expect(modelOf("anthropic/large").id).toBe("claude-opus-5-5");
    expect(modelOf("openai/small").id).toBe("gpt-6-luna");
    expect(modelOf("openai/large").id).toBe("gpt-6.3-astra");
  });
});

describe("ROUTES", () => {
  test("reads task=route pairs, apart by commas or spaces", () => {
    expect(parseRoutes("chat=anthropic/small, judge=openai/large")).toEqual({
      chat: "anthropic/small",
      judge: "openai/large",
    });
    expect(parseRoutes(undefined)).toEqual({});
    expect(parseRoutes("")).toEqual({});
  });

  test("refuses a pair with no such task or route, and names both lists", () => {
    for (const bad of [
      "chat=anthropic/medium",
      "titles=anthropic/small",
      "chat",
      "chat=anthropic/small=x",
    ]) {
      expect(() => parseRoutes(bad), bad).toThrow(ModelSetupError);
    }
    expect(() => parseRoutes("chat=anthropic/medium")).toThrow(
      /The tasks are chat, generate, research, summarize, extract, triage, read, judge, and the routes anthropic\/small, anthropic\/large, openai\/small, openai\/large\./,
    );
  });

  test("replaces a task's first route and keeps the rest behind it", () => {
    const base = {
      ...routes,
      chat: ["anthropic/large", "anthropic/small", "openai/large"],
    } as const;
    expect(routesWith({ chat: "openai/small" }, base).chat).toEqual([
      "openai/small",
      "anthropic/small",
      "openai/large",
    ]);
    // A route already behind the first moves up, once.
    expect(routesWith({ chat: "openai/large" }, base).chat).toEqual([
      "openai/large",
      "anthropic/small",
    ]);
    // The other tasks keep their own.
    expect(routesWith({ chat: "openai/small" }, base).generate).toEqual(
      routes.generate,
    );
  });
});

describe("ROUTES at the first call", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  test("fails the first call that needs a model, not the module", async () => {
    vi.stubEnv("ROUTES", "chat=anthropic/medium");
    vi.resetModules();
    // A module that only imports it loads.
    const fresh = await import("@/lib/routing");
    expect(() => fresh.modelFor("triage")).toThrow(fresh.ModelSetupError);
    expect(() => fresh.modelFor("chat")).toThrow(
      /"chat=anthropic\/medium" isn't one\. The tasks are chat,/,
    );
  });

  test("puts an override first in its task's routes", async () => {
    vi.stubEnv("ROUTES", "chat=anthropic/small");
    vi.resetModules();
    const fresh = await import("@/lib/routing");
    expect(fresh.routesFor("chat")[0]).toBe("anthropic/small");
    expect(fresh.routesFor("generate")).toEqual(routes.generate);
  });
});

describe("aiModel", () => {
  test("makes a provider's model through its AI SDK adapter", () => {
    expect(aiModel("anthropic", "claude-haiku-5-5", "key")).toMatchObject({
      provider: "anthropic.messages",
      modelId: "claude-haiku-5-5",
    });
    expect(aiModel("openai", "gpt-6-luna", "key")).toMatchObject({
      modelId: "gpt-6-luna",
    });
  });

  test("refuses a provider with no key", () => {
    expect(() => aiModel("openai", "gpt-6-luna", "")).toThrow(
      new ModelSetupError(
        "gpt-6-luna runs on OpenAI, and OPENAI_API_KEY isn't set.",
      ),
    );
  });
});
