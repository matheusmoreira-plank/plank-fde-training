---
description: Generate a self-contained interactive HTML walkthrough (flash-session narrative + feature×fragment diff review) in its own folder.
argument-hint: (optional) what the walkthrough should cover, defaults to the current branch diff
---

Produce a `walkthrough/` folder explaining ${ARGUMENTS:-the changes on the current branch} — a single artifact that doubles as a ~60-second flash session AND an interactive PR-review surface, so a teammate can understand the decision and inspect the actual diff with **no meeting**.

Steps:
1. Gather the material: `git diff --stat main...HEAD`, the key diffs, and the spec/plan if one exists in the branch.
2. Create a folder (wherever the repo keeps docs, e.g. `docs/walkthroughs/<feature-slug>/`) containing exactly three files:
   - `walkthrough.html` — start from `.claude/walkthrough.html` as the base template. Keep it **one file, zero external assets** (inline CSS + inline JS + inline SVG only — no `<link>`, no external `src`/`href`, no fonts, no `fetch`/CDN) so it opens offline by double-click and pastes into Slack/Notion.
   - `plan.md` — the **executed plan**: the planner's sliced plan plus the assumptions/decisions log, as actually carried out (not the aspirational version — what really happened).
   - `README.md` — 2–4 sentences summarizing the change, plus a one-line "how to use this folder" (open `walkthrough.html` in a browser; `plan.md` has the full plan).
3. Fill the descriptive narrative (kept at the top of the map view, unchanged in spirit from before):
   - **What & why** — the outcome in one sentence + the problem it solves.
   - **The decision** — the key choice made and the alternative rejected (the "so you don't have to read the arch doc" card).
   - **Verified & risk** — evidence pills (tests/lint/typecheck/review) + anything to watch after release.
   - Leave the collapsed **Evidence trail** panel (the Spec→Plan→Work→Review→Release loop) as-is — it's supporting proof, not the headline.
   - **Delivery cost** — fill from the script, never by hand. Run `bash .claude/scripts/delivery-report.sh --json` (resolve the path, don't hardcode it) and populate the headline (elapsed · active), the pills (USD, total tokens, peer count), the per-peer list, and the `pricing as of <date> — estimate` line. **If the script exits nonzero, delete the whole card** rather than guessing — a walkthrough with no cost card is honest; one with an invented $4.20 is not. Never pass `--verbose` here: peer task descriptions can carry client-sensitive text and this artifact gets committed.
4. Drive the interactive feature × fragment map (the reviewable part):
   - Group the change into **features** — usually the plan's slices. Each feature gets a rail entry + a one-line summary.
   - For each feature, pick its **fragments**: the salient diff hunks (`file:line`) that carry the decision or the risk — not every changed line. Keep hunks short.
   - For each fragment: fill the `.fragment-card` (`file:line` header, one-line "what this does", `+N −M` chip) and its paired `.frag-detail` panel — embed the **actual diff hunk literally**, HTML-escaping `<`, `>`, and `&`, plus the `.frag-why` narrative (what changed / why / what to check).
   - Pair each card with its detail panel via the **`data-global` index** (flat document order across all features, 0-based) — this drives ←/→ navigation and zoom in/out. Keep the index sequential when you add or remove fragments.
   - Never link out to a live diff — the hunk must be embedded, static content.
5. Keep it skimmable and keyboard-navigable: short bullets, one idea per card, arrow-key + Enter/Esc navigation already wired in the template. Don't break it.
6. Tell me the folder path.

This is the Release-stage evidence artifact. Favor clarity over completeness — it's a flash session you can also click into, not documentation.
