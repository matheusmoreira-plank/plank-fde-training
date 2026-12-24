# Fleet tasks

The 50 tasks of Day 22's fleet, F-01 to F-50, one agent each
(`pnpm fleet file docs/fleet-tasks.md` files them as issues). They come from a
read-only survey of the code in 3 areas, 25 candidates each: libraries, routes
and workflows (F-01 to F-20); CLIs, docs, the site and the eval sets (F-21 to
F-35); and pages and components (F-36 to F-48). F-49 and F-50 are the 2
follow-ups from #104's last review.

Each task changes only the files on its `Changes:` line, and no 2 tasks change
the same file, so their pull requests don't conflict. Each names the test to
write first, which fails today, except where it says it guards behavior that
already holds.

## F-01 Refuse trailing-dot hosts and IPv4-embedding IPv6 in checkUrl

### Goal

In `apps/web/src/lib/web.ts`: checkUrl (71-81) compares host names literally, and Node keeps a trailing dot. So `http://localhost./` and `http://metadata.google.internal./` pass. The IPv6 blocklist (36-44) also leaves out `::/96` (`[::a00:1]`) and NAT64 `64:ff9b::/96`.

### Acceptance criteria

- [ ] Trailing-dot localhost and `.internal` names throw "private network".
- [ ] `[::10.0.0.1]` and `[64:ff9b::a00:1]` throw.
- [ ] Public hosts still pass.

### Constraints

- Change only the files under Changes; read any other file you need.
- Keep every existing test passing, and add no dependency.
- The tests run offline, on the in-memory database: no model, network or browser.

### Related code and docs

Changes: `apps/web/src/lib/web.ts`, `apps/web/src/lib/web.test.ts`

Survey note: apps/web/src/lib/web.ts, with web.test.ts

### Test

web.test.ts: `expect(() => checkUrl("http://localhost./")).toThrow(/private network/)`. Today it returns a URL.

## F-02 Guard expireUnanswered and fileRequest against non-UUID ids

### Goal

In `apps/web/src/lib/inbox.ts`: most other queries in this module that take an inbox id checks `isItemId` (38-40) first. expireUnanswered (261-273) and fileRequest (288-319) send any string to the uuid column, so Postgres throws a syntax error.

### Acceptance criteria

- [ ] `expireUnanswered("abc")` resolves null and runs no query.
- [ ] `fileRequest("abc", fields)` throws "Document abc is not in the inbox.".
- [ ] Existing tests pass.

### Constraints

- Change only the files under Changes; read any other file you need.
- Keep every existing test passing, and add no dependency.
- The tests run offline, on the in-memory database: no model, network or browser.

### Related code and docs

Changes: `apps/web/src/lib/inbox.ts`, `apps/web/src/lib/inbox.test.ts`

Survey note: apps/web/src/lib/inbox.ts, with inbox.test.ts

### Test

inbox.test.ts: `await expect(expireUnanswered("abc")).resolves.toBeNull()`. Today it rejects.

## F-03 Fail when Voyage returns fewer embeddings than texts

### Goal

In `apps/web/src/lib/embeddings.ts`: embed (55-60) pushes whatever `data` holds. A short reply leaves vectors out of line with the chunks, and indexKnowledge (knowledge.ts 248) then crashes on `vectors[index]`. The 128-text batching (39) has no test.

### Acceptance criteria

- [ ] A short batch throws "Voyage AI returned 1 embeddings for 2 texts." 130 texts make 2 posts (128, then 2), kept in order.

### Constraints

- Change only the files under Changes; read any other file you need.
- Keep every existing test passing, and add no dependency.
- The tests run offline, on the in-memory database: no model, network or browser.

### Related code and docs

Changes: `apps/web/src/lib/embeddings.ts`, `apps/web/src/lib/embeddings.test.ts`

Survey note: apps/web/src/lib/embeddings.ts, with embeddings.test.ts

### Test

embeddings.test.ts, post returns 1 entry for 2 texts: `rejects.toThrow(/for 2 texts/)`. Today it resolves.

## F-04 Drop repeated facts within one extraction before keeping 3

### Goal

In `apps/web/src/lib/memory.ts`: extractMemories (145-154) removes only facts already in `known`. The model's own repeats survive, so `slice(0, 3)` can return [A, A, B] and push out a distinct C.

### Acceptance criteria

- [ ] A repeated text in one output is kept once, and the first copy wins.
- [ ] Up to 3 distinct facts come back.
- [ ] The known-fact filter is unchanged.

### Constraints

- Change only the files under Changes; read any other file you need.
- Keep every existing test passing, and add no dependency.
- The tests run offline, on the in-memory database: no model, network or browser.

### Related code and docs

Changes: `apps/web/src/lib/memory.ts`, `apps/web/src/lib/memory.test.ts`

Survey note: apps/web/src/lib/memory.ts, with memory.test.ts

### Test

`memory.test.ts`: with an extractor whose output is 4 `{ kind, text }` facts, A, A, B and C, `expect((await extractMemories(extractor([A, A, B, C]), exchange, [])).map((m) => m.text)).toEqual(["A", "B", "C"])`. Today it gives A, A, B.

## F-05 Catch nested quantifiers hidden behind an extra group in grep

### Goal

In `apps/web/src/lib/knowledge.ts`: NESTED_QUANTIFIER (402) allows no `)` between the inner quantifier and the group's close. So `((a+))+` and `((a)+)+` pass the check at 412. I confirmed this with node. These are the catastrophic patterns the comment (399-400) says grep refuses.

### Acceptance criteria

- [ ] Both patterns throw "without a repeated group inside a repeat".
- [ ] `(a+)+` is still refused.
- [ ] `\$500` still matches.

### Constraints

- Change only the files under Changes; read any other file you need.
- Keep every existing test passing, and add no dependency.
- The tests run offline, on the in-memory database: no model, network or browser.

### Related code and docs

Changes: `apps/web/src/lib/knowledge.ts`, `apps/web/src/lib/knowledge.test.ts`

Survey note: apps/web/src/lib/knowledge.ts, with knowledge.test.ts

### Test

knowledge.test.ts: `await expect(grep("((a+))+", undefined)).rejects.toThrow(/repeated group/)`. Today it resolves.

## F-06 Keep a rate-limit bucket from draining when the clock steps back

### Goal

In `apps/web/src/lib/rate-limit.ts`: line 29 adds `(now - bucket.at) * rate`. A `now` before `bucket.at` (an NTP step) takes tokens away, so a step back of 1 hour locks the visitor out for about an hour. The MAX_BUCKETS eviction (38-41) has no test.

### Acceptance criteria

- [ ] Elapsed time is clamped at 0.
- [ ] A key whose bucket was emptied gets a full bucket once 10,000 newer keys have been used.

### Constraints

- Change only the files under Changes; read any other file you need.
- Keep every existing test passing, and add no dependency.
- The tests run offline, on the in-memory database: no model, network or browser.

### Related code and docs

Changes: `apps/web/src/lib/rate-limit.ts`, `apps/web/src/lib/rate-limit.test.ts`

Survey note: apps/web/src/lib/rate-limit.ts, with rate-limit.test.ts

### Test

rate-limit.test.ts: one `allow` at 1_000_000, then `allow("v", LIMIT, 1_000_000 - 3_600_000).ok` should be `true`. Today it is false.

## F-07 Show 999.5 to 999.9 ms as seconds, and test the trace formatters

### Goal

In `apps/web/src/lib/trace-model.ts`: formatMs (81-84) checks `ms < 1000` before rounding, so 999.6 prints "1000 ms". formatDollars, formatMs and tenantLabel (75-91) have no direct unit tests, and /admin/traces shows all 3.

### Acceptance criteria

- [ ] 999.6 gives "1.0 s", 999.4 gives "999 ms", null gives "—". formatDollars is covered at 0, 0.005 and 1.234. tenantLabel shortens only a UUID.

### Constraints

- Change only the files under Changes; read any other file you need.
- Keep every existing test passing, and add no dependency.
- The tests run offline, on the in-memory database: no model, network or browser.

### Related code and docs

Changes: `apps/web/src/lib/trace-model.ts`, `apps/web/src/lib/trace-model.test.ts`

Survey note: apps/web/src/lib/trace-model.ts, with a new trace-model.test.ts

### Test

`expect(formatMs(999.6)).toBe("1.0 s")`. Today it gives "1000 ms".

## F-08 Bound checkAlerts' windows at the time it is given

### Goal

In `apps/web/src/lib/alerts.ts`: both queries (31-41) filter only `time > $1 - interval` and have no `time <= $1`. So `checkAlerts(budget, pastNow)` counts every later trace. The keys built from `now` (21-24) are untested.

### Acceptance criteria

- [ ] Traces after `now` are ignored.
- [ ] The keys are `watch:failures:<UTC hour>` and `watch:spend:<UTC day>` of `now`. watch.test.ts still passes.

### Constraints

- Change only the files under Changes; read any other file you need.
- Keep every existing test passing, and add no dependency.
- The tests run offline, on the in-memory database: no model, network or browser.

### Related code and docs

Changes: `apps/web/src/lib/alerts.ts`, `apps/web/src/lib/alerts.test.ts`

Survey note: apps/web/src/lib/alerts.ts, with a new alerts.test.ts

### Test

alerts.test.ts, with 11 failing traces seeded now: `expect(await checkAlerts(5, twoHoursAgo)).toEqual([])`. Today it returns a failures alert.

## F-09 Order the traces summary by prompt version number, not text

### Goal

In `apps/web/src/lib/tracing.ts`: traceSummary's byPrompt query (334-340) ends `order by prompt`, a text sort. So `workbot/system@10` lists before `@2`. The fallback label `@code` (chat.ts 237) must still sort somewhere.

### Acceptance criteria

- [ ] Rows sort by name, then by numeric version.
- [ ] A non-numeric label sorts after the numbered ones.
- [ ] The existing @1/@2 test passes.

### Constraints

- Change only the files under Changes; read any other file you need.
- Keep every existing test passing, and add no dependency.
- The tests run offline, on the in-memory database: no model, network or browser.

### Related code and docs

Changes: `apps/web/src/lib/tracing.ts`, `apps/web/src/lib/tracing.test.ts`

Survey note: apps/web/src/lib/tracing.ts, with tracing.test.ts

### Test

tracing.test.ts, seeding @10 and @2: `expect(byPrompt.map((p) => p.prompt)).toEqual(["workbot/system@2", "workbot/system@10"])`. Today the order is reversed.

## F-10 Strip control characters from a document's name

### Goal

In `apps/web/src/lib/documents.ts`: documentName (149-156) replaces only slashes, CR and LF. A multipart file name with NUL or a tab reaches the `name` column, and Postgres text refuses `\u0000`. POST /api/documents then fails with a 500 instead of filing.

### Acceptance criteria

- [ ] C0 control characters and DEL become spaces.
- [ ] The "Document" fallback and the 200-character cap stay.

### Constraints

- Change only the files under Changes; read any other file you need.
- Keep every existing test passing, and add no dependency.
- The tests run offline, on the in-memory database: no model, network or browser.

### Related code and docs

Changes: `apps/web/src/lib/documents.ts`, `apps/web/src/lib/documents.test.ts`

Survey note: apps/web/src/lib/documents.ts, with documents.test.ts

### Test

documents.test.ts: `expect(documentName("a\u0000b\tc.pdf")).toBe("a b c.pdf")`. Today the NUL and the tab are kept.

## F-11 Read a page once when two searches lead to it

### Goal

In `apps/web/src/lib/research.ts`: readWeb (256-278) reads each query's top result separately. When 2 queries share a top URL, the page is read twice, its facts are extracted twice, and it gets 2 source numbers (114-121).

### Acceptance criteria

- [ ] Sources are unique by URL, and the first query wins.
- [ ] `read` runs once for a shared URL.
- [ ] Numbers stay consecutive.

### Constraints

- Change only the files under Changes; read any other file you need.
- Keep every existing test passing, and add no dependency.
- The tests run offline, on the in-memory database: no model, network or browser.

### Related code and docs

Changes: `apps/web/src/lib/research.ts`, `apps/web/src/lib/research.test.ts`

Survey note: apps/web/src/lib/research.ts, with research.test.ts

### Test

research.test.ts, with a search returning the same URL for both queries: `expect(read).toHaveBeenCalledOnce()`. Today it is called twice.

## F-12 Sort and clamp a recording's timeline spans

### Goal

In `apps/web/src/lib/video.ts`: summarize (279-281) prints the model's spans as they come. Spans out of order, a `to` past the known `end` (260), or a `to` before `from` all reach the timeline.

### Acceptance criteria

- [ ] Spans sort by `from`.
- [ ] Times are clamped to [0, end], and a `to` before `from` becomes `from`.
- [ ] Well-formed output is unchanged.

### Constraints

- Change only the files under Changes; read any other file you need.
- Keep every existing test passing, and add no dependency.
- The tests run offline, on the in-memory database: no model, network or browser.

### Related code and docs

Changes: `apps/web/src/lib/video.ts`, `apps/web/src/lib/video.test.ts`

Survey note: apps/web/src/lib/video.ts, with video.test.ts

### Test

`video.test.ts`: spans `[{ from: 10, to: 20, text: "B" }, { from: 0, to: 10, text: "A" }]` with `seconds: 15` print `0:00-0:10` before `0:10-0:15`. Today they print unsorted, and the last ends at `0:20`.

## F-13 Refuse a golden set with repeated case ids

### Goal

In `apps/web/src/lib/eval.ts`: goldenSet (38) is `z.array(goldenCase).min(1)` and doesn't check that ids (23) are unique. A pasted case then counts twice in the mean, and its report rows can't be told apart.

### Acceptance criteria

- [ ] A repeated id fails with a message naming it.
- [ ] The real `content/eval/golden.json` still parses.

### Constraints

- Change only the files under Changes; read any other file you need.
- Keep every existing test passing, and add no dependency.
- The tests run offline, on the in-memory database: no model, network or browser.

### Related code and docs

Changes: `apps/web/src/lib/eval.ts`, `apps/web/src/lib/eval.test.ts`

Survey note: apps/web/src/lib/eval.ts, with eval.test.ts

### Test

eval.test.ts: `expect(goldenSet.safeParse([c, c]).success).toBe(false)`. Today it is true.

## F-14 Cut an overlong voice line at "!" and at a sentence ending on the limit

### Goal

In `apps/web/src/lib/voice.ts`: fit (55-61) cuts only at ". " or "? ". A line of "!" sentences gets the hard "…" cut. A period that is the 300th character is missed, because no space follows it inside `cut`.

### Acceptance criteria

- [ ] `! ` counts as a sentence end.
- [ ] A sentence ending exactly at MAX_LINE is kept whole.
- [ ] Lines of 300 characters or fewer are unchanged.

### Constraints

- Change only the files under Changes; read any other file you need.
- Keep every existing test passing, and add no dependency.
- The tests run offline, on the in-memory database: no model, network or browser.

### Related code and docs

Changes: `apps/web/src/lib/voice.ts`, `apps/web/src/lib/voice.test.ts`

Survey note: apps/web/src/lib/voice.ts, with voice.test.ts

### Test

voice.test.ts, with `"Got it! ".repeat(40)`: `expect(say).toMatch(/!$/)`. Today it ends with "…".

## F-15 Refuse a yes-no correction that isn't true or false

### Goal

In `apps/web/src/lib/corrections.ts`: valueOf's yes-no case (123-124) returns `typed === "true"`. So "yes", "TRUE" or a tampered form value silently becomes false, which can flip an invoice's `paid`.

### Acceptance criteria

- [ ] "true" and "false" map to booleans.
- [ ] Any other non-empty value fails with "Paid must be yes or no." An empty optional field still clears.

### Constraints

- Change only the files under Changes; read any other file you need.
- Keep every existing test passing, and add no dependency.
- The tests run offline, on the in-memory database: no model, network or browser.

### Related code and docs

Changes: `apps/web/src/lib/corrections.ts`, `apps/web/src/lib/corrections.test.ts`

Survey note: apps/web/src/lib/corrections.ts, with corrections.test.ts

### Test

corrections.test.ts: `readCorrections("invoice", invoice, ["paid"], () => "yes").ok` should be false. Today it is true.

## F-16 Read a multipart upload whatever the case of its content type

### Goal

In `apps/web/src/app/api/documents/route.ts`: line 27 checks `startsWith("multipart/form-data")`, which is case-sensitive, though media types aren't. A `Multipart/Form-Data` upload is answered "Body is not JSON". The oversize 400 (48-54) and the ChatSetupError 503 (98) are untested.

### Acceptance criteria

- [ ] A mixed-case multipart header files the document (201).
- [ ] A file over the mocked limit gets 400.
- [ ] With no key, the route answers 503 and calls no model.

### Constraints

- Change only the files under Changes; read any other file you need.
- Keep every existing test passing, and add no dependency.
- The tests run offline, on the in-memory database: no model, network or browser.

### Related code and docs

Changes: `apps/web/src/app/api/documents/route.ts`, `apps/web/src/app/api/documents/route.test.ts`

Survey note: apps/web/src/app/api/documents/route.ts, with route.test.ts

### Test

`route.test.ts`: send the same form body with only the `multipart/form-data` part of the content type upper-cased (`Multipart/Form-Data; boundary=<the same boundary, unchanged>`), and `expect(response.status).toBe(201)`. Today it is 400.

## F-17 Say why /api/requests refuses JSON that isn't an object

### Goal

In `apps/web/src/app/api/requests/route.ts`: POST passes any JSON to createRequest (24). For `[]`, `null` or `"Refund"`, Zod reports only a form error, which createRequest's `fieldErrors` drops (requests.ts 40). The 400 then carries `errors: {}`, though api/AGENTS.md promises the field errors.

### Acceptance criteria

- [ ] A non-object body gets 400 "Invalid request" with `errors.body` saying to send a JSON object.
- [ ] Object bodies behave as before.
- [ ] Nothing is filed.

### Constraints

- Change only the files under Changes; read any other file you need.
- Keep every existing test passing, and add no dependency.
- The tests run offline, on the in-memory database: no model, network or browser.

### Related code and docs

Changes: `apps/web/src/app/api/requests/route.ts`, `apps/web/src/app/api/requests/route.test.ts`

Survey note: apps/web/src/app/api/requests/route.ts, with route.test.ts

### Test

route.test.ts: `errors.body` from `post("[]")` should be defined. Today `errors` is `{}`.

## F-18 Hold numbered fact lines to the researcher's source rule

### Goal

In `apps/web/src/lib/explainer.ts`: unsourcedFacts (144-150) checks only lines that start with `-`, `*` or `•`. A researcher that writes "1. Refunds over $500 need a manager." gets past the guardrail (188) with no bracketed source.

### Acceptance criteria

- [ ] Lines starting `1.` or `1)` are checked too.
- [ ] Sourced numbered lines pass.
- [ ] Prose lines are still ignored.
- [ ] The guardrail blocks an unsourced numbered fact.

### Constraints

- Change only the files under Changes; read any other file you need.
- Keep every existing test passing, and add no dependency.
- The tests run offline, on the in-memory database: no model, network or browser.

### Related code and docs

Changes: `apps/web/src/lib/explainer.ts`, `apps/web/src/lib/explainer.test.ts`

Survey note: apps/web/src/lib/explainer.ts, with explainer.test.ts

### Test

`expect(unsourcedFacts("1. Unsourced.\n2. Sourced [a.md]")).toEqual(["1. Unsourced."])`. Today it returns `[]`.

## F-19 Save a repeated finding once

### Goal

In `apps/web/src/lib/investigate.ts`: save_finding's run (192-195) pushes every call. A second save of the same text and source duplicates it in `findings`, in each specialist's "Known so far" (255), and in the fallback report when the run stops early. The prompts ask the models to skip repeats, but the code never checks.

### Acceptance criteria

- [ ] A finding whose trimmed text and source match a saved one isn't added, and the call returns "Already saved as finding n." Distinct findings keep their order.

### Constraints

- Change only the files under Changes; read any other file you need.
- Keep every existing test passing, and add no dependency.
- The tests run offline, on the in-memory database: no model, network or browser.

### Related code and docs

Changes: `apps/web/src/lib/investigate.ts`, `apps/web/src/lib/investigate.test.ts`

Survey note: apps/web/src/lib/investigate.ts, with investigate.test.ts

### Test

investigate.test.ts, with a specialist that saves the same finding twice: `expect(result.findings).toHaveLength(1)`. Today it has 2.

## F-20 Fall back to og:description when description is empty

### Goal

In `apps/web/src/lib/scrape.ts`: description (40-52) returns the first matching meta tag's content even when it is empty. A page with `<meta name="description" content="">` before a full `og:description` then sends the model no Description line (159), though the scrape test at 182 counts on that line.

### Acceptance criteria

- [ ] An empty match is skipped and the next one is used.
- [ ] With no non-empty match, there is still no Description line.

### Constraints

- Change only the files under Changes; read any other file you need.
- Keep every existing test passing, and add no dependency.
- The tests run offline, on the in-memory database: no model, network or browser.

### Related code and docs

Changes: `apps/web/src/lib/scrape.ts`, `apps/web/src/lib/scrape.test.ts`

Survey note: apps/web/src/lib/scrape.ts, with scrape.test.ts

### Test

scrape.test.ts: the prompt should contain `Description: <og text>`. Today that line is missing.

## F-21 Catch eval's unknown flags and bad --prompt before the database

### Goal

In `apps/web/cli/eval.ts`: `parseArgs` (45-52) runs at top level with no catch, so `--run 3` dies with an ERR_PARSE_ARGS stack trace and no usage line. `workbot/system@` passes the check at 67-70, seeds the database (65), then prints "has no version ; it has 1" (79-84).

### Acceptance criteria

- [ ] An unknown flag or positional prints `Error:` plus a usage line and exits 1; an empty or non-integer version is refused before `seedPrompt`.

### Constraints

- Change only the files under Changes; read any other file you need.
- Keep every existing test passing, and add no dependency.
- The tests run offline, on the in-memory database: no model, network or browser.

### Related code and docs

Changes: `apps/web/cli/eval.ts`, `apps/web/cli/eval.test.ts`

Survey note: apps/web/cli/eval.ts, new apps/web/cli/eval.test.ts

### Test

spawn `node --import tsx cli/eval.ts --run 3` and assert stderr starts with `Error:`.

## F-22 Stop browse taking a flag as --start's value

### Goal

In `apps/web/cli/browse.ts`: `--start` reads `args[++index]` unchecked (36-37). `--start --allow-writes "task"` opens `apps/web/--allow-writes` as a file (53-55). `"Find it" --start --steps 5` reports `Unexpected "5"`. `--help` is also "Unexpected" (48).

### Acceptance criteria

- [ ] `--start` and `--steps` refuse a missing value or one starting with `--`, naming the flag.
- [ ] `--help` prints USAGE and exits 0.
- [ ] No Chrome starts on a parse error.

### Constraints

- Change only the files under Changes; read any other file you need.
- Keep every existing test passing, and add no dependency.
- The tests run offline, on the in-memory database: no model, network or browser.

### Related code and docs

Changes: `apps/web/cli/browse.ts`, `apps/web/cli/browse.test.ts`

Survey note: apps/web/cli/browse.ts, new apps/web/cli/browse.test.ts

### Test

spawn `cli/browse.ts "Find it" --start --steps 5` and assert stderr contains `--start takes`.

## F-23 Check pnpm scrape's URL before building the model

### Goal

In `apps/web/cli/scrape.ts`: `parse` takes any positional as the URL (51-52), and `chatModel` is built first (67). So `pnpm scrape example.com` without a key reports the missing key, not the bad URL. `--help` is "Unexpected" (54).

### Acceptance criteria

- [ ] `parse` calls `checkUrl` (apps/web/src/lib/web.ts 59).
- [ ] `--help` prints USAGE and exits 0.
- [ ] The `--pages` messages stay.

### Constraints

- Change only the files under Changes; read any other file you need.
- Keep every existing test passing, and add no dependency.
- The tests run offline, on the in-memory database: no model, network or browser.

### Related code and docs

Changes: `apps/web/cli/scrape.ts`, `apps/web/cli/scrape.test.ts`

Survey note: apps/web/cli/scrape.ts, new apps/web/cli/scrape.test.ts

### Test

spawn `cli/scrape.ts example.com` with the model keys removed. Expect `"example.com" isn't a URL.`; today stderr has the key error.

## F-24 Add --help and a missing-file message to pnpm extract

### Goal

In `apps/web/cli/extract.ts`: `--help` falls into `Unexpected "--help"` and exits 1 (39-40). A wrong path shows Node's raw `ENOENT: no such file or directory` from `fromPath` (apps/web/src/lib/extract.ts 96, 100).

### Acceptance criteria

- [ ] `--help` and `-h` print USAGE and exit 0 without building a model.
- [ ] A missing file fails with `There is no file at <path>.` The `--as` error is unchanged.

### Constraints

- Change only the files under Changes; read any other file you need.
- Keep every existing test passing, and add no dependency.
- The tests run offline, on the in-memory database: no model, network or browser.

### Related code and docs

Changes: `apps/web/cli/extract.ts`, `apps/web/cli/extract.test.ts`

Survey note: apps/web/cli/extract.ts, new apps/web/cli/extract.test.ts

### Test

spawn `cli/extract.ts --help` and assert exit 0 with stdout starting `Usage: pnpm extract`. Today it exits 1.

## F-25 Keep pnpm explain from sending --help to the pipeline

### Goal

In `apps/web/cli/explain.ts`: every argument joins the question (29). So `pnpm explain --help` starts a real Agent SDK run on "--help", billed to the Claude Code sign-in.

### Acceptance criteria

- [ ] `--help` and `-h` print usage and exit 0 without calling `explain`.
- [ ] Any other leading `--flag` exits 1.
- [ ] A plain question works as before.

### Constraints

- Change only the files under Changes; read any other file you need.
- Keep every existing test passing, and add no dependency.
- The tests run offline, on the in-memory database: no model, network or browser.

### Related code and docs

Changes: `apps/web/cli/explain.ts`, `apps/web/cli/explain.test.ts`

Survey note: apps/web/cli/explain.ts, new apps/web/cli/explain.test.ts

### Test

`apps/web/cli/explain.test.ts`: export the CLI's entry as a function of its arguments, mock `explain` from `@/lib/explainer` with `vi.mock`, call it with `["--help"]`, and assert it returns exit code 0, prints `Usage: pnpm explain`, and `expect(explain).not.toHaveBeenCalled()`. No process or network is started. Today `--help` reaches `explain`.

## F-26 Refuse arguments in knowledge:index, and test its offline run

### Goal

In `apps/web/cli/index-knowledge.ts`: main ignores argv (10-13). So `pnpm knowledge:index --help` rewrites every chunk (`force: true`), with paid Voyage embeddings when the key is set. No test covers this program.

### Acceptance criteria

- [ ] `--help` prints usage and indexes nothing.
- [ ] Other arguments exit 1.
- [ ] A bare run on `memory://` without VOYAGE_API_KEY prints `Indexed 52 documents … by words only`.

### Constraints

- Change only the files under Changes; read any other file you need.
- Keep every existing test passing, and add no dependency.
- The tests run offline, on the in-memory database: no model, network or browser.

### Related code and docs

Changes: `apps/web/cli/index-knowledge.ts`, `apps/web/cli/index-knowledge.test.ts`

Survey note: apps/web/cli/index-knowledge.ts, new apps/web/cli/index-knowledge.test.ts

### Test

spawn with `--help`, the memory database and VOYAGE_API_KEY removed. Assert stdout lacks `Indexed`; today it indexes.

## F-27 Refuse an ingestion or plain-http host in the PostHog MCP server

### Goal

In `apps/web/mcp/posthog.ts`: POSTHOG_API_HOST is used unchecked (22). The comment at 20-21 warns against the `i.` host. Yet `https://us.i.posthog.com` or an `http://` host gets the personal key on every call (apps/web/src/mcp/posthog.ts 70-72).

### Acceptance criteria

- [ ] Those hosts, and a host without a scheme, exit 1 at startup naming POSTHOG_API_HOST.
- [ ] A missing id or key still exits 1.

### Constraints

- Change only the files under Changes; read any other file you need.
- Keep every existing test passing, and add no dependency.
- The tests run offline, on the in-memory database: no model, network or browser.

### Related code and docs

Changes: `apps/web/mcp/posthog.ts`, `apps/web/mcp/posthog.test.ts`

Survey note: apps/web/mcp/posthog.ts, new apps/web/mcp/posthog.test.ts

### Test

spawn it with `POSTHOG_API_HOST=https://us.i.posthog.com`, a fake id and key, and stdin closed. Expect exit 1; today the server starts.

## F-28 Make an empty expected string match only an empty one in same

### Goal

In `apps/web/src/lib/same.ts`: `includes(plain(expected))` (20-23) is true for an expected `""`, so a blank label scores right on anything. An expected empty list, by contrast, wants an empty list (31). The boolean branch (28) scores every invoice's `paid` label and has no test.

### Acceptance criteria

- [ ] `same("", "Order 58214")` is false and `same("", "")` is true.
- [ ] Booleans are tested.
- [ ] The header comment (6-12) states both rules.

### Constraints

- Change only the files under Changes; read any other file you need.
- Keep every existing test passing, and add no dependency.
- The tests run offline, on the in-memory database: no model, network or browser.

### Related code and docs

Changes: `apps/web/src/lib/same.ts`, `apps/web/src/lib/same.test.ts`

Survey note: apps/web/src/lib/same.ts and same.test.ts

### Test

`expect(same("", "Order 58214")).toBe(false)` fails today.

## F-29 Replace the site's create-next-app README

### Goal

In `apps/site/README.md`: it is the generated template. It gives npm, yarn and bun commands (7-15) in a pnpm-only repository. It says to open http://localhost:3000 (17) and to edit `app/page.tsx` (19).

### Acceptance criteria

- [ ] The README says the site is static with no data, as apps/site/AGENTS.md does.
- [ ] It names `pnpm dev:site` at http://localhost:3001, `src/app/page.tsx` and `pnpm --filter workbot-site check`, and no npm, yarn or bun.

### Constraints

- Change only the files under Changes; read any other file you need.
- Keep every existing test passing, and add no dependency.
- The tests run offline, on the in-memory database: no model, network or browser.

### Related code and docs

Changes: `apps/site/README.md`

Survey note: apps/site/README.md

### Test

A test or a read of the README: it contains `pnpm dev:site`, `http://localhost:3001`, `src/app/page.tsx` and `pnpm --filter workbot-site check`, and contains neither `localhost:3000` nor an `npm`, `yarn` or `bun` command. Today it has `http://localhost:3000` and all 3.

## F-30 Correct the analyst and single-call rows in architecture.md

### Goal

In `docs/architecture.md`: line 66 omits `write_report`, the tool that ends the analyst's run (apps/web/src/lib/investigate.ts 144-153, 329). It gives only the request page's 270 s, not the analyst's own 300 s (investigate.ts 126). Line 72 says video, the scraper and the judge each take "One call".

### Acceptance criteria

- [ ] The analyst row names `write_report`, the request page's 270 s and the analyst's own 300 s.
- [ ] The model-call row says video makes one description call per 8 frames, one timeline call and one more per question, the scraper one call per page, and the judge up to 2.

### Constraints

- Change only the files under Changes; read any other file you need.
- Keep every existing test passing, and add no dependency.
- The tests run offline, on the in-memory database: no model, network or browser.

### Related code and docs

Changes: `docs/architecture.md`

Survey note: docs/architecture.md

### Test

A read of `docs/architecture.md`: the analyst row contains `write_report`, `270 s` and `300 s`, and the model-call row states the counts above, matching `apps/web/src/lib/video.ts` (the batches, `summarize`, `askRecording`), `scrape.ts` and `eval.ts`.

## F-31 Stop Brief C claiming the scraper respects robots.txt

### Goal

In `docs/design/brief-c.md`: line 141 lists "WorkBot's scraper and `browse_site` (Day 14), robots.txt respected" under "Build, on parts we have". No WorkBot code reads robots.txt: neither apps/web/src/lib/scrape.ts nor `fetchPage` in apps/web/src/lib/web.ts (141) does. Only scrape.live.test.ts (line 8) waits 30 seconds by hand.

### Acceptance criteria

- [ ] The row says the robots.txt check is new work on top of the scraper.
- [ ] No other sentence says it exists.

### Constraints

- Change only the files under Changes; read any other file you need.
- Keep every existing test passing, and add no dependency.
- The tests run offline, on the in-memory database: no model, network or browser.

### Related code and docs

Changes: `docs/design/brief-c.md`

Survey note: docs/design/brief-c.md

### Test

A read of `docs/design/brief-c.md`: the company-pages row contains `robots.txt checking is new work`, and the document no longer contains `robots.txt respected`.

## F-32 List every terminal program and table in the product note

### Goal

In `brain/product/workbot.md`: line 21 leaves out `knowledge:index`, `compare:retrieval` and `extract:eval` (root package.json lines 18, 19, 24). Line 22 says the database MCP server reads "the requests". Its tools cover all 11 tables (apps/web/src/mcp/database.test.ts 115-127).

### Acceptance criteria

- [ ] Line 21 names all 10 programs.
- [ ] Line 22 says the server reads every table, read-only.

### Constraints

- Change only the files under Changes; read any other file you need.
- Keep every existing test passing, and add no dependency.
- The tests run offline, on the in-memory database: no model, network or browser.

### Related code and docs

Changes: `brain/product/workbot.md`

Survey note: brain/product/workbot.md

### Test

A read of `brain/product/workbot.md`: the terminal row names exactly `chat`, `explain`, `knowledge:index`, `compare:retrieval`, `scrape`, `browse`, `video`, `extract`, `extract:eval` and `eval`, and the MCP row says the database server reads all 11 tables, read-only (`tableNames` in `apps/web/src/mcp/database.ts`).

## F-33 Link the reviewer reminder to the file that sends it

### Goal

In `brain/customers/fieldstone-supply.md`: lines 48-51 say a reviewer "gets a reminder after 24 hours" and cite only document-approval.ts, which sends no reminder. The reminder comes from apps/web/src/inngest/reminders.ts (`REMIND_AFTER_HOURS = 24`, line 20) on the 09:00 UTC cron (34). So it arrives 24 to 48 hours after the wait starts. brain/README.md (38-39) asks every code claim to link its file.

### Acceptance criteria

- [ ] The sentence links reminders.ts and says "at the next 09:00 UTC run after 24 hours".

### Constraints

- Change only the files under Changes; read any other file you need.
- Keep every existing test passing, and add no dependency.
- The tests run offline, on the in-memory database: no model, network or browser.

### Related code and docs

Changes: `brain/customers/fieldstone-supply.md`

Survey note: brain/customers/fieldstone-supply.md

### Test

A read of `brain/customers/fieldstone-supply.md`: the reviewer paragraph links `../../apps/web/src/inngest/reminders.ts` and says "at the next 09:00 UTC run after 24 hours".

## F-34 Name the browser agent's own loop in D8

### Goal

In `brain/architecture/decisions.md`: D8 (102-117) says agents run on agent.ts's loop, the reply pipeline excepted, and counts "2 agent runtimes". `browse` (apps/web/src/lib/browser-agent.ts 413) runs its own loop instead. It makes one `generateText` call per screenshot (456) and has its own step limit (apps/web/cli/browse.ts 32-41).

### Acceptance criteria

- [ ] D8 names the browser agent as a second exception, says why, and fixes the runtime count.
- [ ] The decision's number and status don't change.

### Constraints

- Change only the files under Changes; read any other file you need.
- Keep every existing test passing, and add no dependency.
- The tests run offline, on the in-memory database: no model, network or browser.

### Related code and docs

Changes: `brain/architecture/decisions.md`

Survey note: brain/architecture/decisions.md

### Test

A read of D8 in `brain/architecture/decisions.md`: it names `apps/web/src/lib/browser-agent.ts`, its loop of one call per screenshot and its step limit, and 3 agent runtimes, and keeps the decision's number and status. `rg -l runAgent apps/web/src/lib -g '!*.test.ts'` finds only `agent.ts` and `investigate.ts`.

## F-35 Check that links in the brain and docs resolve

### Goal

In `scripts/doc-links.test.ts`: brain/README.md (31-32, 38-39) relies on each code claim linking its file for the monthly review. Nothing checks those links, so renaming a file leaves a dead link in brain/ or docs/ unnoticed.

### Acceptance criteria

- [ ] Every relative `](target)` in brain/**/\*.md and docs/**/*.md resolves from its file, with the anchor stripped.
- [ ] `http` and `#` links are skipped.
- [ ] It runs under `pnpm test scripts`.

- [ ] Links inside inline code and fenced code blocks are examples, not links, and are skipped.

### Constraints

- Change only the files under Changes; read any other file you need.
- Keep every existing test passing, and add no dependency.
- The tests run offline, on the in-memory database: no model, network or browser.

### Related code and docs

Changes: `scripts/doc-links.test.ts`

Survey note: new scripts/doc-links.test.ts

### Test

`scripts/doc-links.test.ts`: collect every relative link outside code in `brain/**/*.md` and `docs/**/*.md`, and `expect(brokenLinks).toEqual([])`. It passes today, and fails once a link in `brain/style/code.md` points at a missing path. `docs/fleet-tasks.md` quotes `](target)` inside code, which must be skipped.

## F-36 Stop CalendarDate throwing on a date it can't parse

### Goal

In `apps/web/src/components/molecules/calendar-date.tsx`: line 9 formats `new Date(date)` with no check. A bad string throws RangeError ("Invalid time value") and takes down the policies table and the policy article. No direct test covers an invalid date.

### Acceptance criteria

- [ ] `"2026-10-01"` renders `<time dateTime="2026-10-01">1 Oct 2026</time>`.
- [ ] `"soon"` renders its raw text without throwing.
- [ ] The policies page test stays green.

### Constraints

- Change only the files under Changes; read any other file you need.
- Keep every existing test passing, and add no dependency.
- The tests run offline, on the in-memory database: no model, network or browser.

### Related code and docs

Changes: `apps/web/src/components/molecules/calendar-date.tsx`, `apps/web/src/components/molecules/calendar-date.test.tsx`

Survey note: apps/web/src/components/molecules/calendar-date.tsx (+ calendar-date.test.tsx, new)

### Test

calendar-date.test.tsx, `expect(() => renderToStaticMarkup(<CalendarDate date="soon" />)).not.toThrow()` fails today.

## F-37 Stop FiledAt throwing on a bad timestamp

### Goal

In `apps/web/src/components/molecules/filed-at.tsx`: line 11 formats `new Date(createdAt)` with no check. One invalid value throws RangeError inside every table, the outbox and the detail pages. No direct test covers an invalid timestamp.

### Acceptance criteria

- [ ] `"2026-12-22T19:30:00.000Z"` renders `22 Dec 2026, 19:30` in `<time dateTime=…>`.
- [ ] An invalid string renders its raw text without throwing.

### Constraints

- Change only the files under Changes; read any other file you need.
- Keep every existing test passing, and add no dependency.
- The tests run offline, on the in-memory database: no model, network or browser.

### Related code and docs

Changes: `apps/web/src/components/molecules/filed-at.tsx`, `apps/web/src/components/molecules/filed-at.test.tsx`

Survey note: apps/web/src/components/molecules/filed-at.tsx (+ filed-at.test.tsx, new)

### Test

filed-at.test.tsx, `expect(() => renderToStaticMarkup(<FiledAt createdAt="later" />)).not.toThrow()` fails today.

## F-38 Keep Markdown headings below the page's h1

### Goal

In `apps/web/src/components/molecules/markdown.tsx`: the `components` map (lines 10-19) overrides only `pre` and `table`. So `# Report` in a research report or a chat reply renders a second `<h1>`, although the comment at lines 25-26 says headings sit below the page's h1. No test exists.

### Acceptance criteria

- [ ] `# Title` renders as `<h2>`.
- [ ] `## Approval` still renders `<h2>`, so the policy-article test stays green.
- [ ] Raw `<script>` is escaped as text and produces no executable `<script>` element.

### Constraints

- Change only the files under Changes; read any other file you need.
- Keep every existing test passing, and add no dependency.
- The tests run offline, on the in-memory database: no model, network or browser.

### Related code and docs

Changes: `apps/web/src/components/molecules/markdown.tsx`, `apps/web/src/components/molecules/markdown.test.tsx`

Survey note: apps/web/src/components/molecules/markdown.tsx (+ markdown.test.tsx, new)

### Test

markdown.test.tsx, `expect(renderToStaticMarkup(<Markdown>{"# Findings"}</Markdown>)).not.toContain("<h1")` fails today.

## F-39 Announce FormField errors

### Goal

In `apps/web/src/components/molecules/form-field.tsx`: errors render in a plain `<p>` (lines 19-23). When the request form's action returns errors, focus stays on the submit button and nothing is announced. No test exists.

### Acceptance criteria

- [ ] The label's `for` equals `id`.
- [ ] With errors, `<p id="title-error" role="alert">` joins them.
- [ ] With `[]` or no errors, there is no `-error` element.

### Constraints

- Change only the files under Changes; read any other file you need.
- Keep every existing test passing, and add no dependency.
- The tests run offline, on the in-memory database: no model, network or browser.

### Related code and docs

Changes: `apps/web/src/components/molecules/form-field.tsx`, `apps/web/src/components/molecules/form-field.test.tsx`

Survey note: apps/web/src/components/molecules/form-field.tsx (+ form-field.test.tsx, new)

### Test

form-field.test.tsx. Render with `errors={["Enter a title."]}`; `expect(html).toMatch(/<p[^>]*role="alert"[^>]*>Enter a title\./)` fails today.

## F-40 Make CodeBlock's copy announce itself and survive a missing clipboard

### Goal

In `apps/web/src/components/molecules/code-block.tsx`: `copy()` (lines 21-25) calls `navigator.clipboard.writeText` with no guard. In an insecure context, or when access is refused, that is an unhandled rejection with no feedback. "Copied" exists only as an aria-label swap (line 37).

### Acceptance criteria

- [ ] An exported `copyText(text, clipboard)` resolves false when the clipboard is missing or rejects, and true otherwise.
- [ ] The markup holds an sr-only `role="status"` region.
- [ ] `aria-label="Copy code"` stays, since the chat-message test asserts it.

### Constraints

- Change only the files under Changes; read any other file you need.
- Keep every existing test passing, and add no dependency.
- The tests run offline, on the in-memory database: no model, network or browser.

### Related code and docs

Changes: `apps/web/src/components/molecules/code-block.tsx`, `apps/web/src/components/molecules/code-block.test.tsx`

Survey note: apps/web/src/components/molecules/code-block.tsx (+ code-block.test.tsx, new)

### Test

code-block.test.tsx, `expect(await copyText("x", undefined)).toBe(false)` fails today (the function isn't exported yet).

## F-41 Make the Check badge's confidence readable by screen readers

### Goal

In `apps/web/src/components/molecules/document-fields.tsx`: the model's confidence lives only in the Badge's `title` (line 123). Keyboard, touch and most screen-reader users never get it.

### Acceptance criteria

- [ ] A doubtful field's `<dt>` holds sr-only text "WorkBot's confidence: 42%", as a sibling of the Badge.
- [ ] The `title` attribute and the existing `>Check</span>` regex stay.
- [ ] Fields that aren't doubtful add nothing.

### Constraints

- Change only the files under Changes; read any other file you need.
- Keep every existing test passing, and add no dependency.
- The tests run offline, on the in-memory database: no model, network or browser.

### Related code and docs

Changes: `apps/web/src/components/molecules/document-fields.tsx`, `apps/web/src/components/molecules/document-fields.test.tsx`

Survey note: apps/web/src/components/molecules/document-fields.tsx (+ document-fields.test.tsx)

### Test

document-fields.test.tsx, `expect(html).toMatch(/sr-only[^>]*>[^<]*confidence: 42%/)` fails today.

## F-42 Don't label a finished tool call "= undefined"

### Goal

In `apps/web/src/components/molecules/tool-call.tsx`: `text()` (lines 73-75) returns `JSON.stringify(undefined)`, which is undefined. So a finished calculator call with no output is labelled "Calculated 1234 * 5678 = undefined" (line 101), and its Result `<pre>` (lines 142-144) is empty.

### Acceptance criteria

- [ ] The label drops "= …" when the output is undefined.
- [ ] The Result block says "No result".
- [ ] Existing labels don't change.

### Constraints

- Change only the files under Changes; read any other file you need.
- Keep every existing test passing, and add no dependency.
- The tests run offline, on the in-memory database: no model, network or browser.

### Related code and docs

Changes: `apps/web/src/components/molecules/tool-call.tsx`, `apps/web/src/components/molecules/tool-call.test.tsx`

Survey note: apps/web/src/components/molecules/tool-call.tsx (+ tool-call.test.tsx)

### Test

tool-call.test.tsx, `expect(toolCallLabel({ ...calculation, state: "output-available" })).toBe("Calculated 1234 * 5678")` fails today.

## F-43 Give PoliciesTable an empty state

### Goal

In `apps/web/src/components/organisms/policies-table.tsx`: there is no `policies.length === 0` branch (lines 14-43). An empty policies folder renders a table with headers and no rows, unlike RequestsTable and TracesTable.

### Acceptance criteria

- [ ] `[]` renders a dashed-border note such as "No policies yet" and no `<table`.
- [ ] A non-empty list doesn't change, so the policies page test stays green.

### Constraints

- Change only the files under Changes; read any other file you need.
- Keep every existing test passing, and add no dependency.
- The tests run offline, on the in-memory database: no model, network or browser.

### Related code and docs

Changes: `apps/web/src/components/organisms/policies-table.tsx`, `apps/web/src/components/organisms/policies-table.test.tsx`

Survey note: apps/web/src/components/organisms/policies-table.tsx (+ policies-table.test.tsx)

### Test

policies-table.test.tsx, `expect(renderToStaticMarkup(<PoliciesTable policies={[]} />)).not.toContain("<table")` fails today.

## F-44 Make the outbox's Open links say what they open

### Goal

In `apps/web/src/components/organisms/outbox.tsx`: every message's link is just "Open" (lines 46-51). A screen reader's list of links reads "Open, Open", which makes the links hard to tell apart outside their paragraphs.

### Acceptance criteria

- [ ] Each Open link has `aria-describedby` pointing at its message's `<p>`, with ids built from `notification.id`.
- [ ] The visible text stays "Open".
- [ ] The existing `>Open<` count of 2 still passes.

### Constraints

- Change only the files under Changes; read any other file you need.
- Keep every existing test passing, and add no dependency.
- The tests run offline, on the in-memory database: no model, network or browser.

### Related code and docs

Changes: `apps/web/src/components/organisms/outbox.tsx`, `apps/web/src/components/organisms/outbox.test.tsx`

Survey note: apps/web/src/components/organisms/outbox.tsx (+ outbox.test.tsx)

### Test

outbox.test.tsx, `expect(html).toMatch(/<a[^>]*aria-describedby="[^"]+"[^>]*>Open/)` fails today.

## F-45 Say who is speaking in each chat message

### Goal

In `apps/web/src/components/organisms/chat-message.tsx`: the person's bubble (lines 20-26) and WorkBot's reply (lines 29-58) carry no speaker text. Inside the chat's `role="log"`, the whole conversation reads as one run of text. The voice line already adds sr-only "You:" and "WorkBot:".

### Acceptance criteria

- [ ] A user message starts with sr-only "You:".
- [ ] A reply starts with sr-only "WorkBot:".
- [ ] The existing 3 tests still pass.

### Constraints

- Change only the files under Changes; read any other file you need.
- Keep every existing test passing, and add no dependency.
- The tests run offline, on the in-memory database: no model, network or browser.

### Related code and docs

Changes: `apps/web/src/components/organisms/chat-message.tsx`, `apps/web/src/components/organisms/chat-message.test.tsx`

Survey note: apps/web/src/components/organisms/chat-message.tsx (+ chat-message.test.tsx)

### Test

chat-message.test.tsx. On the user message, `expect(html).toMatch(/class="sr-only"[^>]*>You/)` fails today.

## F-46 Stop TraceTotals showing a real failure as 0.0%

### Goal

In `apps/web/src/components/organisms/trace-totals.tsx`: `rate.toFixed(1)` on line 17 turns 1 failure in 5,000 calls (0.02%) into "1 (0.0%)", which reads as no failures.

### Acceptance criteria

- [ ] A rate above 0 but under 0.05% renders "<0.1%".
- [ ] A rate of 0 stays "0%". 2 failures in 40 calls stays "5.0%".

### Constraints

- Change only the files under Changes; read any other file you need.
- Keep every existing test passing, and add no dependency.
- The tests run offline, on the in-memory database: no model, network or browser.

### Related code and docs

Changes: `apps/web/src/components/organisms/trace-totals.tsx`, `apps/web/src/components/organisms/trace-totals.test.tsx`

Survey note: apps/web/src/components/organisms/trace-totals.tsx (+ trace-totals.test.tsx)

### Test

trace-totals.test.tsx. With `{ calls: 5000, errors: 1, dollars: 0, cached: 0, p50: null, p95: null }`, `toMatch(/>Failed<[\s\S]*?>1 \(&lt;0\.1%\)</)` fails today.

## F-47 Turn down prompt shares that aren't plain whole numbers

### Goal

In `apps/web/src/app/admin/prompts/actions.ts`: `saveSplit` parses each share with `Number(typed)` (lines 30-31). So "1e2", "0x32" and "50.0" pass `Number.isInteger` and get saved, and a browser number input lets "1e2" through.

### Acceptance criteria

- [ ] Only digits (or an empty field, as 0) are accepted.
- [ ] "1e2" returns "Version 1's share is a whole number from 0 to 100." with the typed values.
- [ ] The shares don't change and `refresh` isn't called.

### Constraints

- Change only the files under Changes; read any other file you need.
- Keep every existing test passing, and add no dependency.
- The tests run offline, on the in-memory database: no model, network or browser.

### Related code and docs

Changes: `apps/web/src/app/admin/prompts/actions.ts`, `apps/web/src/app/admin/prompts/actions.test.ts`

Survey note: apps/web/src/app/admin/prompts/actions.ts (+ actions.test.ts)

### Test

actions.test.ts. `saveSplit({}, form({ "share.1": "1e2", "share.2": "0" }))` should equal that error; today it returns `{ done: "Saved: …" }`.

## F-48 Clean the file name in submitDocument's errors

### Goal

In `apps/web/src/app/requests/actions.ts`: lines 67, 71 and 89 echo `file.name` exactly as uploaded, newlines and any length included. `documentName()` is already imported and used at line 85. The over-limit branch (lines 69-73) has no test.

### Acceptance criteria

- [ ] All 3 messages use `documentName(file.name)`.
- [ ] A 600-character name with newlines gives a one-line error.
- [ ] An over-limit PDF is turned down without calling `ingest`.

### Constraints

- Change only the files under Changes; read any other file you need.
- Keep every existing test passing, and add no dependency.
- The tests run offline, on the in-memory database: no model, network or browser.

### Related code and docs

Changes: `apps/web/src/app/requests/actions.ts`, `apps/web/src/app/requests/actions.test.ts`

Survey note: apps/web/src/app/requests/actions.ts (+ actions.test.ts)

### Test

actions.test.ts. For a text/plain File named `"a\n".repeat(300) + ".txt"`, `expect(state.error).not.toContain("\n")` fails today.

## F-49 Require each skill's name and description to be plain text

### Goal

Close a follow-up from #104's last review. The shared front matter parser in `scripts/sync-commands.mjs` (`parse`, its `field()`) joins any YAML list into a string, which only an agent's `tools` line needs. So a skill whose front matter says `name: [component]` or `description: [Create a component]` passes `pnpm test scripts` and gets an OpenCode command, while a CLI that reads the name as text can't load the skill.

### Acceptance criteria

- [ ] `field()` joins a list only for `tools`; for any other field, a list or any value that isn't a string comes back undefined.
- [ ] `commandFor` and `agentFor` throw "has no description." for a description that is a list, as they already do for a missing one.
- [ ] The configuration test's skill check fails, naming the skill, when a skill's `name` is a list.
- [ ] The 4 real skills and 4 agents still sync unchanged: `pnpm sync:commands` leaves `.opencode/` and `.codex/agents/` as they are.

### Constraints

- Change only the files under Changes; read any other file you need.
- Keep every existing test passing, and add no dependency.
- The tests run offline: no model, network or browser.

### Related code and docs

Changes: `scripts/sync-commands.mjs`, `scripts/agent-config.test.ts`

The follow-up is listed in pull request #104's Checks section.

### Test

In `scripts/agent-config.test.ts`, a new test: `expect(() => commandFor("x", "---\nname: x\ndescription: [a, b]\n---\n\nBody.")).toThrow("has no description.")`. Today it returns a command whose description is "a, b".

## F-50 Start Codex's local MCP servers from the repository's root

### Goal

Close the other follow-up from #104's last review. The `database` and `posthog` servers in `.codex/config.toml` run `node` with paths relative to where Codex starts (`apps/web/mcp/database.ts`, and the env file beside it), and set no working folder. Started from `apps/web`, Node looks for `apps/web/apps/web/mcp/database.ts`, and the servers don't start.

### Acceptance criteria

- [ ] Both local servers in `.codex/config.toml` set a `cwd` that resolves to the repository's root. Codex resolves a relative path in a project's config from its `.codex/` folder, so `cwd = ".."` is the root.
- [ ] A new test, `scripts/codex-config.test.ts`, parses `.codex/config.toml` with `smol-toml` and checks that every server with a `command` has a `cwd` that resolves, from `.codex/`, to the repository's root, and that its entry file (the `.ts` argument) exists from there.
- [ ] The remote servers (linear, github, figma) are unchanged, and `pnpm test scripts` passes.

### Constraints

- Change only the files under Changes; read any other file you need.
- Write no secret into `.codex/config.toml`, and keep its comments accurate.
- Keep every existing test passing, and add no dependency.

### Related code and docs

Changes: `.codex/config.toml`, `scripts/codex-config.test.ts`

The follow-up is listed in pull request #104's Checks section. `scripts/agent-config.test.ts` already parses this file; read it for the pattern, but don't change it.

### Test

`scripts/codex-config.test.ts`: with `const ROOT = path.resolve(fileURLToPath(new URL("..", import.meta.url)))`, for each server in `mcp_servers` with a `command`, `expect(path.resolve(ROOT, ".codex", server.cwd)).toBe(ROOT)`. Today it fails, as neither local server has a `cwd`.
