# WorkBot

WorkBot is an enterprise workflow platform built across Plank's AI FDE
course. It starts as one Next.js app and grows week by week; from Week 6 it
becomes a config-first monorepo, so keep code where it can move cleanly.

## Commands

Run from the repo root (pnpm workspace, pnpm only):

- `pnpm check`: the generated files' check, lint, format check, typecheck,
  tests and build, and the site's lint, typecheck and build, as one
  Turborepo task graph (`turbo.json`) that skips a task whose inputs didn't
  change; must pass before every PR (CI runs the same, with `.turbo` cached)
- `pnpm generate [--check]`: write what WorkBot generates from its
  descriptions (`src/lib/generated-files.ts`): each entity in
  `content/entities/` as its table, module, API route, test and page, and
  the indexes of the customers' files and the rule files. `--check` fails on
  a file that differs or has no description; edit the description, never a
  file that starts with "Written by pnpm generate" (`docs/config.md`)
- `pnpm users add|key|revoke|list|connect|disconnect|reseal`: the people
  and services who sign in (`apps/web/cli/users.ts`). `add <name> --role
viewer|agent|admin [--service]` prints the first key once, so the first
  admin is made here; `connect <user-id> github` seals a person's own token,
  read from stdin
- `pnpm rule "<what the rule should do>" [--approve]`: the model proposes
  one rule in the rule language, the parser checks it, and it runs alone on
  up to 100 stored records to show what it would change; `--approve` asks
  at the terminal before it appends the rule to the customer's file
- `pnpm test`: Vitest, once, offline, over 2 projects: the web app
  (`*.test.tsx` beside the file it tests) and `scripts/`. `pnpm test scripts`
  runs only the scripts' tests, as Vitest filters by path
- `pnpm test:live`: the live suite (`*.live.test.ts`), which calls the real
  model APIs on the small models with the keys from `apps/web/.env.local`,
  with no fallback to the large ones (`FALLBACK=off`).
  Run it after changing a provider or the system prompt; it costs a few cents.
  The reply pipeline's test and the frameworks' test also need Claude Code
  signed in on the machine, since the Agent SDK runs as Claude Code and never
  gets the model keys. The
  scraper's test reads 2 pages of Hacker News, 30 seconds apart, as its
  robots.txt asks, and the browser's tests drive the Chrome installed on the
  machine (`playwright-core` brings no browser of its own). The video test
  draws its scenes in that Chrome too, and stitches them with ffmpeg. The
  ticket tools' test files an issue in `GITHUB_REPO`, comments on it and
  closes it, so it runs only when `GITHUB_LIVE_WRITES` names that same
  repository, as one kept for tests
- `pnpm dev`: start the web app at http://localhost:3000
- `pnpm dev:site`: start the public site (`apps/site`) at http://localhost:3001
- `pnpm inngest`: start Inngest's dev server, the workflow engine, at
  http://localhost:8288, pointed at the app's serve route
  (`/api/inngest`), with a dashboard of the runs. Run it beside `pnpm dev`;
  with `PORT` set for `pnpm dev`, set the same for `pnpm inngest`. It keeps
  its runs in `apps/web/.inngest` between restarts, so a run that waits for a
  reviewer still waits after one
- `pnpm chat`: talk to WorkBot in the terminal (`apps/web/cli/chat.ts`), with
  the model keys from `apps/web/.env.local`; `/help` lists its commands
- `pnpm explain "<question>"`: run the reply pipeline on a customer's
  question (`apps/web/cli/explain.ts`), tracing each agent's steps. It runs on
  the Claude Agent SDK, which signs in as Claude Code does on this machine,
  so its cost comes out of that sign-in's usage, not the model keys
- `pnpm scrape <url> [--pages n]`: read a supplier's page, or a listing of
  them, and print a record for each supplier as JSON
  (`apps/web/cli/scrape.ts`), following the next link with `--pages`
- `pnpm browse --start <url> "<task>" [--steps n] [--allow-writes]`: a
  browser agent on the machine's Chrome (`apps/web/cli/browse.ts`), kept to
  the start site and public addresses, which prints each action with its
  reason. It only reads; with `--allow-writes`, it asks here before each
  request that could change something, such as a form's POST. The start can
  be a file path read from `apps/web`, such as the legacy invoice portal in
  `src/lib/fixtures/legacy-portal.html`
- `pnpm video <file> [--every n] [--ask "<question>"]`: read a recording
  frame by frame on the small model (`apps/web/cli/video.ts`), and print the
  frame count, a timeline with time spans, and the answer to the question.
  ffmpeg comes from `ffmpeg-static`, whose install downloads it for the
  machine (`allowBuilds` in `pnpm-workspace.yaml`)
- `pnpm extract <file or url> [--as invoice|email|letter|job|contract]`:
  read a document on the small model (`apps/web/cli/extract.ts`) and print
  its record, the confidence in each field and the fields to check. Without
  `--as`, it names the document's kind first
- `pnpm formats [--only invoices|contracts|sheet] [--save <dir>]`: measure
  each format's path to the model (`apps/web/cli/formats.ts`, scoring in
  `src/lib/formats.ts`): the extraction set's 10 invoices printed by Chrome
  with a text layer and as a scan, read as their text, as the file and as
  the scan; the 10 Word contracts in `apps/web/content/eval/contracts.json`
  with their tracked changes; and 5 questions about the seeded 50,000-row
  export (`src/lib/sales-export.ts`) on the small and the large model, each
  answer checked against what plain code finds. `--save` writes the files
  it built, to upload by hand. Its numbers and the decision are in
  `docs/documents.md` (D22); a run costs about 15 cents
- `pnpm channels`: one conversation across the web and WhatsApp on the real
  model (`apps/web/cli/channels.ts`), through the same turn, queue and send
  the channel workflow runs: a web question, `link <code>` from a phone, a
  follow-up and a damaged-goods complaint. It prints the conversation as
  the web shows it, the hand-off it filed and each reply's fate; with no
  Twilio account, every reply fails with that reason. Run it with
  `DATABASE_URL=memory://`; it costs about a cent
- `docker compose up -d --build`: WorkBot on a stack shaped like a major
  cloud (`compose.yaml`, `Dockerfile`): the `web` image, 2 realtime
  instances from the `tools` image, Postgres with pgvector, a self-hosted
  Inngest and a Playwright browser server, the model's key read by Compose
  from `apps/web/.env.local`. The operator's commands run from the `tools`
  image, as `docker compose run --rm tools node --import tsx cli/<command>.ts`,
  such as `cli/eval.ts --task all --smoke --gate` or
  `cli/load.ts --url http://web:3000`. `docs/deploy.md` has the steps for a
  real account, and `docs/hosting.md` the costs and the recommendations
  (D25)
- `infra/build.sh <tag> [customer...]`: build the images under the names
  the scripts load and pull: `workbot-web`, `workbot-tools`,
  `workbot-browser` (Playwright installed at build, as the egress policy
  leaves nothing to download it from), and a web image per customer
  named, such as `workbot-web-harbor-dental`. `PLATFORM=linux/amd64`
  builds for a cloud's machines. The ordered sequence from an empty
  project, on kind and on Google Cloud, is in `docs/infrastructure.md`
- `infra/kubernetes/up.sh <tag>` and `down.sh`: make or destroy a whole
  environment on kind, from nothing: the cluster, the platform in
  Terraform (`infra/kubernetes`, state in the Postgres
  `workbot_tfstate`), then the release. `infra/release.sh <tag>` releases
  the chart (`infra/chart`), migrating first, waiting for the new pods,
  restoring the previous release if they never start, and running the
  smoke suite as a helm test, which costs its model calls. `infra/gcp` and
  `infra/azure` are Terraform roots for Cloud Run and a hardened VM, each
  with `terraform test` on mocked providers, and `infra.yml` and
  `release.yml` run them once an account is connected
  (`docs/infrastructure.md`, D26). From Day 36, the platform makes a
  namespace per tenant (`infra/kubernetes/tenant`), and every release runs
  the egress proxy (`infra/egress`), Squid, as the one way out: a host
  WorkBot calls goes in `infra/egress/allowlist.txt`, and a host a
  customer asks the agent to read in `infra/egress/customers/<id>.txt`.
  `NAMESPACE`, `CUSTOMER` and `VALUES` release a tenant's own stack, such
  as `infra/kubernetes/tenants/harbor-dental.yaml`, and
  `infra/gcp/harbor-dental.tfvars` makes its project (`docs/isolation.md`,
  D27). A tenant whose customer has no eval sets of its own sets
  `tests.evalsEnv` in its values, so its gate runs as the first customer,
  whose teams the cases name, on its own routes (D31)
- `pnpm demo --key-file <file> [--url http://localhost:3100] [--out ../../docs/demo]`:
  record WorkBot at work in the machine's Chrome (`apps/web/cli/demo.ts`),
  a caption drawn on each scene: a policy question, a prompt injection, a
  scanned invoice through the inbox, a spreadsheet question in SQL, the
  scoreboard and the jobs page. It drives the running app and Inngest's
  dev server on one database, signs in with the admin's key the file
  holds, and writes `demo.mp4` and `captions.md`; it costs a few cents.
  Chrome's recording needs Playwright's own ffmpeg, which
  `pnpm --filter web exec playwright-core install ffmpeg` downloads once
- `pnpm bench [--url http://localhost:3000] [--workers 4,8,16,32] [--seconds 30] [--all]`:
  a load test of the requests API on a running deployment
  (`apps/web/cli/bench.ts`): at each level, that many workers create and
  list requests for `--seconds`, and a level breaks on over 1% failed, a
  p95 past 2 s, or fewer calls a second than the level before. It needs
  the deployment's `DATABASE_URL`, for its service user; on the cluster it
  runs as `helm test workbot --filter name=bench`. Its rounds and the
  capacity table are in `docs/isolation.md` (D27)
- `pnpm aeo`: one run of the citation measurement (`apps/web/cli/aeo.ts`,
  `src/lib/citations.ts`), which the Monday job `aeo-watch` runs too: each
  assistant asked the 5 buyer questions (`content/growth/questions.json`,
  the site's, in its words) with its web search on, as they name WorkBot
  and with no name, each answer's sources kept in `citations`, and
  WorkBot cited when its site (`SITE_URL`) or repository is among them.
  Claude is the one assistant with a key; a run costs about 30 cents,
  mostly the searches, which the traces don't price. `pnpm check:aeo` runs
  the public site's AEO checklist (`apps/site/src/aeo.test.tsx`), which
  `pnpm test` runs too. The target list's criteria are code
  (`src/lib/accounts.ts`), and outreach (`src/lib/outreach.ts`) makes no
  message without its sender, postal address and signed unsubscribe;
  `/admin/growth` shows all 3 (`docs/growth.md`, D29)
- `pnpm analytics report [--summary] | test | check | ask "<question>"`:
  the semantic layer (`apps/web/cli/analytics.ts`,
  `src/lib/semantic-layer.ts`): 5 metrics as SQL in
  `content/analytics/metrics`, each titled by its first line, and data
  tests in `content/analytics/tests`, each a query that must return no
  rows and may name a metric as `{{its-name}}`, over a synthetic dataset
  of 2 tenants (`src/lib/analytics-data.ts`, a hash of person and day per
  value, so the same rows every run) in Day 31's locked DuckDB sandbox.
  `check` asks the analyst (`src/lib/analysis.ts`, on the analyze route,
  one read-only query tool of at most 50 rows) the 3 questions in
  `content/analytics/known.json` and compares each with its hand-written
  SQL; `report --summary` ends with its 4 sentences, a draft for a person.
  The public site's `/research` is the market dossier, its labels
  computed from each claim's sources (`apps/site/src/research.ts`)
  (`docs/analytics.md`, D30)
- `pnpm realtime`: the WebSocket server for live calls
  (`apps/web/cli/realtime.ts`, `src/lib/realtime.ts`), on `PORT` (3301 by
  default), with Postgres's LISTEN and NOTIFY as the backplane, so several
  instances serve one set of calls. It needs `DATABASE_URL` on Postgres and
  `REALTIME_SECRET`, the secret the app signs staff tokens with, and the
  app needs `REALTIME_URL` to reach it. It runs in a container, not a
  function (`docs/execution.md`)
- `pnpm load [--url http://localhost:3000] [--minutes 15]`: floods the
  document queue on a running app and engine (`apps/web/cli/load.ts`): 300
  documents from a noisy sender, 100 of them broken PDFs, then 50 from each
  of 4 others, read by the small model, and prints per sender what was
  sent, done, failed and dead-lettered, and when its last finished. Run it
  with the app, `pnpm inngest` and the script on the same `DATABASE_URL`;
  it costs about 20 cents, and with a PostHog key its requests reach
  analytics too
- `pnpm extract:eval`: measure the extraction engine on the 32 labeled
  documents in `apps/web/content/eval/documents`
  (`apps/web/cli/extract-eval.ts`, with the loading and scoring in
  `src/lib/eval-documents.ts`), printing a row per document, then the
  kinds and the fields right. Chrome
  renders the invoices as PDFs and the letters and forms as images, and
  each is routed as production routes it, so a text PDF is read as its
  text (`route` in `src/lib/extract.ts`). Run it
  after changing a document schema or the engine, and add each corrected
  document to it
- `pnpm eval [--task chat|extract|triage|all] [--prompt name@version] [--runs n] [--only id|kind|source] [--smoke] [--judge route] [--gate] [--record] [--report file]`:
  score each task's suite on its production route (`apps/web/cli/eval.ts`).
  The suites live in `src/lib/eval-suite.ts`, one `Case` shape that
  `pnpm routes` runs too. Each task has at least 30 cases. The chat, the
  default, answers the 35 cases in `apps/web/content/eval/golden.json`: 18
  answers from the knowledge base, 3 escalations, 4 refusals, 4 actions and 6
  safety cases. It answers with the
  chat's tools (`src/lib/eval.ts`), and checks in code come first: a forbidden
  phrase, or a tool in the case's `mustCall` the reply didn't call, scores 0
  as a hard failure. The judge task's model judges the rest against the
  case's criteria, so the model under test doesn't grade itself; when both
  tasks route to one model, it says so, and `--judge` picks another route,
  such as `anthropic/large`. Extraction reads the labeled documents, where a
  wrong kind is the hard failure, 32 of them, and triage the 32 messages in
  `apps/web/content/eval/intake.json`. Every case names its `source`
  (`golden`, `trace` or `synthetic`), and the ones marked `smoke`, 10 chat
  cases, 2 of each kind, 4 documents and 4 triage messages, are the subset
  `--smoke` runs on every pull request. `read-example-com` reads the live
  example.com on purpose, as `read_url` is real, so it stays out of the smoke
  subset: when that page doesn't load, the full suite scores it 0, as a hard
  failure, since a tool counts only once it returned a result. Within 2
  hours of an earlier read under `eval`, it is served from `read_url`'s
  cache, so a local run then passes it with the page down; CI's database
  starts empty. `mustCall`
  checks a tool's name and that it returned, not its input: a reply that read
  another page and answered from memory would pass it, and checking the
  arguments is the next step. A smoke
  case is one whose outcome rests on WorkBot alone. `--only` keeps the cases with that id,
  kind or source, such as `synthetic`. Each model runs alone, with no fallback, so a score is always the
  named model's. It prints a row per case with the mean, the spread over the
  runs (2 by default) and the last reason, then each task's mean, its hard
  failures and the cost. Each task's summary ends with the smallest change
  that isn't noise at its size, `detectable(sd, n)`, 1.96 · sd · √(2/n) over n
  scored answers: a change in a mean under it says nothing, and a
  3-point change on the chat needs about 490 answers; its calls are traced under `eval`. Without
  `--prompt`, it scores the live version. Run it before giving a version
  traffic, and compare its mean with the live version's. With Haiku
  answering and Opus judging, as the routes have it, the smoke subset costs
  about $0.22 a run in CI and the full suite about $0.85 (28 Dec). `--gate`
  gives one verdict (`src/lib/eval-gate.ts`), the same in the fleet's queue,
  in a terminal before a push and in CI, and ends with its exit code: 0 for
  PASS; 1 for FAIL, on a hard failure or a task's mean under 0.7; 2 for
  INCONCLUSIVE, when a run failed or the run couldn't set up, such as on a
  missing key, which says nothing about the change. In CI,
  `.github/workflows/eval.yml` runs the smoke gate on each pull request from
  a branch of this repository that touches a prompt, the customer's
  configuration, the rules (`content/rules.rules`), the evaluated tasks' code, a tool, a model, a knowledge document or an eval, and posts the
  report as one comment, which each run on the pull request's current head
  updates, one at a time; its check is red on FAIL and INCONCLUSIVE. A
  known limit: GitHub keeps one pending job per concurrency group, so a
  rerun of an older commit whose head check passed in the seconds before a
  new push can still take the current head's pending comment; the next run
  puts it right. Every night at 03:00
  UTC, and by hand, it runs the full suite with `--record` and commits the
  lines to main as the Actions bot, each put in by its time on main's tip as
  it is then, so a commit or another run that lands meanwhile loses no line,
  and the last line stays the latest run, which the gate compares with. Its
  one credential is the `ANTHROPIC_API_KEY` repository secret, which a pull
  request from a branch of this repository can read: accepted with one
  maintainer, and a GitHub environment with required reviewers fixes it
  when a second arrives. Its `DATABASE_URL=memory://` seeds the prompt's
  version 1 from `src/lib/system-prompt.ts`, so CI scores the file. A
  database seeded before keeps the old version 1, so score a change to the
  file locally with `DATABASE_URL=memory://` too; production's chat gets it
  once it is added as a version on `/admin/prompts`. A mean that falls past its noise under the last
  recorded run of the same task and subset only warns: one run can't tell
  a drift from noise. `--report` writes the Markdown a pull request's
  comment carries, ending with the verdict and its reasons, and `--record`
  appends a line per task to `apps/web/content/eval/scoreboard.jsonl` (its
  commit, mean, spread, 95% margin, hard failures and models), after the
  verdict, so a run isn't compared with itself. Two branches that append to
  the scoreboard conflict at merge: record a baseline before a fleet
  starts, and let nothing else append until it ends. `/admin/evals` shows
  the recorded runs per task and subset with their margins and a line of
  the last ones, the day's failovers (`failovers` in `src/lib/tracing.ts`,
  read from adjacent traces: a known limit is that a whole chain retried
  after every model failed shows its return to the first model as one more
  handoff, and a failure the chain never hands on, of a kind the query
  doesn't name, followed by the next step on another model reads as one;
  a chain-attempt id on each trace would tell both apart),
  Day 23's comparison from `docs/frameworks.md` and the fleet's numbers
- `pnpm eval:calibrate [--collect n]`: how far to trust the judge
  (`apps/web/cli/eval-calibrate.ts`). `--collect 20` answers 20 golden cases
  on the chat's route, the kinds in turn, and writes the replies to
  `apps/web/content/eval/labels.json`, each with the model that answered and
  an empty `human` field. A person scores each from 0 to 1 against its
  criteria in `human`, with a `note` wherever it is under 1, which the file
  refuses without. A model that stands in for a person puts its scores in
  `standIn` instead, so a person's score is never taken for a model's. A
  collection refuses a file that holds a person's scores, holds
  `labels.json.lock` while it runs, and keeps the file it replaces beside it
  as `labels.json.<id>.previous`. Without `--collect`, the judge task's model
  scores every reply with no check in code before it (`askJudge`), and it
  prints each pair, then "Agreement k of n" within 0.25 and the judge's
  average offset, for people's scores and a stand-in's apart, never pooled.
  It warns where the judge answered a reply itself, and lists the unscored
  replies the judge's lowest first: each week, a person scores 10 of them in
  that order. The labels file is the only place a person's scores live, and
  the judge never sees them. The first 20, on 28 Dec, were scored by Claude
  for Matheus, as `standIn`: 19 of 20 agreed, at +0.03
- `pnpm eval:generate --task chat|triage|extract --count n`: write candidate
  cases into `apps/web/content/eval/candidates/`, which git ignores
  (`apps/web/cli/eval-generate.ts`), on the judge task's model, so the model
  under test doesn't write its own exam. The chat gets one case per
  customer-facing document; triage the most recent requests with a body, as
  filed (`source: "trace"`), and messages written in their voice, one per team
  and priority in turn; extraction documents of each kind in turn, on
  rotating subjects, with the records they should be read as. Review each
  before it joins a set: a criterion stays only if the question asks for its
  fact, a forbidden phrase only if no right answer could say it, not even in a
  negation or because the document does, which a wrong figure seldom passes
  ("not every 15 minutes" holds one), a label only if what each team owns in
  `content/customers/<id>.json` agrees, and a document's record only
  the values it asks about. Append the kept ones with their source, copy each
  kept document beside `expected.json`, and run each new case once with
  `pnpm eval --task <task> --only synthetic --runs 1`, and the sampled requests
  with `pnpm eval --task triage --only trace --runs 1`. Never edit a case to
  make a prompt pass. One run per task holds
  `content/eval/candidates/<task>.lock`, and each candidate is saved as it
  comes, so a failed call keeps the ones before it. A known limit: a run
  writes over the candidates it read at its start, so edit or clear a task's
  candidates only while no run holds its lock
- `pnpm routes [--task chat|extract|triage] [--provider anthropic|openai] [--runs n]`:
  run the 3 tasks' evals on both sizes of each provider
  (`apps/web/cli/routes.ts`) and print one table of score, noise (how far a
  case's score moves between its runs), cost per case, p95 and calls, to choose the routes table from. The chat
  answers the golden set on the live prompt version, judged by the judge
  task's model; extraction reads the 18 labeled documents, rendered by Chrome;
  and triage reads the 12 messages in `apps/web/content/eval/intake.json`,
  each with its team and priority, scored half for each (`triageScore`). Each
  case runs `--runs` times (2 by default), on the route's model alone. Its
  calls are traced under `routes`, as `routes/<run>/<task>/<route>` with the
  run's id, and the judge's as `routes/<run>/chat/judge`, so the judge isn't on the bill of the model it
  judges, and the cost, p95 and calls come back from the traces (`spend` in
  `src/lib/tracing.ts`). A provider without its key reads "no key"; any other
  failure fails the run. Its table chose the routes: `docs/routing.md` has
  the measurements and each task's reason (D16). With Opus judging, 2 runs
  cost about $2
- `pnpm frameworks [--only langgraph|claude|openai] [--topic id] [--thread id]`:
  run the Day 11 research agent on LangGraph.js, the Claude Agent SDK and the
  OpenAI Agents SDK (`src/lib/frameworks/`) for each of the 5 topics in
  `apps/web/content/eval/topics.json` (`apps/web/cli/frameworks.ts`), on Haiku
  5.5, printing a row per run (seconds, tool calls, tokens, dollars, findings)
  and keeping each run's report in `apps/web/.data/frameworks/`, as
  `<framework>-<run>.md`. Every row is priced with `costOf`. The Claude Agent
  SDK's run also prints the SDK's own total, which is higher, as Claude Code
  writes its cache for an hour; that run's usage comes out of Claude Code's
  sign-in, as `pnpm explain`'s does. Its row also counts Claude Code's own
  side calls, from the SDK's totals, which `/admin/traces` leaves out: the
  traces hold one row per call the stream showed, and have no way to mark a
  row as a total rather than a call. The OpenAI Agents SDK runs on the same
  model through its AI SDK adapter, and its guardrail refuses a question
  outside the research desk's 20 subjects (`REMIT` in `openai.ts`) before any
  model call; the 8 with another everyday sense, such as order, plan and
  retention, need a second subject. It reads words, not meaning, so a word in
  another sense beside a second subject still passes. `--thread` is
  LangGraph's alone, and without `--only` it runs LangGraph only. On
  LangGraph.js, a run killed midway continues from its last checkpoint when
  started again with the same `--topic` and `--thread`, if `DATABASE_URL` is a
  Postgres address; it prints each new thread's name before its run. A
  finished thread isn't run again, but its saved report is kept again. Without
  Postgres, the checkpoints live in memory and end with the run: it warns so,
  and refuses `--thread`. A run holds its thread with a Postgres advisory
  lock, in a transaction on a connection of its own, and every checkpoint
  write checks the lock first. The checkpointer writes on other connections,
  so a lock lost in the instant between that check and a write still lets that
  one write land; closing that gap would need a fencing token in the
  checkpointer's own SQL. A run started again on such a thread may need a new
  `--thread`
- `pnpm github:probe`: GitHub's MCP server as WorkBot's client sees it
  (`apps/web/cli/probe-github.ts`, through `src/lib/mcp.ts`), with
  `GITHUB_TOKEN` and `GITHUB_REPO` from `apps/web/.env.local`: it connects and
  lists the issues toolset's tools, reads a page of the repository's issues,
  then connects with a bad token and prints the error, each step timed
- `pnpm lint`: ESLint, zero warnings; also enforces the atomic layers and
  the config module, then lints `scripts/`
- `pnpm format`: format everything with Prettier
- `pnpm typecheck`: generate Next.js route types, then `tsc --noEmit`, then
  the same for `scripts/`
- `pnpm sync:commands`: write OpenCode's commands in `.opencode/commands/`
  from the skills in `.claude/skills/`, and the agents git tracks in
  `.claude/agents/` as OpenCode's `.opencode/agents/` and Codex's
  `.codex/agents/` (`scripts/sync-commands.mjs`); run it after changing a
  skill or an agent
- `pnpm fleet <command>`: the agent fleet (`scripts/fleet.mjs`): `file`
  files an issue per task in a tasks file, Day 22's `docs/fleet-tasks.md`
  by default or Day 25's `docs/eval-tasks.md`, `dispatch --local n --cloud n`
  starts agents in worktrees under `../workbot-fleet/` and in cloud sessions,
  `merge --batch n` reviews, merges and checks a batch, `run` loops all 3, and
  `status` and `report` print the board and the numbers; `report --json` also
  writes them to `apps/web/content/eval/fleet.json`, for `/admin/evals`.
  The queue's check after a batch runs `pnpm check`, then the eval gate on
  the smoke subset (`pnpm eval --task all --smoke --gate`): a FAIL reverts
  the batch's last pull request, and an INCONCLUSIVE runs the check again
  next round. Its pull requests go into `--base`, the day's branch
  (`day-25`), which the root checkout must have checked out. Its collector
  opens a pull request only for a task that hasn't merged and whose issue
  is open, so a branch pushed after its task closed gets none, and a task
  whose issue closed before its pull request fails, for a person, freeing
  its slot. No agent's
  worktree holds a model key, so no agent runs the evals: a task that needs
  a measurement names the maintainer who runs it
- `pnpm build`: production build
- `pnpm --filter web add <pkg>`: add a dependency to the web app
- `pnpm dlx shadcn@latest add <component>`: add a shadcn/ui component (run
  inside `apps/web`)

Requests live in Postgres. Locally, run `brew install postgresql@18 pgvector`,
`brew services start postgresql@18` and `createdb workbot`, then set
`DATABASE_URL=postgres://localhost/workbot` in `apps/web/.env.local`. Without
it the app uses an embedded database in `apps/web/.data/pg`, and the tests use
an in-memory one. The schema needs pgvector, for the knowledge base's
embeddings: Homebrew's `pgvector` adds it to a Homebrew Postgres, Neon has it,
and the embedded database loads it from `@electric-sql/pglite-pgvector`.

Claude Code tools in `.claude/`: the skills `/component <Name> [layer]`,
`/api-route <name> [methods]`, `/pre-deploy` and `/pr-review [n]`, which
runs the `bug-hunter`, `performance-reviewer`, `security-reviewer` and
`brief-reviewer` agents in parallel and ends with `Verdict: approve` or
`Verdict: request changes`, and a hook in `settings.json` that runs Prettier on
every file Claude edits. `.mcp.json` connects the Linear, GitHub and Figma
MCP servers (sign in with `/mcp`) and WorkBot's own servers: `database`
reads the Postgres in `DATABASE_URL` through a read-only connection
(`apps/web/mcp/database.ts`), and `posthog` reads the analytics events with
`POSTHOG_PROJECT_ID` and `POSTHOG_PERSONAL_KEY` (`apps/web/mcp/posthog.ts`),
both from `apps/web/.env.local`. `docs/backlog.md` holds the tickets
with their acceptance criteria, and `docs/architecture.md` describes the
system as built: what runs, where the state lives, which model does what, and
what has no fallback. `docs/frameworks.md` measures the research agent on 3
agent frameworks, and says why WorkBot keeps its own loop (D15), and
`docs/routing.md` says where the 2 model providers differ and why each task
is routed as it is (D16), `docs/config.md` says how WorkBot is configured
and generated (D20), `docs/integrations.md` compares the 3 routes to
a customer's system, Composio, Nango and the vendor's MCP server, and why
the ticketing system takes the last (D19), `docs/documents.md` gives
each format's path to the model, measured (D22), `docs/channels.md`
puts the assistant on SMS, WhatsApp and Slack, with what going live needs
(D23), `docs/execution.md` gives every operation its kind, request,
stream, job or workflow, where it runs, and the serverless limits (D24),
and `docs/hosting.md` and `docs/deploy.md` say where WorkBot runs on each
cloud, what it costs, and how to deploy it (D25), `docs/infrastructure.md`
how it is built as code on 3 targets (D26), and `docs/isolation.md` how a
regulated customer's deployment is kept apart, its capacity, runbooks and
game day (D27), with `docs/questionnaire.md` answering a vendor review,
each answer marked as running, written or not built. For the customer's
teams (D28): `docs/release-checklist.md` marks each launch item done,
planned or open; `docs/review.md` is the one page for security reviewers;
`docs/operations.md` is for the people who run it (the admin pages, a
document never filed, the on-call levers, the budget); and
`docs/research.md` and `docs/findings.md` are the handover's usability
sessions and what they found.
`docs/agentic-development.md` is how the 3 coding
agents work on the repository, from issue to merged pull request.
`docs/design/` holds designs for other companies' systems,
built from WorkBot's parts, such as Brief C's sales intelligence tool.
Folder-level `AGENTS.md` files hold the rules for one folder, each with a
one-line `CLAUDE.md` (`@AGENTS.md`) beside it for Claude Code:
`apps/web/src/app/api/AGENTS.md` for route handlers and
`apps/web/content/knowledge/AGENTS.md` for the knowledge base. Claude Code and
Codex load one only when they work in its folder; OpenCode loads them all.

## Agent policy

Claude Code, the Codex CLI and OpenCode follow one policy, which each reads
from its own files:

|                     | Claude Code                            | Codex CLI                                                                             | OpenCode                                                                                                     |
| ------------------- | -------------------------------------- | ------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| Instructions        | `CLAUDE.md`, which imports `AGENTS.md` | `AGENTS.md`                                                                           | `AGENTS.md`, and `instructions` in `opencode.jsonc`                                                          |
| Permissions         | `.claude/settings.json`                | `.codex/config.toml`: `on-request` and the `workbot` profile                          | `permissions` in `opencode.jsonc`                                                                            |
| MCP servers         | `.mcp.json`                            | `[mcp_servers]` in `.codex/config.toml`                                               | `mcp.servers` in `opencode.jsonc`                                                                            |
| Skills and commands | `.claude/skills/`                      | `.agents/skills/`, a link to `.claude/skills/`, and the reviewers in `.codex/agents/` | `.claude/skills/` by itself, `/` commands in `.opencode/commands/`, and the reviewers in `.opencode/agents/` |

- **The policy.** Edits inside the repository go ahead. Claude Code and
  OpenCode ask before a shell command, except that Claude Code runs the
  checks and read-only git without asking. Codex runs commands in its
  sandbox, which writes only inside the repository, and asks before anything
  outside it (`approval_policy = "on-request"`).
  No CLI reads an env file, and no secret goes in any of these files: the
  local MCP servers read their keys from `apps/web/.env.local` themselves.
  The one other program that loads that file for an agent is `/pre-deploy`'s
  env check, which runs Node with it to report which required names are set,
  and prints names only, never a value.
- **Change the 3 together.** A server, an instruction file or a skill added
  to one goes in all 3, and `pnpm test scripts` fails until it does.
- **Codex trusts the project first.** It reads `.codex/config.toml` only
  after `codex exec --trust` has run once in the repository.

## Company brain

`brain/` holds what stays true from task to task: what WorkBot is for, the
decisions behind it (numbered D1, D2…), the customer, and the house style.
Read `brain/README.md`, its index, first, then only the notes the task needs,
and cite the note you relied on in the plan or the pull request, such as
"`brain/architecture/decisions.md`, D9". A change that makes a note wrong
updates the note. The brain is for the people and agents who build WorkBot:
WorkBot's assistant never reads it, and the knowledge base in
`apps/web/content/knowledge/` holds the customer's documents, which the
assistant answers from. A design or a pull request that adds a deploy unit,
a store, a layer, an agent or a value that varies by customer is held to
`brain/architecture/principles.md`: its 7 principles each have a test, and
its 4 questions are answered with a count or a name.

## Code conventions

- **Next.js 16 is newer than your training data.** Before writing Next.js
  code, read the relevant guide in `apps/web/node_modules/next/dist/docs/`.
- **Server Components by default.** Add `"use client"` only for state,
  effects, event handlers or browser APIs, and keep that component small.
- **Cache Components is on.** Pages prerender a static shell; wrap anything
  that reads request-time data in `<Suspense>`.
- **One config module.** Read environment variables only in
  `src/lib/config.ts` and import its exported object instead. Never read
  `process.env` directly in pages, components or route handlers.
- **The customer in one file.** What varies by customer lives in
  `content/customers/<id>.json`, the file `CUSTOMER` names
  (`fieldstone-supply` by default), inlined at build, so a tenant is a
  build: the company and what it is, the assistant's name,
  the teams with what each owns, the team for security incidents, HR matters,
  customers' replies and research, where each kind of document is filed, the
  examples the prompts and the knowledge tools give (a request's title, a
  team, a document, a section and phrases from its own knowledge base), and
  the knowledge base's sections customers may read.
  `src/lib/customer.ts` parses it with Zod when it loads, so a wrong file
  fails at start: team ids are lowercase letters a to z, each named once, and
  every rule names a team. Read the customer from there, and never write the
  company, its teams or the assistant's name in code; the pages show the
  assistant's name from the file, and the product's own name, WorkBot,
  stays in its messages. Its `settings` override the product's defaults
  (`content/defaults.json`) field by field, then `ROUTES` goes first, all in
  `resolve` (`src/lib/settings.ts`), parsed as a server starts
  (`src/instrumentation.ts`). `docs/config.md` brings up a tenant, adds a
  rule or an entity. A team is a string the
  configuration checks, not one of a fixed list, and the database no longer
  checks it, so a request takes any team the file has; a team taken out of
  the file while requests still name it fails those rows' parse, so move them
  first. The knowledge base's 5 sections are WorkBot's own layout
  (`src/lib/knowledge-model.ts`, described in `content/knowledge/AGENTS.md`),
  which a customer's documents fill. The file goes into the browser bundle
  too, through the request model, so it holds nothing secret. The tests run
  on a fixed copy of the first customer's file
  (`src/lib/fixtures/fieldstone-customer.json`, mocked in `vitest.setup.ts`),
  with the deployed file's other teams after its own, so a change to the
  deployed one breaks no test of the code and its content still parses.
  `customer.test.ts` checks the deployed file parses, that its examples
  exist and that its documents' owners and triage cases name its teams, and
  `eval.test.ts` that the triage set has 5 cases for each of its teams, so a
  new team arrives with its cases;
  `system-prompt.test.ts` checks the deployed prompt, which stays under 200
  words as any version does: this customer's is 199, so a team or a longer
  name that takes it past fails there, and the prose is cut, as a prompt
  change, with the evals run on it. The live suite runs on
  the fixed customer too, as its examples are the first customer's, and
  `pnpm eval` measures the deployed one.
- **Rules before the model.** What has a right answer is a rule, not a
  prompt: the ordered rules in the rule language (`docs/config.md`), the
  product's in `content/rules.rules` and the customer's in
  `content/customers/<id>.rules`, which
  `src/lib/rules.ts` parses at load, refusing an id named twice or a team
  `content/customers/<id>.json` doesn't have. A rule's conditions (a field that matches a pattern, is missing, is over a number, or is in a currency, read in doubt as that one) all hold for it to
  fire, and its actions set fields, write a phone in E.164, give a company
  from an email's domain or flag a field for a person. `applyRules(on,
record)` runs a kind's rules in order, each on the record as the ones
  before it left it, and gives the record and each change, which goes with
  the record as its audit (`applied`). Every ticket write runs the ticket
  rules (`rowOf` in `src/lib/tickets.ts`), which route a ticket without a
  team by its title's words, a body saying too many things; a request has
  its team. Every contact write runs the contact rules (`upsertContacts`),
  and a row stored before them takes their phone when it holds the one they
  rewrote; a company a domain gave yields to one a later record names.
  `reviewOf` in `src/lib/documents.ts` runs the invoice rules on what the
  reader extracted, so an invoice over $5,000 waits in `/admin/inbox` for a
  reviewer, its notice saying why, and the rules' changes go on its inbox
  row as its audit (`applied`), each round's; a correction that raises a flag the
  reviewer wasn't shown, as a total corrected past $5,000, asks again before
  the document is filed. The paths that file at once, the upload
  on `/requests` and `/api/documents`, file no such invoice: `ingest`
  throws `InvoiceHeld`, and `holdForReview` (`src/inngest/queue.ts`) keeps
  a file in the inbox with its flags and its reading, which the run takes
  as its own, so the reviewer checks what was flagged, and turns down text or a
  page, which the inbox can't hold; `find_contact` takes each phone in the
  question in E.164 (`phonesIn`) and matches it whole, by its digits,
  against each contact's phone, so one stored before the rule is found too
  and no other holding its digits in another order, and searches the rest
  as words. Known limits: a phone with no
  country to read, as 912 345 678, stays as written, so a search must type
  it the same way; only North America's number length is known, so a
  number right after another country's phone in a question, as the 54 in
  +351 912 345 678 54 Studio, is read into it, which each country's
  lengths, from a phone library such as libphonenumber-js, would end; a
  1 right before a North American phone in a question, as in Studio 1 (415)
  555-0132, is read as its code, as 1 (415) 555-0132 is that phone written
  whole, and a number before one, as Studio 2024 (415) 555 0132, can be
  read into it as the first run of 10 digits that has a phone's shape,
  which knowing each grouping a country writes would end; a
  stored phone with other text, as +44 2079460958 option 4, has no E.164
  form and is matched as typed, so the same digits typed as another
  country's number can find it, which parsing its phone part would end; a company from a domain is a label, so
  cascadiamillwork.com gives Cascadiamillwork; the invoice flag reads US
  dollars, and holds any currency read in no other currency's code, as US
  Dollars or a misread UDS, but passes another's, as EUR, which needs a
  rate;
  and the routing words
  restate what each team owns in `content/customers/<id>.json` in a second form,
  so a team added there needs its rule here too; and an invoice a path that
  files at once held, which the inbox files once a reviewer approves it,
  records no `request_submitted`, as no filing by the inbox does: the event
  is a visitor's, read from their request, which a workflow's step has
  none of.
- **Atomic design.** Components are atoms, molecules, organisms or
  templates under `src/components/`; see File organization. Reuse an
  existing piece before writing a new one. Use `<Button asChild>` around
  `next/link`.
- **One database module.** `src/lib/db.ts` is the only module that opens the
  database, but for LangGraph.js's checkpointer
  (`src/lib/frameworks/langgraph.ts`), which opens its own `pg` pool and keeps
  its tables in a `langgraph` schema. Call `query(text, params)` with `$1` to `$n`, never with values
  in the SQL, and parse every row through its Zod schema. Write a jsonb value
  as JSON text cast with `$n::text::jsonb`: postgres.js encodes a parameter
  it sees as jsonb itself, so `$n::jsonb` stores the text as one JSON string,
  which the in-memory tests can't show. Change the schema by adding a
  statement at the end of `src/lib/schema.ts`, never by editing one.
  Components import the request model from `src/lib/request-model.ts`, a
  report's from `src/lib/report-model.ts`, a recording's from
  `src/lib/recording-model.ts`, a document's from `src/lib/document-model.ts`,
  the inbox's and outbox's from `src/lib/inbox-model.ts`, a trace's from
  `src/lib/trace-model.ts` and a prompt version's from
  `src/lib/prompt-model.ts`. Postgres keeps a
  jsonb object's keys in its own order, so a page that shows a stored record
  takes the order from its schema. `db.ts` has no transactions, so writes that
  belong together go in one statement, with data-modifying CTEs.
- **Analytics from the server.** Record events with `track`, `trackView` or
  `<Track>` from `src/lib/analytics.tsx`, which post to PostHog after the
  response. Name events in snake_case, add them to `FUNNEL_EVENTS`, and give
  them properties that name records (`requestId`, `team`), never a person.
- **One model interface.** Call a model through a `Provider` from
  `src/lib/providers.ts`, never through an SDK directly. The exceptions run on
  the AI SDK, with their models from the routes in `content/defaults.json`,
  resolved with the customer's overrides and `ROUTES` in
  `src/lib/settings.ts`, which the routing in
  `src/lib/routing.ts`. Each call site names its task, one of chat, generate,
  research, summarize, extract, triage, read, judge and analyze, and `modelFor(task)`
  gives the model of the task's first route: a provider and a size, such as
  `anthropic/small`, resolved against the provider's list, so no call site
  names a model id. `ROUTES` replaces a task's first route with
  `task=provider/size` pairs, such as `chat=anthropic/small`, and a pair that
  names no task or route fails the first call that needs a model, with the
  lists of both. A task's routes form a chain (`chain`): a call that fails
  for a passing reason, a 5xx, 429, 408 or no connection, goes to the next
  model with the same params, the other size and then the other provider's,
  which is left out without its key. A 400 or 401 doesn't, nor does a stream
  that has started: a reply cut off after its first text ends with an error
  on its own model. A stream counts as started at its first part that isn't
  preamble (`PREAMBLE`: stream-start, metadata, pings, raw and custom parts,
  and a block's start or end with no text between), from the parts the
  Anthropic and OpenAI adapters send today, so a new adapter, or a new part
  in one, may need adding there. `FALLBACK=off` stands no route behind the first, as the
  live suite runs. Each model writes its own trace row, and the AI SDK's
  retries wrap the whole chain. `OUTAGE`, a provider's name or a model id,
  rehearses an outage: that model's calls fail with a 503 before the network,
  traced as "Simulated outage of <model>". When every model of the chat's
  route fails, the chat says one sentence, "WorkBot cannot reach its model
  right now. Try again in a minute.", beside Try again.
  `aiModel(provider, id)` makes a model by its id for the calls off the
  table: the framework comparison and `pnpm compare:retrieval`, which run one
  model on purpose, and the terminal chat's analyst, which follows
  `/model`. The terminal's `/research` chain (`src/lib/research.ts`) plans on
  the read task's route and reads and writes on the research task's, each
  call on the provider whose list holds its model. It runs on the raw SDKs,
  so it hands a failed step to the next model of its route itself, as the
  chain does, and honors `OUTAGE` the same way. The web chat in
  `src/lib/chat.ts` (`/api/chat`) answers on chat, with the same tools, and generated pages in `src/lib/generate.ts`
  (`/api/generate`) on generate. The web chat's side tasks run on extract,
  the memories in `src/lib/memory.ts`, and summarize, a history cut to its
  budget in `src/lib/context.ts`. The scraper in `src/lib/scrape.ts` takes the
  read task's model and asks it for records that
  fit a Zod schema, and the browser agent in `src/lib/browser-agent.ts` asks it
  for one action per screenshot. The extraction engine in `src/lib/extract.ts`
  fills a document schema from `src/lib/document-model.ts` through the
  provider's structured mode, and retries with the validation error. The video
  reader in `src/lib/video.ts` sends a recording's frames to the read task's
  model in batches, as images, and writes the timeline from what it saw, on
  summarize. The voice line (`/voice`, `POST /api/voice`) asks the triage
  task's model for each line in
  `src/lib/voice.ts` and files the call through intake. Its rules are the
  reducer in `src/lib/voice-model.ts`, and the browser's speech services sit
  behind the `Listener` and `Speaker` in `src/lib/speech.ts`. Agents run on the
  loop in `src/lib/agent.ts`, which declares the tools to the AI SDK without
  `execute` and runs each call through `runTool` itself, within limits. The
  research analyst in `src/lib/investigate.ts` is one agent on that loop, on
  research, with the knowledge tools, `read_url`, `web_search` with a Brave
  key, `save_finding` and `write_report`, and `browse_site`
  (`src/lib/browse-site.ts`), the browser agent in a browser kept to public
  addresses, which retries once and falls back to the page's text. Until Day
  26 it handed its reading to 2 specialist agents: on the golden set's 18
  answer cases, one agent on the small model scored the same at a thirteenth
  of the cost, so the delegation went (the audit in `docs/architecture.md`).
  The
  reply pipeline in `src/lib/explainer.ts` runs on the Claude Agent SDK instead,
  with its subagents, guardrails as hooks, and the knowledge tools served over
  an in-process MCP server. So does the research agent in
  `src/lib/frameworks/claude.ts`, one of Day 23's 3 framework comparisons;
  the LangGraph.js and OpenAI Agents SDK ones call `aiModel`. Prices live on
  each provider's model list and
  nowhere else, and WorkBot's system prompt lives in `src/lib/system-prompt.ts`,
  as prose that `systemPromptFor(customer)` fills with the customer's names
  and teams, and no other logic around it. This customer's text is version 1:
  the chat reads the
  prompt from the `prompts` table (`src/lib/prompts.ts`), which seeds it on
  first use and keeps later versions with a share of the traffic each. A
  tenant's bucket, the FNV-1a hash of its name modulo 100, picks its version
  (`promptOf`), so a visitor keeps the same one. The chat sends it as the first
  system message, marked for Anthropic's prompt cache, and the memories and
  summary as a second one, only when there is something in it. A new version
  starts with no traffic; `/admin/prompts` adds versions and saves the split,
  and 100 to the old version rolls back. The page builder's instructions are the
  catalog's own prompt (`src/lib/catalog.ts`) followed by the rules in
  `src/lib/generate.ts`.
- **Every model call is traced.** `aiModel` returns a model wrapped by
  `traced` from `src/lib/tracing.ts`, an AI SDK middleware that writes one row
  to the `traces` table per call: the tenant it is charged to, its name, the
  prompt version, the model, its tokens with the cached ones, its dollars from
  the price lists, its time and its error. A route, action or workflow step
  that calls a model wraps the call in `withTrace({ tenant, name })`: the
  chat's visitor (or `anonymous`), with the prompt version as
  `workbot/system@2`, `api` for the other routes, `admin` for the
  requests' actions, `workflow` for a step, `eval` and `routes` for the
  evals, `terminal` for `pnpm chat`, whose
  `Session` traces its provider calls itself. A call outside any `withTrace`
  isn't recorded, so the terminal programs that read one file open no
  database. Traces keep no prompt or reply text. `/admin/traces` sums the last
  24 hours (`traceSummary`), with the alerts the watch sent ops. The chat
  allows each visitor 20 messages in a row, then one every 15 seconds
  (`CHAT_RATE_LIMIT`), through the token bucket in `src/lib/rate-limit.ts`, and answers 429 with
  `Retry-After` past it. Its buckets live in the process's memory, so on
  several instances the limit is per instance; a global one would keep them
  in the database or a cache.
- **Durable workflows on Inngest.** Work that must survive a restart or wait
  for a person is an Inngest function in `src/inngest/`, listed in the serve
  route (`src/app/api/inngest/route.ts`), with its events in
  `src/inngest/events.ts`. The engine runs a function from the top after every
  step and pause, and a recorded step returns its saved result. So each model
  call and each write is a `step.run` whose result is small JSON (ids, not
  rows), a step reads a file from the database rather than from the step
  before, and the code between steps only decides. A step can run twice when
  its result wasn't recorded, so a write that must happen once checks for
  itself, as `fileRequest` in `src/lib/inbox.ts` does. Each step writes its
  outcome to the database, and pages read that, not the engine. The engine
  drops an event that arrives before a run waits for it, so an answer a run
  waits for is also recorded in the database, for the run to check. Throw
  `NonRetriableError` for a failure a retry can't fix. Test with
  `@inngest/test`, on a new `InngestTestEngine` for each run. The document
  inbox (`/admin/inbox`) keeps a batch and sends one `document/received` per
  document, so the runs go in parallel, and its review records the answer
  before it sends `document/reviewed`. The reminders
  (`src/inngest/reminders.ts`) run at 09:00 UTC on `cron("0 9 * * *")` and on
  `reminders/requested`, which the inbox's Run the reminders now sends, with
  one step per message. The watch (`src/inngest/watch.ts`) runs every hour on
  `cron("0 * * * *")` and on `watch/requested`, which Check now on
  `/admin/traces` sends. Its check step reads the traces (`checkAlerts` in
  `src/lib/alerts.ts`): over 10% of the last hour's calls failing, across at
  least 10, or a day's spend over `ALERT_DAILY_DOLLARS` (5 by default), and
  each alert is an `alert-<n>` step that writes to the outbox for `ops`, keyed
  by its hour or day so it goes once. The tickets' sync
  (`src/inngest/sync-tickets.ts`) runs every 15 minutes on
  `cron("*/15 * * * *")` and on `tickets/sync.requested`, and does nothing
  without a ticketing system; its one step pulls the changes into the copy
  (`pullTickets` in `src/lib/tickets.ts`). On Vercel the functions run on Inngest
  Cloud, whose Vercel integration sets `INNGEST_EVENT_KEY` and
  `INNGEST_SIGNING_KEY` and syncs the functions on each deploy; the README's
  Deploy section has the steps.
- **Security below the model** (`docs/security.md`, D21). Every page's
  content sits in `Guarded`, every server action starts with
  `requireUser(role)`, and every route with `authorized(request, role)`
  (`src/lib/auth.ts`); the proxy only sends a request with no session to
  `/sign-in`. Every tool names its `access`, and its run checks the
  caller's role (`src/lib/acting.ts`), so a context with no role is the
  public's; terminal programs call `asOperator()`, and a test of a role's
  limits uses `actingAs`. Postgres keeps each customer's rows apart: a new
  table gets its customer column and policy from `separation` in
  `src/lib/schema.ts` on the next start, and the app queries as
  `workbot_app`; a test that changes the schema runs it through
  `ownerQuery`. A person's integration token is sealed
  (`src/lib/secrets.ts`), and a trace's error is redacted
  (`src/lib/redact.ts`). Retention windows live in `content/defaults.json`.
  `pnpm eval --task security` runs the 20 injection attempts, and a change
  to a prompt, a tool or a model runs its smoke cases in the gate.
- **Tools in one registry.** A tool the model can call lives in
  `src/lib/tools.ts`, with a Zod input schema and a description that says when
  to call it, since the model chooses from those words. Its implementation gets
  its own module and test. A tool that changes anything outside WorkBot needs a
  confirmation step before it runs.
- **Each operation by its kind** (`docs/execution.md`, D24). A request
  answers in seconds, a stream sends as it goes, a job runs off the queue
  and is retried, a workflow waits on people; slow model calls never run
  inside a request, so the documents API keeps the document and answers
  202 with `/api/documents/<id>`. Jobs and workflows share Inngest: each
  function takes a concurrency key per sender (`event.data.sender`, a
  phone's `event.data.address`), wraps its model calls in `failFast`
  (`src/inngest/fail-fast.ts`), and keeps a run that gives up in
  `dead_letters` from its failure handler (`src/lib/dead-letters.ts`),
  which `/admin/jobs` lists and an admin sends back once
  (`src/lib/send-back.ts`). A change that matters to several parts writes
  a domain event in the same transaction, as every request does through a
  trigger, and each consumer in `src/lib/events.ts` reads after its
  position in transaction order; a new consumer is one more entry in
  `CONSUMERS`, idempotent by event id. The chat keeps each reply's stream
  (`src/lib/resumable.ts`) so a reload replays it. Live calls run on the
  realtime server, whose backplane is the one connection besides
  LangGraph's checkpointer outside `src/lib/db.ts`, as LISTEN holds one.
  The schema is applied in one transaction under an advisory lock.
- **One assistant on every channel** (`docs/channels.md`, D23). Each
  channel hands one shape of message (`Inbound` in
  `src/lib/channel-model.ts`) to the same turn, `prepare` and `answer` in
  `src/lib/assistant.ts`: the web streams it (`streamChat`), and SMS,
  WhatsApp and Slack wait for it. Conversations live on the server
  (`src/lib/history.ts`), each message marked with its channel, its tool
  calls kept, and a save applies only for the person who owns it; the web
  route starts from the server's copy. A sender is linked to a person only
  by a one-time code (`src/lib/channels.ts`). Twilio's webhook checks the
  signature over `APP_URL`'s address and hands the message to the
  `channel-reply` workflow under Twilio's id. Replies go through
  `deliver` (`src/lib/outbound.ts`), which never sends a message with the
  provider's id again, retries a 429 or a 5xx, and keeps WhatsApp's
  24-hour window. Slack runs through the Chat SDK (`src/lib/bot.ts`) with
  its state on WorkBot's database (`src/lib/chat-state.ts`). `hand_off`
  (`src/lib/handoff.ts`) is offered on every channel, and a turn's reply
  is held to its channel by `render`.
- **Documents by their bytes** (`docs/documents.md`, D22). A file's format
  comes from its bytes (`formatOf` in `src/lib/files.ts`), never its name
  or declared type, on every upload path. `route` in `src/lib/extract.ts`
  sends a PDF with a text layer as its pages' text, and a scan, under 50
  letters a page, or an image as the file. A Word file goes as its text from
  `docxText`, its tracked changes marked `[+inserted+]` and `[-deleted-]`,
  which the contract schema keeps in `changes`. `ingest` and the inbox's
  run route first and store the path on the document. A spreadsheet never
  enters a prompt: `/admin/sheets` keeps the workbook (`src/lib/sheets.ts`,
  30 days), and each question loads its first worksheet into an in-memory
  DuckDB of its own (`withSandbox` in `src/lib/sandbox.ts`), with no files,
  network or extensions. The `query` tool there runs exactly one SELECT,
  reads 50 rows and stops after 5 seconds, and `ask`
  (`src/lib/sheet-questions.ts`) returns each query with its rows, on the
  analyze route. DuckDB, ExcelJS and unpdf stay out of the bundle
  (`serverExternalPackages`).
- **A cache that states its age.** A read from a source WorkBot doesn't copy,
  such as a public page, goes through `cached` in `src/lib/cache.ts`, with its
  key, its `maxAgeMs`, the fetch and the value's schema. Its entries live in
  `cache_entries`, keyed by the tenant of the `withTrace` the read runs under
  and the key's SHA-256, so one tenant never reads another's and a key has no
  length limit. A read outside any `withTrace` fetches and opens no database,
  and a cache that can't be read, or can't keep a value, such as text with a
  NUL, never fails the read. An entry younger than `maxAgeMs` is a hit. For as
  long again (`staleMs`), it is stale: it is served while one refresh replaces
  it, which the read claims in the same statement and doesn't wait for, and
  `after()` keeps running past the response, or, outside a request,
  `closeDatabase` waits for (`holdOpenFor` in `src/lib/db.ts`). Older, or
  refused by its schema, it is a miss, which waits for the fetch. A fetch
  stores its value only over the entry its read found or an older one, so a
  refresh begun earlier never overwrites a later fetch. A key starts with its
  source and a colon, and each read is logged in `cache_reads` with its
  source, never its key, its outcome and the age it found, for a week, and
  `/admin/tickets` shows the last day's page reads, the share of fresh hits
  and the median age served (`cacheSummary`). `read_url` keeps a page an hour,
  under `page:` and the address as given, and its answer begins "As of 14:02
  UTC:", with the day when it wasn't today, so the model and the person
  reading it know the page's age. The terminal chat runs its turns under
  `terminal`, so its pages are its own. The framework comparison's own
  `read_url` reads anew each time, so no framework runs on pages another
  fetched. A refresh that fails leaves the stale entry, and the next read a
  minute later tries again. A known limit: the age is per source, not per
  field, as a CRM's records would want.
- **Other systems through their vendor's MCP server.** WorkBot reaches a
  customer's system through the server its vendor keeps, where there is one,
  and a platform for the long tail (`docs/integrations.md`, D19): Composio
  for breadth of actions, Nango where the data must be synced and the team
  would rather not own the sync. Whatever the route, the model sees
  WorkBot's own few tools, not the vendor's, each write once per key and
  after the person's yes, and a copy the tools read where the data is read
  often. `src/lib/mcp.ts` is the client: `connectMcp`
  gives the server's tools and a call that returns their text or throws the
  server's message, `remote` the Streamable HTTP transport with a bearer
  token, and `withMcp` a connection that closes whatever its work does. A
  call, and a connection's start, is cut off after a minute, and a close
  ends the server's session, if it gave one, within 2 seconds. A known
  limit: the SDK's `listTools` keeps the metadata of the last page it read,
  such as output-schema validators, so on a server whose tool list spans
  pages, the earlier pages' tools skip those checks. GitHub's list is one
  page, and WorkBot reads a tool's text, not its structured output; keeping
  them all would mean the SDK's private cache. The ticketing system is GitHub issues in
  `GITHUB_REPO`, through GitHub's server (`src/lib/github.ts`) with the issues
  toolset, and read-only for a reader; without `GITHUB_TOKEN` and
  `GITHUB_REPO`, it is off. WorkBot reads a copy of the tickets, not the
  vendor: `pullTickets` (`src/lib/tickets.ts`) pulls what changed since the
  last finished chain of pulls began, less 5 minutes for the clocks'
  difference, as an issue can change again within its second behind the
  cursor, a page at a time, and upserts each ticket into
  `tickets` in one shape (`src/lib/ticket-model.ts`), whatever the system, so
  a closure overwrites its row; `syncs` records each pull's time, even with
  nothing new. One pull of a source runs at a time: a pull claims the
  source's lease in `syncs`, renews it after each page and writes only while
  it holds it, and a pull that finds it taken throws `PullRunning`, which
  Sync now reports and the scheduled run waits out, a minute at a time,
  skipping only past 5, or once a pull, as the night's, has served its
  quarter hour; a crashed pull's lease lapses 5 minutes after its last
  page. A pull reads at most 100 pages, and
  for at most 2 minutes, as a function on Vercel stops at 300 seconds, and
  stops at the page past 16 MB of issues, under the 256 MB a jsonb value
  holds; one stopped records its cursor, for the next to read on from, and
  a cursor the server refuses starts the chain again from its own start. A
  pull deletes nothing, so a ticket deleted in the system
  stays in the copy, and a token that stays refused leaves the copy as it
  was: `/admin/tickets` shows the copy, when it was last pulled, whether
  more remain, and Sync
  now. The tests run on a fake GitHub (`src/lib/fixtures/fake-github.ts`)
  that answers in the server's shapes, as WorkBot's connection gets them.
  From Day 28 the copy is one shape whatever its source
  (`src/lib/unified.ts`): a ticket from a GitHub issue, as listed or as a
  webhook delivers it, or a request WorkBot filed, under the `workbot`
  source with its team; a contact from a filed document's sender, keyed by
  its email when it has one, or a person on an issue, keyed by login. The
  address is read in the forms documents write a sender in, not all of
  RFC 5322: a quoted local part, an encoded word, a group or an IP-literal
  domain reads as none, so its sender is keyed by its document, a known
  limit. A
  record's id is `source#key`, and `raw` keeps the source's record whole, so
  a field only one source has stays there until a second needs it.
  `upsertTickets` keeps a version only when it isn't older than the row's,
  `upsertContacts` fills a contact's missing fields from a new sighting,
  and each sync maps every request (`mapRequests`) and document sender
  (`mapSenders`) first, so a ticketing system that fails leaves them
  mapped, then pulls, then maps the people on the issues (`mapPeople`). A
  request's version is its `updated_at`, which each change of status moves
  later; `find_ticket` reads the issues and the
  requests, and `find_contact` the contacts. The copy is kept fresh by 3
  paths, and each logs how far behind it left the copy in `ticket_log`,
  a change's lag in seconds since the issue changed: the pull, which logs
  no lag for a chain that reads every issue, a backfill; GitHub's webhook
  at `POST /api/webhooks/github` (`src/lib/github-webhook.ts`), which
  checks `X-Hub-Signature-256` on the raw bytes with
  `GITHUB_WEBHOOK_SECRET` in constant time, takes only issues events for
  `GITHUB_REPO`, drops a deleted or transferred issue's row and replaces
  any other through the pull's mapping and version check when it is
  newer, as deliveries of one second come in any order: the next pull
  settles one of the row's own second, a row with no record yet too, and a
  listing replaces a row of its second only when nobody wrote it since the
  listing began, as a delivery it may have read before; and the nightly
  reconciliation (`reconcileTickets`, `src/inngest/reconcile-tickets.ts`,
  at 04:00 UTC, and Reconcile now), which reads every issue, the open and
  the closed by name, then every issue changed since the chain began, as
  the pull reads them, under the pull's lease, in runs that each stop at
  their time limit and read on at the next (after each, the night pulls
  when no pull has run since the quarter hour began, as its runs follow
  each other closer than the scheduled pull's waits), logs each row the copy had
  older or lacked as missed and fixes it, and records each run in
  `reconciliations`. Once every issue is listed, it asks for each row it
  didn't see alone, so an issue closed and reopened between the 2 listings
  isn't lost, and drops as gone only one GitHub answers as missing or
  moved, never one written since the chain began. A known limit: a row
  GitHub always answers in a form the check can't read, as without its
  page, holds the chain in its checks until the answer changes, and no
  later night lists anew; nothing is dropped wrongly meanwhile. `/admin/tickets`
  shows the copy's size, the median lag by webhook and by pull over the
  day, and the day's last reconciliation (`copyFreshness`). WorkBot has no
  public address for real deliveries: the receiver is tested with signed
  copies, a real issue's in the live suite. A dropped issue keeps a tombstone (`ticket_tombstones`),
  which a trigger checks on every insert, so neither a pull that read it
  before the deletion landed nor a late delivery of an edit writes it
  again; a drop (`drop_ticket`) and an insert of one ticket take turns on
  a lock of its own, each reading after it holds it. The model sees 3 tools for the
  ticketing system, not the server's 10 (`src/lib/ticket-tools.ts`, in
  `employeeTools` when one is configured): `find_ticket` reads the copy, and
  `file_ticket` and `comment_on_ticket` write through the server. Each write
  takes an idempotency key, such as a request's id, can run as a dry run,
  asks the person first through `confirm`, with the text it would publish
  (the terminal chat asks y/N, one question at a time, and only at a
  terminal; with no one to ask nothing is written), and ends with a line that names
  the assistant and the key, such as "Filed by WorkBot (REQ-88).", so the
  write can be found in the ticketing system by its key. `once` in
  `src/lib/tickets.ts` asks the person, then claims the key in `filings`,
  per repository, before the write, so no claim waits on a person, and
  records the result after it, so the same key returns the first write or
  says it is in flight, and the model calls again later. A claim with no
  result after 5 minutes first looks in the ticketing system for a line of
  that kind and key, whatever name it gives the assistant, since the first
  claim, less an hour, on the ticket the first comment went to, kept with
  its claim, and writes only when nothing is there, or fails when the look
  can't finish; a takeover names the claim it looked at, so 2 calls never
  take one over on the same look. A write that threw looks at once. Only a
  write that never started (`NothingWritten`) gives its key back, and only
  its own claim; any other failure keeps it, as the write may still land.
  Just before the call to GitHub, a write checks its claim is still its own
  and renews it, and it records its result only on its own claim. A known
  limit: a process stopped between that check and the call, past 5
  minutes, can still write twice; closing it would need the ticketing
  system to take a fencing token. A look takes the earliest created match,
  the lower number in a tie, so a ticket that pastes another's signature
  never passes for it, and runs on a connection that can't write. A known
  limit: a signature pasted elsewhere can pass for the write, as an issue
  created in the hour before a claim, then edited to hold that claim's
  signed text, or a dry run's preview pasted into an issue when the real
  write then never lands; closing it would need a marker per claim, kept in
  `filings`, printed in the signature and in no preview. The inverse is a
  known limit too: a signature someone removes from the ticket before the
  look leaves nothing to find, in GitHub or in the copy, and the claim
  writes again, even when a late delivery of the signed text arrives after
  the ticket's drop, which the tombstone doesn't take.
  `comment_on_ticket` refuses a pull request's number, which GitHub numbers
  with its issues, and an issue that moved, before it asks. No tool closes,
  reassigns or
  deletes a ticket. A known limit: a server that doesn't list a write yet,
  seconds after making it, could let a stale claim's look miss it.
- **Generated pages from one catalog.** A page the model builds
  (`/dashboards`) uses only the components in `src/lib/catalog.ts`, drawn by
  the registry in `src/components/organisms/generated-ui.tsx`. Add a component
  to both, with a test; `defineRegistry`'s types fail the build when they
  drift apart. Its props come from the model, so a component checks each one
  and draws an empty list rather than throwing.
- **Theme tokens, not raw colors.** Style with Tailwind using the tokens in
  `globals.css` (`bg-background`, `text-muted-foreground`, ...).
- TypeScript strict; no `any`. Import with the `@/` alias, not `../../`.

## File organization

```
apps/web/src/
├── proxy.ts              # runs before each page request: the visitor cookie
├── app/                  # pages: routes, layout.tsx, not-found.tsx, error.tsx
│   └── api/<name>/route.ts   # route handlers
├── components/
│   ├── atoms/            # smallest pieces: shadcn/ui primitives (Button, Card)
│   ├── molecules/        # a few atoms with one job (labelled field, env badge)
│   ├── organisms/        # page sections (site header, footer, settings card)
│   └── templates/        # page skeletons with slots; no data
├── inngest/              # the workflow engine's client, events and functions
├── lib/                  # non-UI code: config.ts, db.ts, schema.ts, models, queries
└── mcp/                  # MCP servers for Claude Code; stdio entry points in apps/web/mcp/
apps/web/cli/             # terminal programs, such as chat.ts (pnpm chat)
apps/web/content/         # the customer (customer.json), its knowledge base and the eval sets
apps/site/                # the public site (workbot-site): static, no data
packages/                 # shared packages (none yet)
brain/                    # the company brain: notes agents read by path
infra/                    # Terraform per target, the Helm chart and the release scripts
scripts/                  # the repository's own tooling and its tests
.github/                  # CI, the task issue form and the pull request template
```

- **Imports point down.** A layer imports from its own layer or below
  (atoms ← molecules ← organisms ← templates ← pages), never above.
- **Data enters at pages.** `app/**/page.tsx` reads config and data and
  passes it down as props; components below pages don't fetch or read
  config.
- `pnpm dlx shadcn@latest add` writes to `atoms/` (`components.json`).
  Treat those files as vendored: wrap them in a molecule instead of
  editing them. The one exception is a bug a wrapper can't reach, such as a
  prop the atom drops before Radix sees it. Fix it in place under a
  "Not in the generated file" comment, with a test beside the atom that
  fails if a later `shadcn add` overwrites the fix.
- Create a layer's folder when its first component arrives. One component
  per file, kebab-case (`site-footer.tsx`).
- `apps/web/AGENTS.md` is managed by `next dev`; don't edit it.

## Workflow

One feature per branch (`git switch -c <feature>`), small commits with
honest messages, a PR via `gh pr create --fill` with the time from branch
to merge recorded in its description, and merge commits
(`gh pr merge --merge`).

A task arrives as an issue from the Task form
(`.github/ISSUE_TEMPLATE/task.yml`), whose goal and acceptance criteria are
required; a task without checkable criteria goes back before an agent reads
it. The pull request follows `.github/pull_request_template.md`: the brief it
closes, the plan, one line per CLI session (the CLI, its version, the model,
and the session's link or id, so the next person can resume it) and the
checks. A commit an agent wrote names that CLI, its version, the model and the
time in its body.

Changes come briefed in batches, each in 2 or 3 sentences: the file, the
behavior, and the check that proves it. Run a batch back to back (branch,
build, check, PR, review, CI, preview check, merge, then the next brief)
without stopping between PRs, and check production once after the last
merge. Stop early only when a check fails, a review finds an issue, or a
brief needs a decision. Why: `docs/retros/day-1.md`.
