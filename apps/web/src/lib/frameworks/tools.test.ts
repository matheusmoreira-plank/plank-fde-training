import { describe, expect, test } from "vitest";
import { Meter, readTopics } from "@/lib/frameworks/researcher";
import { Notebook, researchTools } from "@/lib/frameworks/tools";
import { runTool } from "@/lib/tool";

// No Brave key and no embeddings: web_search searches the knowledge base by
// its words, as it does on a machine without the keys.
function setup() {
  const notebook = new Notebook();
  const tools = researchTools(notebook, {
    braveKey: undefined,
    embedder: undefined,
  });
  return {
    notebook,
    call: (name: string, input: unknown) => runTool(tools, name, input),
  };
}

describe("the research tools", () => {
  test("turn the web search and embeddings off when given as undefined", () => {
    const tools = researchTools(new Notebook(), {
      braveKey: undefined,
      embedder: undefined,
    });
    const search = tools.find((entry) => entry.name === "web_search");
    expect(search?.description).toContain("knowledge base");
  });

  test("search the knowledge base without a key, giving addresses read_url reads", async () => {
    const { call } = setup();
    const search = await call("web_search", {
      query: "customer refund approval limits",
    });
    expect(search.failed).toBe(false);
    expect(search.result).toContain("knowledge://policies/customer-refunds");

    const read = await call("read_url", {
      url: "knowledge://policies/customer-refunds",
    });
    expect(read.failed).toBe(false);
    expect(read.result).toMatch(/^# Customer refunds\n/);
    expect(read.result).toContain("Up to $500: any support agent.");
  });

  test("refuse a knowledge address that names no document", async () => {
    const { call } = setup();
    const read = await call("read_url", { url: "knowledge://policies/nope" });
    expect(read.failed).toBe(true);
    expect(read.result).toContain(
      "There is no document at knowledge://policies/nope",
    );
  });

  test("refuse a blank finding or report, and change nothing", async () => {
    const { notebook, call } = setup();
    const blank = await call("save_finding", { text: "   ", source: "  " });
    expect(blank.failed).toBe(true);
    expect(notebook.findings).toEqual([]);
    await call("save_finding", { text: "A fact.", source: "A source" });
    const empty = await call("write_report", { report: "  \n " });
    expect(empty.failed).toBe(true);
    expect(notebook.report).toBeUndefined();
  });

  test("keep findings and the report in the notebook", async () => {
    const { notebook, call } = setup();
    const early = await call("write_report", { report: "Too soon." });
    expect(early.failed).toBe(true);
    expect(notebook.report).toBeUndefined();

    const finding = {
      text: "Any support agent can approve a refund up to $500.",
      source: "Customer refunds",
    };
    expect((await call("save_finding", finding)).result).toBe(
      "Saved finding 1.",
    );
    expect((await call("save_finding", finding)).result).toBe(
      "Already saved as finding 1.",
    );
    expect(notebook.findings).toEqual([finding]);

    const report = await call("write_report", {
      report: "Up to $500, any support agent. [Customer refunds]",
    });
    expect(report.result).toBe("Report saved.");
    expect(notebook.report).toBe(
      "Up to $500, any support agent. [Customer refunds]",
    );
    // A second report doesn't replace the first.
    const again = await call("write_report", { report: "Another report." });
    expect(again.failed).toBe(true);
    expect(notebook.report).toBe(
      "Up to $500, any support agent. [Customer refunds]",
    );
  });
});

describe("the researcher", () => {
  test("reads 5 topics with distinct ids", async () => {
    const topics = await readTopics();
    expect(topics).toHaveLength(5);
    expect(new Set(topics.map((topic) => topic.id)).size).toBe(5);
  });

  test("prices each call at its own rates, cached tokens at the cache's", () => {
    const meter = new Meter();
    // Haiku 5.5: $0.10 in, $0.50 out and $0.01 cached per million tokens,
    // and 5 times that for a prompt over 100,000 tokens.
    meter.add({ inputTokens: 60_000, outputTokens: 1_000 });
    meter.add({
      inputTokens: 60_000,
      outputTokens: 1_000,
      cacheReadTokens: 50_000,
    });
    expect(meter.calls).toBe(2);
    expect(meter.usage.inputTokens).toBe(120_000);
    // 2 calls under the long-prompt line, not 1 call of 120,000 tokens.
    expect(meter.dollars).toBeCloseTo(
      (60_000 * 0.1 +
        1_000 * 0.5 +
        10_000 * 0.1 +
        50_000 * 0.01 +
        1_000 * 0.5) /
        1_000_000,
      // To a millionth of a dollar: charging the 50,000 cached tokens at the
      // fresh rate would be $0.0045 more.
      6,
    );
  });
});
