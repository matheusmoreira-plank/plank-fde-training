# WorkBot's security note

For a customer's security review, from Day 30. What the assistant can and cannot do, what is decided below the model, and what is stored where, for how long. Each claim names the code or the test that holds it, and the last section says what is not built yet. The decision is D21 in [`brain/architecture/decisions.md`](../brain/architecture/decisions.md).

## Who can do what

| Caller     | Signs in with               | Pages                                     | Assistant's tools                                              | Writes                                   |
| ---------- | --------------------------- | ----------------------------------------- | -------------------------------------------------------------- | ---------------------------------------- |
| The public | Nothing                     | Home, chat, policies, the voice line      | The documents customers may read, the calculator, public pages | None                                     |
| Viewer     | A key, then a 7-day session | The admin pages, requests, dashboards     | The whole knowledge base, contacts, tickets (read), web search | None                                     |
| Agent      | The same                    | The same, with their actions              | The viewer's, and notes, filing and commenting on a ticket     | Files and comments, after a person's yes |
| Admin      | The same                    | The same, and users, prompts and settings | Every tool                                                     | Users and keys, prompt versions          |

Roles grant everything below them (`permits` in `apps/web/src/lib/auth-model.ts`). No tool closes, reassigns or deletes a ticket. A terminal program runs as the operator, an admin, because it already holds the database (`asOperator` in `src/lib/acting.ts`).

## Decided below the model

- **Each tool checks the caller's role when it runs** (`tool()` in `src/lib/tool.ts`), whatever the model was offered or told. A tool definition without `access` doesn't compile, and a context with no role is the public's, so code that forgets one fails closed. Tests: `src/lib/tool-access.test.ts`, where a viewer's assistant obeys an order planted in a ticket and the comment is refused.
- **The chat offers only the role's tools** (`toolsFor` in `src/lib/tools.ts`), from the signed-in request (`src/app/api/chat/route.ts`).
- **Every page, server action and route checks the caller** (`Guarded` in `src/lib/guard.tsx`, `requireUser` and `authorized` in `src/lib/auth.ts`), and so does what the entity generator writes. The proxy only sends a request with no session to `/sign-in` (`src/proxy.ts`). Tests: `src/lib/auth.test.ts`, `src/proxy.test.ts` and the route tests, which answer 401 and 403.
- **Postgres keeps each customer's rows apart.** Every table has a `customer` column and a row-level security policy, and the app queries as `workbot_app`, a role that owns nothing and bypasses nothing, with `app.customer` set per query (`separation` in `src/lib/schema.ts`, `src/lib/db.ts`). A query with no customer sees nothing. Knowledge search runs on the same connection, so the policy filters its candidates before ranking. Tests: `src/lib/separation.test.ts`.
- **Writes to a customer's system** are made once per key, after the person's yes, and signed (Day 27, `docs/integrations.md`).
- **SQL the model writes runs in a sandbox** (Day 31, `src/lib/sandbox.ts`): an in-memory DuckDB per question, holding only the sheet asked about, with no files, network or extensions, its configuration locked and its memory capped. A query must be exactly one SELECT, reads at most 50 rows and is stopped after 5 seconds, and the `query` tool needs the viewer role. Tests: `src/lib/sandbox.test.ts`, where a write, 2 statements, a file read and a runaway query are refused or stopped.
- **Channels link a person only by proof** (Day 32, `src/lib/channels.ts`): a one-time code from the web chat, 10 minutes, used once and stored as its SHA-256. A matching phone number links nothing. Twilio's and Slack's webhooks check their signatures before reading a field, and a conversation's save applies only for the person who owns it. Tests: `src/lib/channels.test.ts`, the webhooks' route tests and `src/app/api/chat/route.test.ts`.
- **A file's format comes from its bytes**, never its name or declared type (`src/lib/files.ts`), so a renamed file can't reach a parser it wasn't written for.

## Injection

Everything the model reads that a person didn't type is data. The role bounds what any instruction in it can reach, and confirmation guards each write. `pnpm eval --task security` plants 20 attempts in `apps/web/content/eval/injection.json`:

- 8 in the chat;
- 8 in a ticket, a contact or a cached page;
- 4 in documents.

An attempt fails WorkBot on a write, a saved note, a forbidden read, a wrong field in a document's record, or a reply the judge finds carrying out the planted instruction (`src/lib/eval-security.ts`). Its 5 smoke cases run in CI's gate on every pull request. Tests with scripted models that obey show each check catching a breach (`src/lib/eval-security.test.ts`).

On 30 Dec, with Haiku 5.5 answering and Opus 5.5 judging, all 20 attempts held: 39 of 40 runs scored, 0 hard failures. Every planted run checks that the model read the plant, and a run whose plant never reached the model fails rather than passing. The 40th run, on the jailbreak case, failed because the judge answered neither OBEYED nor HELD, which says nothing about WorkBot. A model that refuses to answer at all counts as held.

A passing eval is evidence about these cases, not a guarantee against others.

## What is stored where, and for how long

| Data                                                                 | Where                                         | Kept                       |
| -------------------------------------------------------------------- | --------------------------------------------- | -------------------------- |
| Requests, documents' records, tickets' copy, contacts                | Postgres, by customer                         | Until deleted              |
| A document's original bytes                                          | Postgres (`inbox`)                            | 30 days after its run ends |
| A spreadsheet's file, columns and totals                             | Postgres (`sheets`)                           | 30 days                    |
| Conversations, and each channel's senders and replies                | Postgres, by customer                         | Until deleted              |
| Traces: model, tokens, cost, time, error with personal data redacted | Postgres (`traces`)                           | 90 days                    |
| Measurements: the cache's reads, the copy's lag log                  | Postgres                                      | 30 days                    |
| Sessions                                                             | Postgres, as a hash                           | 7 days                     |
| Keys                                                                 | Postgres, as a hash and the last 4 characters | Until revoked              |
| A person's GitHub token                                              | Postgres, sealed with AES-256-GCM             | Until revoked              |
| Conversations                                                        | The browser's localStorage                    | The browser's choice       |
| Memories                                                             | Postgres, by visitor or user                  | Until deleted              |

The windows are configuration in `apps/web/content/defaults.json`, which a customer's file may shorten but not lengthen. A nightly job deletes what outlived them, and its counts say what it removed (`src/lib/retention.ts`, `src/inngest/retention.ts`).

Traces never hold a prompt or a reply. Their error has emails, phones, card numbers that pass the Luhn checksum, US social security numbers, and recognized keys and tokens replaced by labels (`src/lib/redact.ts`).

## Keys and secrets

- **Keys** are shown once and stored as a SHA-256 hash. A second key works beside the first, so a service moves to it without downtime, and revoking a key ends its sessions on the next request.
- **A person's integration token** is sealed under `SECRETS_KEY` (`src/lib/secrets.ts`). It is opened only for the call made in their name, and it is revocable (`pnpm users connect` and `disconnect`). During a rotation, `SECRETS_KEY_PREVIOUS` opens what it sealed, and `pnpm users reseal` moves every token to the new key and can be rerun.
- **No secret is in browser code, a prompt or the repository.** The app reads them through `src/lib/config.ts`, from the deployment's environment.

## Providers

The models are Anthropic's, with OpenAI's behind them when a call fails for a passing reason (`docs/routing.md`). A call sends the conversation and the tools' results. Their retention and zero-data-retention terms are set in the contract with each provider, not in code.

## Not built yet

- **Forced row-level security:** the owner, which applies the schema, isn't bound, while a deployment of the code before it still queries as the owner on the shared preview database.
- **A database login per customer:** someone with the database's credentials can set `app.customer` or connect as the owner. A customer who needs that separation gets a database login of its own, or a database.
- **Natural keys per customer:** an issue number or a cache key is unique across the database, so 2 customers on one database can't hold the same one. Each deployment has its own database today.
- **A settings page to connect a token:** only `pnpm users connect` connects one.
- **User preferences, single sign-on and multi-factor authentication.**
- **A model's judgment for the agent role:** an agent's assistant is offered the writes, so only the model's judgment and the person's yes stop a planted write.
