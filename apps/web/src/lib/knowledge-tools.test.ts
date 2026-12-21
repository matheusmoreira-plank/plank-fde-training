import { beforeEach, describe, expect, test } from "vitest";
import { query } from "@/lib/db";
import { resetIndexing } from "@/lib/knowledge";
import { customerSections, knowledgeTools } from "@/lib/knowledge-tools";
import { runTool, type Tool } from "@/lib/tool";

// The tools run against the real corpus, indexed in the in-memory database
// on the first find, without embeddings.

function toolsFor(sections?: Parameters<typeof knowledgeTools>[0]) {
  const tools = knowledgeTools(sections, undefined);
  return {
    tools,
    run: (name: string, input: object) => runTool(tools, name, input),
  };
}

function named(tools: Tool[], name: string): Tool {
  const found = tools.find((entry) => entry.name === name);
  if (!found) throw new Error(`No ${name} tool.`);
  return found;
}

beforeEach(async () => {
  await query("delete from chunks");
  resetIndexing();
});

describe("knowledge tools", () => {
  test("are find, ls, cat and grep, each saying when to call it", () => {
    const { tools } = toolsFor();

    expect(tools.map((entry) => entry.name)).toEqual([
      "find",
      "ls",
      "cat",
      "grep",
    ]);
    for (const entry of tools) {
      expect(entry.description).toMatch(/Call it/);
    }
    expect(named(tools, "find").description).toContain(
      "then cat the paths that look right",
    );
  });

  test("find returns the best sections with their paths and scores, and says how it searched", async () => {
    const { run } = toolsFor();

    const call = await run("find", {
      query: "Who approves a refund over $500?",
    });

    expect(call.failed).toBe(false);
    expect(call.result).toMatch(/^Searched by words/);
    expect(call.result).toContain(
      "policies/customer-refunds#Refund approval limits (Customer refunds, score",
    );
    expect(
      call.result.split("\n").filter((line) => /^\d+\. /.test(line)).length,
    ).toBeLessThanOrEqual(10);
  });

  test("ls lists the sections, a section's documents and a document's headings", async () => {
    const { run } = toolsFor();

    expect((await run("ls", {})).result).toBe(
      [
        "policies/ (8 documents)",
        "manuals/ (12 documents)",
        "it/ (12 documents)",
        "faq/ (10 documents)",
        "people/ (10 documents)",
      ].join("\n"),
    );
    expect((await run("ls", { path: "faq" })).result).toContain(
      "faq/refunds: Refunds. ",
    );
    expect(
      (await run("ls", { path: "policies/customer-refunds" })).result,
    ).toBe(
      [
        "policies/customer-refunds: Customer refunds",
        "  policies/customer-refunds#What the customer refunds policy covers",
        "  policies/customer-refunds#Which customers qualify for a refund",
        "  policies/customer-refunds#Refund approval limits",
        "  policies/customer-refunds#Issue an approved refund and tell the customer",
      ].join("\n"),
    );
  });

  test("cat reads one section, or a whole document", async () => {
    const { run } = toolsFor();

    const section = await run("cat", {
      path: "policies/customer-refunds#Refund approval limits",
    });
    const whole = await run("cat", { path: "policies/customer-refunds" });

    expect(section.result).toBe(
      "policies/customer-refunds (Customer refunds, owned by support, updated 2026-10-14)\n\n## Refund approval limits\n\n- Up to $500: any support agent.\n- $500 to $5,000: a support team lead.\n- Over $5,000: the Head of Support and a member of Finance.",
    );
    expect(whole.result).toContain("## Which customers qualify for a refund");
    expect(whole.result).toContain(
      "## Issue an approved refund and tell the customer",
    );
  });

  test("cat names a document's sections when the heading is wrong", async () => {
    const call = await toolsFor().run("cat", {
      path: "policies/customer-refunds#Limits",
    });

    expect(call.failed).toBe(true);
    expect(call.result).toContain(
      'There is no section "Limits" in policies/customer-refunds. Its sections are: What the customer refunds policy covers;',
    );
  });

  test("grep finds lines with their path and heading, in one document or all", async () => {
    const { run } = toolsFor();

    expect((await run("grep", { pattern: "\\$500" })).result).toContain(
      "policies/customer-refunds#Refund approval limits: - Up to $500: any support agent.",
    );
    const one = await run("grep", {
      pattern: "business days",
      path: "faq/refunds",
    });
    expect(
      one.result.split("\n").every((line) => line.startsWith("faq/refunds#")),
    ).toBe(true);
  });
});

describe("knowledge tools scoped to the customer sections", () => {
  test("ls at the root lists only faq and policies", async () => {
    const { run } = toolsFor(customerSections);

    expect((await run("ls", {})).result).toBe(
      "faq/ (10 documents)\npolicies/ (8 documents)",
    );
  });

  test("a path outside them is not found, as a wrong path is", async () => {
    const { run } = toolsFor(customerSections);
    const outside = await run("cat", { path: "people/annual-leave" });
    const wrong = await run("cat", { path: "faq/no-such-page" });

    expect(outside.failed).toBe(true);
    expect(outside.result).toBe(
      "cat failed: There is no document at people/annual-leave. Use ls or find to see the paths.",
    );
    expect(wrong.result).toBe(
      "cat failed: There is no document at faq/no-such-page. Use ls or find to see the paths.",
    );
    expect((await run("ls", { path: "manuals" })).result).toBe(
      "ls failed: There is no document at manuals. Use ls or find to see the paths.",
    );
    expect(
      (await run("grep", { pattern: "leave", path: "people/annual-leave" }))
        .failed,
    ).toBe(true);
  });

  test("find and grep return nothing from outside them", async () => {
    const { run } = toolsFor(customerSections);

    const found = await run("find", { query: "annual leave carry over days" });
    const grepped = await run("grep", { pattern: "carry" });

    for (const result of [found.result, grepped.result]) {
      expect(result).not.toMatch(/(manuals|it|people)\//);
    }
  });
});
