# Autonomous projects on OpenCode

Select **agenticale/autonomous** in OpenCode to manage a project across
multiple tasks. The default [installation](../../setup.md) includes this
primary agent. By default, you talk to local Glimmer, which delegates
planning, task coordination and milestone assessment to Astra.
To choose your own models, include both `autonomous` and `coordinator` in
your [model map](../../guides/model-routing.md#opencode-models-are-set-at-install-time).

## At a glance

- **Outcome.** A multi-task project advanced one accepted task at a time:
  a planned backlog, evidence-checked task commits made locally, and a
  milestone assessment against the original goal.
- **When to use it.** A project that spans many tasks over time on
  **OpenCode only**. Autonomous is a primary agent, not a skill or slash
  command: select **`agenticale/autonomous`** as the OpenCode primary agent
  (the default installation includes it). It is not available on other
  clients.
- **Realistic input.** In a clean, dedicated worktree on a named branch
  with an initial commit: “Plan CSV export with tests. Show me the backlog
  before implementing.” To execute, authorize local commits explicitly —
  for example, “Resume. You may commit each accepted task locally.”
- **Expected output.** An ordered backlog with acceptance criteria in the
  worktree's private plan, then one locally committed, review-checked task
  at a time, and a milestone assessment (with a fresh round of planning for
  any gaps). Progress is summarized in the primary conversation; detailed
  sessions are the native child sessions.
- **Next step.** Inspect the backlog before execution, then say “start” or
  “resume” with local-commit authorization. “Pause after this task” stops
  dispatching; “Resume” first checks whether unfinished tasks remain —
  dispatching the first unfinished item in the same worktree if one
  remains, or going straight to milestone assessment if none do.

```mermaid
flowchart TD
    Goal[Goal] --> Plan[Plan milestone]
    Plan -->|Plan only| Pause[Pause / inspect]
    Plan -->|Start authorized| Task[Next unfinished task]
    Pause -->|Resume authorized| Remaining{Unfinished tasks?}
    Remaining -->|Yes| Task[Next unfinished task]
    Remaining -->|No| Assess[Assess milestone]
    Task --> Accept[Accept<br/>with evidence]
    Accept -->|Accepted change| Commit[Commit locally]
    Accept -->|Investigation| Record[Record outcome]
    Commit --> More{More tasks?}
    Record --> More
    More -->|Yes| Task
    More -->|Paused| Pause
    More -->|No| Assess
    Assess -->|Gaps| Plan
    Assess -->|Goal met| Done[Done<br/>with evidence]
```

In prose: plan one milestone with a fresh coordinator, then work through
its tasks one at a time through Work, looping back for the next unfinished
task until the milestone is complete. Pause to inspect a plan, or after a
task, and resume only after checking whether unfinished tasks remain:
if one remains, start from the first unfinished item once local-commit
authorization is given; if none remain — for example, paused after the
final task — go straight to milestone assessment without dispatching
another task. Commit accepted changes locally; investigations record
their outcome instead of being committed. Only after every task in the
milestone is done does a fresh coordinator assess the milestone against
the original goal — replanning only the remaining work if gaps remain.

**Boundaries.** Keep other writers out of the dedicated worktree; execution
requires a clean tree, a named branch, an initial commit, and authorization
for local commits per accepted task. Delegation is two levels deep —
Autonomous → `agenticale/coordinator` children → their specialists — so
`experimental.subagent_depth` must be at least 2. Autonomous **never pushes,
opens a pull request, or changes permissions**; only the parent commits
accepted tasks, and no child may commit or edit the plan. There is no
background supervisor: keep OpenCode running, and resume by reopening the
same worktree.

## Start a project

Use a clean, dedicated Git worktree on a named branch with an initial
commit. Keep other writers out of it. Try these requests in order.

- “Plan CSV export with tests. Show me the backlog before implementing.”
- “Resume. You may commit each accepted task locally.”
- “What’s running and what passed review?”
- “Pause after this task.”
- “Resume and preserve the existing column order.”

To go straight through planning and execution, ask to start the project
and authorize local commits. Autonomous never pushes. OpenCode permissions
still apply, so you may need to approve tool calls.

## How a goal becomes a backlog

Give Autonomous your goal. It automatically opens a fresh
`agenticale/coordinator` session (Astra by default) for read-only planning.
You can skip writing a backlog or calling Astra yourself.

1. **The coordinator proposes the first milestone.** It can inspect the
   repository directly. A separate explorer session is optional. The
   coordinator returns an ordered list of tasks, their dependencies and
   verifiable acceptance criteria.
2. **Autonomous saves the backlog** in the worktree’s private checklist.
   If you asked to **plan**, it stops here so you can inspect the tasks
   and request changes. If you asked to **start**, it proceeds once the
   worktree is ready and you’ve authorized local commits.
3. **Autonomous opens a fresh coordinator session for each task.** That
   coordinator loads the [Work skill](../work/index.md) and delegates to
   specialists. Autonomous checks the results, commits accepted changes
   locally and updates the checklist.
4. **A fresh coordinator assesses the milestone** against your original
   goal. If gaps remain, Autonomous delegates another round of planning
   for the remaining work.

## Follow the work

Open the native child sessions to inspect planning, individual tasks and
milestone assessment. The primary conversation summarizes results, checks
and blockers.

This requires two levels of subagents. The installer displays a prominent
warning to configure at least two levels. If your limit is lower, merge this setting into your
OpenCode config and check that the coordinator may dispatch specialists. The
installer leaves your settings unchanged.

```json
{
  "experimental": { "subagent_depth": 2 }
}
```

## Resume after interruption

Keep OpenCode running while work proceeds. There is no background supervisor
or scheduled restart. Autonomous can retry an explicit provider quota failure
once per phase only when the failed child is terminal and the worktree and
HEAD are unchanged from before dispatch. It honors an explicit reset time and
allows one brief in-session backoff for a transient rate limit without a reset
time. If quota runs out without a known reset time, Autonomous pauses. It
stops when partial work needs reconciliation or the reset cannot be reached in
this session. A pause request may take effect after the active child finishes.
If the session ends, reopen the same worktree and ask Autonomous to resume.
Check any unfinished edits and active children with the agent before retrying.

The agent keeps a Markdown checklist with the goal, current task, review
evidence and commit history outside the tracked files. Find it from the
worktree root with `git rev-parse --git-path agenticale-autonomous.md`.
Keep the worktree until you finish the project.
