# WorkBot

WorkBot is the workflow platform the customer, Fieldstone Supply (see
[../customers/fieldstone-supply.md](../customers/fieldstone-supply.md)),
runs its internal requests on. People file requests on a form, by voice or
from a document, and ask questions in a chat. Each request goes to one of the
company's teams. WorkBot answers from the company's own documents, and leaves
every decision that commits the company to a person.

## Surfaces and who uses each

| Surface                                                                                                                        | Who uses it                                      | What it does                                                                                                         |
| ------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------- |
| `/chat`                                                                                                                        | The customer's own customers, without signing in | Answers from the FAQ and the policies only, and sends what it can't decide to the person or team who can             |
| `/voice`                                                                                                                       | A caller reporting a problem out loud            | Asks follow-up questions, then files the call as a request                                                           |
| `/requests/new`, `/requests`, `/requests/[id]`                                                                                 | Employees of every team                          | File, list and follow requests; a request page shows its research, recordings and documents                          |
| `/policies`                                                                                                                    | Employees                                        | Read the company's policies                                                                                          |
| `/dashboards`                                                                                                                  | Team leads, such as operations                   | A page the model builds from the live requests, from a fixed catalog of components                                   |
| `/settings`                                                                                                                    | Any visitor                                      | See and forget what the chat remembers about them                                                                    |
| `/admin`                                                                                                                       | Operations and whoever runs WorkBot              | The overview, the document inbox and its reviews, traces and spend, prompt versions, the console assistant, settings |
| `pnpm chat`, `explain`, `knowledge:index`, `compare:retrieval`, `scrape`, `browse`, `video`, `extract`, `extract:eval`, `eval` | The team building WorkBot                        | The same engines in the terminal, to try and measure them (AGENTS.md's Commands)                                     |
| The `database` and `posthog` MCP servers                                                                                       | The coding agents                                | Read every table (all 11) in the database and the analytics, read-only                                               |
| The public site (`apps/site`)                                                                                                  | Prospects                                        | Says what WorkBot is; no data behind it                                                                              |

The public chat and the console assistant run the same tools. The public one
reads only the `faq` and `policies` sections
([`src/lib/chat.ts`](../../apps/web/src/lib/chat.ts)), and the console reads
every section.

## What WorkBot does not do

- **Sign anyone in.** Anyone with the address can open `/admin` and the
  request pages, which is why the research on a request page reads only the
  sections a customer may see
  ([`src/app/requests/[id]/actions.ts`](../../apps/web/src/app/requests/[id]/actions.ts)).
- **Send anything outside.** A notification is a row in the outbox
  ([`src/lib/notify.ts`](../../apps/web/src/lib/notify.ts)), shown in the
  inbox; there is no mail or chat integration yet.
- **Commit the company.** It doesn't approve refunds, sign up suppliers or
  promise dates. A doubtful document field waits for a person, and a tool that
  changes something outside WorkBot asks first.
- **Keep transcripts.** Conversations live in the visitor's browser; the
  server keeps memories (which the visitor can forget) and traces without any
  text.
- **Search the web or by meaning.** There is no Brave key, so no
  `web_search`, and no Voyage key, so `find` matches words, not meaning.
