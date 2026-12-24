---
# Written by scripts/sync-commands.mjs from .claude/skills/pr-review/SKILL.md.
# Edit the skill, then run pnpm sync:commands.
description: "Review a pull request or the current branch with 4 parallel reviewers (bug hunter, performance, security, and the brief's criteria) and merge their findings into one review that ends with a verdict line."
---

Review the changes named by these arguments: `$ARGUMENTS`

1. Pick the diff command. If the arguments hold a pull request number `N`,
   it is `gh pr diff N`, and `gh pr view N --json title,body` gives its
   context. With no number, it is `git diff main...HEAD`, the current branch.
2. In one message, start the `bug-hunter`, `performance-reviewer`,
   `security-reviewer` and `brief-reviewer` agents in parallel. Tell each one
   the diff command (and the context command for a pull request), so it runs
   them itself. Don't paste the diff into their prompts.
3. When all 4 have replied, write one review:
   - First the brief: the brief reviewer's line for each acceptance
     criterion, as it wrote them, and any `Brief:` line.
   - Then group the other findings under Critical, High, Medium and Low, and
     leave out empty groups.
   - Keep each finding's file, line and fix, and start it with the reviewer
     that found it: `[bug-hunter] path:LINE: problem. Fix: ...`.
   - Merge duplicates, meaning the same problem at the same place, into one
     finding that names every reviewer that reported it.
   - Report findings only. Don't add findings of your own, and don't drop or
     soften any.
   - If no reviewer found anything, say so in one sentence.
4. End with one line, the last of the review, which the fleet's merge queue
   reads: `Verdict: approve` when there are no Critical or High findings and
   no criterion is `not met`, or `Verdict: request changes` otherwise.
