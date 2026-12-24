import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import { TracesTable } from "@/components/organisms/traces-table";
import type { TraceRow } from "@/lib/trace-model";

const call: TraceRow = {
  id: "5b1d1c38-6a51-4a6f-8f3c-2a3e9c0b7d11",
  time: "2026-12-24T09:15:00.000Z",
  tenant: "0b7c3f7e-5a3b-4f6e-9a51-5d8c2f3b4a10",
  name: "chat",
  prompt: "workbot/system@2",
  model: "claude-haiku-5-5",
  input: 2_004,
  output: 310,
  cached: 1_480,
  dollars: 0.00042,
  ms: 1_840,
  ok: true,
  error: null,
};

test("shows each call with its tenant, prompt, tokens, cost and time", () => {
  const html = renderToStaticMarkup(
    <TracesTable
      traces={[
        call,
        {
          ...call,
          id: "8c2e4b1a-1f0d-4c8e-9b7a-3d5f6e7a8b90",
          tenant: "api",
          name: "intake",
          prompt: null,
          input: 0,
          output: 0,
          cached: 0,
          dollars: 0,
          ms: 312,
          ok: false,
          error: "overloaded_error: Overloaded",
        },
      ]}
    />,
  );

  expect(html).toMatch(
    /24 Dec 2026, 09:15[\s\S]*?>visitor 0b7c3f7e<[\s\S]*?chat[\s\S]*?> · workbot\/system@2<[\s\S]*?>claude-haiku-5-5<[\s\S]*?>2,004 in<[\s\S]*?>310 out<[\s\S]*?>1,480 cached<[\s\S]*?>\$0\.0004<[\s\S]*?>1\.8 s<[\s\S]*?>OK</,
  );
  expect(html).toMatch(
    />api<[\s\S]*?>intake<[\s\S]*?>312 ms<[\s\S]*?>Failed<[\s\S]*?>overloaded_error: Overloaded</,
  );
});

test("says what to do when the window has no calls", () => {
  expect(renderToStaticMarkup(<TracesTable traces={[]} />)).toContain(
    "No model calls in this window",
  );
});
