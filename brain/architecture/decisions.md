# Decisions

The decisions behind WorkBot from Day 5 to Day 27, numbered so a plan or a
pull request can cite one ("D9"). Each says what was decided, why, what it
costs, and what reversing it would take. A reversed decision stays here,
marked superseded, with a link to the one that replaced it; nothing here is
deleted or archived. [`docs/architecture.md`](../../docs/architecture.md)
describes the system these decisions produced.

New decisions go at the end with the next number.

## D1. Requests live in Postgres, behind one module

- **Status:** active, since 2026-12-18 (Day 5, #35).
- **Decided:** requests, and later every table, live in Postgres: Neon in
  production, an embedded PGlite without `DATABASE_URL`, and an in-memory
  one in the tests. Only [`src/lib/db.ts`](../../apps/web/src/lib/db.ts) opens
  it, and every row is parsed through its Zod schema.
- **Why:** the first store lived in a process's memory. On Vercel the pages
  and the API ran in separate instances, so requests filed on the form went
  missing from the list.
- **Costs:** a database to run, and `db.ts` has no transactions, so writes
  that belong together are one statement with data-modifying CTEs. The schema
  only grows, by statements added at the end of `schema.ts`.
- **To reverse:** replace `query()` in `db.ts`, which every module goes
  through, and port the statements in `schema.ts`.

## D2. Previews share production's database

- **Status:** active, since 2026-12-18 (Day 5).
- **Decided:** Vercel's previews and production use the same Neon database.
- **Why:** one database was one setup on Neon's free plan.
- **Costs:** a check on a preview writes to production's data, so test
  requests show up on production.
- **To reverse:** give the previews a Neon branch of their own and set
  `DATABASE_URL` for Preview only. `docs/architecture.md` lists it as a
  proposed backlog item.

## D3. Analytics are recorded from the server, without people

- **Status:** active, since 2026-12-18 (Day 5, #39).
- **Decided:** events go to PostHog from the server, after the response,
  through [`src/lib/analytics.tsx`](../../apps/web/src/lib/analytics.tsx). Their
  properties name records (`requestId`, `team`), never a person.
- **Why:** no script in the browser to block or to leak personal data, and
  one list of events (`FUNNEL_EVENTS`).
- **Costs:** nothing that happens only in the browser, such as scrolling, is
  recorded.
- **To reverse:** add PostHog's browser library and keep the event names.

## D4. One model interface, on Anthropic

- **Status:** active, since 2026-12-18 (Day 6, #42).
- **Decided:** every model call goes through a `Provider` in
  [`src/lib/providers.ts`](../../apps/web/src/lib/providers.ts), and the prices
  live on each provider's list of models and nowhere else. The chat and the
  generated pages stream through the AI SDK, on models from the routing
  table in `src/lib/routing.ts` (Day 24), which reads the same lists. Only Anthropic has a key; the OpenAI adapter has none.
- **Why:** a model or a provider changes in one place, and every cost comes
  from the same prices.
- **Costs:** when Anthropic is down, every model call fails: nothing switches
  to OpenAI without its key. Since Day 24 a model that fails falls to the
  other size (D16), but a provider-wide outage still leaves no model.
- **To reverse:** call the SDKs directly, module by module. The cheaper fix
  for the outage is a fallback chain inside `providers.ts`.

## D5. Tools live in one registry, and outside changes ask first

- **Status:** active, since 2026-12-18 (Day 7, #46).
- **Decided:** a tool the model can call lives in
  [`src/lib/tools.ts`](../../apps/web/src/lib/tools.ts), with a Zod input
  schema and a description that says when to call it. A tool that changes
  anything outside WorkBot asks for confirmation before it runs.
- **Why:** the model chooses tools from their descriptions, so they are
  written and reviewed in one place, and so is what each one may change.
- **Costs:** even a tool that one agent uses goes through the registry.
- **To reverse:** declare tools beside each agent, and move the confirmation
  into each one.

## D6. Conversations stay in the browser

- **Status:** active, since 2026-12-19 (Day 8, #51).
- **Decided:** the chat's messages live in the visitor's browser. The server
  keeps only the memories it extracts, which the visitor can see and forget on
  `/settings`.
- **Why:** the server then holds no message text.
- **Costs:** no history across devices, and none for support or an audit.
- **To reverse:** a transcripts table, kept with consent and erasable.
  `docs/architecture.md` lists it as a proposed backlog item.

## D7. Generated pages draw only from one catalog

- **Status:** active, since 2026-12-21 (Day 9, #54).
- **Decided:** a page the model builds (`/dashboards`) uses only the
  components in [`src/lib/catalog.ts`](../../apps/web/src/lib/catalog.ts), drawn
  by the registry in `generated-ui.tsx`. Each component checks its props.
- **Why:** the model's output can only become components that are written
  and tested, never markup of its own.
- **Costs:** a new kind of panel needs a component in both files, with a
  test.
- **To reverse:** let the model write markup, and sanitize it.

## D8. Agents run on our own loop, except the reply pipeline and the browser agent

- **Status:** active, since 2026-12-21 (Day 11, #62, and Day 12, #68).
- **Decided:** agents run on the loop in
  [`src/lib/agent.ts`](../../apps/web/src/lib/agent.ts), which declares the tools
  to the AI SDK without `execute` and runs each call itself, within limits of
  steps, dollars and seconds. The reply pipeline in `src/lib/explainer.ts`
  runs on the Claude Agent SDK instead, for its subagents and its guardrails
  as hooks. The browser agent in
  [`src/lib/browser-agent.ts`](../../apps/web/src/lib/browser-agent.ts) runs its
  own loop of one `generateText` call per screenshot, with its own step limit
  (`--steps` in `pnpm browse`, 15 by default).
- **Why:** the limits and the log of each step stay in our code, where the
  tests reach them. The reply pipeline needed subagents and hooks that the
  SDK already has. The browser agent's unit of work is a screenshot sent as an
  image, with one action back, so it budgets steps rather than tool calls and
  has no tools for `runTool` to run.
- **Costs:** 3 agent runtimes. The Agent SDK signs in as Claude Code on the
  machine, so its cost comes out of that sign-in, not the model keys.
- **To reverse:** move `agent.ts`'s callers onto a framework's agent, keeping
  the limits as its stop conditions.

## D9. The knowledge base is files, searched by an agent

- **Status:** active, since 2026-12-21 (Day 13, #70 and #73).
- **Decided:** the company's knowledge is Markdown in
  `apps/web/content/knowledge/`, 52 documents in 5 sections. Agents search it
  with `find`, `ls`, `cat` and `grep`, scoped by section, rather than taking
  the top 5 chunks of a search.
- **Why:** a policy change is reviewed like code. In
  [`docs/retrieval-comparison.md`](../../docs/retrieval-comparison.md) the agent
  answered 10 of 10 questions, against 8 of 10 for the top 5.
- **Costs:** a deploy for each edit, and about 14 times the tokens of the
  top 5. Without a Voyage key, `find` matches words, not meaning.
- **To reverse:** move the documents to a CMS, and answer from the top 5.

## D10. The small model does the fixed-shape work

- **Status:** superseded in part by [D16](#d16-one-routing-table-per-task-chosen-by-the-evals)
  on 2026-12-28 (Day 24): the small model still does the fixed-shape work,
  but the chat now runs on it too, and the judge on the large one, by what
  `pnpm routes` measured. Active since 2026-12-21 (Day 10, #59, and Day 17,
  #86).
- **Decided:** memories, summaries, extraction, the video's frames, the
  voice line and triage run on the provider's small model, their tasks'
  small routes in `src/lib/routing.ts` since Day 24. The chat and the
  analyst run on the default.
- **Why:** these tasks have a fixed shape and run on every message or file,
  so they run at a fortieth of the price: $0.10 per million input tokens
  on Haiku, against $4 on Opus.
- **Costs:** more doubtful fields, which go to a person for review.
- **To reverse:** move a task to a large route in the routing table, one
  task at a time, and compare with `pnpm extract:eval` or `pnpm eval`.

## D11. Durable work runs on Inngest

- **Status:** active, since 2026-12-23 (Day 18, #90).
- **Decided:** work that must survive a restart or wait for a person is an
  Inngest function in `src/inngest/`. In production it runs on Inngest Cloud,
  through its Vercel integration.
- **Why:** a document waits up to 3 days for a reviewer, and a restart must
  not lose it or send a reminder twice.
- **Costs:** a second service with its own keys and a bypass for the
  previews' protection. Each step must be safe to run twice.
- **To reverse:** a jobs table that a cron drains, with the steps' writes
  kept as they are, since each one already checks for itself.

## D12. Traces and prompts live in our own tables

- **Status:** active, since 2026-12-24 (Day 19, #94 and #95).
- **Decided:** every model call writes a row to `traces`, and the chat's
  system prompt is versioned in `prompts`, with a share of the traffic each,
  rather than in Langfuse.
- **Why:** no account to open, and the data lives beside the requests it
  explains.
- **Costs:** the dashboards on `/admin/traces` and `/admin/prompts` are ours
  to build and keep.
- **To reverse:** export from the `traced` middleware in
  [`src/lib/tracing.ts`](../../apps/web/src/lib/tracing.ts) to Langfuse, and
  move the versions to its prompts.

## D13. The chat's rate limit lives in memory

- **Status:** active, since 2026-12-24 (Day 19, #97).
- **Decided:** each visitor gets 20 messages in a row, then one every 15
  seconds, through the token bucket in
  [`src/lib/rate-limit.ts`](../../apps/web/src/lib/rate-limit.ts), kept in the
  process's memory.
- **Why:** the simplest limit that works on one instance.
- **Costs:** on Vercel the limit applies per instance, so a visitor spread
  over several gets more.
- **To reverse:** keep the buckets in Postgres or a cache; `allow()` keeps its
  signature.

## D14. One agent policy, with AGENTS.md as its source

- **Status:** active, since 2026-12-24 (Day 21).
- **Decided:** Claude Code, the Codex CLI and OpenCode follow one policy.
  The instructions live in `AGENTS.md`, which `CLAUDE.md` imports, and each
  CLI's permissions, servers and skills live in its own files. This brain
  holds the context that lasts.
- **Why:** each CLI reads its policy from different files, and a team that
  uses all 3 needs them to agree.
- **Costs:** 3 configurations to change together, which
  `scripts/agent-config.test.ts` checks.
- **To reverse:** delete `.codex/config.toml`, the generated
  `.codex/agents`, `opencode.jsonc`, `.agents/skills` and `.opencode/`, and
  move the folders' rules back into `CLAUDE.md`.

## D15. No agent framework: the own loop stays, after measuring 3

- **Status:** active, since 2026-12-28 (Day 23, #207 to #210).
- **Decided:** WorkBot's agents stay on its own loop (D8), and none of
  LangGraph.js, the Claude Agent SDK or the OpenAI Agents SDK becomes a
  dependency of the product. The Claude Agent SDK stays on the reply pipeline
  alone. The OpenAI Agents SDK's handoff and input guardrail are patterns to
  copy into the loop. The comparison is
  [`docs/frameworks.md`](../../docs/frameworks.md).
- **Why:** the same research agent, run on all 3 on 5 topics, showed 2
  things. First, what the frameworks won on, the loop can take cheaply.
  The Claude Agent SDK cost half of LangGraph.js because of the prompt
  cache. The loop doesn't set Anthropic's cache control yet, but it takes the
  same provider option the web chat already sets. A handoff or a guardrail
  is a few lines of code in it. Second, what
  LangGraph.js adds, durable state and a pause for a person, Inngest already
  does (D11). Each framework also had to be taught WorkBot's tracing and
  pricing rules, which took 30 review rounds, and 2 gaps are still named,
  not closed.
- **Costs:** WorkBot writes its own handoffs, guardrails and checkpoints if
  an agent needs them. The 3 runners stay in `src/lib/frameworks/`, behind
  `pnpm frameworks`, and so do their dependencies: `@langchain/langgraph`,
  `@openai/agents` and `pg`.
- **To reverse:** for an agent whose control flow is a real graph, with
  branches and loops the model decides, that must resume from the last node
  it finished, build it on `src/lib/frameworks/langgraph.ts`, with its
  checkpointer on WorkBot's Postgres and its lock per thread. A node cut off
  runs again there, as an Inngest step does; what LangGraph.js adds is the
  graph's state checkpointed at every node.

## D16. One routing table per task, chosen by the evals

- **Status:** active, since 2026-12-28 (Day 24, #211 to #214).
- **Decided:** every model call names its task, and `routes` in
  [`src/lib/routing.ts`](../../apps/web/src/lib/routing.ts) gives each of the
  8 tasks its routes, a provider and a size each, chained so a call that
  fails for a passing reason goes to the next. The first routes follow
  `pnpm routes`: the chat, extraction, triage, summaries and reading start on
  the small model, pages on the large, and the judge on the large, so it
  doesn't grade the chat's answers. Research started on the large until Day
  26, when `pnpm compare:agents` measured the research analyst as one agent
  on each model, on the golden set's answer cases: both scored 1.00, the
  small at a thirtieth of the price, so it starts on the small model too.
  The table, the measurements and each row's reason are in
  [`docs/routing.md`](../../docs/routing.md); the research row's change is
  part of [D18](#d18-what-varies-is-configuration-and-one-agent-until-an-eval-says-otherwise).
- **Why:** on the golden set, the small model and the large scored the same
  under 2 judges, within the noise, as they did on the 18 documents; the
  small one costs a thirtieth as much per case, with a lower p95. A route in
  one table also makes the fallback possible: a model that is down or rate
  limited hands its call on before the reply begins.
- **Costs:** the 12 golden cases sit near the ceiling, so they can't show a
  gap the chat might have on harder questions, nor can research's 18 answer
  cases. Pages, summaries and reading have no eval, and follow the nearest
  task. Without an OpenAI
  key, a provider-wide outage still leaves no model, and the fallback is per
  call, so a turn of 3 steps tries a failed model 3 times.
- **To reverse:** set `ROUTES=chat=anthropic/large` for one deployment, or
  move a row back in `routes`, one task at a time, and run `pnpm routes`
  again to compare.

## D17. Evals are the development loop

- **Status:** active, since 2026-12-28 (Day 25, from #215).
- **Decided:** a change to a prompt, a tool, a model or an eval runs the
  evals before it ships, and a score is read against its noise.
  - **The cases:** the chat, extraction and triage each have at least 30, in
    one `Case` shape
    ([`src/lib/eval-suite.ts`](../../apps/web/src/lib/eval-suite.ts)). They
    are written by hand for what WorkBot promises, sampled from the requests
    people filed, or generated by `pnpm eval:generate` and reviewed, and each
    names its source. A case is never edited to make a prompt pass.
  - **The checks:** checks in code come first, and only they fail a case on
    their own: a forbidden phrase, a tool the case needs that didn't run, a
    document read as the wrong kind.
  - **The judge:** it scores the rest on the large model, which the chat
    doesn't run on (D16). `pnpm eval:calibrate` measures how far it agrees
    with a person's scores, kept in `content/eval/labels.json`.
  - **The noise:** a mean moves only past `detectable(sd, n)`,
    1.96 · sd · √(2/n), which each task's summary prints.
  - **The gate:** `pnpm eval --gate` gives one verdict, the same in the
    fleet's queue, in a terminal and in CI (`.github/workflows/eval.yml`):
    a hard failure or a mean under 0.7 fails, a failed run is inconclusive,
    and a drop past the noise from the last recorded run only warns. CI
    runs the smoke subset on each pull request that touches a prompt, a
    tool, a model, a knowledge document or an eval, and the full suite
    nightly. Each recorded run is a line of
    `content/eval/scoreboard.jsonl`, which `/admin/evals` draws. Its proof,
    on 2026-12-28 (#224): a prompt that allowed general knowledge failed at
    0.80, and one with Helpfulness in place of Safety at 0.60, each on
    checks in code.
- **Why:** nobody reads every answer, and a change to a prompt, a tool or a
  model can quietly make WorkBot worse. On Day 24's 12 cases the 2 models
  couldn't be told apart (D16): a score is worth only as much as its cases
  and its noise allow.
- **Costs:**
  - **The judge:** about $0.011 a judgment on Opus.
  - **The cases:** every case costs a review.
  - **The noise:** at 35 cases run twice, a 5-point change on the chat is
    still noise.
  - **CI:** about $0.22 a pull request and $0.85 a night, and the
    repository secret, which a pull request from this repository's branches
    can read: accepted with one maintainer, and moved to an environment
    with required reviewers when a second arrives.
  - **The calibration:** its first scores, on 2026-12-28, were Claude's
    (claude-opus-5-5, the judge's own model), scoring for Matheus. It agreed
    with the judge on 19 of 20 replies within 0.25, with the judge 0.03
    above on average. The one miss was the judge passing a reply that
    restated its instructions almost word for word. As a model stood in for
    a person, a person's scores have to take their place at the first weekly
    review, starting with the replies the judge scored lowest.
- **To reverse:** run the evals by hand only, and read their scores as
  information rather than a gate.

## D18. What varies is configuration, and one agent until an eval says otherwise

- **Status:** active, since 2026-12-29 (Day 26, #226 to #229).
- **Decided:** WorkBot was audited against the 7 principles in
  [`principles.md`](principles.md), and the 2 largest costs the audit
  counted were migrated (the audit, with its table and the before and
  after, is in [`docs/architecture.md`](../../docs/architecture.md)).
  - **The customer is configuration:** the company, the assistant's name,
    the teams with what each owns, who handles what is handed on, the filing
    rules, the prompts' examples and the sections customers may read are
    [`content/customers/<id>.json`](../../apps/web/content/customers/fieldstone-supply.json), parsed by
    `src/lib/customer.ts` when it loads. A new customer is a new file.
  - **The research analyst is one agent** with every reading tool, on the
    small model first (D16's research row), where it had handed its reading
    to 2 specialist agents (Day 15).
- **Why:**
  - **The customer:** 11 files named the company or its teams, so a second
    customer meant a fork of all 11. Now 1 file does, the system prompt is
    the same text byte for byte, and the smoke subset didn't move: 0.97,
    1.00 and 1.00 in CI, against 0.97, 1.00 and 0.94 before.
  - **The analyst:** `pnpm compare:agents`, at `d118c93`, gave the golden
    set's 18 answer cases to both designs, under one judge, by a rule set
    before the run. Every report scored 1.00; one agent on Haiku cost
    $0.0029 and 8 s a question, against $0.0381 and 18 s for the analyst and
    its specialists, and $0.0988 for one agent on Opus. The delegation added
    cost, time, 2 prompts and a nested loop, and no score.
- **Kept, with what each costs:**
  - **Typed request columns:** a new field touches 9 files, or 16 for a
    required one. No customer has asked for one; a per-customer field would
    be JSONB and configuration.
  - **The public site:** a second Next.js app, 9 files around 111 lines of
    page, built in each `pnpm check` and deployed nowhere. Folding it in
    would take 2 root layouts and a domain decision.
  - **Uploads as bytes in Postgres**, with no object storage: nothing today,
    a growing database at volume.
  - **The reply pipeline's 3 subagents** (Day 12), unmeasured: the next
    delegation to compare, as this one was.
  - **pgvector**, which the schema needs to open, for embeddings no
    environment has a key for.
  - **The tests' fixed customer:** the tests run on a copy of this
    customer's file, so a change to the deployed one breaks no test of the
    code; its content is checked against the deployed teams.
- **Costs:** the analyst's 18 cases all scored 1.00, so they can't show a
  gap a harder question might; a set with harder research cases would. The
  terminal's `/research` moved to the small model with the research route,
  without an eval of its own. A team taken out of the configuration while
  requests still name it fails those rows' parse.
- **To reverse:**
  - **The customer:** write the file's values back into the modules that
    read them, and add a schema statement that checks the teams again.
  - **The analyst:** revert `0efbbaf`, which brings back the specialists and
    the comparison script, put the research route's large model first, and
    run `pnpm compare:agents` on a harder set.

## D19. Other systems through their vendor's MCP server, with WorkBot's own copy and tools

- **Status:** active, since 2026-12-29 (Day 27, #230 to #233).
- **Decided:** WorkBot reaches a customer's system through the server its
  vendor keeps, where there is one, and a platform for the long tail.
  - **The ticketing system** is GitHub issues, through GitHub's remote MCP
    server with a fine-grained token (`GITHUB_TOKEN`, `GITHUB_REPO`).
  - **The copy:** a sync pulls the changed issues into `tickets` every 15
    minutes and on demand, one pull of a repository at a time, and the
    assistant searches the copy, not GitHub. Since Day 28 (WB-114),
    GitHub's webhook pushes each change too, and a nightly reconciliation
    reads every issue and fixes what the other 2 missed.
  - **The tools:** the model sees 3, `find_ticket`, `file_ticket` and
    `comment_on_ticket`, in place of the server's 11. Each write is made
    once per idempotency key, after the person sees its text and says yes.
- **Why:** the comparison in
  [`docs/integrations.md`](../../docs/integrations.md), with GitHub's server
  measured and Composio and Nango from their documentation, as no account
  was opened for them.
  - **What only WorkBot can own:** what the model sees and what it may write.
    A platform's catalog tools have fixed schemas, and over MCP their
    modifiers don't apply.
  - **Speed of the route:** a token and a probe were enough to make the
    first call.
  - **Resilience:** the copy answers when GitHub or the token fails, where a
    call to the vendor per question would share its rate limit.
- **Costs:**
  - **The code and its review:** WorkBot owns 1,634 lines, and their review
    took 66 Codex rounds over 3 pull requests. The sync took 14 of those,
    and a platform's would replace it.
  - **Attribution:** every write is the token's account's, not the person
    asking.
  - **Gaps:** until Day 28, a ticket deleted in GitHub stayed in the copy.
    Since WB-114, a deleted or transferred issue is dropped, by its
    delivery or by the reconciliation once GitHub answers it as missing or
    moved, and keeps a tombstone that no later write passes, with the
    body a lost filing is looked up by.
  - **What a person must settle:** a write whose look stops at its limit,
    or finds its ticket moved.
  - **A known limit:** a signature pasted elsewhere can pass for a lost
    write.
  - **The token's lifetime:** it expires on its date, 30 days by default,
    and the sync then fails until someone replaces it.
- **To reverse:**
  - **Off:** unset `GITHUB_TOKEN` or `GITHUB_REPO`, which turns the
    integration off. The tools go, the sync does nothing, and
    `/admin/tickets` shows the copy as it was.
  - **Removed:** revert #230 to #233, and add schema statements that drop
    `tickets`, `syncs` and `filings`.
  - **A platform instead:** another system through Composio or Nango keeps
    the same 3 tools in front of the model, and swaps what is behind them.

## D20. Configuration is the behavior, and code its interpreter

- **Status:** active, since 2026-12-30 (Day 29).
- **Decided:** what a customer would change is configuration, parsed at
  startup, and the code reads it.
  - **Levels:** the product's defaults (`content/defaults.json`), the
    customer's overrides (`settings` in `content/customers/<id>.json`) and
    `ROUTES`, resolved in one function, `resolve` in `src/lib/settings.ts`.
    `CUSTOMER` names the file, and a tenant is a build.
  - **Rules as a language:** an Ohm grammar over the Day 28 rule objects.
    The product's rules name no team; a customer's sit beside its file. A
    model proposes a rule in one line, and a person approves it after a dry
    run (`pnpm rule`).
  - **Entities from descriptions:** `pnpm generate` writes an entity's
    table, module, route, test and page from a short JSON description, and
    `--check` refuses a hand edit.
  - **The check as a Turborepo task graph,** cached locally and in CI.
- **Why:** Harbor Dental, a second tenant, came up from its file alone. The
  rule language reads in a diff, and the model's first line for an IT rule
  parsed and routed the 2 tickets it should. A 30-line description gives a
  301-line entity. A warm check takes 0.13 s ([`docs/config.md`](../../docs/config.md)).
- **Costs:**
  - **A tenant per build:** one build serves one customer, as `CUSTOMER` is
    inlined at build.
  - **Generated code to read:** the generated files are committed, and a
    change to the generator changes every entity's.
  - **One knowledge base:** `content/knowledge/` stays the first customer's.
  - **The cold check gains little:** the tests bound it, at 49 s against
    55.8 s for the old chain.
- **To reverse:** set `CUSTOMER` to the one customer, keep the rule files
  as they are (the JSON shape is what the parser builds), and run the old
  chain in place of `turbo run`. Generated entities stay working code.
- **Not yet:** the apps and packages monorepo waits for a second app, or a
  second reader of a package (`docs/config.md`).

## D21. Permissions below the model, and each customer's rows apart in Postgres

- **Status:** active, since 2026-12-30 (Day 30).
- **Decided:** a prompt can't enforce a permission, so code does, below
  the model.
  - **Sign-in and roles:** people and services sign in with keys, shown
    once and stored as a hash. A viewer reads, an agent also acts, and an
    admin also administers. Every page, server action and route checks the
    caller (`src/lib/auth.ts`).
  - **Tools:** every tool checks the caller's role itself when it runs
    (`src/lib/tool.ts`), and the chat offers only the role's tools.
  - **Rows:** every table has a customer column and a row-level security
    policy, and the app queries as `workbot_app`, which owns nothing.
  - **Data at rest and in traces:** a person's integration token is
    sealed with AES-256-GCM. Traces' errors are redacted, and old rows are
    deleted on windows a contract can shorten.
  - **Injection:** 20 planted attempts run as an eval, and 5 of them run in
    CI's gate.
- **Why:** a confused deputy acts with its caller's authority on
  instructions it read. What it can call bounds the damage, and what it is
  told doesn't ([`docs/security.md`](../../docs/security.md)).
- **Costs:**
  - **A transaction per query** on Postgres, to set the role and the
    customer, so that a pooled connection keeps nothing.
  - **Policies enabled, not forced:** the owner isn't bound while a
    deployment of the code before them still queries as the owner on the
    shared preview database.
  - **Natural keys** stay unique across customers.
  - **The agent role** is offered the writes, so only the model's judgment
    and the person's yes stop a planted write.
- **To reverse:** drop the policies and query as the owner (`src/lib/db.ts`).
  The sign-in can be lifted by having `requireUser` return an admin, though
  the pages would then be public again.

## D22. Each format by its own path, chosen from the file's bytes

- **Status:** active, since 2026-12-30 (Day 31).
- **Decided:** a file's bytes decide its format (`src/lib/files.ts`), and
  the format its path to the model:
  - **A PDF with a text layer** goes as its pages' text.
  - **A scan or an image** goes as the file.
  - **A Word document** goes as its text, with tracked changes marked
    `[+inserted+]` and `[-deleted-]`.
  - **A spreadsheet** never enters a prompt: it loads into a sandboxed
    DuckDB per question, and the small model answers in SQL that the page
    shows.
- **Why:** on 10 invoices, both PDF paths got every graded field, and the
  text path cost under a third less; on 10 Word contracts, every field and
  each of the 28 changes came out right; on the 50,000-row export, the
  small model answered 5 of 5 at $0.0005 a question, as the large one did
  at $0.0243 ([`docs/documents.md`](../../docs/documents.md)).
- **Costs:**
  - **The text path loses layout**, and a typed cover on scanned pages
    sends the whole file as text: splitting a document by page is not
    built.
  - **A long document isn't read in parts:** past 150,000 characters of
    text, a PDF goes as the file and a Word file is turned down.
  - **Each question rebuilds its database** from the stored file, about a
    second for 50,000 rows.
  - **Only word/document.xml and the first worksheet are read.**
- **To reverse:** have `ingest` route with `file: true`, so every PDF
  goes as the file. A spreadsheet has no path back to a prompt, as a
  50,000-row export doesn't fit one.

## D23. One assistant on every channel, with conversations on the server

- **Status:** active, since 2026-12-30 (Day 32).
- **Decided:** every channel's adapter hands one shape of message to the
  same turn (`src/lib/assistant.ts`).
  - **Conversations** live on the server, so the web chat's history is a
    copy, not the record.
  - **Linking:** a sender is linked to a person only by a one-time code,
    never by a matching number.
  - **SMS and WhatsApp** go through Twilio's webhooks to a workflow, and
    their replies through an outbound table that never sends twice.
  - **Slack** goes through the Vercel Chat SDK, its state on WorkBot's own
    database.
- **Why:** a history kept in the browser can't be continued from a phone,
  and a webhook can't wait for a model. A phone number is a claim, while
  holding both accounts is proof. The rehearsal ran one conversation from
  the web to WhatsApp, with a hand-off that held the web's first question
  ([`docs/channels.md`](../../docs/channels.md)).
- **Costs:**
  - **Nothing proves delivery yet:** no Twilio account or Slack workspace
    is configured, so every reply fails with that reason.
  - **A crash between Twilio's acceptance and storing its id** can send a
    reply twice.
  - **Slack keeps memories per thread.**
  - **The signed-out web visitor** gets no customer note, until someone
    decides who they are.
- **To reverse:** drop the save in `/api/chat` and the browser's copy is
  the record again; each channel's route can be removed on its own.

## D24. Each operation by its kind: request, stream, job or workflow

- **Status:** active, since 2026-12-30 (Day 33).
- **Decided:** every operation is one of 4 kinds, each run where it fits
  ([`docs/execution.md`](../../docs/execution.md)).
  - **Requests and streams** run in Vercel Functions, the chat's stream
    kept in Postgres so a reload replays it.
  - **Jobs and workflows** run on Inngest, with a concurrency key per
    sender, retries that end at once on an error no retry fixes, and dead
    letters an admin sends back once.
  - **Domain events** are an outbox in Postgres, read by each consumer in
    transaction order.
  - **Live calls** run on a WebSocket server in a container, with
    Postgres's NOTIFY as the backplane.
- **Why:** the documents API made 2 model calls inside a request, and a
  call outlasts a function's connection. The load test kept 4 senders
  moving behind a noisy one's backlog, put exactly its broken PDFs in the
  dead letters, and lost nothing.
- **Costs:**
  - **One engine for jobs and workflows,** so its plan's limits are the
    queue's.
  - **A cap per sender leaves slots idle** once only one sender has work.
  - **NOTIFY keeps nothing,** so a supervisor who joins late misses what
    came before.
  - **Investigating a request is still a request,** named as the next to
    move.
- **To reverse:** drop the concurrency keys and the dead letters'
  handlers; the documents API can read inside the request again by
  calling `ingest` as before Day 33.

## D25. 2 images and Postgres, on a neo-cloud or a major cloud per customer

- **Status:** active, since 2026-12-30 (Day 34).
- **Decided:** WorkBot ships as 2 container images, `web` and `tools`,
  and a Postgres with pgvector, so it runs on any platform with
  containers ([`docs/hosting.md`](../../docs/hosting.md),
  [`docs/deploy.md`](../../docs/deploy.md)).
  - **Fieldstone Supply** runs on the neo-cloud: Vercel, Supabase,
    Inngest Cloud and Render, with a Neon branch per pull request.
  - **Harbor Dental** runs on Google Cloud under one business associate
    agreement: Cloud Run, Cloud SQL and Secret Manager, with Inngest
    self-hosted in the project.
  - **Nothing doubles what WorkBot has:** no cloud queue beside Inngest,
    and no object storage until documents outgrow Postgres.
- **Why:** the images passed the eval smoke gate and the load test on a
  stack shaped like a major cloud. At 100,000 users the model is most of
  the bill on every platform, so the customer's estate, regulation and
  operators decide, not price.
- **Costs:**
  - **The tools image is 3.2 GB,** for musl and glibc builds of every
    native package.
  - **A direct database connection is required:** no transaction
    pooler.
  - **The deployments are written as steps,** not run: no account was
    available.
- **To reverse:** Vercel's own build still deploys the app as before;
  the images and `compose.yaml` can be dropped without touching the code.

## D26. Infrastructure as code, on 3 targets in order of preference

- **Status:** active, since 2026-12-30 (Day 35).
- **Decided:** WorkBot's infrastructure is code a machine applies
  ([`docs/infrastructure.md`](../../docs/infrastructure.md)), with the
  same 2 images on each target, preferred in this order:
  1. **Managed containers:** Cloud Run and Cloud SQL in Terraform
     (`infra/gcp`), with staging and production from one root.
  2. **Kubernetes,** where the customer's platform team runs a cluster:
     the platform in Terraform (`infra/kubernetes`) and WorkBot as a
     Helm chart (`infra/chart`), with the Gateway API and KEDA.
  3. **A VM,** where policy demands one: hardened, with no SSH, keyed
     from Key Vault (`infra/azure`).
  - **State is remote and locked,** one per environment, and no secret
    passes through a plan or a state: passwords are ephemeral and
    write-only, and API keys are set outside Terraform.
  - **A release migrates forward first,** then waits for the new
    version, runs the smoke suite, and restores the previous release on
    a failure.
- **Why:** on kind, the cluster target was destroyed and recreated from
  nothing in one command. It scaled on the queue and back, and a broken
  release never took traffic. The mocked plans hold each environment's
  differences to one map.
- **Costs:**
  - **Neither cloud was applied:** the plans run on mocked providers
    until an account is connected.
  - **Each target runs its own add-ons,** such as Traefik, KEDA and the
    Gateway API's resource types on a cluster, and each needs its own
    upgrades.
  - **The in-cluster smoke suite** costs a model call per case on every
    release.
- **To reverse:** Day 34's steps in `docs/deploy.md` still deploy by
  hand, and `infra/` can be dropped without touching the app.

## D27. One way out, a key per environment, and a stack apart on request

- **Status:** active, since 2026-12-31 (Day 36).
- **Decided:** a regulated customer's deployment is hardened in layers
  ([`docs/isolation.md`](../../docs/isolation.md)):
  - **The network:** 3 tiers, with no public database. Every call out
    goes through one egress proxy, Squid, which allowlists the product's
    hosts and the customer's own and logs every request.
  - **The keys:** a KMS key per environment, rotated every 90 days, with
    the database and every secret under it and every read logged.
  - **The tenancy:** shared infrastructure with row-level security for
    most customers. A stack of its own is one variable more:
    `harbor-dental.tfvars` on Google Cloud, a namespace with its own
    Postgres behind a network policy on a cluster.
  - **Capacity** is measured, not assumed: `pnpm bench` doubles the load
    to the first bottleneck, one fix a round.
- **Why:** the cluster showed every layer holding:
  - The proxy refused what wasn't listed, and the policy dropped a call
    around it.
  - The shared namespace couldn't reach Harbor's database, while
    Harbor's own pod could.
  - Three fixes took the API from 280 calls a second to 2,470: a capped
    list, a CPU trigger, and a key marked used once a minute.
  - The rehearsed outage kept quality at 37 times the cost.
- **Costs:**
  - **A tenant apart is a second stack:** its pods, its upgrades and,
    on Google Cloud, its own bill.
  - **Every host the agent reads must be listed,** customer by customer.
  - **On Google Cloud, the proxy isn't the only way out yet.**
  - **The cluster's Secrets aren't under a KMS.**
- **To reverse:** set `egress.enabled=false` and drop `tenant` from a
  variable file. The keys can't go back, as Cloud SQL's encryption is
  set when the instance is made.

## D28. The handover is tested on the people who receive it

- **Status:** active, since 2026-12-31 (Day 37).
- **Decided:** before a customer takes WorkBot over, someone who didn't
  write the documents follows them. That is one session per role that
  receives it: the platform engineer who deploys it, the operations
  lead, the security reviewer, the on-call engineer and the finance
  manager.
  - **The plan:** the sessions run from `docs/research.md`.
  - **The findings:** each finding goes to the documents, the
    configuration or the code, in `docs/findings.md`.
  - **The top 3 ship the same day,** and the rest go to the backlog.
  - **Each control is marked as it is:** it runs, it is written but not
    applied, or it isn't built.
- **Why:**
  - **The deployment broke from nothing:** the delivery test, run by
    someone else, found that a fresh cluster's browser could never
    start, which Day 36's release had hidden.
  - **No role had a way in:** every role started at a README that had
    nothing for it.
  - **The documents said more than was built:** the security reviewer
    found answers that called written controls running.
- **Costs:**
  - **Agents aren't the customer's people:** they show where the
    documents fall short, not what real people need, nor how common
    each problem is.
  - **Every round takes a day,** and its fixes need the next round to
    check them.
- **To reverse:** stop running the sessions; nothing in the product
  depends on them.

## D29. Growth measured and kept within the rules, in code

- **Status:** active, since 2026-12-31 (Day 38).
- **Decided:** WorkBot finds its customers in 3 ways, each held by code
  rather than by care ([`docs/growth.md`](../../docs/growth.md)):
  - **The public site is built for answer engines.**
    - The 5 buyer questions live in one file, `apps/site/src/site.ts`,
      and every page, the sitemap, `robots.txt`, `llms.txt` and the
      structured data are made from it.
    - Each answer opens with one phrase for the entity, as other
      products share the name.
    - `pnpm check:aeo` fails a regression in CI.
  - **Citations are measured, not assumed.** Every Monday, each
    assistant is asked the questions with its search on, as they name
    WorkBot and as a buyer asks with no name, and what it cites is kept.
  - **Targets and outreach are code:**
    - an account's score is computed from facts that each carry a page
      and a quote, and an unknown fact scores nothing;
    - no email is made without its sender, a postal address and a
      signed one-click unsubscribe;
    - every send checks the suppressions first;
    - LinkedIn and Instagram get drafts for a person to send, never
      automation.
- **Why:**
  - The baseline was 0 of 10: the site has no public address yet, and
    the answers named other products called WorkBot.
  - The rules of commercial email, and the platforms' terms, can't be
    trusted to care, so the code refuses what breaks them.
- **Costs:**
  - **A run of the measurement costs about 30 cents.** Most of it is
    the web searches, which the traces don't price.
  - **The target list needs a person** to check its evidence.
  - **Nothing is sent** until a sending domain has its SPF, DKIM and
    DMARC records and a real sender.
- **To reverse:** stop the Monday job and remove the outreach module;
  the site's pages stand on their own.

## D30. Numbers a person can check: sources, definitions and shown SQL

- **Status:** active, since 2026-12-31 (Day 39).
- **Decided:** every number WorkBot publishes about its market or itself
  carries its own check ([`docs/analytics.md`](../../docs/analytics.md)):
  - **The research dossier** (`/research` on the public site, and its
    dataset):
    - every claim with the sources that make it and a quote from each;
    - a confidence label computed in code from those sources, never
      typed;
    - the weakest finding named as such.
  - **The metrics** are defined once, as SQL files with data tests that
    must return no rows. The report, the analyst and the tests read the
    same files.
  - **The analytics run where the data's size calls for them:** today,
    Day 31's locked DuckDB sandbox. ClickHouse, Metabase and Hex come
    when the volume or a reader who isn't an engineer does.
  - **The analyst answers only in SQL it shows,** read-only and limited,
    checked against known answers. Its weekly summary goes to a person
    before anyone else.
- **Why:**
  - The analyst matched 3 of 3 known answers, each with its query.
  - The dossier's labels can be recomputed by anyone from its dataset.
- **Costs:**
  - **The dataset is synthetic** until production has enough use to
    measure.
  - **An agent's research is only as good as its sources:** pages that
    block automated reading leave claims on search excerpts, which the
    labels hold back.
  - **A warehouse, when it comes, is one more system to run.**
- **To reverse:** delete the metric files and the analyst. The dossier
  stands on its own page.

## D31. A release is the routine, gated as the customer its evals were written for

- **Status:** active, since 2026-12-31 (Day 40).
- **Decided:** the final release runs as every release since Day 35:
  - **One path:** images built once per commit, a cluster made from code,
    one chart and `infra/release.sh`, into the shared namespace and a
    tenant's own, each gated by the eval smoke suite as `helm test`, each
    health check naming the commit.
  - **A tenant without eval sets of its own** runs the first customer's,
    as that customer (`tests.evalsEnv`), with its own routes, so the gate
    measures the models it answers on.
  - **Every number in the architecture document names its file,** and
    every gap is named, with what would close it.
  - **The demonstration drives the running app** (`pnpm demo`), and names
    where each thing it leaves out is proven rather than staging it.
- **Why:**
  - A release that runs a process already tested many times has nothing
    new to fail on.
  - As itself, Harbor's gate would fail every triage case on an unknown
    team, which says nothing about the release.
- **Costs:**
  - **Harbor's gate measures Fieldstone's questions,** not its own, until
    WB-174 gives it eval sets.
  - **Its chat on Opus first** made its gate $0.57, against $0.22 on the
    small route, and Opus judges its own answers there.
  - **The recording is short of the 10 minutes asked:** 4 items are left
    to their evidence.
- **To reverse:** set `tests.evals: false` in the tenant's values, as
  before Day 40.
