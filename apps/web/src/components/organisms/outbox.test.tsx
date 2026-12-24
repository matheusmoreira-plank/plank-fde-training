import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test } from "vitest";
import { Outbox } from "@/components/organisms/outbox";

describe("Outbox", () => {
  test("shows each message with who it's for and a link", () => {
    const html = renderToStaticMarkup(
      <Outbox
        notifications={[
          {
            id: "4e63b3d1-027c-4c2b-891a-fd3c1e69ea6c",
            recipient: "reviewers",
            message: "invoice-1.pdf needs a review of 1 field: Total.",
            link: "/admin/inbox",
            createdAt: "2026-12-23T18:05:35.000Z",
          },
          {
            id: "5eb5fc00-d1c4-42cb-a4cf-3ce84d347f01",
            recipient: "team:finance",
            message: "Still open after a week.",
            link: null,
            createdAt: "2026-12-23T18:06:35.000Z",
          },
          {
            id: "6eb5fc00-d1c4-42cb-a4cf-3ce84d347f01",
            recipient: "visitor:0b7c3f7e-5a3b-4f6e-9a51-5d8c2f3b4a10",
            message: "WorkBot filed invoice-1.pdf.",
            link: "/requests/a3f9d766-e278-4395-91de-7472953bde0c",
            createdAt: "2026-12-23T18:07:35.000Z",
          },
        ]}
      />,
    );

    expect(html).toContain("To the reviewers");
    expect(html).toContain("To the Finance team");
    expect(html).toContain("To the uploader");
    expect(html).toMatch(/href="\/admin\/inbox"[^>]*>Open</);
    expect(html.match(/>Open</g)).toHaveLength(2);
  });

  test("points each Open link at its message", () => {
    const id = "4e63b3d1-027c-4c2b-891a-fd3c1e69ea6c";
    const html = renderToStaticMarkup(
      <Outbox
        notifications={[
          {
            id,
            recipient: "reviewers",
            message: "invoice-1.pdf needs a review of 1 field: Total.",
            link: "/admin/inbox",
            createdAt: "2026-12-23T18:05:35.000Z",
          },
        ]}
      />,
    );

    expect(html).toMatch(/<a[^>]*aria-describedby="[^"]+"[^>]*>Open/);
    expect(html).toContain(`aria-describedby="outbox-${id}"`);
    expect(html).toMatch(new RegExp(`<p[^>]*id="outbox-${id}"`));
  });

  test("says what will show up when there are no messages", () => {
    expect(renderToStaticMarkup(<Outbox notifications={[]} />)).toContain(
      "No messages yet.",
    );
  });

  test("takes a title and an empty message of its own, as the traces' alerts", () => {
    const html = renderToStaticMarkup(
      <Outbox title="Alerts" notifications={[]} empty="No alerts." />,
    );

    expect(html).toMatch(
      /aria-labelledby="alerts"[\s\S]*?id="alerts"[^>]*>Alerts</,
    );
    expect(html).toContain("No alerts.");
  });
});
