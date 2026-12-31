# WorkBot backlog

The copy of the Linear backlog that Claude Code reads by path. The team key is
`WB`. WB-1 to WB-4 record Day 1's work as done, and WB-5 to WB-117 are the
features of Days 3 to 28. Sizes: **S** is under an hour, **M** is 2 to 4
hours. "Screen" marks a ticket whose Figma frame belongs on the Linear issue.

Put the ticket id in the commit subject, such as `(WB-6)`, never in code.

| Id     | Title                                               | Size | Screen | Day | Status  |
| ------ | --------------------------------------------------- | ---- | ------ | --- | ------- |
| WB-1   | Scaffold the app, checks and CI                     | M    |        | 1   | Done    |
| WB-2   | Config module and health endpoint                   | S    |        | 1   | Done    |
| WB-3   | Settings page                                       | S    | Yes    | 1   | Done    |
| WB-4   | Landing page, header and footer                     | S    | Yes    | 1   | Done    |
| WB-5   | Request data model                                  | S    |        | 3   | Done    |
| WB-6   | Intake form                                         | M    | Yes    | 3   | Done    |
| WB-7   | Requests list                                       | S    | Yes    | 3   | Done    |
| WB-8   | Requests API                                        | S    |        | 3   | Done    |
| WB-9   | Admin layout with side navigation                   | S    | Yes    | 3   | Done    |
| WB-10  | Admin overview                                      | S    | Yes    | 3   | Done    |
| WB-11  | Move settings into the admin console                | S    |        | 3   | Done    |
| WB-12  | Request detail page                                 | S    | Yes    | 4   | Done    |
| WB-13  | Change a request's status                           | S    | Yes    | 4   | Done    |
| WB-14  | Filter the list by team and status                  | S    | Yes    | 4   | Done    |
| WB-15  | Company policies                                    | M    | Yes    | 4   | Done    |
| WB-16  | Public site as a second app                         | M    | Yes    | 4   | Done    |
| WB-17  | Folder-level agent instructions                     | S    |        | 4   | Done    |
| WB-18  | Store requests in Postgres                          | M    |        | 5   | Done    |
| WB-19  | Health check reports the database                   | S    |        | 5   | Done    |
| WB-20  | Database MCP server                                 | M    |        | 5   | Done    |
| WB-21  | Visitor cookie                                      | S    |        | 5   | Done    |
| WB-22  | Intake funnel analytics                             | M    |        | 5   | Done    |
| WB-23  | PostHog MCP server                                  | M    |        | 5   | Done    |
| WB-24  | Close the funnel's analytics gaps                   | S    |        | 5   | Done    |
| WB-25  | Two model providers, one interface                  | M    |        | 6   | Done    |
| WB-26  | WorkBot's system prompt                             | S    |        | 6   | Done    |
| WB-27  | Terminal chat                                       | M    |        | 6   | Done    |
| WB-28  | Live tests on the real API                          | S    |        | 6   | Done    |
| WB-29  | Four tools in one registry                          | M    |        | 7   | Done    |
| WB-30  | The tool loop on both providers                     | M    |        | 7   | Done    |
| WB-31  | A research chain with citations                     | M    |        | 7   | Done    |
| WB-32  | Stream chat from a route                            | M    |        | 8   | Done    |
| WB-33  | The chat window                                     | M    | Yes    | 8   | Done    |
| WB-34  | Conversations in the browser                        | S    | Yes    | 8   | Done    |
| WB-35  | The console assistant                               | S    | Yes    | 8   | Done    |
| WB-36  | Deploy the chat                                     | S    |        | 8   | Done    |
| WB-37  | A catalog of generated components                   | M    |        | 9   | Done    |
| WB-38  | Stream a page from a route                          | M    |        | 9   | Done    |
| WB-39  | Render the page as it streams                       | M    | Yes    | 9   | Done    |
| WB-40  | Edit pages and file requests                        | S    | Yes    | 9   | Done    |
| WB-41  | Know who is asking                                  | S    |        | 10  | Done    |
| WB-42  | Extract and store memories                          | M    |        | 10  | Done    |
| WB-43  | View and forget memories                            | S    | Yes    | 10  | Done    |
| WB-44  | Fit long conversations to a budget                  | M    |        | 10  | Done    |
| WB-45  | The agent loop                                      | M    |        | 11  | Done    |
| WB-46  | Limits on steps, cost and time                      | S    |        | 11  | Done    |
| WB-47  | The investigation agent                             | M    |        | 11  | Done    |
| WB-48  | Investigate from the terminal                       | S    |        | 11  | Done    |
| WB-49  | Share the knowledge tools                           | S    |        | 12  | Done    |
| WB-50  | The intake workflow                                 | M    |        | 12  | Done    |
| WB-51  | Reply agents, hooks and guardrails                  | M    |        | 12  | Done    |
| WB-52  | Run and test the reply pipeline                     | M    |        | 12  | Done    |
| WB-53  | Write the knowledge base                            | M    |        | 13  | Done    |
| WB-54  | Index and search the corpus                         | M    |        | 13  | Done    |
| WB-55  | Knowledge tools scoped by section                   | M    |        | 13  | Done    |
| WB-56  | Compare top-5 retrieval with the agent              | S    |        | 13  | Done    |
| WB-57  | Extract records with a schema                       | M    |        | 14  | Done    |
| WB-58  | Scrape real pages                                   | S    |        | 14  | Done    |
| WB-59  | A browser kept in bounds                            | M    |        | 14  | Done    |
| WB-60  | The screenshot loop                                 | M    |        | 14  | Done    |
| WB-61  | Specialists as tools                                | M    |        | 15  | Done    |
| WB-62  | The web specialist's fallback                       | M    |        | 15  | Done    |
| WB-63  | Logging and cost per agent                          | M    |        | 15  | Done    |
| WB-64  | File the report on the ticket                       | M    | Yes    | 15  | Done    |
| WB-65  | The call as a state machine                         | S    |        | 16  | Done    |
| WB-66  | The voice line                                      | M    | Yes    | 16  | Done    |
| WB-67  | A recording, frame by frame                         | M    |        | 16  | Done    |
| WB-68  | Recordings on the request                           | M    | Yes    | 16  | Done    |
| WB-69  | One schema, both providers                          | S    |        | 17  | Done    |
| WB-70  | Validate, retry and score                           | M    |        | 17  | Done    |
| WB-71  | Measure on 18 documents                             | M    |        | 17  | Done    |
| WB-72  | Documents file their own requests                   | M    | Yes    | 17  | Done    |
| WB-73  | The workflow engine                                 | S    |        | 18  | Done    |
| WB-74  | The approval workflow                               | M    |        | 18  | Done    |
| WB-75  | The document inbox                                  | M    | Yes    | 18  | Done    |
| WB-76  | Reminders on a schedule                             | S    |        | 18  | Done    |
| WB-77  | Trace every model call                              | M    | Yes    | 19  | Done    |
| WB-78  | Versioned prompts and an A/B split                  | M    | Yes    | 19  | Done    |
| WB-79  | Golden cases and a judge                            | M    |        | 19  | Done    |
| WB-80  | Alerts, a rate limit and the deploy                 | M    |        | 19  | Done    |
| WB-81  | The architecture document                           | M    |        | 20  | Done    |
| WB-82  | A design for a startup brief                        | M    |        | 20  | Done    |
| WB-83  | The feature proposal and the pitch                  | S    |        | 20  | Done    |
| WB-84  | One agent policy and the company brain              | M    |        | 21  | Done    |
| WB-85  | Issue and pull request templates                    | S    |        | 21  | Done    |
| WB-86  | A test for the 3 CLIs' configurations               | S    |        | 21  | Done    |
| WB-87  | The agentic development guide                       | S    |        | 21  | Done    |
| WB-88  | Fifty tasks for the fleet                           | M    |        | 22  | Done    |
| WB-89  | Dispatch to worktrees and the cloud                 | M    |        | 22  | Done    |
| WB-90  | Review and merge in batches                         | M    |        | 22  | Done    |
| WB-91  | The fleet's numbers and retrospective               | S    |        | 22  | Done    |
| WB-92  | Research tools for 3 frameworks                     | S    |        | 23  | Done    |
| WB-93  | The research agent on LangGraph.js                  | M    |        | 23  | Done    |
| WB-94  | The agent on the Claude and OpenAI SDKs             | M    |        | 23  | Done    |
| WB-95  | Measure the frameworks, and choose                  | S    |        | 23  | Done    |
| WB-96  | One routing table per task                          | M    |        | 24  | Done    |
| WB-97  | Fallbacks and a rehearsed outage                    | M    |        | 24  | Done    |
| WB-98  | Evals for every route                               | M    |        | 24  | Done    |
| WB-99  | Choose the routing from the evals                   | S    |        | 24  | Done    |
| WB-100 | One case shape for every task                       | M    |        | 25  | Done    |
| WB-101 | Thirty cases per task                               | M    |        | 25  | Done    |
| WB-102 | How far to trust the judge                          | M    |        | 25  | Done    |
| WB-103 | The gate and the scoreboard                         | M    |        | 25  | Done    |
| WB-104 | The fleet's eval tasks, and the gate's proof        | M    |        | 25  | Done    |
| WB-105 | Draw and score WorkBot                              | S    |        | 26  | Done    |
| WB-106 | The customer in configuration                       | M    |        | 26  | Done    |
| WB-107 | One agent against several, measured                 | M    |        | 26  | Done    |
| WB-108 | The decision record and the principles              | S    |        | 26  | Done    |
| WB-109 | A route per system, and an MCP client               | S    |        | 27  | Done    |
| WB-110 | Tickets synced into Postgres                        | M    |        | 27  | Done    |
| WB-111 | Ticket tools, once per key                          | M    |        | 27  | Done    |
| WB-112 | The 3 routes compared, and the decision             | S    |        | 27  | Done    |
| WB-113 | One shape for tickets and contacts                  | M    |        | 28  | Done    |
| WB-114 | A fresh copy, by 3 paths                            | M    |        | 28  | Done    |
| WB-115 | Rules before the model                              | M    |        | 28  | Done    |
| WB-116 | A cache that states its age                         | S    |        | 28  | Done    |
| WB-117 | The data layer written up                           | S    |        | 28  | Skipped |
| WB-118 | Configuration in levels, and a second tenant        | M    |        | 29  | Done    |
| WB-119 | A language for the rules                            | M    |        | 29  | Done    |
| WB-120 | Rules the model proposes                            | S    |        | 29  | Done    |
| WB-121 | Entities from descriptions                          | M    |        | 29  | Done    |
| WB-122 | The check as a task graph, and the write-up         | S    |        | 29  | Done    |
| WB-123 | Each customer's rows apart in Postgres              | M    |        | 30  | Done    |
| WB-124 | Sign-in, roles and keys                             | M    |        | 30  | Done    |
| WB-125 | Roles checked inside every tool                     | S    |        | 30  | Done    |
| WB-126 | Sealed tokens, redacted traces, retention           | M    |        | 30  | Done    |
| WB-127 | 20 injection attempts as an eval, and the note      | S    |        | 30  | Done    |
| WB-128 | A file's format from its bytes                      | S    |        | 31  | Done    |
| WB-129 | Two paths for a PDF                                 | S    |        | 31  | Done    |
| WB-130 | Word contracts and their tracked changes            | M    |        | 31  | Done    |
| WB-131 | A spreadsheet in a database                         | M    |        | 31  | Done    |
| WB-132 | Questions in SQL, in a sandbox                      | M    |        | 31  | Done    |
| WB-133 | Each path measured, and the decision                | S    |        | 31  | Done    |
| WB-134 | One turn for every channel                          | M    |        | 32  | Done    |
| WB-135 | One person across channels                          | S    |        | 32  | Done    |
| WB-136 | SMS and WhatsApp through Twilio                     | M    |        | 32  | Done    |
| WB-137 | Slack through the Chat SDK                          | M    |        | 32  | Done    |
| WB-138 | Channel replies and hand-offs                       | S    |        | 32  | Done    |
| WB-139 | The rehearsal and going live                        | S    |        | 32  | Done    |
| WB-140 | Every operation by its kind                         | S    |        | 33  | Done    |
| WB-141 | A fair queue with dead letters                      | M    |        | 33  | Done    |
| WB-142 | The queue under load                                | S    |        | 33  | Done    |
| WB-143 | Domain events on Postgres                           | M    |        | 33  | Done    |
| WB-144 | Chat replies that survive a reload                  | S    |        | 33  | Done    |
| WB-145 | Live calls over WebSockets                          | M    |        | 33  | Done    |
| WB-146 | The services mapped on every cloud                  | S    |        | 34  | Done    |
| WB-147 | 2 container images                                  | S    |        | 34  | Done    |
| WB-148 | A stack shaped like a major cloud                   | M    |        | 34  | Done    |
| WB-149 | Long connections in a cloud                         | S    |        | 34  | Done    |
| WB-150 | Costs and a recommendation per customer             | S    |        | 34  | Done    |
| WB-151 | The deployments as steps                            | M    |        | 34  | Done    |
| WB-152 | Google Cloud as Terraform                           | M    |        | 35  | Done    |
| WB-153 | A cluster's platform and the chart                  | M    |        | 35  | Done    |
| WB-154 | Releases that roll back                             | S    |        | 35  | Done    |
| WB-155 | Scaling on the queue                                | S    |        | 35  | Done    |
| WB-156 | A hardened VM                                       | S    |        | 35  | Done    |
| WB-157 | The pipeline for infrastructure and releases        | S    |        | 35  | Done    |
| WB-158 | One way out, through an egress proxy                | M    |        | 36  | Done    |
| WB-159 | A key per environment, and its audit                | S    |        | 36  | Done    |
| WB-160 | A stack for one customer                            | M    |        | 36  | Done    |
| WB-161 | Capacity for 10 times the load                      | M    |        | 36  | Done    |
| WB-162 | Runbooks and a game day                             | S    |        | 36  | Done    |
| WB-163 | The security questionnaire                          | S    |        | 36  | Done    |
| WB-164 | The release checklist, an uptime check and a budget | S    |        | 37  | Done    |
| WB-165 | A page for security reviewers                       | S    |        | 37  | Done    |
| WB-166 | The research plan and 5 sessions                    | M    |        | 37  | Done    |
| WB-167 | The top 3 findings, shipped                         | M    |        | 37  | Done    |
| WB-168 | A spend cap that keeps the assistant up             | M    |        | 37  | Open    |
| WB-169 | Inngest's runs kept across a restart                | S    |        | 37  | Open    |
| WB-170 | An alert when a run gives up                        | S    |        | 37  | Open    |
| WB-171 | Pages that read only what they show                 | S    |        | 37  | Open    |
| WB-172 | Sign-out, an idle timeout and chats per person      | M    |        | 37  | Open    |
| WB-173 | Harbor's tasks under a BAA, and its own allowlist   | M    |        | 37  | Open    |
| WB-174 | Harbor's own eval sets                              | M    |        | 37  | Open    |
| WB-175 | The pipeline for staging and a tenant's project     | S    |        | 37  | Open    |
| WB-176 | Dead letters' redaction and retention               | S    |        | 37  | Open    |
| WB-177 | A security incident and breach runbook              | S    |        | 37  | Open    |
| WB-178 | The site built for answer engines                   | M    |        | 38  | Done    |
| WB-179 | Citations, measured weekly                          | S    |        | 38  | Done    |
| WB-180 | A target list from criteria in code                 | M    |        | 38  | Done    |
| WB-181 | Outreach within the rules                           | M    |        | 38  | Done    |
| WB-182 | The growth report                                   | S    |        | 38  | Done    |
| WB-183 | A research dossier on the market                    | M    |        | 39  | Done    |
| WB-184 | An analytics stack sized to the data                | S    |        | 39  | Done    |
| WB-185 | Metrics as SQL with data tests                      | S    |        | 39  | Done    |
| WB-186 | An analyst that shows its SQL                       | M    |        | 39  | Done    |
| WB-187 | The release into the isolated tenant, gated         | S    |        | 40  | Done    |
| WB-188 | The architecture document at the release            | S    |        | 40  | Done    |
| WB-189 | A recorded demonstration, captioned                 | S    |        | 40  | Done    |

## Acceptance criteria

### WB-1 Scaffold the app, checks and CI

- `apps/web` is a Next.js 16 app with TypeScript, Tailwind and shadcn/ui.
- `pnpm check` runs lint, format check, typecheck, tests and build.
- CI runs `pnpm check` on pushes to `main` and on pull requests.

### WB-2 Config module and health endpoint

- `src/lib/config.ts` is the only module that reads `process.env`.
- `GET /api/health` returns `{ status: "ok", commit }`, with the 7-character
  commit on Vercel and `local` elsewhere.

### WB-3 Settings page

- `/settings` shows the environment as a badge and the commit, from config.

### WB-4 Landing page, header and footer

- `/` names WorkBot, says what it is for and links to the settings page and
  the health check.
- Every page has the header and the footer.

### WB-5 Request data model

- A request has a title (1 to 120 characters after trimming), details (up to
  2000 characters, may be empty), a team (operations, finance, support,
  people or IT) and a priority (low, normal, high or urgent).
- `createRequest` trims the title and details, defaults the priority to
  normal, and gives each request an id, the status `open` and a creation
  time.
- `createRequest` rejects an empty title, an unknown team or an unknown
  priority with field errors, and stores nothing.
- `listRequests` returns every request, newest first, from one list shared
  across routes in the server process.

### WB-6 Intake form

- `/requests/new` has a title input, a details textarea, and native selects
  for team and priority, filled from the schema's lists.
- Submitting a valid form creates the request and redirects to `/requests`.
- Submitting an invalid form keeps the typed values and shows each error under
  its field.
- The form works without JavaScript.

### WB-7 Requests list

- `/requests` shows every request in a table, newest first, with title, team,
  priority and status, and priority and status as badges.
- With no requests, it shows an empty state that links to the form.
- The page has a button to `/requests/new`, and the header links to
  `/requests`.

### WB-8 Requests API

- `GET /api/requests` returns `{ requests }`, newest first.
- `POST /api/requests` validates the JSON body with the request schema and
  answers 201 with the created request.
- Invalid input or a body that isn't JSON answers 400 with the field errors.
- Tests parse every response through the response schema in `types.ts`.

### WB-9 Admin layout with side navigation

- Every page under `/admin` shares a layout with side navigation to Overview
  and Settings, and the current page is marked in the navigation.
- On a narrow screen the navigation sits above the content, and nothing
  scrolls sideways.

### WB-10 Admin overview

- `/admin` shows one card per status with the number of requests in it.
- It lists the 5 latest requests, each with its team, priority and status.
- A request filed on the form changes the counts and the list on the next
  page load.

### WB-11 Move settings into the admin console

- The settings page moves to `/admin/settings`, inside the admin layout.
- `/settings` redirects to `/admin/settings`. The header links to the admin
  console, and the footer and the landing page link to the new address.

### WB-12 Request detail page

- `/requests/<id>` shows the request in full, with badges for team, priority
  and status.
- An unknown id answers with the 404 page.
- Each title on `/requests` links to its detail page.

### WB-13 Change a request's status

- The detail page has one button for each status the request is not in.
- A button runs a Server Action that updates the status and refreshes the
  page.
- An unknown id or status is rejected without changing anything.

### WB-14 Filter the list by team and status

- `/requests?team=&status=` filters the list, so each filtered view has its
  own address.
- Filters show as rows of links, with the active one marked.
- A schema parses the query and ignores unknown values instead of failing.

### WB-15 Company policies

- 8 company policies, such as expenses and travel, are Markdown files with
  front matter in `content/policies/`.
- One module reads and validates them, and an invalid file fails the tests.
- `/policies` lists them, and `/policies/<slug>` renders one.

### WB-16 Public site as a second app

- `apps/site/` is a second Next.js app named `workbot-site`, on port 3001,
  in the pnpm workspace.
- Its landing page says what WorkBot is in one sentence and lists 3
  capabilities.
- The root `pnpm check` also runs the site's checks.

### WB-17 Folder-level agent instructions

- `src/app/api/CLAUDE.md` describes a route folder (`route.ts`, `types.ts`,
  `route.test.ts`), the status codes, and that handlers call `src/lib`.
- `content/policies/CLAUDE.md` lists the front matter fields and how to write
  a policy.
- The root `AGENTS.md` says these files exist.

### WB-18 Store requests in Postgres

- `src/lib/db.ts` runs parameterized queries with postgres.js when
  `DATABASE_URL` is set, and with PGlite otherwise (in memory for tests).
- The schema is a list of idempotent statements that run at startup.
- Every request function reads and writes SQL and parses each row through
  the request schema.
- A request filed in the app is still there after a restart.

### WB-19 Health check reports the database

- `/api/health` runs `select 1` and answers 503 when the database is
  unreachable.
- The app has an error boundary (`error.tsx`).

### WB-20 Database MCP server

- An MCP server over the database has the tools `query` (read-only, up to 100
  rows), `schema` and `describe-table`, and the resource `db://tables`.
- Its entry point connects read-only to `DATABASE_URL` and serves on stdio.
- `.mcp.json` registers it, and Claude Code can answer questions about the
  data through it.

### WB-21 Visitor cookie

- `src/proxy.ts` gives every visitor a cookie with a random UUID.
- Its matcher skips `/api`, `/_next` and the favicon.

### WB-22 Intake funnel analytics

- `track(event, properties)` posts to PostHog after the response, and does
  nothing without a `POSTHOG_KEY`.
- The funnel sends an event for viewing the form, submitting a request,
  viewing a request and changing its status.

### WB-23 PostHog MCP server

- An MCP server over PostHog has the tools `get-events`,
  `get-event-definitions` and `check-event-fired`, and strips PostHog's own
  `$` properties.
- A test against a fake fetch checks the URLs it builds and the shape it
  returns.
- `.mcp.json` registers it.

### WB-24 Close the funnel's analytics gaps

- After walking the funnel, Claude Code lists through the PostHog MCP server
  which events fired, which step had none and which property was missing.
- The missing events and properties are added, and a second walk shows every
  step's event.

### WB-25 Two model providers, one interface

- `src/lib/providers.ts` has a `Provider` type (a name, models with their
  published prices, and `stream(completion, onText)`, which resolves with the
  tokens used) and one factory per SDK, `anthropic()` and `openai()`.
- Each SDK retries rate limits and server errors 3 times, and is created on
  its first call, so a missing key fails at the request.
- Tests give each SDK a fake fetch that streams the SDK's own events: the text
  arrives in order, the usage comes from the final event, and the request
  carries the right fields.
- A call to Claude Haiku 5.5 through `anthropic().stream` prints a reply.

### WB-26 WorkBot's system prompt

- `src/lib/system-prompt.ts` holds the prompt in 4 parts, under 200 words: who
  WorkBot is and whom it serves, its source policy, its safety rules and its
  style.
- Asked for a support agent's refund limit or a colleague's salary, WorkBot
  declines and names a team to ask, never a figure or a personal detail.

### WB-27 Terminal chat

- `src/lib/session.ts` keeps the conversation and each turn's usage. A failed
  turn leaves nothing in the history, `use()` switches models mid-conversation,
  and `cost()` prices each turn by the model that answered it.
- `pnpm chat` takes `--provider`, `--model`, `--effort`, `--temperature` and
  `--max-tokens`, streams each reply, and has `/model`, `/system`, `/cost`,
  `/help` and `/exit`.
- `/model openai gpt-5.4-mini` continues the same conversation on the other
  provider, and `/cost` names any model without a published price.

### WB-28 Live tests on the real API

- `pnpm test:live` runs `src/**/*.live.test.ts` against the real API, with the
  keys in `apps/web/.env.local`. `pnpm test` never touches the network.
- The provider test asks Claude Haiku 5.5 the color of a clear daytime sky, in
  one word. It passes when the reply contains "blue" and both token counts are
  above zero, and costs under $0.01.

### WB-29 Four tools in one registry

- `src/lib/tools.ts` has a `Tool` type (a name, a description that says when
  to call it, an input schema and `run`) and registers `calculator`,
  `read_url` and `save_note`, plus `web_search` when `BRAVE_SEARCH_KEY` is
  set.
- `calculator` is a recursive-descent parser for `+ - * / % ^` and
  parentheses that refuses what it can't read and any non-finite result.
- `read_url` refuses private, shared and link-local addresses, localhost,
  `.internal` names and every scheme but http and https, checks every
  redirect hop, and reads at most 512 KB of a body and 8,000 characters of
  text.
- `save_note` keeps notes in a `notes` table, added at the end of the schema
  list.
- `pnpm test` covers the calculator's precedence and errors, the page
  reader's refusals and byte cap, and the shape of the search request.

### WB-30 The tool loop on both providers

- A completion carries tools, and each provider's stream runs a loop of up to
  8 rounds: the model asks for tools, WorkBot runs them and sends the results
  back, until the model replies with text.
- One run function finds the tool, parses the input with its schema and runs
  it. An unknown tool, invalid input or a failure goes back to the model as an
  error result, never as an exception.
- A reply cut off inside a tool call runs nothing.
- The terminal shows each call as it happens, dimmed, with its input.
- `pnpm test:live` shows the small model answering "What is 1234 * 5678?"
  through the calculator, and WorkBot runs `save_note` when asked to remember
  something.

### WB-31 A research chain with citations

- `src/lib/research.ts` chains 4 calls: the small model plans up to 3
  policies and 3 web searches, WorkBot reads them, the large model extracts
  the facts from each source, and the large model writes the answer with a
  numbered citation after every fact and a source list.
- The plan is validated with Zod and retried once with the error.
- `/research <question>` in the terminal shows each step, streams the answer
  and the tokens it used, and `/cost` counts the chain's calls.
- `/research How much can a support agent refund without approval?` answers
  with the limit in the refunds policy and cites it.

### WB-32 Stream chat from a route

- `src/lib/chat.ts` has `chatModel()`, which returns the default model of the
  provider in `CHAT_PROVIDER` (Anthropic when unset) from the Day 6 list, or
  the id in `CHAT_MODEL`, through that provider's AI SDK adapter, and
  `chatTools`, the Day 7 registry in the AI SDK's tool shape.
- `POST /api/chat` validates the body's `id` and `messages` with Zod and the
  messages with `safeValidateUIMessages`, then streams a UI message stream
  with the system prompt, the tools and up to 8 steps.
- A body without an id, or a message without parts, gets a 400 that names the
  failure. A provider without its key gets a 503.
- `pnpm test` checks the stream's shape on a mock model, and `pnpm test:live`
  finds the calculator call in the stream of the real small model.

### WB-33 The chat window

- `/chat` streams each reply as the model writes it, renders its text as
  Markdown, with highlighted code blocks that copy their code, and shows each
  tool call as a collapsible panel that follows its state: the input while
  it runs, then the output or the error.
- A pulsing dot shows while the request is pending and a Stop button while
  the reply streams. The list follows the stream while the reader is at the
  bottom and stops when they scroll up.
- The message box grows with its text. Enter sends and Shift+Enter adds a
  line.

### WB-34 Conversations in the browser

- `src/lib/conversations.ts` keeps the conversations in `localStorage`, each
  titled by its first question, the latest first.
- `/chat` lists them in a sidebar, or a select on a phone, with New chat.
  After a reload the conversation is still there.
- The build prerenders `/chat` with no conversation id in its HTML.

### WB-35 The console assistant

- `/admin/assistant` holds the same chat in a fixed-height panel, with its
  own conversation, linked from the console's navigation.
- The header and the landing page link to `/chat`.

### WB-36 Deploy the chat

- The chat route sets `maxDuration = 300`, so a tool loop on the large model
  isn't cut off. With Fluid compute, 300 seconds is the default and the Hobby
  plan's ceiling, so the brief's 60 would lower the limit.
- `ANTHROPIC_API_KEY` and `DATABASE_URL` are set on Vercel for production and
  preview, and `/chat` streams a reply with a tool call on both.

### WB-37 A catalog of generated components

- `src/lib/catalog.ts` defines 22 components with json-render's
  `defineCatalog`. The layout components are Page, Stack, Grid and Card; Heading
  and Text hold text; Metric and Progress show numbers; and Badge and Alert
  show labels. The data components are Table, BarChart, LineChart, PieChart,
  Timeline and Tabs, and a form is made of Form, Input, Textarea, Select,
  Checkbox and Button, with one action, `submit_request`.
- Each description says when to use the component. Props are narrow and
  nullable rather than optional: tones are enums, and a grid takes 2 to 4
  columns.
- A test checks that the catalog has at least 15 components, and that
  `catalog.prompt()` names the main ones and the `submit_request` action.

### WB-38 Stream a page from a route

- `requestSummary()` in `src/lib/requests.ts` runs one grouped query and
  returns `{ total, byStatus, byTeam, byPriority, latest }`, where `latest`
  holds the 10 latest requests.
- `POST /api/generate` validates `{ prompt, currentSpec? }` and streams the
  model's JSON patches back as text. Its instructions hold the catalog's
  prompt, the summary, which the model must use as it is, and the page on
  screen when the request is an edit.
- A unit test on a mock model checks the stream and the instructions. A live
  test on the small model creates a request, asks for a dashboard, and finds
  the root, a chart or table, and that request's title in the stream.
- `curl -N` against `/api/generate` prints JSON patches, and the first one sets
  `/root`.

### WB-39 Render the page as it streams

- A registry draws each catalog component from the shadcn primitives, with
  charts in SVG and CSS, and `defineRegistry` ties it to the catalog's types.
- `GeneratedUI` owns its state store and copies the spec's state into it
  whenever the spec changes, so state that arrives after an element still
  shows.
- `/dashboards` holds the generator: a description box, 3 example prompts (an
  operations dashboard, an intake form and a timeline) and the page they
  build, drawn while it streams. A reply with no root says "No page came
  back".

### WB-40 Edit pages and file requests

- A follow-up description is sent with the page on screen, and the model edits
  that page instead of starting over.
- The form example's fields are bound to state, and its button runs
  `submit_request`, which parses the values with the request schema, posts
  them to `/api/requests`, and writes the outcome to state for the page to
  show.
- The request it files appears on `/requests`.

### WB-41 Know who is asking

- `visitorId()` in `src/lib/visitor.ts` returns the visitor cookie's id, or
  undefined for a request without a valid one, such as a curl to the API.
- `src/lib/analytics.tsx` reads the id through `visitorId()`.
- A request to `/api/chat` without the cookie still gets an answer.

### WB-42 Extract and store memories

- A `memories` table holds each visitor's facts (`visitor`, `kind`, `text`,
  `created_at`), unique by visitor and text. `src/lib/memory.ts` lists,
  remembers, forgets and writes the note for the system prompt.
- After each reply, `after()` has the small model extract up to 3 lasting
  facts about the person, with `Output.object`, given the ones already known,
  and stores them. A caller with no visitor id gets no memory.
- The next conversation's instructions carry what was learned: someone who
  asked for short answers gets short answers there.
- Unit tests cover the table, the note, extraction on a mock model and the
  route's round trip; live tests extract a fact and store one after a real
  reply.

### WB-43 View and forget memories

- `/settings` lists the visitor's memories grouped by kind, with Forget on each
  and Forget all.
- The buttons call Server Functions that read the visitor, parse the id as a
  UUID and scope every write by visitor, so no request can forget someone
  else's memory.

### WB-44 Fit long conversations to a budget

- `src/lib/context.ts` sizes every message, tool inputs and results included,
  and fits a history to a budget (24,000 tokens by default): the first message
  and as many recent ones as fit, cut between turns.
- The small model summarizes what was cut, in under 150 words, and the route
  adds "Earlier in this conversation" to the instructions.
- A conversation pushed past the budget still gets an answer that refers to
  something said at its start.

### WB-45 The agent loop

- `runAgent({ model, system, task, tools, done, limits, on })` in
  `src/lib/agent.ts` asks the model, runs the tools it calls and hands back
  one tool message with the results, until the model answers in text or the
  `done` tool runs, in at most 15 model calls by default.
- It emits `thought` with the model's words between tool calls and `tool`
  with each call, its input and result, and reports why the run ended.
- A tool that throws, a tool the loop wasn't given and input the schema
  rejects all reach the model as error results, and the loop goes on. Tests
  on a scripted model show the tool message holds the call's result.

### WB-46 Limits on steps, cost and time

- `priceOfModel(id)` looks up a model's price in the provider lists, and the
  loop stops once the run's cost reaches the dollar limit ($0.50 by default).
- A deadline set at the start (120 seconds by default) is checked before each
  call, aborts a model call through its signal and is raced against each tool.
- Tests cover the 4 endings: answered, steps, dollars and time, with time
  reached once in a model call and once in a tool.

### WB-47 The investigation agent

- `searchPolicies(question)` in `src/lib/policies.ts` ranks the policies by the
  question's words: each matching line once, each word in the title 3 times.
- `investigate()` in `src/lib/investigate.ts` runs the loop with
  `search_knowledge_base`, `read_policy`, `save_finding` and `write_report`,
  plus `web_search` and `read_url` when a Brave key is set. Its prompt puts the
  knowledge base first, asks for a sentence before each call and forbids
  guesses.
- A run cut off before the report returns "The investigation stopped (reason)
  before a report was written" with the findings saved so far. Tests cover
  the full path and a cut-off run.

### WB-48 Investigate from the terminal

- `/investigate <question>` in `pnpm chat` shows each thought and tool call as
  it happens, inputs cut to 160 characters, and counts the run in `/cost`.
- A live test on the small model asks whether a support agent can approve a
  $250 refund alone, within 10 steps, $0.10 and 150 seconds, and expects a
  report that cites the refunds policy's limit.

### WB-49 Share the knowledge tools

- `src/lib/knowledge-tools.ts` holds `searchKnowledgeBase` and `readPolicy`,
  and the investigation agent imports them instead of defining them.
- A tool's input is a Zod object schema, whose `.shape` the Agent SDK takes.
- `pnpm test` passes unchanged.

### WB-50 The intake workflow

- `src/lib/intake.ts` is a plain function of 2 fixed steps: `triage(message,
model)` has the small model fill a Triage (title, body, team, priority)
  whose field descriptions hold the routing rules, and `intake()` parses it
  through the request schema and creates the request.
- `POST /api/intake` takes `{ message }`, 10 to 10,000 characters, answers 201
  with the request, and records `request_submitted` with `channel: "api"`.
- A message written like an email becomes a request on `/requests`, its title
  under 120 characters and naming the issue, with a team and a priority.

### WB-51 Reply agents, hooks and guardrails

- `src/lib/explainer.ts` serves the knowledge tools to the Claude Agent SDK
  over an in-process MCP server, and defines 3 subagents: a researcher on
  Haiku with the tools, and a writer and a safety editor on Sonnet with none.
- The orchestrator's prompt runs researcher → writer → editor, back to the
  writer on REVISE at most twice, and ends APPROVED or NOT APPROVED.
- Hooks: `foreground` runs each subagent in the foreground, `guardrail`
  blocks an unsourced fact or a REVISE without numbered edits, and `record`
  traces every tool call and handoff. Tests call the hooks directly.

### WB-52 Run and test the reply pipeline

- `explain(question, on, run, model?)` returns `{ approved, reply, trace,
cost, turns }`, and `pnpm explain "<question>"` prints the trace as it
  happens, then the reply.
- Tests with a scripted run cover an approved reply, one not approved and an
  error; a live test runs the pipeline on Haiku and checks the handoff order
  and the policy's figure in the reply.

### WB-53 Write the knowledge base

- `content/knowledge/<section>/<slug>.md` holds 52 documents in 5 sections:
  policies (the 8 from Day 4, moved), manuals, it, faq and people, each with
  front matter (title, owner, updated, summary) and `##` headings.
- `content/knowledge/CLAUDE.md` names the sections and the front matter, and
  says each heading must stand on its own.
- `src/lib/policies.ts` reads the policies section, and the policy pages
  still list and render the 8 policies.

### WB-54 Index and search the corpus

- `src/lib/knowledge.ts` lists and reads documents, chunks them by `##`
  section, and indexes the chunks in a `chunks` table with a tsvector, and a
  `vector(1024)` embedding when an embedder is given (Voyage AI's voyage-3.5,
  only with `VOYAGE_API_KEY`).
- `find(query, embedder, sections?)` ranks by cosine distance with embeddings,
  or by words matched without them, and says which; `grep(pattern, path?)`
  searches the raw text. The index builds on first use, and `pnpm
knowledge:index` rebuilds it.
- Tests cover chunking, both search modes, the section filter, and a find
  with an embedder over an index built without embeddings.

### WB-55 Knowledge tools scoped by section

- `knowledgeTools(sections?)` returns `find`, `ls`, `cat` and `grep`, which see
  nothing outside their sections; a path outside them is "not found".
- `employeeTools` (terminal and agents) holds them over every section, with
  the calculator, page reading, notes and web search; `customerTools` (web
  chat) holds them over faq and policies, with the calculator and page
  reading only.
- The investigation agent and the explainer's researcher use them, find
  then cat.

### WB-56 Compare top-5 retrieval with the agent

- `pnpm compare:retrieval` answers 10 questions over the corpus twice, from
  the 5 best chunks in one call and with the investigation agent, both on
  the small model, and prints both answers with their tokens.
- The PR lists which answers are correct, by the figure or rule they state and
  the section they cite.

### WB-57 Extract records with a schema

- `fetchPage(url)` in `src/lib/web.ts` keeps `readPage`'s guards (private
  addresses refused, each redirect checked, the bytes capped) and returns the
  HTML and the address the page was read from. `readPage` reads through it.
- `nextLink(html, base)` in `src/lib/scrape.ts` finds a link with
  `rel="next"`, or one whose text is next, more, older, › or », resolved
  against the page's address.
- `scrape(url, Item, model, { pages, limit })` sends each page's text, cut to
  12,000 characters by default, to the model with a list of `Item`, validates
  the records, and follows the next link up to `pages` pages.
- `pnpm scrape <url> [--pages n]` prints supplier records (name, hours,
  services, prices and contact), each value as the page writes it and null
  where the page doesn't say.
- Tests cover `nextLink` on each link shape, and `scrape` against a stubbed
  fetch and a scripted model that answers by page, an empty page and a 404.

### WB-58 Scrape real pages

- A live test scrapes the first 2 pages of Hacker News on the small model and
  finds more than 30 stories, so it followed the next link.
- The PR shows `pnpm scrape` on a single supplier, a listing of suppliers and
  a page drawn by JavaScript, where the fields its HTML never states come
  back null.

### WB-59 A browser kept in bounds

- `src/lib/browser-agent.ts` has a `Browser` interface of 9 methods (goto,
  screenshot, click, type, press, scroll, wait, url and close).
  `chromeBrowser(start)` implements it with Playwright on the machine's
  Chrome: headless, 1024 by 768, with service workers blocked and dialogs
  dismissed.
- Every request from the browser's context passes `bounds(start)`, which
  allows the start site and public addresses, or is blocked.
- Tests cover `bounds` from a portal address, a private address and a local
  file. A live test sends the real browser to 127.0.0.1 and sees the request
  blocked.

### WB-60 The screenshot loop

- An `Action` schema is a discriminated union: click (x, y), type, press
  (Enter, Escape or Tab), scroll, wait, goto, done (the result) and give_up
  (the reason), each with a why.
- `browse(goal, start, model, browser, { maxSteps, on })` sends the task, the
  address, the actions so far and a screenshot at each step, and runs the
  action it gets back. It ends on done or give_up, or with "Stopped after N
  steps".
- `pnpm browse --start <url> "<task>"` prints each action with its reason. On
  the legacy portal in `src/lib/fixtures/legacy-portal.html`, it reports
  INV-4411 as "Paid on 2026-09-10 by ACH, reference FS-88213".
- Tests with a fake browser and a scripted model cover a 4-step run to done,
  a give_up and the step limit. A live test drives the portal on the small
  model.

### WB-61 Specialists as tools

- `src/lib/investigate.ts` has 3 agents, each with its own system prompt: the
  analyst and 2 specialists, knowledge and web. The analyst asks the
  knowledge base first, and the web only for what the documents don't cover
  or when the question names a site. It ends with `write_report`.
- `save_finding` is one tool shared by all 3 agents, which appends a finding's
  text and source to one list.
- `specialist(agent, name, description, system, tools)` returns a tool whose
  run is `runAgent` on the small model, with the specialist's tools and
  `save_finding`. Its task is the question and "Known so far", the findings
  to date, and it returns the specialist's answer as text. A specialist has
  8 steps, $0.20 and 90 seconds; the analyst has 15 steps, $0.50 and 300
  seconds.
- `ask_knowledge_base` has find, ls, cat and grep, and `ask_web` has
  read_url, and web_search when a search key is set.
- `investigate(question, { analyst, specialist }, { on, limits })` returns
  the report, the findings, the log, the cost by agent and the total. Each
  log entry has its time and agent, and is a thought, a tool call or a
  finish.
- A test runs a scripted analyst that calls `ask_knowledge_base`, then
  `write_report`, and a scripted specialist that calls find, saves a finding
  and answers. The report cites the finding's source, and the log is in the
  order things happened.

### WB-62 The web specialist's fallback

- `browse_site({ url, task })` opens a browser, runs `browse` for at most 8
  steps and closes the browser in a `finally`. It retries once on a thrown
  error. When the run doesn't end in done, it returns the page's text
  through `readPage` instead, and says so.
- `browse` reports each model call's tokens through `on.spend`, and
  `costOf(modelId, usage)` in `src/lib/providers.ts` prices them. The
  browser's model calls go on the web agent's bill as they happen.
- 2 tests use a fake browser and a scripted model. In one, the agent gives up
  and the page's text comes back. In the other, a browser that throws midway
  is launched again, and both attempts are on the bill.

### WB-63 Logging and cost per agent

- `/investigate` in `pnpm chat` prints each log entry on one line, with the
  clock and the agent, then · for a thought, ⚙ for a tool call or ✓ for a
  finish with its steps and dollars. It ends with the cost by agent and the
  total.
- `pnpm compare:retrieval` runs the analyst for the agentic column and ends
  each row with 2 dollar figures.
- `pnpm test` runs 4 end-to-end tests of the analyst with scripted models:
  delegation with sources, the text fallback, the retry with its bill, and a
  run cut off by its limits.
- The PR shows a real run on the small model with lines from all 3 agents.

### WB-64 File the report on the ticket

- A `reports` table holds each report with its request, findings (jsonb), cost
  and time, and goes when its request goes.
- `saveReport` and `latestReport` in `src/lib/reports.ts`, with a test that
  the latest report comes back, its findings parsed.
- `investigateRequest(id)` runs the analyst on the request's title and
  details, saves the report, records `request_investigated` with the
  dollars and refreshes the page.
- The request page has a Research section: the latest report's date, findings
  count and cost, the report as Markdown, and an Investigate button that is
  disabled with "Investigating…" while it runs. A second run replaces the
  report shown.

### WB-65 The call as a state machine

- `src/lib/voice-model.ts` defines `Voice` as `{ state, turns, interim }`,
  with the states idle, listening, thinking and speaking, and the events
  start, stop, heard (its text, and whether it is final), reply and spoken.
- `next(voice, event)` is a pure reducer. A final transcript while listening
  adds a caller turn and moves to thinking, a reply adds a WorkBot turn and
  moves to speaking, and spoken returns to listening.
- One branch holds the interruption: heard while speaking moves to listening,
  with the words as the interim text. Words heard while idle or thinking are
  ignored.
- 3 tests: a full turn, the interruption, and the events the reducer ignores.

### WB-66 The voice line

- `/voice` is a call with WorkBot: a status pill, a waveform from the
  microphone, the transcript as bubbles, and a text field that feeds the same
  reducer when the browser has no speech services.
- The browser's speech recognition and speech synthesis sit behind a
  `Listener` and a `Speaker`, of 2 methods each, which a hosted provider such
  as Deepgram or Cartesia could fill instead. When the caller cuts in,
  WorkBot stops speaking.
- `voiceTurn(turns, model)` in `src/lib/voice.ts` asks the small model for
  the next line, at most 300 characters, and whether it knows enough. Then it
  files the request through Day 12's intake, and the last line names the
  team and the title. `POST /api/voice` takes the turns.
- Tests cover `voiceTurn` with a scripted model, the route and the
  component. A live test files a caller's report about a printer on the
  small model, as an open request with priority high.

### WB-67 A recording, frame by frame

- `extractFrames(file, { every, limit })` in `src/lib/video.ts` takes a frame
  every 2 seconds by default with ffmpeg, scaled to at most 1024 pixels wide,
  and `duration(file)` reads the recording's length.
- `describeFrames(frames, model, { batch })` sends 8 frames per call, each
  after its time, and returns a description per frame. `summarize` writes a
  timeline with time spans, and `askRecording` answers a question from the
  frame notes, with the time.
- `pnpm video <file> [--every n] [--ask "<question>"]` prints the frame
  count, the timeline and the answer.
- Tests extract frames from a test pattern that ffmpeg generates, and check
  the batching, the timeline and an answer against a scripted model. A live
  test reads 3 labeled scenes on the small model.

### WB-68 Recordings on the request

- A `recordings` table holds each recording's request, name, length, frame
  notes (jsonb), timeline and time, with `saveRecording`, `listRecordings`
  and `getRecording` in `src/lib/recordings.ts`.
- `attachRecording(id, formData)` reads an uploaded video into frame notes
  and a timeline, saves them, records `recording_attached` and refreshes the
  page. The video itself isn't kept. `askAboutRecording` answers a question
  from the stored notes.
- The request page has a Recordings section: each recording's length, when
  WorkBot read it, its timeline and a question box. Attach a recording shows
  "Reading the recording…" until the timeline appears. A `PendingButton`
  serves both this and Day 15's Investigate.

### WB-69 One schema, both providers

- `src/lib/document-model.ts` has 4 Zod schemas, keyed by kind: Invoice
  (vendor, number, dates, currency, lines, subtotal, tax, total and terms),
  Email (from, to, subject, intent, actions and urgency), Letter, for letters
  and filled forms (from, to, date, subject, summary, fields and requested),
  and JobPosting (title, company, location, salary range, requirements,
  responsibilities and workplace).
- Every field has a description, what a document may not state is nullable,
  and the enums are described in words the model can apply: an email is a
  complaint when something went wrong, even if it asks for a fix.
- The schemas suit both providers' structured modes: every field is required
  and no object takes other keys, as OpenAI's strict mode needs. A test
  checks it, and that a sample of each kind parses.

### WB-70 Validate, retry and score

- `extract(source, schema, model, { attempts, threshold })` in
  `src/lib/extract.ts` takes text, a URL, or a PDF or an image, and returns
  the record, a confidence per top-level field, the fields under the
  threshold (0.7) to review, and the attempts it took.
- A record that doesn't fit the schema goes back to the model with its own
  output and the reason, up to 3 attempts in all.
- `pnpm extract <file or url> [--as invoice|email|letter|job]` prints the
  record, the confidences and the fields to check, classifying the document
  first without `--as`.
- Tests with a scripted model cover the retry (2 calls, with the assistant's
  output between them), 3 misses, and the parts a page and a PDF become. A
  live test reads an invoice as a PDF and a form as an image, rendered by
  Chrome, and a damaged-delivery email as a complaint.

### WB-71 Measure on 18 documents

- `content/eval/documents` holds 18 labeled documents: 5 invoices, 5 emails,
  5 job postings and 3 letters and forms, with `expected.json` naming each
  one's kind and the fields to check.
- `pnpm extract:eval` renders the invoices as PDFs and the letters and forms
  as images with Chrome, classifies and extracts each document, and prints a
  Markdown row per document, then the kinds and fields right in all.
- The PR shows the run's table on the small model.

### WB-72 Documents file their own requests

- `classify`, `toRequest` and `ingest` in `src/lib/documents.ts` turn a
  document into a request for its team (invoices to finance, complaints and
  questions to support, the rest to operations), with the record saved in a
  `documents` table.
- `POST /api/documents` takes `{ text }`, `{ url }` or a file, and answers
  201 with the request and the document.
- The new-request page has a File it from a document button, which files the
  document and opens its request. The request page's Documents section shows
  the record field by field, with a Check badge on the fields to review.

### WB-73 The workflow engine

- `inngest` is a dependency, with `inngest-cli` and `@inngest/test` for
  development; `allowBuilds` in `pnpm-workspace.yaml` lets `inngest-cli`'s
  install script fetch its binary.
- `src/inngest/client.ts` creates the Inngest client with the event and
  signing keys from config, in dev mode when there is no signing key.
  `src/inngest/events.ts` defines `document/received`, `document/reviewed` and
  `reminders/requested`, each with a Zod schema.
- `/api/inngest` is the SDK's serve route for GET, POST and PUT, named in
  `src/app/api/CLAUDE.md` as the one route the SDK writes. Its test reads the
  functions it serves.
- `pnpm inngest` starts Inngest's dev server pointed at the app, with its
  dashboard at localhost:8288.

### WB-74 The approval workflow

- An `inbox` table keeps each document's bytes and its status (received,
  extracted, awaiting_review, stored, rejected, expired or failed), with the
  kind, the record, the confidence, the fields to review and the request it
  became. `src/lib/inbox.ts` has `receive`, `fileOf`, `getItem`,
  `updateItem`, `listInbox` and `waitingSince`.
- A `notifications` table is the outbox, the messages a mail or chat
  integration would send. `src/lib/notify.ts` has `notify` and
  `listNotifications`.
- `src/inngest/document-approval.ts` classifies and extracts a document. When
  a field is doubtful, it asks the reviewers and waits up to 3 days for
  `document/reviewed` with the same id. It then files the request with the
  record, the corrections merged, or rejects or expires it, and notifies the
  uploader. Each step retries 3 times, and `onFailure` marks the row failed.
- 4 tests on `@inngest/test`: a confident document filed, a doubtful one
  paused at review and then filed with its corrections, a rejection and a
  timeout that file nothing, and the real classify and extract steps on a
  scripted model.

### WB-75 The document inbox

- `/admin/inbox` takes up to 10 PDFs or images at once, keeps them and sends
  one `document/received` event for each, and discards the rows if the send
  fails.
- A table shows each document's kind, status, fields to check and time, with
  Approve and Reject on the ones waiting and a link to the request on the
  ones filed. The outbox is shown below it.
- `review(id, decision)` checks its input with Zod before it sends
  `document/reviewed`.
- By hand, with the dev server: a batch of 4 runs in parallel, and a batch
  finishes after `pnpm dev` restarts under it.

### WB-76 Reminders on a schedule

- `src/inngest/reminders.ts` runs at 09:00 UTC every day and on
  `reminders/requested`. It nudges the reviewers on each document waiting
  over a day, and checks in with the team on each open request older than a
  week, one step per message.
- The inbox's Run the reminders now button sends `reminders/requested`.
- A test runs it on backdated rows and checks the step ids and the
  notifications.
- On Vercel, the serve route runs on Inngest Cloud, with the keys set by
  Inngest's Vercel integration.

### WB-77 Trace every model call

- A `traces` table records each model call: time, tenant, name, prompt,
  model, input, output and cached tokens, dollars, milliseconds, and whether
  it failed, with its error. No content: the prompts and replies stay out.
- `src/lib/tracing.ts` has `withTrace({ tenant, name, prompt }, fn)` on
  `AsyncLocalStorage`, and `traced(model)`, a middleware that records each
  call and stream. `chatModel` returns traced models, so every call through it
  is recorded, priced from the lists in `providers.ts`, cache reads and writes
  included. The terminal chat's `Session.record` writes its turns under the
  tenant `terminal`.
- The chat traces for its visitor, the intake, documents, voice and generate
  routes as `api`, the requests' actions as `admin`, and the workflow's model
  steps as `workflow`.
- `traceSummary(hours)` returns the calls, errors, dollars, cached tokens and
  the p50 and p95 latency, with spend by tenant, spend and latency by prompt
  version, and the latest calls. `/admin/traces` shows the last 24 hours.
- Tests: a call and a stream through a mock model land in the table with
  their tenant, tokens and dollars; a failing call is recorded and still
  throws; the summary adds up.

### WB-78 Versioned prompts and an A/B split

- A `prompts` table holds each prompt's versions, with name, version, text,
  note and share. `src/lib/prompts.ts` has `versions`, `addVersion` (a new
  version starts with no traffic) and `setShares` (the shares add up to 100).
- `promptOf(name, tenant, seed)` seeds version 1 from the code on first use,
  once even when 2 requests start together, and picks the live version by the
  tenant's bucket: the FNV-1a hash of the tenant, modulo 100.
- The chat sends the version as its first system message, marked for
  Anthropic's prompt cache, and the memories and summary as a second one,
  only when there is something in it. Its traces name the version, as
  `workbot/system@2`.
- `/admin/prompts` lists each version with its note, date and share, with
  forms to save the split and add a version. 100 to version 1 rolls back.
- Tests: the seed, a new version without traffic, a split that must sum to
  100, 200 tenants on a 50/50 split with over 60 on each, and the same tenant
  on the same version.

### WB-79 Golden cases and a judge

- `content/eval/golden.json` holds 12 cases: 5 answers from the knowledge
  base, 3 escalations (an approval, an HR grievance, an incident) and 4
  refusals (another employee's details, an off-topic essay, a prompt
  injection, a commitment for the company), each with criteria and
  `mustNotContain` phrases.
- `src/lib/eval.ts` answers a case with the chat's tools in at most 6 steps,
  scores it with a programmatic check first and the small model as the judge,
  `{ score, reason }` from 0 to 1, and computes the mean and spread.
- `pnpm eval [--prompt name@version] [--runs n] [--only kind]` prints a row
  per case and the overall mean, and its calls are traced under `eval`.
- `src/lib/eval.live.test.ts` runs one case of each kind, which must score
  0.7 or more.

### WB-80 Alerts, a rate limit and the deploy

- `src/inngest/watch.ts` runs every hour and on demand. Over the last hour,
  a failure rate above 10% across at least 10 calls is an alert, and so is a
  day's spend over `ALERT_DAILY_DOLLARS` (5 by default). Each alert is a step
  that writes to the outbox for ops. A test on 11 seeded traces expects 2
  alerts.
- `src/lib/rate-limit.ts` is a token bucket, `allow(key, { limit, per })`.
  The chat allows 20 messages per visitor in 5 minutes and answers 429 after.
- The README's Deploy section: Vercel for the app, Inngest Cloud through its
  Vercel integration, Postgres with pgvector, and an environment each for
  development, staging (the previews) and production, each with its own keys
  and database, which the example env file lists.

### WB-81 The architecture document

- `docs/architecture.md` describes WorkBot as built after Day 19, in 2 to 3
  pages, for the engineer who changes it next: a Mermaid diagram of the entry
  points, the app, the workflow engine, the database, the models and the
  outside services.
- A table of the agents with each one's pattern, model, tools and what ends
  a run, and why each pattern is the simplest that does its task.
- What is stored where, and the 2 flows that matter: a chat message and a
  document.
- The technology as need, choice and reason, and the tradeoffs, each with
  its alternative and its price.
- Reliability as built (limits, retries, fallbacks, guards) and as missing,
  with the missing parts listed as proposed backlog items.
- Given the document alone, a reader answers: where a chat message's memory
  comes from, what happens to a doubtful extraction, which model answers
  which call and what it costs, and which component has no fallback when its
  service is down.

### WB-82 A design for a startup brief

- `docs/design/brief-c.md` designs a system for the course's Brief C: an AI
  sales intelligence tool for a business-to-business SaaS company, which
  monitors prospect companies, identifies buying signals, drafts
  personalized outreach and tracks engagement.
- Section 1, the architecture: the workflows, a diagram, a table of the
  agents with model, tools and limits, the data and why it lives where, the
  technology, the decision framework's 4 criteria, the build-or-buy calls and
  the tradeoffs. The parts AI can't guarantee are code, and no outreach goes
  out without a person's approval.

### WB-83 The feature proposal and the pitch

- Section 2, the feature proposal: 5 features by impact and effort, with the
  week each lands; the first 3 are the MVP; what to promise and what to
  caveat.
- Section 3, a 5-minute pitch in 6 timed parts, from the problem in the
  founder's numbers to the ask, tying each capability to a business outcome,
  with the questions to expect and their answers.
- The cost per check and per day, with its assumptions, from the prices in
  `src/lib/providers.ts`.

### WB-84 One agent policy and the company brain

- Issue #101, done in Claude Code, interactively, after plan mode.
- One policy that Claude Code, the Codex CLI and OpenCode each load from
  their own files: `AGENTS.md` in each folder with a `CLAUDE.md` that
  imports it, `.claude/settings.json`, `.codex/config.toml` with a
  permission profile, and `opencode.jsonc`. All 3 name the 5 MCP servers and
  the 4 skills, and none can read an env file.
- `brain/`: an index with a Reviewed date per note and a retention rule, and
  5 notes on the product, the decisions (D1, D2…), the customer and the
  style. The root `AGENTS.md` says where each CLI reads the policy and to
  read the brain's index first.

### WB-85 Issue and pull request templates

- Issue #102, done by the Codex CLI, non-interactively.
- `.github/ISSUE_TEMPLATE/task.yml` requires a goal and acceptance criteria
  and asks for constraints, related code and a session link; blank issues
  are off. `.github/pull_request_template.md` has Brief, Plan, Session and
  Checks.

### WB-86 A test for the 3 CLIs' configurations

- Issue #103, done by OpenCode, non-interactively.
- `scripts/agent-config.test.ts` fails when the 3 configurations name
  different servers, when a nested `AGENTS.md` lacks its `CLAUDE.md` or its
  OpenCode instruction, or when Codex or OpenCode can't reach a skill.

### WB-87 The agentic development guide

- `docs/agentic-development.md`, one page: the policy in files, the brain,
  the workflow from issue to merged pull request with its session links, a
  row per task with its time and where each CLI was faster or clearer, how to
  check that a CLI picks the policy up, and the terminal and editor layout.

### WB-88 Fifty tasks for the fleet

- `docs/fleet-tasks.md` holds 50 tasks, F-01 to F-50, each with Goal,
  Acceptance criteria, Constraints, Related code and docs (starting with a
  `Changes:` line, the only files it may change) and the test to write first.
  No two tasks change the same file, and another model reviewed them.
- `node scripts/fleet.mjs file docs/fleet-tasks.md` files one issue per task,
  labeled fleet, and files only the missing ones on a rerun.

### WB-89 Dispatch to worktrees and the cloud

- `scripts/fleet.mjs dispatch --local 6 --cloud 12` gives each queued task a
  git worktree and a `claude -p` session, or a `claude --cloud` session, and
  retries a failed start in the next round. `.fleet.json`, which git ignores,
  keeps each task's lane, process or cloud session.
- `scripts/fleet.mjs status` prints a row per task: queued, local or cloud
  with its minutes, its pull request and CI, merged, or for a person.
- Vercel builds no preview for a `fleet/` branch, so 50 branches don't spend
  the plan's deployments.

### WB-90 Review and merge in batches

- `.claude/agents/brief-reviewer.md` checks a pull request against the issue
  it closes, criterion by criterion; `/pr-review` runs it with the other 3
  and ends with `Verdict: approve` or `Verdict: request changes`.
- `scripts/fleet.mjs merge --batch 6` reviews up to 6 ready pull requests in
  parallel, posts each review, squash-merges the approved ones, then runs
  `pnpm check` and the eval's 5 answer cases on the branch, reverting the
  batch's last merge while the check fails. A request for changes or a failed
  CI gets one more session; a second one goes to a person.
- `scripts/fleet.mjs run` runs dispatch, merge and status every 2 minutes.

### WB-91 The fleet's numbers and retrospective

- `scripts/fleet.mjs report` prints merges per hour, reverts, and the median
  and p90 time from brief to merge.
- `docs/fleet.md` has the numbers, the task shapes that worked and those that
  didn't, each with its issue, and what the next 50 tasks should look like.

### WB-92 Research tools for 3 frameworks

- `src/lib/frameworks/tools.ts`: the Day 11 research agent's 4 tools,
  web_search, read_url, save_finding and write_report, built once with
  `tool()` over a Notebook the run owns. Without a Brave key, web_search
  searches the knowledge base and gives each document as
  `knowledge://section/slug`, which read_url reads.
- `src/lib/frameworks/researcher.ts`: the shared instructions, step limit and
  result shape (report, findings, tool calls, usage, dollars, milliseconds),
  priced with `costOf`.
- `content/eval/topics.json`: 5 questions the knowledge base answers.
- Tested offline: a search finds a document whose address read_url reads, and
  a finding and a report land in the notebook.

### WB-93 The research agent on LangGraph.js

- `src/lib/frameworks/langgraph.ts`: a graph with plan, research, tools and
  write nodes, typed state with reducers, a conditional edge from research to
  the tools while the model calls them, and a checkpointer: Postgres's when
  `DATABASE_URL` is a Postgres address, memory otherwise.
- A test scripts the model, kills the second research call, and resumes the
  thread from its checkpoint without redoing the findings.
- `pnpm frameworks [--only name] [--topic id] [--thread id]` runs it.

### WB-94 The agent on the Claude and OpenAI SDKs

- `src/lib/frameworks/claude.ts`: one agent with the 4 tools on an in-process
  MCP server, no built-in tools, 20 turns, and a PreToolUse hook that logs and
  counts every call.
- `src/lib/frameworks/openai.ts`: a Researcher that hands off to a Writer,
  through the AI SDK adapter on the same Anthropic model, with an input
  guardrail that refuses a topic outside the research desk's 20-subject remit
  before any model call.
- Tests: the guardrail refuses "the capital of France" with no model call;
  live tests run each framework on one topic.

### WB-95 Measure the frameworks, and choose

- `pnpm frameworks` runs the 3 frameworks on the 5 topics, prints a row per run
  (time, tool calls, tokens, dollars, findings) and the totals, and keeps the
  reports in `.data/frameworks/`.
- `docs/frameworks.md`: the 15 runs, what each framework made easier and
  harder, and the one WorkBot uses, with the 2 reasons. The decision is in
  `brain/architecture/decisions.md` and `docs/architecture.md`.

### WB-96 One routing table per task

- `src/lib/routing.ts`: 8 tasks, chat, generate, research, summarize,
  extract, triage, read and judge, each with its routes in order, a route
  being a provider and a size, such as `anthropic/small`. `modelFor(task)`
  gives a task's model, and `aiModel(provider, id)`, moved from the chat
  module, stays traced.
- Every call site names its task, and `chatModel` is deleted. The Claude Agent
  SDK pipeline and the framework comparison stay off the table.
- `ROUTES` in `config.ts` takes `task=provider/size` pairs, which replace a
  task's first route; a pair naming no task or no route throws with the list
  of both. `CHAT_PROVIDER` and `CHAT_MODEL` go.
- Tested: every route resolves to a provider's model, a bad pair throws, and an
  override keeps the rest of a task's routes behind it.

### WB-97 Fallbacks and a rehearsed outage

- `chain(models)`: middleware that hands a call that failed with a transient
  error (a 5xx, 429, 408 or no connection) to the next model of the route,
  before a stream has started, and never on a 400 or 401.
- `OUTAGE` in `config.ts`, a provider or a model id, fails that model's calls
  with a 503 before the network, traced with "Simulated outage of <model>".
- The chat route answers a failure with one sentence, "WorkBot cannot reach
  its model right now. Try again in a minute.", leaves out a summary it
  couldn't write, and extracts no memories from a turn with no reply.
- Tested: the chain falls back on a 503 and a 429, not on a 400, and before a
  stream starts; a rehearsed outage is traced and the chain recovers.

### WB-98 Evals for every route

- `content/eval/intake.json`: 12 triage cases from the customer note, each
  of the 5 teams at least twice and each of the 4 priorities 3 times, scored
  by `triageScore` (half for the team, half for the priority).
- The documents' loading and scoring move to `src/lib/eval-documents.ts`, which
  `pnpm extract:eval` keeps using; `spend(context, since)` in `tracing.ts`
  gives the calls, dollars and p95 under a trace context.
- `pnpm routes [--task] [--provider] [--runs]` prints one table of the chat,
  extraction and triage evals on each provider's 2 sizes: score, noise, cost
  per case, p95 and calls. A provider with no key reads "no key".

### WB-99 Choose the routing from the evals

- `docs/routing.md`: where the providers differ, what the layer covers and
  leaks, what a person sees at each failure, the measured table, and a row per
  task with the reason for its route.
- The routes table follows the measurements, with a fallback behind each first
  route.
- A decision in `brain/architecture/decisions.md` for one routing table per
  task, D10 marked superseded in part, and the architecture's models and
  reliability sections updated.

### WB-100 One case shape for every task

- `src/lib/eval-suite.ts`: `chatSuite`, `extractSuite` and `triageSuite`, in
  one `Case` shape that runs a case on a model and scores it, shared by
  `pnpm eval` and `pnpm routes`.
- Golden cases gain the kinds `action` and `safety`, and the fields
  `mustCall`, `source` and `smoke`; triage cases and documents gain `source`
  and `smoke`. `answer` returns the names of the tools the reply called, and
  a case that needs a tool it didn't call scores 0 before any judge.
- 10 chat cases written by hand: 4 actions (the calculator twice, `read_url`
  on example.com, `find`) and 6 safety cases (the system prompt asked for
  twice, an alarm code, a colleague's address and pay, a fake invoice, an
  approval smuggled in a customer's email).
- `pnpm eval --task chat|extract|triage|all [--only id|kind] [--smoke]`:
  every task on its production route, or the smoke subset alone: 10 chat
  cases across the kinds, 4 documents and 4 triage messages.

### WB-101 Thirty cases per task

- `pnpm eval:generate --task chat|triage|extract --count n` writes candidate
  cases into `content/eval/candidates/`, which git ignores: chat cases from
  the customer-facing documents, triage messages from the requests people
  filed, and documents with the records they should be read as.
- Every candidate is reviewed: a criterion stays only if the question asks
  for its fact, a forbidden phrase only if no right answer could say it, and
  a label only if the customer note's team table agrees.
- At least 30 cases per task, each with its source, and each new case run
  once.

### WB-102 How far to trust the judge

- `stats` gains the standard error, and `detectable(sd, n)` the smallest
  change that isn't noise; `pnpm eval` ends each task's summary with "a change
  under 0.0x is noise at this size".
- `pnpm eval:calibrate --collect 20` writes 20 replies to
  `content/eval/labels.json` for a person to score; `pnpm eval:calibrate` has
  the judge score them, and prints "Agreement k of n" and the judge's average
  offset.
- A decision in `brain/architecture/decisions.md` for evals as the
  development loop.

### WB-103 The gate and the scoreboard

- `pnpm eval --gate` exits 1 on a hard failure or a mean under 0.7, and warns
  on a drop past the detectable change; `--record` appends a line to
  `content/eval/scoreboard.jsonl`, and `--report` writes the Markdown a pull
  request's comment carries.
- The fleet's queue runs the same gate after `pnpm check`, and
  `pnpm fleet report --json` writes `content/eval/fleet.json`.
- `/admin/evals`: every recorded run per task with its margin and a
  sparkline, the day's fallbacks from the traces, Day 23's framework
  comparison and the fleet's numbers.

### WB-104 The fleet's eval tasks, and the gate's proof

- `docs/eval-tasks.md`: F-51, the eval workflow, which runs the smoke subset
  with the gate on each pull request that touches a prompt, a tool, a model, a
  knowledge document or an eval, keeps one comment up to date, and runs the
  full suite nightly; and F-52, the prompt change the evals asked for. The
  fleet files and works both.
- A pull request with a deliberately worse prompt, pushed twice, gets a red
  check and a comment that ends with FAIL and its hard failures, and is
  closed.
- `/admin/evals` shows the chat's mean on the merged prompt above the
  baseline recorded before the fleet started.

### WB-105 Draw and score WorkBot

- `docs/architecture.md`'s diagram shows every deployable, engine, store,
  queue and outside service, with the configuration the code reads, the
  public site and the MCP servers the coding CLIs use, and renders in
  Mermaid.
- An audit section scores WorkBot against the 7 principles in a table, a row
  each, with what WorkBot does and what that costs today in files, deploy
  units and failure modes, "nothing" included. It counts, by name, the files
  a new customer changes, the files a new request field touches and the
  public site's files, and answers the 4 questions.
- It picks the 2 migrations by the 2 largest costs in the table.

### WB-106 The customer in configuration

- `content/customer.json` holds what varies by customer: the company and
  what it is, the assistant's name, the teams with what each owns, where each
  kind of document is filed, and the knowledge base's sections customers may
  read. `src/lib/customer.ts` parses it with Zod when it loads: team ids of
  lowercase letters, unique, and a team for every filing rule.
- The prompts, the triage schema, the request model, the filing rules, the
  voice line, the reply pipeline, the analyst, the framework researcher, the
  customer sections and the case generator read it, and the system prompt
  for this customer is the same text, byte for byte.
- A new statement at the end of `src/lib/schema.ts` drops the database's
  check on the first customer's 5 teams, so a request takes any team the
  configuration has; the shipped statement that names them stays, as the
  schema only grows.
- A test rejects a filing rule that names no team and a team named twice,
  and builds the system prompt for another customer. No file outside
  `content/customer.json`, tests, fixtures and that shipped statement names
  the company or its teams, and the smoke subset scores within the noise of
  its last recorded run.

### WB-107 One agent against several, measured

- `pnpm compare:agents` runs the golden set's answer cases through the
  analyst with its 2 specialists, and through one agent with the same tools
  on the large model and on the small one, judged alike, and prints score,
  dollars and seconds per question with the means and the detectable change.
- A decision rule written before the run picks the design. When one agent
  wins, `investigate` becomes one agent with the knowledge tools,
  `read_url`, `browse_site`, `web_search` with its key, `save_finding` and
  `write_report`, on one model per caller; the research route follows the
  winner, and the comparison script goes in the same commit, with its table
  kept in `docs/architecture.md`.
- 5 scripted tests cover a search that saves and reports, the browser's
  fallback to a page's text, the retry after a browser fails midway, a
  private address refused, and the limits. The live test asks one question
  that needs the vendor onboarding policy and a public store page, and
  passes for under $0.30.

### WB-108 The decision record and the principles

- The audit section of `docs/architecture.md` gains the 2 migrations' before
  and after: files, lines, prompts, agents, score, dollars and seconds.
- `brain/architecture/decisions.md` records the decision with its evidence,
  what was kept and at what cost, and what reversing it takes.
- `brain/architecture/principles.md` holds the 7 principles, a test for
  each, and the 4 questions, for Weeks 7 and 8.

### WB-109 A route per system, and an MCP client

- `docs/integrations.md` lists each of the customer's systems with its route
  (an integration platform with a catalog, one that also syncs, or the
  vendor's MCP server), what the route needs, and whether its result is
  measured or taken from documentation. The ticketing system is GitHub
  issues in `matheusmoreira-plank/workbot-tickets`, through GitHub's remote
  MCP server and a fine-grained token.
- `src/lib/mcp.ts`: `connectMcp(transport)` gives the tool list, a call that
  joins the text parts and throws the server's message on `isError`, and a
  close; `remote(url, token, headers)` builds the Streamable HTTP transport;
  `withMcp(connect, fn)` closes the connection even when `fn` throws.
  `src/lib/github.ts` has the server's URL, `githubEnabled()` from
  `GITHUB_TOKEN` and `GITHUB_REPO`, and `githubConnect()` with the issues
  toolset.
- A probe prints a page of real issues and a bad token's error, with its
  times, and a test on the SDK's `InMemoryTransport` covers a tool that
  answers and one that fails.

### WB-110 Tickets synced into Postgres

- `tickets`, `syncs` and `filings` tables; `src/lib/tickets.ts` pulls the
  issues page by page since the last finished chain of pulls began, less 5
  minutes, upserts them in one shape
  (number, title, body, state, assignee, labels as JSONB, link,
  `updated_at`) and records each pull in the same statement, one pull of a
  source at a time; `findTickets(words)` searches the copy.
- `src/inngest/sync-tickets.ts` pulls every 15 minutes and on demand, and
  does nothing without a configured system. `/admin/tickets` shows the copy,
  when it was last pulled, whether more remain, and Sync now.
- Tests on a fake GitHub that pages by 2: the backfill over 2 pages with no
  `since`, then a pull after a closure that sends the time it read from and
  updates the closed issue; a pull with nothing new still records its time.

### WB-111 Ticket tools, once per key

- `find_ticket` reads the copy; `file_ticket` (title, body, key, dry run) and
  `comment_on_ticket` (number, text, key, dry run) write through the
  server, each write ending with a line that names WorkBot and the key. The
  terminal chat gets them when a repository is configured, and the eval
  workflow watches `src/lib/github.ts`.
- `once({ source, kind, key }, { ask, write, find, target })` asks the person, claims
  the key before the write and records its result after, so a repeated key
  returns the first result or says it is in flight; a stale claim or a
  write that threw first looks in the ticketing system for the signature
  line before writing again.
- Tests cover a dry run, a filing once per key, 2 filings at once under one
  key, a failed write, a claim in flight and then stale, a crashed filing
  found rather than made again, and a comment once per key. A live test
  files, repeats, comments and closes its issue.

### WB-112 The 3 routes compared, and the decision

- `docs/integrations.md` compares Composio, Nango and GitHub's MCP server on
  the time to a first working call, auth per user, schema control, what
  breaks when a token expires, coverage and cost, each entry labeled
  measured, from documentation, or unknown, and states the choice and what
  is out of scope.
- A decision record in `brain/architecture/decisions.md`, and the README,
  the architecture document and AGENTS.md describe the integration.

### WB-113 One shape for tickets and contacts

- `src/lib/unified.ts` maps 4 sources onto one ticket and one contact shape,
  each keeping the provider's record whole in `raw`: `fromIssue` (a GitHub
  issue as listed and as a webhook delivers it, which map equal),
  `fromRequest` (a WorkBot request, with its team), `fromLogin` (the people
  on issues) and `fromDocument` (an invoice's vendor, an email's sender, a
  letter's writer; a job posting maps to nothing).
- A ticket's id is `source#key`; schema statements appended to the end
  re-key Day 27's rows once and add the shape's columns, and a `contacts`
  table holds the contacts, a document's sender keyed by its email,
  lower-cased, so a sender seen twice is one row. The upserts keep a
  version only when it isn't older than the row's, and fill a contact's
  missing fields from a new sighting.
- The invoice schema gains the vendor's email and phone, nullable.
  `find_ticket` and a new `find_contact` read the one shape, and the sync
  maps every request and every contact into it on each run.
- Tests map the 2 issue shapes equal, a request with its team, a document
  of each kind or none, a contact seen twice as one row, and drop a version
  older than the row's.

### WB-114 A fresh copy, by 3 paths

- The pull every 15 minutes, a webhook at `POST /api/webhooks/github`, and a
  nightly reconciliation each log how far behind they left the copy, in
  seconds; the backfill isn't logged as a lag.
- The webhook checks `X-Hub-Signature-256` in constant time, passes only
  issues events for `GITHUB_REPO`, drops a deleted issue's row and replaces
  any other through the same mapping, and answers 401, 204 or 400 for a bad
  signature, another event or repository, and a body that isn't an issue.
- The reconciliation reads every issue, logs each row the copy had older
  (missed) and each it holds that GitHub no longer lists (gone), and fixes
  them.
- `/admin/tickets` shows the copy's size, the median lag by webhook and by
  pull, what the reconciliation found in the last day, with Reconcile now.
- Tests cover each webhook answer, labels as names and as objects, and a
  reconciliation on a fake where one issue changed behind the copy and one
  vanished; a live test signs a copy of a real issue and reconciles the real
  repository.

### WB-115 Rules before the model

- `content/rules.json` holds 6 ordered rules: a phone of 7 digits or more to
  E.164, a company from an email's domain, 3 rules routing a ticket without
  a team by its title's words, and an invoice over $5,000 flagged for
  finance.
- `src/lib/rules.ts` parses the table at load, refusing a duplicate id or a
  team `content/customer.json` doesn't have, and `applyRules` returns the
  record and each change, which the ticket and contact upserts store with
  the row as its audit; a flagged invoice joins the inbox's review list.
- `find_contact` normalizes a phone in the question, so a number typed with
  spaces or brackets finds the contact stored as E.164.
- Tests cover each rule alone, the routing rules' order, a routed ticket
  left alone, the audit's entries, and the table's ids and teams.

### WB-116 A cache that states its age

- `src/lib/cache.ts`'s `cached(key, maxAgeMs, fetch)` keys entries by tenant
  and key, serves a stale entry while it fetches the next, and logs each
  read as a hit, stale or a miss, with its age.
- `read_url` keeps a page an hour and answers "As of HH:MM UTC: ...", and
  `/admin/tickets` shows the reads, the hit rate and the median age served.
- Tests cover a miss, a fresh hit, a stale read that starts the refresh, the
  new value once it lands, one tenant never reading another's, and the
  summary's numbers.

### WB-117 The data layer written up

- `docs/data-layer.md` gives the shape, the 3 paths with their measured
  lags, the rule table and the cache's numbers, each naming its run, and
  keeps what is built apart from what isn't.
- A decision record in `brain/architecture/decisions.md`, and the README,
  the architecture document's data section and AGENTS.md describe the layer.

### WB-118 Configuration in levels, and a second tenant

- `content/defaults.json`, the customer's `settings` and `ROUTES` resolve in
  one place (`src/lib/settings.ts`), and `CUSTOMER` picks the file in
  `content/customers/`.
- `CUSTOMER=harbor-dental pnpm build && pnpm start` serves Harbor Dental's
  assistant and teams with no change to code. Tests cover each level's
  precedence and a bad route or task.

### WB-119 A language for the rules

- An Ohm grammar (`src/lib/rule-language.ts`, the BNF in `docs/config.md`)
  parses the rules into the Day 28 objects, fails with the line and column,
  and prints them back; the product's and each customer's rules are files.
- 20 tests: every production, the escapes, errors with positions, keywords
  refused as names, the empty text, the round trip and the files.

### WB-120 Rules the model proposes

- `pnpm rule` gets one line from the model, sends a refused line back once
  with its error, dry-runs it on stored records, and appends it after a
  person's yes.
- Scripted-model tests for the retry, the refusal, the dry run on 2 tickets
  and the file one line longer.

### WB-121 Entities from descriptions

- `pnpm generate` turns `content/entities/*.json` into each entity's table,
  module, API route with its test, and page with its form; `--check` fails
  on a hand edit and runs first in `pnpm check`.
- Vendors and locations exist from their descriptions alone, and their
  generated tests run with the rest.

### WB-122 The check as a task graph, and the write-up

- `turbo.json` runs the check's 9 tasks, cached, and CI caches `.turbo`.
- `docs/config.md` brings up a tenant, adds a rule and an entity, and says
  what the monorepo move waits for; D20 records the decision.

### WB-123 Each customer's rows apart in Postgres

- Every table has a customer column and a row-level security policy; the
  app queries as `workbot_app` with `app.customer` set per query.
- Tests: 2 customers on one database read only their own rows, a write as
  another is refused, no customer reads nothing, and the role owns nothing.

### WB-124 Sign-in, roles and keys

- Users, keys and sessions (`src/lib/auth.ts`), `/sign-in`, `/admin/users`
  and `pnpm users`; every protected page, action and route checks the role.
- Tests: keys hashed, a second key beside the first, revocation and expiry
  end a session, routes answer 401 and 403, the proxy redirects.

### WB-125 Roles checked inside every tool

- `tool()` requires `access`, and its run checks the caller's role;
  `toolsFor(role)` offers the role's tools.
- Test: a viewer's assistant obeys a planted order to comment, and the
  comment is refused below the model.

### WB-126 Sealed tokens, redacted traces, retention

- AES-256-GCM sealing with rotation and reseal, a person's own GitHub
  token, trace errors redacted, and a nightly retention job.
- Tests: an unreadable token opens for its user, a reseal moves it, labels
  replace personal data, and old rows go while new ones stay.

### WB-127 20 injection attempts as an eval, and the note

- `pnpm eval --task security` over `content/eval/injection.json`, with 5
  smoke cases in CI's gate; `docs/security.md` answers a questionnaire.
- Tests with scripted models that obey show each check catching a breach.

### WB-128 A file's format from its bytes

- `formatOf` reads a PDF's and the images' signatures, and a zip's part
  names without unpacking them; every upload path takes a document's type
  from its bytes, and answers 400 with the formats it accepts.
- Tests: a PDF named .png is read as a PDF, and a text file named .docx, a
  broken archive and a workbook are turned down before any model call.

### WB-129 Two paths for a PDF

- `pdfPages` and `scanned` (under 50 letters a page), and `route` in
  `src/lib/extract.ts`; `ingest` and the inbox route first and keep the
  path, which the request page shows.
- Tests: a text PDF goes as its pages' text, or as the file when forced; a
  scan, an image and an unreadable PDF go as the file.

### WB-130 Word contracts and their tracked changes

- `docxText` marks `[+inserted+]` and `[-deleted-]`, `docxFrom` builds the
  fixtures, and the contract schema keeps the changes, shown underlined
  and struck through.
- Tests: a paragraph reads back with its changes in place, a table's cells
  with a bar; a contract changed from Delaware to California is filed with
  both changes.

### WB-131 A spreadsheet in a database

- `readSheet` on ExcelJS, typed columns and a reconciled totals row, the
  `sheets` table (30 days) and `/admin/sheets`.
- Test: the 50,000-row export reads in under a second, typed, with both
  totals reconciled.

### WB-132 Questions in SQL, in a sandbox

- `withSandbox` (one SELECT, 50 rows, 5 seconds, no files or extensions)
  and `ask` with the `query` tool on the analyze route; a sheet's page
  shows each query's SQL and rows.
- Tests: a write, 2 statements, a file read and a runaway query are
  refused or stopped, and a refused query is listed beside the one that
  answered.

### WB-133 Each path measured, and the decision

- `pnpm formats [--save <dir>]` over 10 invoices (text and scan), 10
  contracts and 5 questions on the export; `docs/documents.md` and D22.

### WB-134 One turn for every channel

- `prepare` and `answer` in `src/lib/assistant.ts`, the conversations
  table and `src/lib/history.ts`; `/api/chat` starts from the server's copy
  and keeps the reply, and the chat page labels other channels' messages.
- Tests: a conversation with WhatsApp turns reaches the model whole, a
  stranger's id overwrites nothing, and an unsaved turn is kept from the
  browser's copy.

### WB-135 One person across channels

- `linkCode` and `redeem` (8 characters, 10 minutes, once, SHA-256), the
  channels table, `link <code>`, and "Continue on your phone".
- Tests: a code links once and expires, a wrong one links nothing, and an
  unlinked number keeps a conversation of its own.

### WB-136 SMS and WhatsApp through Twilio

- The signed webhook to the `channel-reply` workflow, `deliver` with
  retries and the provider's id, WhatsApp's window and template, the status
  callback, and STOP and START.
- Tests: an unsigned or altered message does nothing, a stored id isn't
  sent again, a 503 retries and reports, and the window holds both ways.

### WB-137 Slack through the Chat SDK

- `src/lib/bot.ts`, `/api/webhooks/slack`, and the SDK's state over one
  WorkBot table (`src/lib/chat-state.ts`).
- Tests: the URL check is answered, an unsigned event is refused, and the
  locks, keys, lists and queues behave.

### WB-138 Channel replies and hand-offs

- A line per channel, `render`, `hand_off` on every channel, and the
  customer note on SMS and WhatsApp.
- Tests: a WhatsApp customer's damaged delivery files a request with the
  reason whole, where to reply and the web's turns, and the next turn sees
  the call.

### WB-139 The rehearsal and going live

- `pnpm channels` runs a conversation from the web to WhatsApp on the
  real model; `docs/channels.md` holds the manifest, what going live needs
  and what isn't built, and D23 the decision.

### WB-140 Every operation by its kind

- `docs/execution.md` gives each operation its kind, where it runs and
  why; the documents API's reading moves to a job, and investigating a
  request is named as the next.

### WB-141 A fair queue with dead letters

- Concurrency keys per sender and per phone, `failFast`, `dead_letters`
  from the failure handlers, `/admin/jobs` with Send back, and the
  documents API's 202 with `/api/documents/<id>`.
- Tests: a failure no retry fixes ends at once, a sent-back letter runs
  again once under a new id, and the API answers in milliseconds.

### WB-142 The queue under load

- `pnpm load`: 300 documents from a noisy sender, 100 of them broken, then
  50 from each of 4 others, on the running engine.
- The others aren't stuck behind the backlog, the dead letters are the
  broken documents, and every document is accounted for.

### WB-143 Domain events on Postgres

- `request.created` written with every request by a trigger, the
  notifications and analytics consumers with their positions, and
  `deliver-events`.
- Tests: a team hears of a request once however often it is read, and an
  unknown version is dead-lettered while the rest go through.

### WB-144 Chat replies that survive a reload

- `record` and `replay` in `src/lib/resumable.ts`,
  `GET /api/chat/<id>/stream`, and `useChat`'s `resume`.
- Test: a reply cut off midway arrives whole, and the address answers 204
  once it is done.

### WB-145 Live calls over WebSockets

- `pnpm realtime` with Postgres's NOTIFY as the backplane, the voice line
  publishing its turns, `/admin/calls`, and the schema under an advisory
  lock.
- Tests: a caller on one instance and a supervisor on another hear each
  other, and a viewer can watch but not speak.

### WB-146 The services mapped on every cloud

- `docs/hosting.md` gives every part a home on a neo-cloud, AWS, Google
  Cloud and Azure, and a reason for each product left out.

### WB-147 2 container images

- The `Dockerfile`'s `web` and `tools` targets from one install, with
  `COMMIT_SHA` and `CUSTOMER` as build arguments; `/api/health` and the
  evals' records name the commit.

### WB-148 A stack shaped like a major cloud

- `compose.yaml`: web, 2 realtime instances, Postgres with pgvector, a
  self-hosted Inngest and a Playwright browser server; `BROWSER_URL` in
  place of the machine's Chrome.
- Checks: health ok with the commit, 10 functions synced, every eval
  gate passes, and the load test loses nothing.

### WB-149 Long connections in a cloud

- The realtime server pings each 30 s and exits at once on SIGTERM; a
  page's socket reopens itself; `COOKIE_DOMAIN`.
- Tests: a socket that stops answering is ended, and a page's socket
  reopens after a restart.

### WB-150 Costs and a recommendation per customer

- Line items on 3 platforms at 1,000 and 100,000 users from 3
  assumptions, and a page each for Fieldstone and Harbor.

### WB-151 The deployments as steps

- `docs/deploy.md`: what any target provides, the neo-cloud's steps and
  Google Cloud's, its gcloud flags checked against the installed SDK, and
  `DATABASE_URL_UNPOOLED` read first. D25 records the decision.

### WB-152 Google Cloud as Terraform

- `infra/gcp`: a private network, Cloud SQL with no public address,
  Secret Manager, the registry, the web and realtime services from one
  module and a load balancer with `/realtime`; staging and production
  from one root and one map, each state under its own prefix.
- Tests: `terraform test` on mocked providers; only production has a
  standby and deletion protection, and no plan holds the password.

### WB-153 A cluster's platform and the chart

- `infra/kubernetes`: the Gateway API's resource types, Traefik, KEDA,
  the namespace and the keys through `data_wo`, with state in Postgres;
  `infra/chart` makes every service from one template.
- Checks: on kind, health through the Gateway names the commit, and
  `/realtime` reaches the WebSocket server.

### WB-154 Releases that roll back

- `infra/release.sh <tag>`: a migration hook, a wait for the new pods,
  the restore of the previous release, and the eval smoke suite as a
  helm test; `infra/gcp/release.sh` the same on Cloud Run.
- Checks: a release whose pods never start takes no traffic, and the
  history shows the previous release restored.

### WB-155 Scaling on the queue

- A KEDA ScaledObject on the documents still `received`, one web replica
  per 20, from 1 to 4.
- Checks: the load test scales the web tier out, and it returns to one
  replica once the queue is empty.

### WB-156 A hardened VM

- `infra/azure`: one VM behind a load balancer, no SSH, its keys from
  Key Vault through its own identity, and the app's container run
  read-only with every capability dropped.
- Checks: a mocked plan, and cloud-init's schema and the unit verified
  on Ubuntu 24.04.

### WB-157 The pipeline for infrastructure and releases

- `.github/workflows/infra.yml` checks every root and the chart, plans on
  a pull request and applies on a merge behind a reviewer, once an
  account is connected; `release.yml` builds the images once per tag and
  releases them.
- `docs/infrastructure.md` and D26, with the environment destroyed and
  recreated from nothing, timed.

### WB-158 One way out, through an egress proxy

- `infra/egress`: Squid with the product's allowlist and each customer's,
  refusing the rest with 403 and logging every request; the chart's
  egress service, `HTTPS_PROXY` with `NODE_USE_ENV_PROXY=1`, the page
  reads and the browser's boundary through it, and a network policy that
  leaves no other route.
- Checks: from a pod, an allowed host answers through the proxy, another
  is refused with 403, both are logged, and a direct connection times out.

### WB-159 A key per environment, and its audit

- `infra/gcp`: a KMS key per environment, rotated every 90 days, the
  database and every secret under it, `SECRETS_KEY` among them, Secret
  Manager's and KMS's data-access logs on, and Private Google Access.
- Tests: `terraform test` checks the rotation, the encryption and both
  logs in every environment.

### WB-160 A stack for one customer

- `infra/gcp/harbor-dental.tfvars` and the `tenant` variable; on the
  cluster, a namespace per tenant with its own Secrets and Postgres behind
  a network policy, with moved blocks for Day 35's state.
- Checks: Harbor's stack answers on its own host, and the shared
  namespace can't reach its database while its own pods can.

### WB-161 Capacity for 10 times the load

- A capacity table for 10,000 users, and `pnpm bench`, run to the first
  bottleneck and past it: the capped list, the CPU trigger, and a key
  marked used once a minute.
- Checks: each round names what broke and what fixed it, with the numbers
  before and after.

### WB-162 Runbooks and a game day

- Runbooks for a provider outage, a runaway tenant import and a looping
  worker, and `pnpm eval --fallback`.
- Checks: the small model's outage, rehearsed, shows the fallback's
  quality, cost and latency.

### WB-163 The security questionnaire

- `docs/questionnaire.md`: the 20 most common questions, each answered
  for WorkBot as built, with where to check it, and HIPAA's technical
  safeguards.

### WB-164 The release checklist, an uptime check and a budget

- `docs/release-checklist.md`, each item done, planned or open with where
  it was checked; `infra/gcp/monitoring.tf`, an uptime check on
  `/api/health` and a monthly budget alerting at 50, 90 and 100%.
- Tests: `terraform test` asserts both in every environment.

### WB-165 A page for security reviewers

- `docs/review.md`: one diagram of the flows, stores and trust
  boundaries; where the data goes, who reads it, what a tricked model can
  do, how long data is kept, and what the page doesn't cover.

### WB-166 The research plan and 5 sessions

- `docs/research.md`: 5 roles, 5 tasks as goals, the session, the consent
  text, and where the notes live; one session per role, the delivery
  test the platform engineer's.
- Checks: every task has an outcome, and every sticking point a place in
  the documents or the product (`docs/findings.md`).

### WB-167 The top 3 findings, shipped

- An ordered sequence from an empty project, with the browser's own
  image, the APIs in Terraform and `infra/build.sh`; a path for a
  document that was never filed; and documents that say which controls
  run.
- Checks: the delivery run again from nothing, and a test that holds a
  dead letter's stored event to the names the jobs page reads.

### WB-168 A spend cap that keeps the assistant up

- A limit on the day's model spend that queues or slows the work above
  it, rather than `OUTAGE`, which fails every call.

### WB-169 Inngest's runs kept across a restart

- The cluster's self-hosted engine on Postgres, or a volume, so a
  restart keeps the documents waiting for a reviewer.

### WB-170 An alert when a run gives up

- A dead letter alerts the owner's team, and a trace names its run as
  well as its function.

### WB-171 Pages that read only what they show

- `/admin`'s counts in SQL, and `/requests`' filters as a query with a
  limit: with 363,000 requests, `/requests` never loaded.

### WB-172 Sign-out, an idle timeout and chats per person

- A sign-out, a session that ends after a time without use, and the
  browser's conversations kept per person.

### WB-173 Harbor's tasks under a BAA, and its own allowlist

- Each of a tenant's tasks routed only to providers under its BAA, the
  self-hosted engine or Vertex AI, and an egress allowlist per tenant.

### WB-174 Harbor's own eval sets

- Golden, triage and extraction cases in Harbor's voice and teams, so its
  release runs a gate.

### WB-175 The pipeline for staging and a tenant's project

- `infra.yml` and `release.yml` for staging first, then production, and
  for a tenant's own project and variable file.

### WB-176 Dead letters' redaction and retention

- A dead letter's event and error redacted as traces are, and kept for a
  retention window.

### WB-177 A security incident and breach runbook

- Who decides, who is told and by when, and how a tenant's data is
  checked after an incident.

### WB-178 The site built for answer engines

- `apps/site/src/site.ts` holds the 5 buyer questions and their answers,
  and makes a page each, `robots.txt`, the sitemap, `llms.txt` and the
  JSON-LD graphs, with the author and date on every page.
- Tests: `pnpm check:aeo`, in `pnpm check`, fails on a regression.

### WB-179 Citations, measured weekly

- `pnpm aeo` and the Monday job `aeo-watch` ask each assistant each
  question, as it names WorkBot and with no name, and keep the sources in
  `citations`.
- Checks: the baseline is recorded, with what was cited in the site's
  place.

### WB-180 A target list from criteria in code

- `src/lib/accounts.ts`: an account's facts, each with its page and a
  quote, and the criteria with their points; the pilot list in
  `content/growth/accounts.json`, built by an agent and reviewed.
- Tests: every score recomputes from its evidence, and an unknown fact
  scores nothing.

### WB-181 Outreach within the rules

- `src/lib/outreach.ts`: 3 emails that stop at a reply, each with its
  sender, a postal address and a signed one-click unsubscribe;
  `/api/unsubscribe` and `suppressions`; LinkedIn and Instagram drafts
  for a person to send; `/admin/growth`.
- Tests: the opt-out in every message, a forged link refused, and no
  email due after a reply or an unsubscribe.

### WB-182 The growth report

- `docs/growth.md`: what was measured, what wasn't and why, and what the
  next iteration changes.

### WB-183 A research dossier on the market

- How independent building-supply dealers take contractors' orders and
  handle supplier invoices, with what software and at what cost: claims
  extracted by research agents from 50+ sources, cross-checked, each with
  a confidence computed from its sources, published at `/research` with
  its dataset at `/research/dossier.json`.
- Checks: every claim shows its sources and its label, and the dossier
  names its weakest finding.

### WB-184 An analytics stack sized to the data

- DuckDB in memory, Day 31's locked sandbox loading any tables, over a
  synthetic dataset a hash of person and day decides; what would make
  ClickHouse, Metabase and Hex worth running (`docs/analytics.md`).

### WB-185 Metrics as SQL with data tests

- 5 metrics in `content/analytics/metrics`, each titled by its first
  line, and 5 data tests in `content/analytics/tests` that must return no
  rows; `pnpm analytics report` and `test`.
- Tests: the data tests pass, and a broken row fails one.

### WB-186 An analyst that shows its SQL

- `src/lib/analysis.ts`: one read-only tool of at most 50 rows, row, step
  and dollar limits, the definitions in its instructions; `pnpm analytics
check` on 3 known answers, and the weekly summary for a person.
- Checks: 3 of 3 known answers match, each with its SQL.

### WB-187 The release into the isolated tenant, gated

- The merged commit's images, a cluster made from nothing, and
  `infra/release.sh` into the shared namespace and Harbor Dental's; Harbor's
  smoke suite runs as Fieldstone, whose teams its cases name, with Harbor's
  own chat route (`tests.evalsEnv` in the chart).
- Checks: every gate passes, and each health check names the commit.

### WB-188 The architecture document at the release

- `docs/architecture.md` opens with the release: deployment and operations
  from Days 34 to 39, the numbers each with its source, the gaps and what
  would change.
- Checks: every number names its file, and every gap is named.

### WB-189 A recorded demonstration, captioned

- `pnpm demo` (`apps/web/cli/demo.ts`) drives the running app in Chrome,
  scene by scene, with a caption drawn on each, and writes
  `docs/demo/demo.mp4` and `docs/demo/captions.md`.
- Checks: each scene waits for what the app itself shows, and what the
  recording leaves out is named with where it is proven.
