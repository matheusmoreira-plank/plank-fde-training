# Company policies

- One policy per file, `<slug>.md`, where the slug is lowercase letters, digits and hyphens. This file is the only other one here.
- Front matter, all required: `title`, `owner` (one of `operations`, `finance`, `support`, `people`, `it`), `updated` (a quoted `"YYYY-MM-DD"`) and `summary` (one sentence).
- The body starts at `##` headings, because the page shows the title. Write short sections in plain language, with concrete limits, who approves what, and what to do next.
- No names, emails or other personal data. Point to a team, not a person.
- `src/lib/policies.ts` reads and validates every file, and `pnpm test` fails on one that doesn't parse.
