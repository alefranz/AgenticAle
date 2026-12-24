---
name: autonomous
description: "Run a long development goal in bounded task or milestone sessions with sequential workers, independent review gates, and durable handoffs. Use only when the user explicitly asks for autonomous mode."
slash: true
disable-model-invocation: true
metadata:
  opencode/autoinvoke: false
---

# Autonomous mode

Read [the shared round contract](../work/references/rounds.md) before dispatching. Work a long goal in strictly sequential foreground child rounds (never parallel or concurrent). The main session coordinates, maintains durable state, and handles Git persistence; children do implementation and independent verification.

Default to **strict** mode: every slice changing code, config, tests, or behavior converges using the lowest sufficient tier under [Review and fix gate](../work/references/rounds.md#review-and-fix-gate) (coordinator-run deterministic check for clearly mechanical slices, `review` for routine slices, `review-deep` standing in for high-risk slices), and milestones / run-close delivery boundaries pass a stepped-up fresh-context acceptance review per [escalation.md](references/escalation.md). Use **standard** mode (coordinator verification only, no review round) only for investigation-only goals or when the user explicitly accepts skipping review for low-risk mechanical work.

## On-demand references (load ONLY when triggered)

Do not read these upfront on normal slices; read each only when its condition fires:

- [references/persistence.md](references/persistence.md) — when recording a non-default Git policy at setup, at task/milestone persistence gates, or at stop/final close.
- [references/escalation.md](references/escalation.md) — when running milestone/run-close acceptance, `review-deep`, `consult`, or a worker reset.
- [references/recovery.md](references/recovery.md) — on a fresh resume/crash reconcile, an interrupted child, or provider quota exhaustion.

## Entry, arguments, and setup

Consume the invoking user's text directly:

- Optional leading scope flag before `--` / goal text:
  - `--plan`: initial planning session only. Require a new goal and no existing backlog or active checkpoint. Otherwise stop without changing state. Follow new-goal setup below, then stop before execution.
  - `--task`: execute **one unit of work** — either the next ready task in `BACKLOG.md` (or resuming an unfinished WIP task in `.agenticale/active.md`), OR the pending milestone acceptance review when all tasks in the current milestone are closed — then stop cleanly (`STOP_REASON: task-handoff`, `milestone-acceptance`, or `milestone-handoff`) so the next unit starts in a fresh session. Default mode for `scripts/opencode-loop.mjs`.
  - `--milestone`: execute the current milestone's remaining tasks plus its milestone acceptance review, then **unconditionally** stop cleanly (`STOP_REASON: milestone-handoff`) when later milestones remain in `BACKLOG.md` (no minimum round floor).
  - Omitting both flags runs across remaining milestones to goal completion in the current session.
  - `--` explicitly ends options; remaining text is the goal. No numeric worker-round budget argument is used.
- **Empty goal text = RESUME:** load [references/recovery.md](references/recovery.md), reconcile `BACKLOG.md` and `.agenticale/active.md` (if present) against git history and the working tree, and continue the recorded `NEXT` action (or pick the next ready task / pending milestone acceptance from `BACKLOG.md`). Passing `--task` or `--milestone` on resume selects that stop boundary for the current session.
- **Non-empty goal text with existing `BACKLOG.md` = invocation steering:** reconcile fresh against `BACKLOG.md` and `.agenticale/active.md` (if present). Add genuinely new tasks with stable IDs; adjust acceptance or upcoming order at the next selection boundary without interrupting active work; stop and ask (`needs-user`) on ambiguous destructive "start over" requests. Persist significant plan changes as a state-only reconciliation checkpoint via [persistence.md](references/persistence.md).

For a new goal:
1. Parse goal, mode (default strict), scope flag (`--task`, `--milestone`, or full run), and Git persistence policy (default **commit and push** per completed task; only a concretely cited user or repo prohibition selects commit-only or working-tree instead — a conditional "unless explicitly asked" guard is satisfied by invoking `/autonomous`). State the choices and policy basis (plus an explicit warning if accepted work stays uncommitted or unpushed).
2. Read only `AGENTS.md` (when present), `BACKLOG.md` / `.agenticale/active.md` (if present), `.agenticale/steering.md` (if present), and `git log --oneline -5`. Never read large product source files in the coordinator — dispatch a bounded `explore` round when code evidence is needed.
3. Run a brief material-risk check (mutable sources, concurrent actors, external side effects, compatibility surfaces). For multi-task goals (> 4 tasks), group open tasks in `BACKLOG.md` into coherent, independently verifiable milestones (`M1`, `M2`, …) sized to roughly **4–8 tasks**, with an explicit milestone acceptance item (e.g. `- [ ] **M1 acceptance review**`) at the end of each milestone; keep smaller goals (≤ 4 tasks) as a single milestone. Record planned tasks with stable IDs (`T1`, `T2`, …), state the plan in 3–6 lines, and start immediately without waiting for approval except under `--plan`.
4. Under `--plan`, include the goal's completion criteria and constraints in the backlog. Start each open task line with `- [ ] T1` using its own ID. Write a task handoff with `STOP_REASON: task-handoff` and a plain line `NEXT: T1` (substitute the first ready task ID). Apply the [state-only persistence sequence](references/persistence.md#bounded-state-only-persistence-sequence) and exit. No product edits, implementation, or acceptance. Preserve normal blocker and persistence failure stops.

## State files and write discipline

Keep `.agenticale/` at the project root. Only the coordinator writes these files, enforcing a strict single-source-of-truth split:

- **`BACKLOG.md`** (single durable plan and outcome ledger — never a round journal or active-slice scratchpad):
  - Short header (goal summary, mode, Git persistence policy).
  - Open milestones (`M1`, `M2`, …) with `T1`, `T2`, … tasks (dependencies + concise acceptance) and each milestone's acceptance checkbox.
  - **Completed tasks:** on completion, delete acceptance prose and working notes, collapsing the entry to a **1-line `[x]` confirmed result receipt** (date, outcome, commit hashes, push destination, plus a short clause only for accepted known limitations).
  - **Completed milestones:** at milestone acceptance close, collapse the prior milestone's `[x]` task receipts to a **1-line milestone summary** (`Full detail stays in git history`).
  - **Deferred / blocked tasks only:** at most a 2–3 line note of what remains open and why; delete it when the task resumes or closes.
  - **Soft target:** ≤ 15–20 KiB; compact stale prose or split future unstarted milestones into a separate roadmap doc if it approaches ~25–30 KiB.
- **`.agenticale/active.md`** (exception & handoff checkpoint only — ≤ 2 KiB, ~10–25 lines, **written whole with `write`**, never patched round-by-round during normal in-session work):
  - Written **only** at: (a) a clean session handoff (`STOP_REASON: task-handoff | milestone-acceptance | milestone-handoff`), or (b) an incomplete stop (`STOP_REASON: quota-wait | paused | needs-user | blocked | persistence-blocked`). Never write or read back `.agenticale/active.md` before or after normal child dispatches.
  - Fields: `STOP_REASON: <reason>`, `TASK: <id or milestone-acceptance>`, `BASE: <pre-WIP commit if WIP exists>`, concise `OPEN` / question + options (for `needs-user`), `TRIED:` (only on reset/blocker), `RETRY_AFTER: <ISO-8601 UTC>` (only for `quota-wait`), and one concrete `NEXT:` action.
  - Deleted on final run close (all milestones/tasks complete and persisted per [persistence.md](references/persistence.md)); its absence signals completion.
- **`.agenticale/steering.md`** (optional, human-owned — coordinator reads, never writes): supports `- mode: continue | pause` and `- priority: T3, T2`. Re-read before task selection and round dispatches. `pause` stops cleanly after any running child settles (`STOP_REASON: paused`); `priority` reorders ready tasks at the next selection boundary without bypassing dependencies or gates.

## Bounded execution and remediation

Autonomous uses **remediation caps and outer-loop session/time limits** (`scripts/opencode-loop.mjs`) instead of per-round counter arithmetic:

- **No round counting:** never track `X/24`, `Y/240`, or `Z/15` counters, and never do pre-dispatch charge writes/read-backs.
- **Per-task remediation cap:** at most **3 `implement`/`implement-hard` → `review` remediation cycles per task**.
- **Milestone acceptance cap:** **1 initial acceptance pass + at most 2 remediation + scoped-confirmation cycles**.
- **Scoped confirmation passes:** after an initial acceptance pass (or slice review) surfaces blocking findings and remediation lands, every follow-up review is a **scoped confirmation pass** checking only: (1) each cited finding ID is fixed, (2) targeted regressions on the remediation diff/touched invariants, and (3) deterministic exit checks pass — never an open-ended adversarial sweep of unchanged files or historical notes.
- **Defect bar:** blocking findings must identify genuine defects in code, behavior, tests, public API/contracts, packaging/CI, or factually broken user-facing instructions/recipes. Non-functional prose polish or contrived edge-case hairsplitting in internal design/spike notes are non-blocking nits.
- **Stall / cap escalation:** if 2 consecutive cycles make no verified progress (or oscillate), or when a remediation cap is reached with blockers still open, load [escalation.md](references/escalation.md): run at most **1 read-only `consult`/`consult-hard`** if a technical decision can settle it; otherwise persist WIP per policy and stop cleanly with `STOP_REASON: needs-user`.

## Dispatch and task loop

Select the runtime binding from the host's tool surface under `../work/references/runtimes/` at start and on fresh resume. Read at most once at activation: (1) any documented preference file, and (2) — only when checking whether an optional route (`consult-hard`) is configured — the binding-documented install-ownership manifest (read-only, solely for current install intent, including when a leftover profile file is present, never resolving models from it or modifying it). Adopt `agenticale-coordinator` posture on Qwen Code (`agenticale/coordinator` on OpenCode). Missing/unreadable configured profiles block only that role (report with binding's refresh procedure; never silently substitute).

Route rounds per [Routing policy](../work/references/rounds.md#routing-policy) to `../work/references/tasks/<role>.md`. Compose concise, focused task packets directly from [Task packet](../work/references/rounds.md#task-packet) (scope, acceptance, relevant paths/invariants, verification commands, Git/state policy, worker reset triggers, and `State policy: coordinator-only — return facts in your report; never edit BACKLOG.md, .agenticale/active.md, or .agenticale/steering.md` — no round counters or multi-kilobyte recaps). On OpenCode/Qwen Code, the role contract is baked into the agent profile; on per-spawn hosts, include or tell the child to read the matching `../work/references/tasks/<role>.md`.

Strictly **one active child at a time**: on hosts where subagent dispatch returns asynchronously while running, wait for its completion result before dispatching another child (never launch concurrent or duplicate children). Keep pre-dispatch narration to 1–2 concise sentences and avoid extra post-dispatch narration turns.

For the active unit of work:
1. Check `.agenticale/steering.md` (stop with `STOP_REASON: paused` if `mode: pause`). Launch one foreground child; verify result with `git status` / `git log -1`. On quota exhaustion or interruption, load [recovery.md](references/recovery.md); on missing/malformed report, send one correction round.
2. If the worker hit a reset trigger ([escalation.md](references/escalation.md)), record `TRIED` in memory (or in `.agenticale/active.md` if stopping) and start a fresh child.
3. In strict mode, converge each changed slice via [Review and fix gate](../work/references/rounds.md#review-and-fix-gate) within the task's **3-cycle remediation cap**.
4. **Close and handoff (`--task` vs. `--milestone`):**
   - **Task completed:** complete the task persistence gate in [persistence.md](references/persistence.md) (commit + push product changes, collapse task to `[x]` in `BACKLOG.md`).
     - Under `--task`: if this was the milestone's last open task (and strict mode with product changes requires milestone acceptance), write `.agenticale/active.md` with `STOP_REASON: milestone-acceptance` and `NEXT: Run M<k> acceptance review`, commit/push state, and exit. Otherwise if more tasks remain, write `.agenticale/active.md` with `STOP_REASON: task-handoff` and `NEXT: <next task ID>`, commit/push state, and exit. If no acceptance or remaining tasks exist (e.g., investigation-only final task), run consolidated final close deleting `.agenticale/active.md`.
     - Under `--milestone` or full run: continue to the next ready task in the current milestone, or proceed to milestone acceptance when all tasks in the milestone are closed.
   - **Milestone acceptance completed:** pass the milestone acceptance review via [escalation.md](references/escalation.md) (within the **2-cycle remediation cap**), persist any fix commits, and mark the milestone acceptance checkbox `[x]` + collapse prior milestone receipts in `BACKLOG.md`.
     - If later milestones remain in `BACKLOG.md`: under `--task` or `--milestone`, **unconditionally** write `.agenticale/active.md` with `STOP_REASON: milestone-handoff` and `NEXT: <next milestone first task>`, commit/push state, and exit cleanly; in a full run without flags, continue to the next milestone.
     - If all milestones and tasks are complete: run consolidated final close in [persistence.md](references/persistence.md), deleting `.agenticale/active.md` after push confirmation.

## Asking the user (anti-ask gate)

Run unattended. Stop and ask the user **only** when one of these occurs:
1. An irreversible or `AGENTS.md`-reserved action (force-push, deleting branches, opening PRs, publishing releases).
2. An ambiguous user preference over goal, scope, acceptance, or destructive replacement ("start over").
3. A blocked persistence destination or ambiguous commit attribution.
4. Genuine non-convergence after hitting the remediation cap / stall trigger and optional read-only `consult` ([escalation.md](references/escalation.md)).

**Headless / non-interactive rule:** never override the anti-ask gate to "continue solo" if an interactive question tool errors or is unavailable. Whenever a stop-and-ask condition fires in a non-interactive session (or when `--task` / `--milestone` runs unattended), immediately persist any attributable WIP per policy, write `STOP_REASON: needs-user` with the concise question and concrete options in `.agenticale/active.md`, persist state per [persistence.md](references/persistence.md), print the final report, and exit.

Never ask to authorize routine continuation, the next slice, or another remediation cycle within the cap while progress holds.

## Final report (<= 15 lines) and persistence

**Persist before printing.** Apply WIP checkpoints (only for incomplete stops with uncommitted product work under commit / commit-and-push), update `BACKLOG.md`, and write `.agenticale/active.md` with `STOP_REASON: <reason>` on every handoff or incomplete stop (or delete `.agenticale/active.md` on final run close) per [persistence.md](references/persistence.md) before printing the report. Report: compact summary of outcomes/verdicts, achieved work with commit/test evidence, current state and next step (with warning if uncommitted/unpushed), open blockers or documented nits, and a copyable continuation prompt on any incomplete stop.

## Model configuration (this installation)

At activation the workflow may read one optional preference file: first
`<project-root>/.agenticale/preferences.md`, then
`~/.agenticale/preferences.md`. A missing file is normal (no
customization); the workflow never creates or modifies preference files.
When this default lookup finds no file, the workflow adds one non-blocking note
that every role inherits the session model, pointing at the
user-invoked `configure` skill and its
[bundled starter](../configure/references/preferences.example.md); it
reads nothing extra, and a missing named `--profile` file remains an error.

Format: a Markdown list of direct role assignments, one per line:

- `- <role>: <provider/model[#variant]>` — one combined value. The optional
  `#variant` suffix carries the reasoning variant
  (`low`, `medium`, `high`, `xhigh`, `max`); where the host exposes separate
  model and effort fields, the variant is passed as the effort selection.
- The earlier forms stay accepted: `- <role>: <model>` (no effort) and
  `- <role>: <model>, <effort>`. The comma form means the same assignment
  as the combined `#variant` form, so existing preference files keep
  working unchanged; use one form or the other on a line.
- `<role>` is one of the seven child worker keys: explore, implement,
  implement-hard, review, review-deep, consult, consult-hard. There is no coordinator key: the host owns the session
  model, and this file never changes it — select the session model in the
  host itself.
- Roles not listed use the host default (the session model).
- `consult-hard` is an optional route. When it is not listed, the shared
  routing policy dispatches `consult` with its existing assignment — a defined fallback, not an
  error. When one IS listed but the host cannot honor the requested
  selection, the workflow surfaces the limitation; it never silently
  substitutes a weaker route.
- Nothing else is interpreted: no tiers, no fallbacks beyond the optional
  routes above, no runtime sections, no profile sections, no merging of
  files.

A leading `--profile NAME` option (or an unambiguous natural-language
equivalent) selects the file `preferences.NAME.md` instead, again project
first, then personal. `NAME` is 1-40 characters: a lowercase letter, then
lowercase letters, digits, or hyphens, with no trailing hyphen; `default`
and `inherit` are reserved.
A missing selected file is a concise, actionable error listing the files
that exist at the checked locations — never a silent fallback. The
selected file is read once at activation and stays fixed; the selection
stays in session state for the activation.

Application: where the active runtime binding exposes per-spawn model/effort
fields, the role's assignment is passed at dispatch; where the host cannot
select a model per child, the assignment has no effect (say so when the
user asks for it). A profile never changes the session model, runtime,
credentials, or endpoints. The effective selection is established only from
native host evidence (runtime metadata or local traces), never from a
child's self-reported model name; keep an unknown effective setting unknown.

The same file may also carry the top-level `## Work` section documented in
the skill body (worker-round allowance); it is the only other supported
section.

Example `preferences.md` shape (both value forms are accepted). The
`<...>` tokens are placeholders, not usable assignments: replace every one
with a real model name from your host's live listing (or one you know your
account exposes) and a real variant before use. The user-invoked
`configure` skill can discover the names with you and propose the exact
content before anything is written.

    - review: <provider/model#variant>
    - review-deep: <provider/model>, <effort>
    - consult-hard: <provider/model#variant>

    ## Work
    - worker rounds: 24
