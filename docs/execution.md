# Execution: what runs where, and why

Day 33. WorkBot's work comes in 4 kinds, and each kind gets what it needs
(D24 in [`brain/architecture/decisions.md`](../brain/architecture/decisions.md)):

- **A request** answers in a few seconds while someone waits.
- **A stream** sends as it goes: server-sent events one way, WebSockets
  both ways.
- **A job** runs outside the request for seconds to minutes, off a queue,
  and is retried.
- **A workflow** runs for minutes to days, survives restarts, and waits
  on people and events.

The recurring mistake is an operation filed under the wrong kind, such as
slow model calls made inside a request. For each operation below, the
questions were: how long it takes, whether someone waits, and what happens
when it fails halfway.

## Every operation

| Operation                                                                      | Kind     | Where                             | Why                                                                                                                  |
| ------------------------------------------------------------------------------ | -------- | --------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| Pages, and the server actions that write a row (requests, inbox, users)        | Request  | Vercel Functions                  | Under a second, with someone waiting                                                                                 |
| `/api/health`, `/api/session`, `/api/requests`, `/api/intake`                  | Request  | Vercel Functions                  | A read or one write                                                                                                  |
| `POST /api/voice`, a voice line's turn                                         | Request  | Vercel Functions                  | One small-model call, a few seconds, with the caller waiting for the next line                                       |
| Webhooks: GitHub, Twilio and its status, Slack                                 | Request  | Vercel Functions                  | They check a signature and hand the work on: the vendor waits seconds at most                                        |
| `POST /api/chat`, the web chat's reply                                         | Stream   | Vercel Functions, SSE             | Tokens as they come, up to 300 s; a copy is kept so a reload replays it (`src/lib/resumable.ts`)                     |
| `GET /api/chat/<id>/stream`, a reply's replay                                  | Stream   | Vercel Functions, SSE             | It follows the reply for at most a minute, inside a function's limit                                                 |
| `POST /api/generate`, a generated page                                         | Stream   | Vercel Functions, SSE             | A long spec streamed as the large model writes it                                                                    |
| A live call's turns and the team's notes                                       | Stream   | `pnpm realtime`, a container      | Two-way, lasting the call: longer than a function's connection, with a backplane listener that stays up              |
| `POST /api/documents`, a document sent by a service                            | Job      | Inngest (`document-approval`)     | Moved today: 2 model calls and their retries took 5 to 15 s inside the request. It now answers 202 at once           |
| The inbox's upload                                                             | Job      | Inngest (`document-approval`)     | The same run, one per document                                                                                       |
| A text message's reply, on SMS or WhatsApp                                     | Job      | Inngest (`channel-reply`)         | A model's turn takes longer than Twilio waits                                                                        |
| Delivering the domain events                                                   | Job      | Inngest (`deliver-events`)        | Every 5 minutes and on demand, one run at a time                                                                     |
| The crons: reminders, the watch, the tickets' sync, reconciliation, retention  | Job      | Inngest                           | No one waits, and each step is retried                                                                               |
| A document's approval, waiting for a reviewer                                  | Workflow | Inngest (`document-approval`)     | It waits up to 3 days for a person, with reminders, and survives restarts                                            |
| Investigating a request (`investigateRequest`)                                 | Request  | Vercel Functions, a server action | **Filed wrong, the next to move:** an agent that runs for minutes inside a server action, with no progress meanwhile |
| Filing from a document on `/requests/new`                                      | Request  | Vercel Functions, a server action | **Filed wrong, named:** the same 2 model calls the documents API moved out; the person waits on the page             |
| Asking a sheet a question (`/admin/sheets/<id>`)                               | Request  | Vercel Functions, a server action | A few model turns and queries, under 120 s; a candidate job if questions grow                                        |
| A recording's reading (`attachRecording`)                                      | Request  | Vercel Functions, a server action | Frames read in batches inside the request, up to 300 s; a candidate job                                              |
| The terminal programs: `pnpm chat`, `formats`, `load`, `channels` and the rest | Request  | The operator's machine            | A person runs them and waits                                                                                         |

## The queue

Jobs and workflows share Inngest. Its functions take a concurrency key,
retries and a failure handler, so a second engine, such as Redis and
BullMQ, would be a second system to run and watch.

- **Fairness:**
  - The document workflow runs 2 documents at a time per sender, by their
    user or visitor id, and 10 in all.
  - Replies run 1 at a time per phone number, which answers a person in
    order, mostly: a retry can let a later message through first. They
    run 20 in all.
- **Retries:**
  - `failFast` (`src/inngest/fail-fast.ts`) ends a run at once on an error
    the provider marks as not retryable, such as a malformed PDF.
  - Anything else is retried 3 times, with the engine's backoff.
- **Dead letters:**
  - A run that gives up is kept in `dead_letters` by its failure handler,
    with its event, its owner and the error.
  - `/admin/jobs` lists them by source and owner. An admin sends one back
    once, after fixing or accepting its cause.
  - A sent-back run is a new event id: the engine drops a repeat of an
    event's id for a day, and the original id was the document's, or the
    provider's message id.
- **The documents API** keeps the document, text or page address beside
  files, in the inbox under the sender's id. It answers 202 with
  `/api/documents/<id>`, which reports the document until it is filed,
  waits for a reviewer, or fails.

### The load test

`pnpm load` floods the queue on the running engine, with the small model
reading every document:

- A noisy integration sends 300 documents first, and 100 of them are PDFs
  the provider rejects.
- 4 other senders then send 50 each.

The run of 30 Dec 2026, on Haiku 5.5, with the app and Inngest's dev
server on one machine:

| Sender  | Sent | Done | Failed | Dead letters             | Lost | Last done, s after the first send |
| ------- | ---- | ---- | ------ | ------------------------ | ---- | --------------------------------- |
| noisy   | 300  | 200  | 100    | 100, all its broken PDFs | 0    | 375                               |
| alder   | 50   | 50   | 0      | 0                        | 0    | 89                                |
| birch   | 50   | 50   | 0      | 0                        | 0    | 91                                |
| cedar   | 50   | 50   | 0      | 0                        | 0    | 89                                |
| dogwood | 50   | 50   | 0      | 0                        | 0    | 93                                |

- **The other senders** weren't stuck behind the backlog: each finished
  within 93 s, while the noisy sender's ran to 375 s.
- **The dead letters** are exactly the 100 broken PDFs, each after one
  attempt: the provider answered "The PDF specified was not valid", and
  `failFast` ended the run.
- **Every document is accounted for.** 223 were filed and 177 wait for a
  reviewer, as the approval workflow intends when a field falls under the
  confidence bar; for the queue, waiting for a person counts as done.
- **The cost:** 900 model calls, $0.20 from the traces.
- **The events:** the 223 filed requests wrote 223 `request.created`
  events, which the consumers read on their 5-minute deliveries during the
  run.

The run tests the caps on this workload, not fairness in general:
Inngest schedules within a key first in, first out, on a best-effort
basis. Once the others finish, the noisy sender's cap of 2 leaves 8 of the
10 slots idle. Lending idle slots, or a lower priority for bulk senders,
would get both.

## Domain events

A change that matters to more than one part of WorkBot writes an event in
the same transaction (`src/lib/events.ts`).

- **The outbox:** every request, however it is filed, writes
  `request.created` through a trigger on `requests`, so the event is never
  lost and never invented.
- **2 consumers:**
  - Notifications tells the team once per event id, as a person reads it.
  - Analytics posts to PostHog, and accepts a rare repeat after a crash
    between its post and the move of its position.
- **Reading in order:**
  - Each consumer reads after its own position in `event_offsets`, in
    transaction order, and only from transactions older than every one
    still running (`pg_snapshot_xmin`).
  - Ids are handed out before commit, so a reader by id could pass a
    request that commits late.
  - On Postgres, with one event held uncommitted, nothing was delivered
    until it committed, and then both arrived in order.
- **Versions:** an event schema is versioned like an API. Consumers
  ignore fields they don't know, and a change that would break one is a
  new version.
- **Failures:** a consumer that fails an event 3 times, such as one of a
  version it doesn't read, dead-letters it and moves past it.
- **Delivery:** `deliver-events` runs every 5 minutes and on demand, one
  run at a time. The course's reference delivers every minute; every 5
  keeps a deployment inside Inngest's free executions.

## Streams

- **The chat's SSE:**
  - Each reply's stream is kept in Postgres in parts of about a tenth of a
    second (`record`). A page reloaded mid-reply asks
    `/api/chat/<id>/stream` on load (`useChat`'s `resume`), which replays
    the reply from its start and follows it to its end.
  - The conversation is kept in the browser as soon as a message is sent,
    so the reload opens the right one.
  - The reply now runs to its end when the page closes; Stop stops the
    page's copy.
  - The replay starts from the beginning, not from a Last-Event-ID.
    Continuing a live page's dropped connection would need numbered events
    and a cursor.
- **WebSockets for live calls** (`src/lib/realtime.ts`, `pnpm realtime`):
  - A voice call joins a room named by an id only its page holds, and
    publishes each turn. Staff, with a token the app signs, watch every
    call on `/admin/calls`. An agent can say something into one; a viewer
    can't.
  - Postgres's LISTEN and NOTIFY are the backplane: each instance listens
    on its tenant's channel and delivers to the sockets it holds.
  - Run as 2 processes, a caller on port 3301 and a supervisor on 3302
    heard each other.
  - NOTIFY keeps nothing, and a payload holds 8,000 bytes. A supervisor
    who connects late sees calls from then on, and an instance that drops
    its listener misses what was sent meanwhile. If missed frames mattered,
    they would be stored and only their ids sent.
- **The schema** is applied in one transaction under an advisory lock, as
  each process applies it on its first query and `create table if not
exists` isn't safe against itself. 3 processes started at once on an
  empty database all came up.

## Serverless limits

Vercel Functions run the web app and its API. Their limits decided the
rest:

- **Duration:** 300 s by default, with Fluid compute, which is also the
  Hobby plan's ceiling.
  - An investigation can run past it, and shows no progress meanwhile,
    which is why it should be a job.
  - A chat reply and a replay stay inside it.
- **Request body:** 4.5 MB. Uploads are capped at 4 MB on Vercel, and a
  large recording must go to storage directly rather than through a
  function.
- **WebSockets:** supported in functions, but a connection is pinned to
  one instance and closes at the function's maximum duration. A call can
  run longer, and the backplane's listener needs a process that stays up,
  so live calls run in a container.
- **Cold starts:** each new instance applies the schema on its first query,
  under the lock, before it answers.
- **No warm connections:** a function can't keep a listener or a socket
  between invocations. That is why the replay polls Postgres instead of
  listening.
- **Concurrency:** functions scale out per request, so a limit meant to
  hold across instances, such as the chat's rate limit, would live in the
  database, not in a function's memory.

## Not built

- **Moving the investigation into a job**, with progress the request page
  follows; and the same for filing from a document on `/requests/new`.
- **Lending idle slots**, or a lower priority for bulk senders.
- **An alarm on the dead letters**, and on a backlog by the age of its
  oldest job.
- **Numbered stream events**, for a live page's reconnect mid-reply.
- **Stored call frames**, for a supervisor who joins late.
