# Fieldstone Supply

WorkBot's customer. The course's briefs name it once, on Day 11, as the
company whose "operations and support teams" the investigation agent serves.
Everything else here comes from the documents it gave WorkBot, in
[`apps/web/content/knowledge/`](../../apps/web/content/knowledge/), and from
what WorkBot does for it today. No contract or meeting notes are in the
repository, so a promise below is one the code keeps, not one a person
signed.

## The company

A software company that sells subscriptions on Starter, Business and
Enterprise plans, monthly or yearly
([`faq/plans-and-pricing.md`](../../apps/web/content/knowledge/faq/plans-and-pricing.md)),
with offices in Lisbon and Porto.

## Its teams

The 5 teams that receive its requests and own its documents. WorkBot reads
them, with what each owns, from the customer's configuration,
[`content/customers/<id>.json`](../../apps/web/content/customers/fieldstone-supply.json), with the
company, the assistant's name and the filing rules:

| Team       | What WorkBot does for it                                                            |
| ---------- | ----------------------------------------------------------------------------------- |
| Operations | Requests about offices and equipment, dashboards over the live requests, the alerts |
| Support    | Answers to customers in the public chat, and drafted replies to their questions     |
| Finance    | Invoices, read from PDFs and photos into records for a person to approve            |
| People     | Answers on leave, pay and benefits from its section of the knowledge base           |
| IT         | Answers on laptops, accounts, access and the network from its section               |

## Its documents

- **The knowledge base:** 52 documents in 5 sections (`policies`, `manuals`,
  `it`, `faq`, `people`). Customers see only `faq` and `policies`.
- **Supplier paperwork:** invoices, emails, letters and forms, often as a PDF
  or a photo, which WorkBot reads into records; and a vendor's legacy invoice
  portal with no API, which the browser agent reads (a copy for the tests is
  [`src/lib/fixtures/legacy-portal.html`](../../apps/web/src/lib/fixtures/legacy-portal.html)).
- **Supplier pages:** websites in whatever layout each supplier chose, which
  the scraper reads into records.
- **Recordings and calls:** a recording attached to a request becomes a
  timeline, and a caller on `/voice` becomes a request.

## What WorkBot promises it

- **Customers see only what is meant for them.** The public chat reads
  `faq` and `policies` and nothing else.
- **A person decides.** A document field below 0.7 confidence waits for a
  reviewer, who gets a reminder at the next 09:00 UTC run after 24 hours
  ([`src/inngest/reminders.ts`](../../apps/web/src/inngest/reminders.ts)); after
  3 days unanswered, the document expires
  ([`src/inngest/document-approval.ts`](../../apps/web/src/inngest/document-approval.ts)).
  A drafted reply gets at most 2 revisions, then goes to a person.
- **Nothing commits the company.** WorkBot doesn't approve a refund, a trip or
  a supplier; it names who does, from the policies.

## Open points

- **The refunds policy contradicts itself for monthly plans.** A renewal
  gets a full refund within 30 days, but a monthly plan gets none after its
  billing date
  ([`policies/customer-refunds.md`](../../apps/web/content/knowledge/policies/customer-refunds.md)).
  Flagged on Day 13; the customer hasn't said which rule wins.
- **The refund limit differs from the course's.** The course's briefs use a
  $200 per-order limit; Fieldstone's policy lets any support agent approve up
  to $500, and WorkBot follows the policy.
- **No sign-in.** Anyone with the address can open `/admin` and the request
  pages (see [../product/workbot.md](../product/workbot.md)).
