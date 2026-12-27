# Autonomous projects on OpenCode

Select **agenticale/autonomous** in OpenCode to manage a project across
multiple tasks. The default [installation](../../setup.md) includes this
primary agent. By default, you talk to local Glimmer, which delegates
planning, task coordination and milestone assessment to Astra.
To choose your own models, include both `autonomous` and `coordinator` in
your [model map](../../guides/model-routing.md#opencode-models-are-set-at-install-time).

## At a glance

- **Outcome.** A multi-task project advanced one accepted task at a time:
  a planned backlog, evidence-checked task commits, and a milestone
  assessment against the original goal. Commits stay local unless you
  explicitly choose [remote delivery](#choose-how-to-deliver).
- **When to use it.** A project that spans many tasks over time on
  **OpenCode only**. Autonomous is a primary agent, not a skill or slash
  command: select **`agenticale/autonomous`** as the OpenCode primary agent
  (the default installation includes it). It is not available on other
  clients.
- **Realistic input.** In a clean checkout on a named branch with an
  initial commit: “Plan CSV export with tests. Show me the backlog before
  implementing.”
- **Expected output.** An ordered backlog with acceptance criteria in the
  worktree's private plan, followed by review-checked changes and an
  assessment. Progress is summarized in the primary conversation; detailed
  sessions are the native child sessions.
- **Next step.** Inspect the backlog, then say “Resume. You may commit each
  accepted task locally.” For remote delivery, say where to push and whether
  to open a pull request.

```mermaid
flowchart TD
    Goal[Goal] --> Plan[Plan milestone]
    Plan -->|Plan only| Pause[Pause / inspect]
    Plan -->|Start authorized| Task[Next unfinished task]
    Pause -->|Resume authorized| Recover[Reconcile pending work and delivery]
    Recover --> Remaining{Unfinished tasks?}
    Remaining -->|Yes| Task
    Remaining -->|No| Assess[Assess milestone]
    Task --> Accept[Accept<br/>with evidence]
    Accept -->|Accepted change| Commit[Commit locally]
    Accept -->|No changes| Record[Record outcome]
    Commit -->|Local only| More{More tasks?}
    Commit -->|Push authorized| Push[Confirm task push]
    Push --> More
    Record --> More
    More -->|Yes| Task
    More -->|Paused| Pause
    More -->|No| Assess
    Assess -->|Gaps| Plan
    Assess -->|Goal met, PR chosen, reviewed diff| PR[Open one PR]
    Assess -->|Goal met, no PR needed| Done[Done<br/>with evidence]
    PR --> Done
```

Autonomous plans one milestone with a fresh coordinator, then uses Work
to check each task before committing it. If you opted in to pushes, it
confirms each push before moving on. A task with no changes records its
outcome without a commit or push. Once every task in the milestone is done,
a fresh coordinator assesses it against the original goal. If gaps remain,
Autonomous plans just the remaining work. In PR mode, it opens the PR only
after a passing whole-goal assessment of a non-empty PR diff.

**Boundaries.** Execution uses the current clean checkout, including an
already-open dedicated worktree, on a named branch with an initial commit.
Keep other writers out. Autonomous never creates a worktree for you.
Delegation is two levels deep —
Autonomous → `agenticale/coordinator` children → their specialists — so
`experimental.subagent_depth` must be at least 2. Only the parent edits the
plan, commits, pushes or opens a PR. Repository rules and OpenCode permissions
still apply. Autonomous never force-pushes, merges, changes remotes or changes
permissions.

## Start a project

Use the same checkout throughout the project. Try these requests in order:

- “Plan CSV export with tests. Show me the backlog before implementing.”
- “Resume. You may commit each accepted task locally.”
- “What’s running and what passed review?”
- “Pause after this task.”
- “Resume and preserve the existing column order.”

To go straight through planning and execution, ask to start the project
and authorize local commits. Asking only for a plan or status never writes
to Git or publishes anything, even if you have already selected remote
delivery.

## Choose how to deliver

Say what you want in plain English. There are no delivery flags or settings.

| Delivery | Example request |
| --- | --- |
| **Local only (default once authorized)** — commit each accepted change locally. | “Start CSV export with tests. You may commit each accepted task locally.” |
| **Push the current branch** — push each accepted change directly to that branch, without opening a PR. Explicitly name `main`, `trunk`, or another default branch if that's where you intend to push. | “Start CSV export with tests. Commit each accepted task and push it directly to `origin/main`, my current branch. Don't open a PR.” |
| **New feature branch and one PR** — create the branch in the current checkout and push each accepted change to it. Open one PR only when the entire goal passes assessment. | “Start CSV export with tests. Create `feat/csv-export` in this checkout, commit and push each accepted task to that branch on `origin`, then open one PR into `origin/main` when the whole goal passes assessment.” |

Autonomous checks the destination, tool access and outgoing commits before
starting remote delivery. It stops if authorization or the target is unclear,
an unrelated commit would be published, or the remote has changed unexpectedly.
It does not pick a different branch or push previous local commits on its own
when you change the delivery choice. A plain “Resume” keeps the project's
recorded choice and target; say explicitly if you want to change either.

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
   and request changes. If you asked to **start**, it proceeds once the checkout
   is ready, you’ve authorized task commits and any requested remote delivery
   has a verified destination.
3. **Autonomous opens a fresh coordinator session for each task.** That
   coordinator loads the [Work skill](../work/index.md) and delegates to
   specialists. Autonomous checks the results, commits accepted changes
   locally, pushes if authorized, and updates the checklist.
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
this session. “Pause after this task” lets the current task finish, including
its authorized delivery. If the session ends, reopen the same worktree and ask
Autonomous to resume. It checks for active children and unfinished edits,
then continues at the pending delivery, first unfinished task, or assessment
if all tasks are done. It checks the remote result of an interrupted push or
PR creation rather than blindly repeating it. If the outcome remains
uncertain, it stops and reports what to reconcile.

The agent keeps a Markdown checklist with the goal, current task, review
evidence, commit history and delivery state outside the tracked files. Find
it from the worktree root with `git rev-parse --git-path agenticale-autonomous.md`.
Keep the worktree until you finish the project.
