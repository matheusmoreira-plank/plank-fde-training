import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test } from "vitest";
import { RequestResearch } from "@/components/organisms/request-research";
import type { Report } from "@/lib/report-model";

const noop = async () => {};
const source = "policies/customer-refunds#Refund approval limits";

const report: Report = {
  id: "5b0d3c1e-2f4a-4c7d-9e8b-1a2b3c4d5e6f",
  requestId: "0b6c3f4e-9f0a-4c56-8b1e-7a2d1c9e5f30",
  report: `Yes: a support agent can approve it alone.\n\n1. **Up to $500:** any support agent [${source}]\n2. <script>alert(1)</script> Raw HTML stays text.`,
  findings: [
    { text: "Any support agent can approve up to $500.", source },
    { text: "A refund above $500 needs a team lead.", source },
  ],
  dollars: 0.0123,
  createdAt: "2026-12-22T18:30:00.000Z",
};

describe("RequestResearch", () => {
  test("shows the latest report as Markdown, with its date, findings count and cost", () => {
    const html = renderToStaticMarkup(
      <RequestResearch report={report} action={noop} />,
    );

    expect(html).toContain(">Research</h2>");
    expect(html).toContain('dateTime="2026-12-22T18:30:00.000Z"');
    expect(html).toContain("22 Dec 2026, 18:30");
    expect(html).toContain("2 findings");
    expect(html).toContain("$0.0123");
    expect(html).toContain("<strong>Up to $500:</strong>");
    expect(html).toContain(`[${source}]`);
    // The report's markup is shown as text, never run. (React adds a script
    // of its own for the form.)
    expect(html).not.toContain("<script>alert(1)");
    expect(html).toContain(
      "&lt;script&gt;alert(1)&lt;/script&gt; Raw HTML stays text.",
    );
    expect(html).toContain(">Investigate again</button>");
  });

  test("invites a first run when there is no report", () => {
    const html = renderToStaticMarkup(<RequestResearch action={noop} />);

    expect(html).toContain("No report yet.");
    expect(html).toContain(">Investigate</button>");
    expect(html).not.toContain("findings");
  });
});
