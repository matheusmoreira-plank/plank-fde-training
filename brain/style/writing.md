# How we write

For docs, commit messages, pull requests, issues and the notes in this brain.
The assistant's own voice is set in its system prompt,
[`src/lib/system-prompt.ts`](../../apps/web/src/lib/system-prompt.ts): answer
first, in a few plain sentences, then the next step.

## Every text

- **The point first.** The first sentence says what happened, what was
  decided or what to do. Background comes after, if at all.
- **Specific over general.** Numbers with their units, file paths, names of
  commands, dates. "52 documents in 5 sections", not "a large corpus".
- **Short and plain.** Sentences under 25 words, everyday words, active
  voice. Write "the inbox page shows it", not "it is surfaced".
- **Say what was checked, and how.** A claim of "works" names the test, the
  command or the page that showed it, and a check that wasn't run says so.
- **Lists only for parallel items.** Steps, options, findings. An argument is
  a paragraph.

## Commits

- The subject is an imperative sentence of what the change does, with the
  ticket in parentheses: "Write OpenCode's commands from the skills
  (WB-84)".
- The body says why, what it costs, and what was checked, in plain
  paragraphs. When an agent wrote the change, the body names the CLI, its
  version, the model and the brief.
- Commits are small and honest: one step each, in the order the work went.

## Pull requests

- The description follows the pull request template: the brief it closes,
  the plan, a line per session (the CLI, its version, the model and the
  session's link or id), and the checks run with their results.
- It ends with the time from branch to merge.

## Where names go

The code never mentions a tool, a session or a ticket. Ticket ids go in
commit subjects and pull requests; a decision is cited by its number in
[`../architecture/decisions.md`](../architecture/decisions.md).
