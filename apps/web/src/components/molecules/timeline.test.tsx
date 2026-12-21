import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test } from "vitest";
import { Timeline } from "@/components/molecules/timeline";

describe("Timeline", () => {
  test("shows each event's date, title and detail, in the order given", () => {
    const html = renderToStaticMarkup(
      <Timeline
        items={[
          {
            date: "Dec 21, 2026",
            title: "VPN access",
            detail: "IT · Urgent",
            tone: "danger",
          },
          { date: "Dec 20, 2026", title: "Refund" },
        ]}
      />,
    );

    expect(html.replace(/<[^>]+>/g, " ")).toMatch(
      /Dec 21, 2026\s+VPN access\s+IT · Urgent\s+Dec 20, 2026\s+Refund/,
    );
    expect(html).toContain("bg-destructive");
    expect(html).toContain("bg-muted-foreground");
  });

  test("says when there's nothing to show", () => {
    expect(renderToStaticMarkup(<Timeline items={[]} />)).toContain(
      "Nothing to show.",
    );
  });
});
