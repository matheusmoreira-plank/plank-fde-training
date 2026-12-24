import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import { TraceSpend } from "@/components/organisms/trace-spend";

test("lists the spend by tenant, a visitor shortened, and by prompt version", () => {
  const html = renderToStaticMarkup(
    <TraceSpend
      byTenant={[
        {
          tenant: "0b7c3f7e-5a3b-4f6e-9a51-5d8c2f3b4a10",
          calls: 12,
          dollars: 0.0421,
        },
        { tenant: "workflow", calls: 3, dollars: 0.0009 },
      ]}
      byPrompt={[
        {
          prompt: "workbot/system@1",
          calls: 8,
          dollars: 0.03,
          p50: 900,
          p95: 2_100,
        },
      ]}
    />,
  );

  expect(html).toMatch(
    /title="0b7c3f7e-5a3b-4f6e-9a51-5d8c2f3b4a10">visitor 0b7c3f7e<[\s\S]*?>12<[\s\S]*?>\$0\.04</,
  );
  expect(html).toMatch(/>workflow<[\s\S]*?>3<[\s\S]*?>\$0\.0009</);
  expect(html).toMatch(
    />workbot\/system@1<[\s\S]*?>8<[\s\S]*?>\$0\.03<[\s\S]*?>900 ms<[\s\S]*?>2\.1 s</,
  );
});

test("says so when nothing ran or no call named a prompt", () => {
  const html = renderToStaticMarkup(<TraceSpend byTenant={[]} byPrompt={[]} />);

  expect(html).toContain("No calls yet.");
  expect(html).toContain("No calls named a prompt yet.");
});
