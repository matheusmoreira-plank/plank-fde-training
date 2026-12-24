import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test } from "vitest";
import {
  ToolCall,
  toolCallLabel,
  type ToolCallProps,
} from "@/components/molecules/tool-call";

const calculation = {
  name: "calculator",
  input: { expression: "1234 * 5678" },
};

describe("toolCallLabel for the knowledge tools", () => {
  test.each<[ToolCallProps, string]>([
    [
      {
        name: "find",
        state: "output-available",
        input: { query: "refund limits" },
      },
      "Searched the knowledge base for refund limits",
    ],
    [
      {
        name: "cat",
        state: "input-available",
        input: { path: "policies/customer-refunds#Refund approval limits" },
      },
      "Reading policies/customer-refunds#Refund approval limits…",
    ],
    [
      { name: "ls", state: "output-available", input: { path: "faq" } },
      "Listed faq",
    ],
    [
      { name: "grep", state: "output-available", input: { pattern: "\\$500" } },
      "Looked for \\$500",
    ],
  ])("%o is labelled %s", (props, label) => {
    expect(toolCallLabel(props)).toBe(label);
  });
});

describe("toolCallLabel", () => {
  test.each<[ToolCallProps, string]>([
    [{ ...calculation, state: "input-streaming" }, "Calculating 1234 * 5678…"],
    [{ ...calculation, state: "input-available" }, "Calculating 1234 * 5678…"],
    [
      { ...calculation, state: "input-available", interrupted: true },
      "calculator didn't finish",
    ],
    // A finished call stays finished when the reply ends.
    [
      {
        ...calculation,
        state: "output-available",
        output: "7006652",
        interrupted: true,
      },
      "Calculated 1234 * 5678 = 7006652",
    ],
    [
      { ...calculation, state: "output-available", output: "7006652" },
      "Calculated 1234 * 5678 = 7006652",
    ],
    // A call that finished with no output has no result to show.
    [{ ...calculation, state: "output-available" }, "Calculated 1234 * 5678"],
    [
      { ...calculation, state: "output-error", errorText: "No." },
      "calculator failed",
    ],
    [
      {
        name: "read_url",
        state: "input-available",
        input: { url: "https://example.com" },
      },
      "Reading the page https://example.com…",
    ],
    [
      {
        name: "web_search",
        state: "output-available",
        input: { query: "refund law" },
        output: "1. …",
      },
      "Searched the web refund law",
    ],
    // Before its input has streamed, a call has no subject yet.
    [
      { name: "save_note", state: "input-streaming", input: undefined },
      "Saving a note…",
    ],
    [
      { name: "lookup", state: "output-available", input: {}, output: "x" },
      "lookup",
    ],
  ])("%#: %j", (props, label) => {
    expect(toolCallLabel(props)).toBe(label);
  });
});

describe("ToolCall", () => {
  test("shows the input while the tool runs, collapsed", () => {
    const html = renderToStaticMarkup(
      <ToolCall {...calculation} state="input-available" />,
    );

    expect(html).toMatch(/^<details /);
    expect(html).not.toContain("<details open");
    expect(html).toContain('data-state="input-available"');
    expect(html).toContain("animate-spin");
    expect(html).toContain("&quot;expression&quot;: &quot;1234 * 5678&quot;");
    expect(html).not.toContain("Result");
  });

  test("shows the result once the tool is done", () => {
    const html = renderToStaticMarkup(
      <ToolCall {...calculation} state="output-available" output="7006652" />,
    );

    expect(html).toContain("Calculated 1234 * 5678 = 7006652");
    expect(html).toContain("Result");
    expect(html).not.toContain("animate-spin");
  });

  test("says there is no result when the tool returned nothing", () => {
    const html = renderToStaticMarkup(
      <ToolCall {...calculation} state="output-available" />,
    );

    expect(html).toContain("No result");
    expect(html).not.toContain("undefined");
  });

  test("stops spinning when the reply ended before the call returned", () => {
    const html = renderToStaticMarkup(
      <ToolCall {...calculation} state="input-available" interrupted />,
    );

    expect(html).toContain('data-state="interrupted"');
    expect(html).toContain("calculator didn&#x27;t finish");
    expect(html).toContain("The reply stopped before this call returned.");
    expect(html).not.toContain("animate-spin");
  });

  test("shows the error when the tool failed", () => {
    const html = renderToStaticMarkup(
      <ToolCall
        {...calculation}
        state="output-error"
        errorText="calculator failed: no finite result."
      />,
    );

    expect(html).toContain("text-destructive");
    expect(html).toContain("calculator failed: no finite result.");
    expect(html).not.toContain("Result");
  });
});
