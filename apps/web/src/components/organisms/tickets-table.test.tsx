import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import { TicketsTable } from "@/components/organisms/tickets-table";
import type { Ticket } from "@/lib/ticket-model";

const printer: Ticket = {
  id: "github:fieldstone/tickets#1",
  source: "github:fieldstone/tickets",
  key: "1",
  title: "Label printer in the Porto warehouse jams",
  body: "Every label jams.",
  state: "open",
  assignee: "rita",
  labels: ["facilities", "bug"],
  team: "operations",
  link: "https://github.com/fieldstone/tickets/issues/1",
  updatedAt: "2026-12-29T14:26:47.000Z",
  applied: [],
};

test("shows each ticket with its link, labels, state and assignee", () => {
  const html = renderToStaticMarkup(
    <TicketsTable
      tickets={[
        printer,
        {
          ...printer,
          id: "github:fieldstone/tickets#5",
          key: "5",
          title: "Badge reader rejects every card",
          state: "closed",
          assignee: null,
          labels: [],
          link: "https://github.com/fieldstone/tickets/issues/5",
        },
      ]}
    />,
  );

  expect(html).toContain(
    'href="https://github.com/fieldstone/tickets/issues/1"',
  );
  expect(html).toContain(">#1<");
  expect(html).toContain("Label printer in the Porto warehouse jams");
  expect(html).toContain(">facilities<");
  expect(html).toContain(">Open<");
  expect(html).toContain(">Closed<");
  expect(html).toContain(">rita<");
  expect(html).toContain(">No one<");
});

test("says the copy is empty, and how it fills", () => {
  const html = renderToStaticMarkup(<TicketsTable tickets={[]} />);

  expect(html).toContain("No tickets in the copy yet");
  expect(html).toContain("every 15 minutes");
});

test("says it shows the newest part of a larger copy", () => {
  const html = renderToStaticMarkup(
    <TicketsTable tickets={[printer]} total={1234} />,
  );

  expect(html).toContain("The newest 1 of 1,234 tickets");
  expect(
    renderToStaticMarkup(<TicketsTable tickets={[printer]} />),
  ).not.toContain("The newest");
});
