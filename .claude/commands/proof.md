---
description: Capture before/after screenshots during a /feature run and post them as a separate evidence comment on the PR. Web repos only — safe to skip, never blocks. Not a test, not a gate; a different concern from /e2e.
argument-hint: (optional) the view or flow the screenshots should cover, defaults to the surface touched by the current change
---

Capture visual proof of "$ARGUMENTS" (or the surface touched by the current branch's diff if unset) and post it as evidence on the PR. This is a **separate concern from `/e2e`**: `/e2e` authors committed specs CI runs headless; this command produces screenshots a *human* looks at, gated on nothing, and must never run in CI.

See `playbooks/browser-e2e-testing.md` § "Proof of change (visual evidence)" for the full spec this command implements — tool ladder, before-state timing, budget, and the localhost-only rule. Follow it exactly; only the operational steps are restated here.

**1 · Detect tier.** Check your own available tools, in order:
- `mcp__playwright__*` present → tier 1.
- Else `mcp__chrome-devtools__*` present → tier 2.
- Else Claude for Chrome extension available → tier 3: ask the human to drive the browser and drop PNGs into the evidence dir yourself.
- Else → tier 4: no browser tool installed. Emit a text-only evidence block describing what changed and proceed — do not fail.

**2 · Capture.** Localhost + seeded test data ONLY — never staging, never production, never real customer data (this is a hard rule per the playbook, not a judgment call). Viewport-scoped PNG, not full-page, not a video. Budget: at most 6 images, at most 500 KB each.

**3 · Write.** Save screenshots to `docs/walkthroughs/<slug>/evidence/`, named so a before/after pair is obvious, e.g. `<view>-before.png` / `<view>-after.png`.

**4 · Check the gitignore opt-out, then stage, commit, and push the evidence to the PR branch — before composing any comment.**
- **Gitignore opt-out first.** Run `git check-ignore -q docs/walkthroughs/<slug>/evidence/`. If it exits `0` (ignored), the repo has opted out of committing binaries here — **skip staging, committing, and pushing entirely** and go straight to the text-only evidence block (see § 1, same output as tier 4). Do not force-add an ignored path.
- Otherwise, proceed: the PNGs only exist in the working tree at this point; a comment written against them now would 404 for anyone who isn't you. `gh pr create` has already run by the time `/feature` calls `/proof`, so the PR exists — pushing now simply adds a commit to it, which is fine and expected, not a race.
- `git add docs/walkthroughs/<slug>/evidence/ && git commit -m "..."` then `git push`.
- **Ask the human explicitly before pushing — do not rely on a permission prompt to stop you.** The harness ships `"defaultMode": "bypassPermissions"` by default (`.claude/settings.json`), and under bypass, permission entries — including the `ask`-tier `git push` and `gh pr comment` entries — do not prompt; hooks are the only thing that still enforces anything in that mode (see `playbooks/autonomy-and-escalation.md` § "Permission modes"). So `/proof` cannot assume the ask-tier entry will stop and wait for a human — it must itself ask, in-conversation, something like "OK to push N evidence screenshot(s) to `<branch>`?" before running `git push`, and if the human declines or doesn't respond, stop here and degrade to the text-only evidence block (§ 1) instead of posting a comment that points at unpushed content. On a repo that has tightened its mode to `acceptEdits`/`default` (recommended for client repos and anything that can reach prod — see that same playbook), the `ask`-tier `git push` entry additionally makes Claude Code itself prompt before the push runs; the explicit ask above still applies on top of that.
- Once pushed, capture that commit's SHA with `git rev-parse HEAD`. **This pushed SHA — not any earlier working-tree state — is the `<sha>` used in the image links below.** Using any other SHA is exactly the bug this step exists to prevent.

**5 · Assemble the comment body** into a file:
- A before/after table when both exist.
- The label "new surface — no before state" or "after-only" when they don't, per the playbook's before-state timing rules.
- Image links use the relative form `../blob/<sha>/<path>?raw=true` — GitHub's documented syntax for embedding images in issue/PR comments, where `<sha>` is the pushed commit's SHA from step 4. The absolute form `https://github.com/<owner>/<repo>/raw/<sha>/<path>` also works for viewers with read access, as a fallback.
- Include a one-line note that if the images don't render, the PNGs are still reviewable in the PR diff.

**6 · Post.** `gh pr comment <pr-url> --body-file <file>`. Use the PR URL `gh pr create` already printed — do not add a `gh pr view` dependency.

**This command:**
- Is web-repo only — harmless if installed on a non-web repo.
- **Never blocks** a PR: capture can fail, be skipped, degrade to tier 4, land in a gitignored evidence path (§ 4 opt-out), or have its push declined when the human is asked — any of these is a missed nice-to-have, not an escalation.
- Produces no verdict and gates nothing — it's evidence, not review.
- Must never run in CI.
- Is a separate concern from `/e2e`: that command authors committed `*.spec.ts` tests; this one posts screenshots to a PR comment.
