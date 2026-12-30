# The company brain

What stays true from task to task about WorkBot: what it is for, why it is
built the way it is, who the customer is, and how we write. An agent reads
this index first, then only the notes its task needs, by path, and cites the
note it relied on. Nothing here is loaded into every prompt, except this
index for OpenCode.

The brain is for the people and agents who build WorkBot. WorkBot's
assistant never reads it: the assistant answers from the customer's own
documents in [`apps/web/content/knowledge/`](../apps/web/content/knowledge/).

## Index

| Note                                                             | What it holds                                                              | Reviewed   |
| ---------------------------------------------------------------- | -------------------------------------------------------------------------- | ---------- |
| [product/workbot.md](product/workbot.md)                         | WorkBot's surfaces, who uses each, and what it does not do                 | 2026-12-24 |
| [architecture/decisions.md](architecture/decisions.md)           | The decisions from Days 5 to 29, D1 to D20, with what reversing each takes | 2026-12-30 |
| [architecture/principles.md](architecture/principles.md)         | The 7 principles a design is held to, a test for each, and the 4 questions | 2026-12-29 |
| [customers/fieldstone-supply.md](customers/fieldstone-supply.md) | The customer's teams, its documents, and what WorkBot promises it          | 2026-12-24 |
| [style/writing.md](style/writing.md)                             | How we write docs, commits, pull requests and the assistant's replies      | 2026-12-24 |
| [style/code.md](style/code.md)                                   | The habits in WorkBot's code that AGENTS.md's rules don't spell out        | 2026-12-24 |

## The retention rule

- A note that goes 90 days without a review moves to `brain/archive/`, under
  the same path, and leaves the index. An archived note is history: don't act
  on it without checking the code.
- Decisions are never archived. A reversed decision stays in
  `architecture/decisions.md`, marked superseded, with a link to the one that
  replaced it.
- Each month, read every note beside the files it links. Fix what drifted,
  then set its Reviewed date to that day.

## Adding a note

1. One subject per note, in the folder it belongs to: `product/`,
   `architecture/`, `customers/` or `style/`. Name it in kebab-case.
2. Keep it under a page. A claim taken from the code links the file, so the
   monthly review can read the two side by side.
3. Write what will still be true next month. The details of one task belong
   in its issue and pull request, not here.
4. Add a row to the index with today's date as Reviewed.
