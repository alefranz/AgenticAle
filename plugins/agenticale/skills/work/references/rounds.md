# Shared round contract

Both `work` and `autonomous` use this contract. The invoking workflow supplies state storage, user interaction rules, Git policy, and budget limits; never infer durable files or Git rights from a role name.

## Bundled skill use

Load bundled skills by exact ID (or read their full `SKILL.md`) before doing that part of the work; mentioning a skill name is not loading it. If a required skill cannot be loaded, report the gap rather than inventing guidance.

- `pull-request-description`: read [the skill](../../pull-request-description/SKILL.md) before drafting or revising a PR body.
- `source-code-lookup`: read [the skill](../../source-code-lookup/SKILL.md) when behavior in a dependency, external service, or another codebase matters (skip for ordinary navigation in the current repo). Keep quick lookups inline; route substantial external-source investigation through `explore` with the question, stop condition, known repo/version/symbol evidence, and constraints. A worker needing a separate external investigation returns the question and facts to the coordinator rather than spawning children.

## Task packet

Give each fresh child everything needed for one bounded round without sending the full conversation:

- Repository path, branch, and applicable repo instructions (`AGENTS.md` when present).
- User outcome, this round's scope, acceptance checks, and stop boundary (for decomposed work: prior accepted outcomes, invariants to preserve, and deferred work — never permission to implement later slices).
- Relevant file paths, facts, and useful failed approaches.
- `source-code-lookup` trigger above so the child loads it if external code becomes relevant.
- Starting state with content evidence and exact commit/diff scope, naming any pre-existing changes to preserve.
- Git policy and authorization; state policy (session = report only, no operational files; autonomous = specified snapshot/handoff rules).
- Remaining worker-round allowance (in `work`; omitted in `autonomous`).
- Verification commands, prior blocking findings by ID (for re-review/fix), and the expected report format.

For reviews, include original acceptance criteria and label worker claims as unverified.

## Sequential decomposition

Split a bounded task into a short sequence of verifiable slices only when an early slice resolves a material uncertainty, establishes a dependency contract, or keeps review scope coherent — never by file count alone. Keep straightforward changes as one slice.

Keep the original goal and overall acceptance criteria stable. Define only the useful next slices, verify and gate each changed slice before starting the next, reassess assumptions and remaining budget at every boundary, and verify combined cross-slice interactions before delivery. Read [decomposition.md](decomposition.md) before splitting a task into multiple slices or running a code experiment.

## Checkpoints, decision summary, and stop reports

After every substantive child result, checkpoint before the next dispatch: what is verified vs. unverified, whether assumptions or scope changed, whether a local fix suffices or the plan needs adjustment, and remaining budget.

Before each substantive dispatch (including the first), give the user a short 1–3 sentence plain-language **progress narration**: what was learned, what comes next, and why. Avoid stock labels ("Checkpoint", "Dispatching"), internal chain-of-thought, or reciting routine dispatch logs. Distinguish child claims from verified evidence, and omit model IDs unless diagnosing a limitation or asked. Skip duplicate narration when the result ends the task.

Every incomplete stop (exhausted budget, stall, oscillation, quota exhaustion, unresolved blocker, or blocked delivery) must include a self-contained, copyable **continuation prompt**: outcome and blockers with evidence, actual repo/branch/commit/working-tree state and what to preserve, next recommended action, remaining checks/review, and exact delivery target and Git permissions. A fresh session must re-inspect the checkout rather than trusting the prompt blindly.

## Roles and reports

The coordinator delegates implementation; children run unattended, never ask the user directly, and never spawn nested children. Make reasonable reversible assumptions within scope (recorded as assumptions) or return a `BLOCKER`.

- **Workers** report `STATUS` (`done | progress | blocked`), compact `SUMMARY`, `EVIDENCE` (commands run + git status/diff/commits), `TRIED`, `NEXT`, and `BLOCKER` if blocked.
- **Reviewers** report `VERDICT` (`clean | blocking findings`), `BLOCKING` (location, impact, required action), `NITS`, and `EVIDENCE` (independently run commands).

End an unproductive child round after two failed hypotheses or a repeated failure after a targeted fix, or if the task shifts into a different investigation; do not reset productive verification merely on tool count.

## Budgets and loop continuation

- **Single clean worker allowance (`work`) vs. session/remediation caps (`autonomous`):** `work` uses a default **24 worker rounds** per task (explicit invocation cap or preference overrides it; `explore`, `implement`, `implement-hard` consume the allowance while `review`, `review-deep`, and `consult` do not; replanning or decomposition never resets consumed counts). `autonomous` omits cross-run worker-round counters and instead bounds work via per-task/acceptance remediation caps and fresh-session handoffs (see `skills/autonomous/SKILL.md`).
- **Justified reviews only:** every `review` or `review-deep` round must be justified by changed diff evidence, a required slice or progressive acceptance review, interrupted-review recovery, or an explicit user request — never a review-only loop over unchanged code.
- **Continue productive remediation loops within workflow caps:** never stop an implement → verify → re-review loop prematurely before reaching the workflow's cap/allowance while each cycle is closing genuine defects (closing prior blocking findings, turning failing checks green, or settling concrete blockers).
- **Periodic reassessment (every 4 worker rounds in `work`, or sooner on clear stall/oscillation):** instead of stopping on fixed review counts or burning budget on a failing approach, pause at every 4th worker round on the same task/slice in `work` (and sooner in either workflow if 2 consecutive cycles make no verified progress, hit the same blocker, or flip-flop between findings across 2 cycles) to evaluate without asking the user unless stuck:
  1. **Progress:** are we genuinely converging, or stalling, oscillating, or seeing **reviewer style drift** (all functional/correctness checks pass and no genuine defect remains, yet reviews keep opening purely stylistic or wording blockers)?
  2. **Complexity & routing:** reassess the remaining work and any capability evidence against the shared [Routing policy](#routing-policy).
  3. **Strategy & consultation:** when the same root-cause invariant or design flaw repeats, change strategy (replan, re-slice, or run a bounded read-only `consult` / `consult-hard` within the consultation allowance) instead of applying another local patch.
  4. **Settlement or stop:** settle pure style/wording drift once functional checks pass by classifying purely stylistic items as non-blocking nits (confirm once with the user in `work` if ambiguous; in `autonomous`, optionally `consult` once first, then close accepted with documented nits/residuals). Stop incomplete and escalate to the user only when reassessment (and any warranted `consult`) cannot restore forward progress or on repeated unrecovered child interruption.
- **Budget exhaustion & incomplete safety stops:** when worker allowance hits 0, dispatch no further worker rounds, still run any pending required slice or acceptance review of the last allowed worker, and if work or blocking findings remain, stop incomplete with a continuation prompt and offer either a simple `+N` additional rounds or stopping. Any limit, stall, oscillation, or unresolved-blocker stop is always an incomplete stop, never a successful completion.

## Routing policy

Routes are configured at install/preference time; workflows never select models directly.

- **`implement` (default):** mechanical, routine, and straightforward scoped implementation, including simple review findings and remediation.
- **`implement-hard`:** complex implementation or remediation, including visible correctness risk — concurrency/async/cancellation/timing, cross-repo contracts, subtle shared state, security-relevant code, or compatibility surfaces. Use when an implementation assignment demonstrates insufficient capability, but do not automatically upgrade every rejection just because the original task was complex. Reassess when new evidence changes the remaining work's complexity. If a worker makes no verified progress, do not repeatedly assign the same unresolved work to the same capability; change strategy, escalate from `implement` to `implement-hard`, consult when the approach is unclear, or stop incomplete if progress cannot be restored.
- **Consultation before implementation:** when the approach is unclear, use `consult` (or configured `consult-hard` when conflicting evidence, interacting constraints, or costly reversals warrant it), then dispatch the appropriate implementation route. When evidence shows a fundamental design failure, consult or consult-hard, settle a new direction, then freshly reimplement the affected scope.
- **`consult` / `consult-hard`:** read-only task-framing (`--consult`) or second opinion on one bounded complex decision. Use `consult-hard` when configured for conflicting evidence, interacting constraints, or costly reversals; otherwise fall back to `consult`. Both share the single consultation allowance.

Determine whether optional `consult-hard` is configured from authoritative install evidence as the active binding documents, not from profile files alone; when unavailable or ambiguous, the binding's conservative limitation handling applies. Never silently substitute a weaker route when a configured profile is missing or unreadable — block that role and report the binding's refresh procedure. Reassess the route at every slice boundary or resume.

## Dispatch records

Record each round's role, task contract, and (only where native host evidence exposes it) requested vs. effective model in the workflow's existing state. Never trust a child's self-reported model name; keep unknown effective selections unknown. Omit model IDs from ordinary narration unless diagnosing a mismatch/limitation or asked.

## Review and fix gate

Review correctness, regressions, acceptance checks, scope, conventions, and Git/state policy. Reviewers never edit product code. Run targeted checks independently; missing evidence needed to prove acceptance is blocking.

- **No circular validation:** distinguish user requirements from current implementation behavior; never approve broken behavior merely because code matches itself.
- **Scope discipline:** blocking findings must identify genuine defects in code, behavior, tests, public API/contracts, packaging/CI, or factually broken user-facing instructions/recipes. Prose polish, alternative wording preferences, or edge-case hairsplitting in internal design/spike notes when behavior and acceptance checks pass are non-blocking nits (even if backed by contrived edge-case probes), not merge blockers. Distinguish pre-existing issues from task regressions and do not expand scope.
- **Mechanical vs. judgemental rule:** a clearly mechanical change whose entire acceptance is a deterministic check closes iteration when the coordinator runs that check and it passes (Tier 0 — no slice review round unless risk warrants it). If the check fails, route the repair to `implement` or `implement-hard` under the shared routing policy, then have the coordinator rerun the deterministic check; the coordinator does not edit product files. After a review round, a mechanical finding's bounded repair also goes through implementation routing and can close the iterative finding when its deterministic check passes, whereas behavior, correctness, and design findings require independent re-review of the repair and touched invariants. Track each prior finding by ID as `fixed`, `partially fixed`, `still open`, or `regressed`.
- **Progressive independent assurance:**
  - **Tier ladder:** **Tier 0** (coordinator-run deterministic check only), **Tier 1** (`review` subagent), **Tier 2** (`review-deep` subagent — highest configured review tier).
  - **Iteration matrix:** mechanical slices use a coordinator-run deterministic check (Tier 0); standard slices use iterative `review` (Tier 1); complex or high-risk slices use iterative `review` or `review-deep` as their risk warrants (Tier 1 or Tier 2). Mechanical findings from a review can close by deterministic coordinator check; behavior, correctness, and design findings require independent re-review.
  - **Acceptance review:** before delivering or finishing any changeset that modifies code, config, tests, or behavior (skip for investigation-only or zero-change runs), have a fresh-context independent acceptance review assess the complete deliverable, normally once per PR or final delivery. The acceptance tier is normally **one tier above** the highest review tier required during iteration:
    - Tier 0 only during implementation → acceptance review at **Tier 1 (`review`)**.
    - Tier 1 (`review`) required during implementation → acceptance review at **Tier 2 (`review-deep`)**.
    - Tier 2 (`review-deep`) already required during implementation → acceptance review stays at **Tier 2 (`review-deep`)** (no escalation beyond the highest configured tier).
  - **Reuse when already satisfied:** reuse only a passing prior independent review that covers the complete unchanged deliverable at the required acceptance tier. It must not have been invalidated by any later product change. A complete passing independent review may be reused, so acceptance normally runs once per PR or final delivery; any later product edit, including a mechanical remediation, invalidates that coverage.
  - **Acceptance loop-back:** all acceptance findings return through the same implementation routing: mechanical, routine, or straightforward findings to `implement`; complex remediation to `implement-hard`. Use consultation first when the approach is unclear; when the design fundamentally failed, settle a new direction and freshly reimplement the affected scope. A coordinator may close an iterative mechanical finding with its deterministic check. After an initial full-deliverable acceptance pass finds blocking issues and remediation lands, follow-up acceptance runs as a **scoped confirmation pass** at the acceptance tier verifying only: (1) each cited blocking finding by ID is resolved, (2) targeted regression checks on the remediation diff and touched invariants, and (3) deterministic acceptance checks still pass — without reopening unchanged areas or launching fresh adversarial sweeps over historical notes (unless a fundamental redesign replaced the approach). Preserve the acceptance high-water tier and raise it if new evidence reveals greater risk, including findings discovered during acceptance; never downgrade it because a remediation patch is small.
- **Closure:** delivery still requires the coordinator to verify the final diff/checks and satisfy the invoking workflow's Git/persistence rules.
