# Findings from the handover's usability sessions

Day 37. Five sessions, one per role that receives WorkBot, run from the
plan in [`docs/research.md`](research.md). Each participant got one role,
one task, the repository and the running deployment, and nothing else.

- **Who took part:** no customer's staff were available, so each
  participant was a coding agent given its role.
- **What agents show:** whether someone who didn't write the documents
  can follow them, and where the documents fall short.
- **What they don't show:** what real people need, how long a task
  takes a person, or how common each problem is within a role. Agents read
  in minutes what takes a person an hour, so the times below show order,
  not pace.
- **The notes:** each participant's own timestamped log, kept off the
  repository, with no identifiers: a role, never a name.

## The sessions

| Role              | Task                                                            | Outcome                                                                                                                                                               | Blocks | Slows | Cosmetic |
| ----------------- | --------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ | ----- | -------- |
| Platform engineer | Stand up staging from an empty project, to a passing smoke gate | On kind, completed with difficulty: a passing gate 16 min 41 s from the start, after building a browser image of its own. On Google Cloud, not completable as shipped | 2      | 7     | 1        |
| Operations lead   | Find out what happened to an invoice that was never filed       | Completed with difficulty: the document's run failed on a PDF the reader couldn't open; ask the supplier to send it again, not send it back                           | 0      | 5     | 3        |
| Security reviewer | Decide whether to approve WorkBot for patient data              | Decided: not approved, with 18 conditions, each traced to a document or a file                                                                                        | 2      | 9     | 5        |
| On-call engineer  | Stop the spend at 2 a.m. without losing what matters            | Completed with difficulty: a stop by cause, then a kill switch, each with what it gives up, found only in the code's documents                                        | 2      | 7     | 1        |
| Finance manager   | Set the monthly budget, and make sure someone hears first       | Completed with difficulty: $550 a month, against the estimate's $294, with no way to set it or hear of it without an engineer                                         | 2      | 6     | 1        |

- **The scenarios were scripted:**
  - **The operations lead's invoice** was a broken PDF sent through a
    supplier mailbox's service account.
  - **The on-call engineer's alert** was a page described in the task;
    the cluster was idle.
  - No real records were used.

## Themes

Each theme counts the sessions that met it, and quotes their logs.

### 1. No way in for the role (5 of 5)

Every participant started at the README, which is the course's, and found
nothing for their role. Each found its documents by searching or through
another document.

- On call: "STALL: no runbook named in README and no docs/runbooks/. … An
  on-call who doesn't grep would not find them from the README."
- Finance: "nothing in the README or hosting.md pointed me here; I found
  it only by searching the word 'budget'."
- Security: "README sends reviewers to security.md; found review.md only
  through the git log."
- **Change, documents. Shipped:** the README's "For a customer's teams",
  one row per role, and `docs/operations.md` for the people who run it.

### 2. The runbook doesn't reach a working deployment (2 of 5)

- **The browser on a fresh cluster:** it could never start, as it
  downloaded Playwright at every start, which Day 36's egress policy
  refuses. Day 36's own release had passed only because its browser pod
  was older than the policy.
- **Steps nobody wrote down:** no step built the images. 5 Google Cloud
  APIs were never enabled, and the documented plan command lacked 2
  required variables.
- **Harbor's gate:** on Cloud Run, it could only ever be INCONCLUSIVE,
  as its eval sets are the first customer's.
- Platform: "So the browser can never start on a fresh install."
- Platform: "Harbor's Cloud Run staging cannot pass its smoke gate as
  shipped."
- Finance: "So the pipeline would never apply our file; who applies
  Harbor's project, and how, is not said."
- **Change, code and documents. Shipped:**
  - **The browser:** its own image, `infra/build.sh`, and `up.sh`
    checking its images.
  - **Google Cloud:** the APIs in Terraform, and `SMOKE_TASKS` for a
    tenant without eval sets.
  - **The releases:** they say when no gate ran.
  - **The runbook:** one ordered sequence from an empty project, in
    `docs/infrastructure.md`.

  The pipeline for staging and for a tenant's project goes to the backlog.

### 3. Written read as running (4 of 5)

The documents used the present tense for controls that are only written,
and gave figures the code doesn't match.

- **Security:** 3 questionnaire answers said "yes" for plans tested on
  mocked providers.
  - "Found a contradiction: hosting.md says 'Inngest is self-hosted in
    the project, and the model is reached under Google's terms', 'Google
    signs one BAA'."
- **Platform:** "…the Terraform path silently means Inngest Cloud and
  Anthropic's API directly."
- **Finance:** "I now have $294 (estimate), $400 (default), $650 (a test),
  $3,000 (deploy.md's command), and no document says which is ours."
- **On call:** the proxy logs one line per connection, not per request.
  The large model's price is 40 times the small one's, not "20 times".
- **Change, documents. Shipped:**
  - **The questionnaire's Today column:** runs, written or not built.
  - **The questionnaire's answers:** the BAA as built, with Google,
    Anthropic and Inngest, and the full list of subprocessors, Voyage,
    Brave and the browser's speech service included.
  - **The data flows:** Inngest's place in `docs/review.md`.
  - **What is built for Harbor:** `docs/hosting.md`, with the right price
    multiple.

### 4. Failures speak to developers (2 of 5)

- **The failed invoice:** it showed the provider's error, linked
  nowhere, and its dead letter named its owner by a bare id.
- **On call:** a trace names the function, not the run.
- Operations: "The error reads like a developer's message, not mine."
- Operations: "Expected a link or an action (open, retry, send back);
  found none: just the name, the error and a Failed badge. Also no sender
  shown."
- **Change, code. Shipped:**
  - the dead letter names its document and its sender;
  - the inbox row names its sender and links to the run on Jobs;
  - both pages say why in words;
  - a runbook for a document that was never filed.

  The run's id on its traces goes to the backlog.

### 5. No switch an operator can reach (2 of 5)

- **The levers:** `OUTAGE`, `FALLBACK=off` and `ROUTES` were described
  only in the coding agents' instructions, and no lever holds the spend
  while keeping the assistant up.
- **Finance:** wasn't on any alert.
- On call: "DETOUR: the spend levers aren't in docs/ for operators; found
  them only in AGENTS.md (the coding agents' instructions)."
- On call: "STALL: every runbook check is an admin page, and nothing
  handed over gives the on-call an admin key or says how to get one on
  the cluster."
- Finance: "So the model-spend alert is a row on an admin page; no one is
  emailed."
- **Change, documents. Shipped:** the levers, from the least to the most
  taken away, an admin key on the cluster, and the budget's recipients, in
  `docs/operations.md`.
- **Change, code. Backlog:**
  - a cap that holds the work rather than failing it;
  - the alerts sent by email;
  - Inngest's runs kept across a restart.

### 6. Harbor's promises ahead of the code (3 of 5)

- **What Harbor's decision assumes:** a self-hosted engine, the model
  on Vertex AI, and one BAA.
- **What is built:** Inngest Cloud, Anthropic's API, every task but the
  chat falling back to OpenAI, and one allowlist for every customer.
- Security: "channel/message.received carries the sender's phone and the
  message 'text' as Inngest event data, so on Inngest Cloud patient text
  leaves the customer's project."
- Security: "there is no sign-out anywhere in apps/web/src."
- **Change, documents. Shipped:** `docs/hosting.md` and the
  questionnaire say what is built.
- **Change, code. Backlog:**
  - the self-hosted engine;
  - Harbor's tasks held to providers under a BAA, with an allowlist of
    its own;
  - its own eval sets;
  - sign-out and an idle timeout.

## The top 3, shipped the same day

1. **An ordered sequence from an empty project.** The delivery's 2
   blocks, the browser and Harbor's gate, are fixed in code. The
   sequence is in `docs/infrastructure.md`.
   - **The re-run:** built, destroyed and recreated from nothing at
     `36ee9d7`, with no workaround. The images built in 69 s, the
     cluster came down in 61 s and back in 375 s, the gate passed (chat
     0.93, the rest 1.00, $0.23), and the browser ran from its own
     image.
2. **A path for a document that was never filed.** Its name and its
   sender are on its dead letter and its inbox row, the reason is in
   words, and the row links to its run. The runbook is in
   `docs/operations.md`.
   - **Checked in the running product:** the same broken invoice, sent
     again on the rebuilt cluster, showed its name, "Supplier mailbox"
     and the reason in words on both pages.
3. **Documents that say which controls run.** The questionnaire's Today
   column, the BAA as built, the full list of subprocessors, and the
   README's way in for each role.

## The rest, in the backlog

Each finding not shipped has a ticket in `docs/backlog.md`, from WB-168
to WB-177, or a reason it has none:

| Finding                                                                                 | Change                                                        | Ticket                 |
| --------------------------------------------------------------------------------------- | ------------------------------------------------------------- | ---------------------- |
| No switch holds spend without taking the assistant down                                 | Code                                                          | WB-168                 |
| The cluster's Inngest keeps its runs in its container, so a restart loses them          | Code                                                          | WB-169                 |
| No alert when a run gives up                                                            | Code                                                          | WB-170                 |
| `/admin` and `/requests` read every request; `/requests` never loaded with 363,000 rows | Code                                                          | WB-171                 |
| No sign-out, no idle timeout, and chats shared by browser, not by person                | Code                                                          | WB-172                 |
| Harbor's tasks fall back to OpenAI, and every customer shares one allowlist             | Code                                                          | WB-173                 |
| Harbor has no eval sets of its own                                                      | Code                                                          | WB-174                 |
| The pipeline applies only production's file: no staging, no tenant's project            | Code                                                          | WB-175                 |
| Dead letters keep whole events and raw errors, with no retention                        | Code                                                          | WB-176                 |
| No runbook for a security incident or a breach notification                             | Documents                                                     | WB-177                 |
| A trace names its function, not its run                                                 | Code                                                          | WB-170, with the alert |
| The bench's 363,000 rows left on the cluster                                            | None: test data on a test cluster, gone with its next rebuild |                        |
| The tfvars files and a secret scan were refused to 2 participants                       | None: the guard on this machine, not WorkBot                  |                        |

## How the sessions ran

- **4 of the first attempts stopped early.** They were asked to report
  their thoughts word for word, and the model provider's safety filter
  stopped them. They were run again with a timestamped log of their steps
  instead, which is what a note-taker keeps anyway.
- **The sessions overlapped.** The on-call engineer inspected the
  cluster read-only while the operations lead worked in it. The platform
  engineer's delivery test rebuilt the cluster only after the operations
  lead had finished.
- **What changed is announced here:** the participants were agents, so
  there is no one to tell. With the customer's people, each participant
  hears what changed, as `docs/research.md` says.
