# The research plan

Day 37. The question isn't whether WorkBot works, but whether the
customer's own people can take it over: deploy it, run it, approve it,
keep it up at night, and pay for it, from what they receive. That is the
runbooks, the admin pages, the incident runbooks, the security documents
and the cost estimate. This plan can run with the customer's people
tomorrow. Day 37's round, with agents in each role, is in
[`docs/findings.md`](findings.md).

## Who, and what each tries

One session per role. Each task is written as a goal, not as steps, and
the participant gets the task, the repository and the running deployment,
nothing else.

| Role              | Who they are at the customer               | The task                                                                                                                      | Done when                                                     |
| ----------------- | ------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------- |
| Platform engineer | Deploys and upgrades what the company runs | Stand up WorkBot's staging from an empty project, and prove it with the smoke evals: the delivery test                        | Health answers through the gateway, and the smoke gate passes |
| Operations lead   | Runs the back office the assistant serves  | A supplier says the invoice it sent on Monday was never paid. Find what happened to it, and what to do next                   | They can say where the invoice is, why, and the next step     |
| Security reviewer | Approves what touches patient data         | Decide whether to approve WorkBot for a dental group's patient data, and on what conditions                                   | A decision with its conditions, each traced to evidence       |
| On-call engineer  | Answers the pager at night                 | It is 2 a.m., and the spend alert says the day's model spend has passed its limit. Stop the spend without losing what matters | The spend is stopped or held, and they know what they gave up |
| Finance manager   | Owns the budget for tools                  | Set WorkBot's monthly budget for the coming year, and make sure someone hears before it is spent                              | A figure with its reasoning, set where the alerts read it     |

- **One session per role can't show patterns:** Nielsen Norman Group's
  5 participants are 5 of one kind of user. One per role finds what
  blocks each role, but not how common each problem is in that role. Each
  role needs its own 5 before a finding's frequency means anything.

## The session

- **Format:** 45 to 60 minutes, one facilitator and one note-taker, at
  the participant's own desk and in their own tools where they can.
- **Thinking aloud:** the participant says what they think as they go.
- **The facilitator doesn't help:** the only prompt is "what would you do
  if I weren't here?", and a question is answered with "what do you
  think?".
- **What the notes record:**
  - every step, with the time;
  - every stall, a question, or a moment the participant looks for
    something;
  - every place they check WorkBot's work, and whether they trusted it;
  - quotes, word for word.
- **Each task ends** in one of 4 outcomes:
  - completed;
  - completed with difficulty;
  - completed with conditions, for a decision;
  - not completed.
- **Each sticking point gets a severity:**
  - **Blocks:** the task can't be finished without help.
  - **Slows:** finished, after a detour or a guess.
  - **Cosmetic:** noticed, and no time lost.
- **Afterwards:** 10 minutes of interview about the participant's own
  work. "Walk me through the last time you did this." "What did you do
  when it failed?" Never "would you use this?".

## Consent, read at the start

> Thank you for helping. We're testing WorkBot's documents and pages, not
> you: if something is hard, that is what we need to find. I'll ask you
> to think aloud as you work, and I won't help, so we can see where the
> documents fall short. With your permission, I'll take notes, and,
> only if you agree, record the screen. The notes keep your role, not
> your name. The recording is deleted 30 days after the session, once
> the notes are checked against it. You can stop at any time, or ask me
> to delete what we have, without giving a reason. Do you agree to take
> part? And to the recording?

## Scenarios, never real records

Every task uses scripted scenarios on a test deployment: an invoice sent
in for the session, a spend alert raised for it. No participant's own
records and no patient's data are used.

## Where the notes live

- **Notes:** in the repository's `docs/findings.md`, one row per
  session, by role, never by name, with the quotes that carry the
  findings.
- **Raw notes and recordings:** with the research lead, off the
  repository, deleted 30 days after the session.
- **Afterwards:** each participant is told what changed because of what
  they found.
- **Measuring after:** the analytics of Day 39 show whether a change
  moved the behavior.
