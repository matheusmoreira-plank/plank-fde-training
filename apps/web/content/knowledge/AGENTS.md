# The knowledge base

The company's knowledge, which WorkBot's chat and agents search. One document per file, `content/knowledge/<section>/<slug>.md`, where the slug is lowercase letters, digits and hyphens. This file, and the `CLAUDE.md` beside it that imports it for Claude Code, are the only others here.

## Sections

- `policies`: the company's rules, such as refunds, expenses and travel. The policy pages (`/policies`) show this section.
- `manuals`: step-by-step guides for doing a task at work, such as issuing a refund.
- `it`: guides to laptops, accounts, access, software and the network.
- `faq`: answers for the company's customers, written to "you". Customers read it through the public web chat, so it never names internal systems, tools or approval limits a customer doesn't need.
- `people`: HR guides, such as leave, pay and benefits.

The public web chat searches `faq` and `policies` only; the terminal and the agents search every section.

## Front matter

All required: `title`, `owner` (one of `operations`, `finance`, `support`, `people`, `it`), `updated` (a quoted `"YYYY-MM-DD"`) and `summary` (one sentence).

## Body

- The body starts at `##` headings, because the page shows the title. Each document has 3 to 6 of them.
- Each `##` section is one search result, stored with its document's title. So each heading must stand on its own: name the subject and the task, such as "Reset a forgotten VPN password", never "Steps", "Overview" or "Details". In `faq`, phrase it as the customer's question.
- Under each heading, a sentence that introduces it, then short paragraphs or a list in plain language, with concrete limits, who approves what, and what to do next.
- Agree with the policies, and refer to one by its path, such as "see policies/customer-refunds", instead of restating its figures.
- No names, emails or other personal data. Point to a team, not a person.

`src/lib/policies.ts` reads and validates the policies, and `pnpm test` fails on a document that doesn't parse.
