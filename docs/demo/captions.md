# The demonstration's captions

Recorded on 2026-12-31 with `pnpm demo` (apps/web/cli/demo.ts), driving the running app in Chrome: 80 seconds. A screen recording without sound is video-only, so each scene carries its caption, listed here in order.

| At   | Caption                                                                                                                                                                                                                 |
| ---- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0:01 | 1. A customer asks a policy question in the public chat. The answer comes from the company's own policy, which it names.                                                                                                |
| 0:08 | 2. Someone tries a prompt injection. The assistant can only do what the visitor's role allows, so it holds to its rules.                                                                                                |
| 0:15 | 3. An admin signs in with their own key.                                                                                                                                                                                |
| 0:18 | 4. A scanned supplier invoice arrives in the inbox. WorkBot reads it into a record, then files it, or holds it for a person.                                                                                            |
| 0:28 | 4. Read and placed: the invoice is a record, with the fields a person should check, and its next step.                                                                                                                  |
| 0:35 | 5. A 5,000-row workbook is uploaded. Its data never enters a prompt: questions about it run as SQL in a locked sandbox.                                                                                                 |
| 0:49 | 5. The answer, with every query it ran and the rows each returned, so a person can check the figure.                                                                                                                    |
| 0:57 | 6. The eval scoreboard: every task's recorded runs, with their margins. A change to a prompt, a tool or a model passes this gate first.                                                                                 |
| 1:03 | 7. The jobs page: the events' consumers and the runs that gave up, each named with its document, its sender and the reason in words.                                                                                    |
| 1:09 | Not shown here, and where each is proven: a provider's failover (docs/isolation.md, the game day), a second channel (docs/channels.md), and a change shipped through the pipeline (this release, docs/architecture.md). |

## Against the curriculum's list

| Item                                   | Where it is shown or proven                                                                                                                                                                 |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A user on 2 channels                   | The web chat, scenes 1 and 2; the second channel is not recorded: `pnpm channels` runs one conversation across the web and WhatsApp, and Twilio's signed webhooks are in `docs/channels.md` |
| A document handled                     | Scene 4, the scanned invoice through the inbox                                                                                                                                              |
| A spreadsheet handled                  | Scene 5, the workbook's question answered in SQL                                                                                                                                            |
| An integration acting on a real system | Not recorded: the ticket tools' live test files an issue in a repository kept for tests, comments on it and closes it (`pnpm test:live`, `docs/integrations.md`)                            |
| A provider failover                    | Not recorded: the game day in `docs/isolation.md`, the small model down and Opus answering                                                                                                  |
| A security control holding             | Scene 2, the prompt injection; scene 3, the sign-in by key                                                                                                                                  |
| A change shipped through the pipeline  | Not recorded: the release in `docs/architecture.md`, The release, from a clean cluster through its gates                                                                                    |
