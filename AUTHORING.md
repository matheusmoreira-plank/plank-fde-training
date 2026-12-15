# AUTHORING — <PROJECT NAME>

<!--
  Layer 1 artifact, but referenced ON DEMAND — not auto-loaded into every session.
  Load this when you are building a new <unit of work>. Do not keep it in context
  when you are not actively authoring.

  How to load it:
    /memory AUTHORING.md   (if registered)
    — or read it directly when the planner or implementer kicks off a new slice.

  Rules of thumb:
  - This file describes HOW to add a new <unit of work>. AGENTS.md describes how
    to OPERATE the repo (run commands, conventions, do-not-touch). MEMORY.md holds
    decisions + failures. Don't duplicate those here — reference them.
  - Keep repo-specific content concrete; keep the process sections generic (the
    Spec→Plan→Work→Review→Release loop is fixed, only the file-system map changes).
  - Update this file whenever the project structure or exemplars change. Treat drift
    as a bug.
-->

Load this on demand when building a new `<unit of work>`; not auto-loaded.

## Purpose & boundary

Three files, three concerns — they don't overlap:

| File                       | Concern                                                                                                                |
| -------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| `AGENTS.md`                | How to **operate** this repo (stack, run commands, conventions, decision tiers, do-not-touch).                         |
| `MEMORY.md`                | What we **decided / learned** — ADR-lite entries + the failure log.                                                    |
| `AUTHORING.md` (this file) | How to **build a new `<unit of work>`** following this project's structure and the Spec→Plan→Work→Review→Release loop. |

If you need to know what test command to run, that's `AGENTS.md`. If you want to know why an architecture choice was made, that's `MEMORY.md`. If you are creating or extending a `<unit of work>`, you are in the right place.

---

## Where new code goes

<!--
  Fill in the project structure below. Use <...> for paths that are fixed but
  unknown at template time, and TODO for items that require human judgment.
  Keep it to a map — detail comes from the explorer subagent on demand.
-->

```
<repo-root>/
├── <source-root>/              # main source tree
│   ├── <modules-dir>/          # where feature modules / domain packages live
│   │   └── <unit-of-work>/     # one folder per <unit of work>; TODO: name convention
│   ├── <api-or-routes-dir>/    # endpoints / controllers / handlers — TODO
│   └── <shared-dir>/           # shared utilities, types, clients — TODO
├── <tests-dir>/                # tests mirror <source-root>/ structure — TODO
│   └── <unit-of-work>/
└── TODO                        # any other top-level directories worth calling out
```

<!-- Naming convention for the folder / file that represents a <unit of work>: -->

- Folder name: TODO (e.g. kebab-case matching the feature name)
- Entry file: TODO (e.g. `index.ts`, `__init__.py`, `mod.rs`)
- Test file(s): TODO (e.g. co-located `*.test.ts` or mirrored in `<tests-dir>/`)

---

## Conventions a new `<unit of work>` MUST follow

<!--
  Non-obvious only. Skip anything a linter already enforces — those live in AGENTS.md.
  Capture the judgment calls: layering, error propagation, naming patterns, test
  expectations. Use TODO for items you cannot infer from the existing codebase.
-->

### Naming & structure

- TODO (e.g. "Module entry exports a single named class/function matching the folder name.")
- TODO (e.g. "All public types go in `<unit-of-work>/types.ts`; no implicit any.")

### Layering & boundaries

- TODO (e.g. "A module must not import from a sibling module — go through the shared layer.")
- TODO (e.g. "Network calls are only allowed in the `<api-or-routes-dir>/` layer.")

### Error handling

- TODO (e.g. "All async functions return `Result<T, AppError>`; never throw across a module boundary.")
- TODO (e.g. "Validation errors use the `ValidationError` subtype; log at WARN, not ERROR.")

### Test expectations

- TODO (e.g. "Every public function has at least one happy-path and one failure-path test.")
- TODO (e.g. "Integration tests that hit the DB must be tagged `@db` and isolated from unit tests.")

<!--
  Lint-enforced rules (ESLint / ruff / etc.) belong in AGENTS.md, not here.
  Only capture the things a human senior engineer would have to explain on day one.
-->

---

## Build-a-new-`<unit of work>` checklist

<!--
  Copy-paste this when starting a new <unit of work>. Tied explicitly to the
  Spec→Plan→Work→Review→Release loop and the /feature command.
-->

Run `/feature` to drive the full loop automatically. If stepping through manually:

- [ ] **Spec (01)** — define the outcome and unknowns before touching code. Name the acceptance criteria. Resolve unknowns from `MEMORY.md`, `AGENTS.md`, and codebase precedent.
- [ ] **Plan (02)** — slice the work; each slice gets a Definition of Done. No slice should touch more than one module boundary. Log any architectural decisions as `🟡` assumptions.
- [ ] **Scaffold (03-pre)** — create `<source-root>/<modules-dir>/<unit-of-work>/` (and the mirrored test folder if applicable).
- [ ] **Work (03)** — implement only the approved slice. TDD on any path touching data integrity, auth, or public APIs: write the failing test first.
- [ ] **Self-verify (03-post)** — run the full test + lint + typecheck commands from `AGENTS.md`. Fix everything flagged before moving to the next slice.
- [ ] **Review (04)** — hand off to the `reviewer` subagent (or `/review`). A separate agent tries to _refute_ the change — independence beats self-review.
- [ ] **Release (05)** — run `/walkthrough` to package evidence; open the PR. No `TODO`s left without a tracking issue.
- [ ] **Update this file** — if the new `<unit of work>` becomes an exemplar, add it to the Exemplars section below.

---

## Definition of done

<!--
  Point back to AGENTS.md's DoD rather than duplicate it — maintaining two lists
  creates drift. Add only authoring-specific items below.
-->

The AGENTS.md Definition of done applies. In addition, a new `<unit of work>` is done when:

- [ ] The exemplar list in this file is up to date (add the new unit if it's representative — TODO: decide the bar for "representative").
- [ ] Any new doc pages / API references generated by this unit are committed alongside the code — TODO (confirm whether this repo auto-generates docs or requires a manual step).
- [ ] If the unit introduces a new convention, `AGENTS.md`'s Conventions section has been updated.

---

## Exemplars

<!--
  Point to 1–2 existing <units of work> that represent the project's conventions
  at their clearest. An agent should be able to read these and produce a new unit
  that looks like a sibling.
-->

- `<source-root>/<modules-dir>/<exemplar-unit-1>/` — TODO: one sentence on what makes this a good model (e.g. "canonical happy-path + error handling; the test file shows the expected mock setup").
- `<source-root>/<modules-dir>/<exemplar-unit-2>/` — TODO: one sentence (or remove this line if one exemplar is enough).
