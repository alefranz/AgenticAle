# Autonomous

Autonomous is for a long goal that spans multiple tasks, milestones, or fresh
sessions. It keeps a durable backlog (`BACKLOG.md`) in the project and writes a
compact handoff/exception checkpoint (`.agenticale/active.md`) only at session
boundaries or incomplete stops so each unit of work can run in a clean context.

Use it for a multi-step project, such as:

- `/autonomous --task Add CSV export, update its tests, and prepare the release`
- `/autonomous --milestone Migrate the report pipeline and verify the new behavior`
- `/autonomous Add CSV export and prepare the release`
- `/autonomous` to resume an active run
- `/autonomous Also add PDF export` to steer an active run with new work

The slash form is conceptual: use the invocation supported by your client, as
described in [installation and client setup](../../setup.md). Autonomous starts
only when explicitly invoked. Optional leading flags before `--` / goal text
control session boundaries:

- `--task`: execute **one unit of work** — either the next ready task in
  `BACKLOG.md` (or resuming an unfinished WIP task in `.agenticale/active.md`),
  or the pending milestone acceptance review when all tasks in the current
  milestone are closed — then stop cleanly (`STOP_REASON: task-handoff`,
  `milestone-acceptance`, or `milestone-handoff`). This is the default mode for
  `opencode-loop.mjs`.
- `--milestone`: complete the current milestone's remaining tasks plus its
  milestone acceptance review, then **unconditionally** stop cleanly
  (`STOP_REASON: milestone-handoff`) when later milestones remain in
  `BACKLOG.md`.
- Omitting both flags runs across remaining milestones to goal completion in the
  current session.

An invocation with no goal text RESUMEs the active run from `BACKLOG.md` and
`.agenticale/active.md` (if present). Goal text supplied while a run is already
active steers the run instead of conflicting with it: explicit new outcomes are
decomposed into new backlog tasks, and continuation instructions adjust the
upcoming plan at the next selection boundary without overwriting active work. An
ambiguous request to discard or replace the active goal asks you before
anything is rewritten.

On OpenCode, when the installation configures a coordinator model, `/autonomous`
runs in the current session on `agenticale/coordinator`; without one, the
invoking session coordinates on its own model. Code and configuration changes
converge at the lowest sufficient tier per slice — in strict mode a clearly
mechanical slice closes by its deterministic check, routine slices use `review`,
and high-risk slices use `review-deep` — with focused fixes for blocking
findings, and milestone / run-close delivery boundaries pass a stepped-up
fresh-context acceptance review. Cold-path procedures (`persistence.md`,
`escalation.md`, `recovery.md`) load on demand only when triggered.

Model configuration is not durable goal state: the preference file (or a
selected `preferences.NAME.md`) is read once at each activation and stays fixed
for that activation, and a fresh resume reads the current installation again.
Optional `consult-hard` install ownership is checked only when dispatching
`consult-hard`. See [model configuration](../../guides/model-routing.md).

Autonomous uses the
[shared routing policy](https://github.com/alefranz/AgenticAle/blob/main/skills/work/references/rounds.md#routing-policy)
as Work does. Route each assignment by the remaining work and reassess at slice
boundaries and fresh resumes.

Concise progress narration keeps the sequence readable in the main conversation:
what was learned, what happens next, and why, without verbose post-dispatch
narration turns.

You provide the goal, constraints, and any acceptance examples. The workflow
records durable progress with a single-source-of-truth split:

- **`BACKLOG.md`** is the single durable plan and outcome ledger: short run
  header (goal, mode, Git policy), open milestones (`M1`, `M2`, …) with stable
  task IDs (`T1`, `T2`, …) and each milestone's acceptance checkbox, 1-line `[x]`
  confirmed receipts for completed tasks, 1-line summaries for completed prior
  milestones, and a short 2–3 line note only for deferred/blocked tasks.
- **`.agenticale/active.md`** is an **exception and handoff checkpoint only**
  (≤ 2 KiB, written whole only on session handoffs or incomplete stops — never
  patched round-by-round during normal execution, and deleted on final run
  close).

An investigation-only goal returns findings and a next step without
manufacturing product commits.

A new run commits and pushes each completed task by default: after the task's
required checks and reviews close, the coordinator makes coherent task commits
and confirms an ordinary push before handoff or the next task. The backlog
receipt and any handoff checkpoint are then persisted in one bounded state-only
commit and push. Explicit user or repository restrictions (`commit` or
`working-tree`) win when concretely cited; conditional guards such as "do not
commit unless explicitly asked" are satisfied by invoking Autonomous. Pushes go
only to the checked-out branch's resolved upstream; a main or protected branch,
a missing upstream, or an ambiguous destination stops (`STOP_REASON:
persistence-blocked` or `needs-user`).

Stopping preserves unfinished work too: when an incomplete stop occurs with
attributable unfinished product changes, the coordinator commits them as an
explicit WIP checkpoint under the active policy, recording the pre-WIP `BASE:`
commit and `NEXT:` action in `.agenticale/active.md`. A WIP checkpoint never
completes a task or bypasses its review gate. When the last task and final
acceptance close and confirm persistence, consolidated final close deletes
`.agenticale/active.md` (its absence signals completion).

## Prepare a backlog for Autonomous

For a new goal, you can give Autonomous the outcome, constraints, and
acceptance checks directly. If you want to plan the work first, capture it in
`BACKLOG.md` at the root of the project you want Autonomous to work on.

- Describe the milestone in terms of what should work when it is complete
  and how to verify it.
- Record decisions and constraints that apply across slices, such as
  compatibility requirements and which actions need your approval.
- Put one actionable item under `Next slice`. Give it one observable outcome,
  one check a worker can run, and a clear boundary for where the work stops.
- Keep the next few candidate slices in dependency order. The coordinator can
  revise their order or scope as it learns more.
- Optionally create `.agenticale/steering.md` (see
  [Steer a running goal](#steer-a-running-goal)) to pause and continue the run
  or reorder the next ready-task selection while it works.

```markdown
# Project backlog

## Current milestone

Users can download a CSV from the Reports page. Verify that the downloaded
file contains the same rows as the filtered report.

## Decisions and constraints

- Keep the current report filters and access rules.

## Next slice

- [ ] Add CSV output for the report endpoint. Verify with an endpoint test
  that filtering and permissions match the existing report. End this slice
  at the endpoint, before adding the Reports page download action.

## Later slices

- [ ] Connect the Reports page download action to the verified endpoint and
  check the full download flow.
```

Start a new goal with `/autonomous --task Deliver the CSV export milestone in BACKLOG.md`
(or via `opencode-loop.mjs`), or invoke `/autonomous` without goal text to
resume the recorded `NEXT` action.

### Ask an AI agent to prepare the backlog

Give the agent the project, the desired outcome, and any constraints you
already know. You can add this instruction to your request.

```text
Prepare the project backlog for an Autonomous run. Read AGENTS.md if present,
the existing BACKLOG.md and .agenticale/active.md if present, and enough
project source and tests to identify a verifiable first slice.

In the project's root BACKLOG.md, record the milestone, its acceptance check,
and decisions that carry across slices. Identify one Next slice with an
observable outcome, a verification command or reproducible check, and an
explicit stop boundary. Keep later slices short and ordered by dependency.
If a technical unknown blocks the first implementation slice, define one
investigation question and what evidence will settle it. Flag any product
decision that needs my input.

Preserve existing backlog entries and active work. If an active handoff
already owns the next action, leave that action in place and show me where
the proposed milestone fits. Return the suggested invocation for starting
the milestone when the project is ready. End after planning, before
implementation or invoking Autonomous.
```

## How a run proceeds

Before dispatching, the coordinator runs a brief material-risk check and keeps
the main loop thin: source evidence needed to define a slice goes to a focused
`explore` round rather than reading large product files into the coordinator.
Strictly one child runs at a time.

Instead of cross-run worker-round arithmetic, Autonomous bounds work with explicit
remediation caps and outer-loop session/time limits:

- **Per-task remediation cap:** at most **3 `implement`/`implement-hard` → `review`
  remediation cycles** per task.
- **Milestone / delivery acceptance:** Pass 1 runs a fresh-context stepped-up
  acceptance review over the milestone/delivery range (`Tier 0 → review`,
  `Tier 1 → review-deep`, `Tier 2 → review-deep`). Remediation is capped at **2
  cycles**, and follow-up acceptance checks run as **scoped confirmation
  passes** verifying only the cited finding IDs, targeted regressions on the
  remediation diff, and deterministic exit checks — never a fresh open-ended
  adversarial sweep of historical notes.
- **Defect bar:** blocking findings identify genuine defects in code, behavior,
  tests, public API/contracts, packaging/CI, or factually broken user-facing
  instructions/recipes. Non-functional prose polish or edge-case hairsplitting in
  internal design/spike notes are non-blocking nits.
- **Escalation & headless stop:** if 2 consecutive cycles stall/oscillate or the
  remediation cap is reached with blockers still open, Autonomous runs at most 1
  read-only `consult`/`consult-hard` when a technical decision could settle it;
  otherwise it persists WIP and stops cleanly with `STOP_REASON: needs-user`
  (with concrete options in `.agenticale/active.md`). In headless/non-interactive
  runs, it never overrides a failed interactive question prompt to continue
  solo.

The main loop runs unattended under the **anti-ask gate** and asks the user
only for: irreversible or `AGENTS.md`-reserved actions (force-push, deleting
branches, opening PRs/releases); ambiguous goal/scope/acceptance or destructive
replacement; blocked persistence destination or ambiguous commit attribution; or
unresolved non-convergence after hitting the remediation cap and optional
`consult`.

When the host reports provider quota exhaustion, the coordinator records the
evidence, affected role, retry time (`RETRY_AFTER:`, 30-minute default
cooldown), inspected partial progress, and `NEXT:` action in
`.agenticale/active.md` with `STOP_REASON: quota-wait`. Up to eight quota
retries without resumed progress are allowed across sessions.

## Task/milestone handoffs and unattended overnight runs (OpenCode)

Multi-task runs (> 4 tasks) group work in `BACKLOG.md` into coherent,
independently verifiable **milestones** (`M1`, `M2`, …) sized to roughly **4–8
tasks** with an explicit milestone acceptance item at the end of each milestone;
smaller goals (≤ 4 tasks) stay a single milestone.

- Under `--task`, each session executes one task (writing
  `STOP_REASON: task-handoff`, or `STOP_REASON: milestone-acceptance` when the
  milestone's final task completes) or runs the milestone's acceptance review
  session (writing `STOP_REASON: milestone-handoff` when later milestones
  remain, or deleting `.agenticale/active.md` when the goal finishes).
- Under `--milestone`, each session completes the current milestone and its
  acceptance review, then **unconditionally** stops with
  `STOP_REASON: milestone-handoff` when later milestones remain.
- Incomplete stops write `STOP_REASON: quota-wait` (with `RETRY_AFTER:`),
  `paused`, `needs-user`, `blocked`, or `persistence-blocked`.

On OpenCode, the bundled `skills/autonomous/scripts/opencode-loop.mjs` helper
automates fresh-session rotation and overnight schedules without an infinite
loop:

```sh
node <installed-autonomous-dir>/scripts/opencode-loop.mjs \
  --start 02:00 --no-new-after 06:30 --hard-stop 08:00 \
  -- "Implement the export pipeline"
```

- Defaults to `--mode task` (one task or milestone acceptance review per fresh
  session; pass `--mode milestone` to run whole milestones per session) and
  `--max-sessions 30`. Pass `--max-session-minutes N` for a per-session
  wall-clock cap.
- For a new goal, pass `--planner-model provider/planner --model provider/coordinator`
  to spend the first session on planning alone. Replace both IDs with configured
  models. The planner saves the backlog and first task using the selected Git
  policy. The coordinator starts fresh on the next session. With `--max-sessions 1`
  you can inspect the plan before resuming. Existing state skips initial planning.
  If planning stops with `incomplete-plan`, inspect both state files before resuming.
- Omit the goal text to resume existing `BACKLOG.md` / `.agenticale/active.md`
  state, or pass `--dry-run` to preview the resolved schedule and command.
- `--start`, `--no-new-after`, and `--hard-stop` use local 24-hour `HH:MM`
  times (no new session starts after `--no-new-after`, and `--hard-stop`
  terminates any still-running session cleanly at the deadline).
- The loop only launches a follow-up session on `STOP_REASON: task-handoff`,
  `milestone-acceptance`, or `milestone-handoff` (with verified git/backlog/
  checkpoint progress and within `--max-sessions`) or after a quota cooldown
  (`STOP_REASON: quota-wait` or coordinator `provider.quota` exit); completion
  (`.agenticale/active.md` deleted), `.agenticale/steering.md` pauses, blockers,
  no-progress runs, session timeouts, and user asks (`needs-user`) all fail
  closed. `--auto` is passed to `opencode run` by default for unattended
  permission approval; pass `--no-auto` to opt out.

## Steer a running goal

You can steer a run while it works, through one small, optional, human-owned
file — `.agenticale/steering.md` — with exactly two documented controls and
no general command channel:

```markdown
- mode: continue
- priority: T3, T2
```

- The file is absent by default: no file means `continue` and no priority.
  The coordinator reads it; it never creates, edits, or deletes it, and
  children never touch it.
- `mode: pause` asks the run to stop at the next safe checkpoint: the
  currently running child is allowed to finish its round, and the exact next
  action is preserved in `.agenticale/active.md` with `STOP_REASON: paused`
  before the loop stops. The pause persists across resumes until you change it
  or remove the file.
- `priority` is an optional comma-separated list of task IDs that reorders
  only the next task selection among ready tasks without bypassing
  dependencies or gates.

For the detailed state, remediation, and resume rules, read the
[Autonomous skill source](https://github.com/alefranz/AgenticAle/blob/main/skills/autonomous/SKILL.md)
and the shared
[round contract](https://github.com/alefranz/AgenticAle/blob/main/skills/work/references/rounds.md).
For setup, see [installation and client setup](../../setup.md); for the
everyday workflow, see [Work](../work/index.md).
