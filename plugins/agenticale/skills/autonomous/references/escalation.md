# Escalation: progressive acceptance, consultation, and resets

Read this reference only when running milestone/run-close acceptance, `review-deep`, `consult`, or a worker reset.

## Progressive acceptance and review-deep gates

`review` and `review-deep` rounds never stack redundantly over the same unchanged range unless stepping up for acceptance or triggered below:

- **Progressive acceptance review (milestone / delivery / run-close boundary):** before closing a milestone, shipping a public API / dependency / cross-repo contract / submodule / multi-repo / ~12+ file boundary, or finishing a strict-mode run with product changes (skip for investigation-only or zero-change runs), pass one fresh-context acceptance review over the complete accumulated range since the last accepted delivery baseline (or pre-WIP base / milestone start) per [Progressive independent assurance](../../work/references/rounds.md#review-and-fix-gate):
  - Tier 0 only during implementation → acceptance review at **Tier 1 (`review`)**.
  - Tier 1 (`review`) required during implementation → acceptance review at **Tier 2 (`review-deep`)**.
  - Tier 2 (`review-deep`) already required during implementation → acceptance stays at **Tier 2 (`review-deep`)**. Reuse it only if it passed, covers the complete unchanged delivery range, and no product edit followed.
- **Standing-in slice gate:** for a high-risk slice (`implement-hard`, concurrency/async, cross-repo contracts, subtle shared state, or security) interacting with prior slices or uncertain contracts, run one `review-deep` **instead of** ordinary slice review.
- **Non-convergence diagnostic (capped at 1 opportunistic escalation per session):** when remediation hits oscillation or repeated root-cause failure without converging, run an advisory `review-deep` over the affected range to produce a clear disposition (replan, settle non-functional nits, or stop).
- **Explicit user request:** one bounded audit over the user-named range (lower bound floored at any open task's pre-WIP base).

### Bounded remediation and scoped confirmation

- **Remediation caps:**
  - **Per-task slice loop:** at most **3 `implement`/`implement-hard` → `review` remediation cycles** per task.
  - **Milestone / delivery acceptance:** **1 initial full-range acceptance pass + at most 2 remediation + scoped-confirmation cycles**.
- **Scoped confirmation pass:** after Pass 1 surfaces blocking findings and remediation lands, follow-up acceptance checks run as a **scoped confirmation pass** verifying only: (1) each cited blocking finding by ID is resolved, (2) targeted regression checks on the remediation diff and touched invariants, and (3) deterministic exit checks pass — never an open-ended fresh sweep over unchanged files or historical notes.
- **Defect bar:** blocking findings must be genuine defects in code, behavior, tests, public API/contracts, packaging/CI, or factually broken user-facing instructions/recipes. Non-functional prose polish or edge-case hairsplitting in internal design/spike notes when behavior and acceptance checks pass are non-blocking nits (record as known limitations or `BACKLOG.md` nits instead of blocking delivery).
- **When the cap is reached (or 2 consecutive cycles stall/oscillate):** optionally run 1 read-only `consult` / `consult-hard` if a technical choice could settle it; otherwise persist WIP per policy, write `STOP_REASON: needs-user` with the open findings and concrete options into `.agenticale/active.md`, and stop cleanly (never override to continue solo in non-interactive runs).

## Decision consultation (`consult` / `consult-hard`)

Use one foreground read-only `consult` round (or `consult-hard` when configured for conflicting evidence, interacting constraints, or costly reversals) when stuck, before a risky architectural choice, or to settle repeated invariant/style drift. Check the binding's install-ownership manifest **only when dispatching `consult-hard`**.

- **Limits:** at most **1 consult per decision** and **2 per session**.
- **Exclusions:** never use `consult` for irreversible Git/release actions, user taste/scope preferences, or `AGENTS.md`-reserved decisions.
- **Hedged result:** a low-confidence or hedged consult counts as no answer; stop and ask the user (`STOP_REASON: needs-user` in headless runs).

## Worker reset triggers

End a worker round early and start a fresh child when:
1. Two hypotheses fail, or the same build/test failure persists after one targeted fix and rerun.
2. Three consecutive exploratory actions produce no decision or implementation.
3. Scope shifts into a new subsystem or cross-repo dependency investigation.
4. The next action and evidence can no longer be handed off compactly (never reset merely because productive verification used many tools).

Record compact `TRIED` (disproved hypotheses) for the replacement child (and persist in `.agenticale/active.md` if stopping). Never suppress failed `cd` or test errors with `2>/dev/null`.
