# Autonomous projects on OpenCode

Autonomous is a Node.js application in the AgenticAle checkout. It runs a long
goal through fresh OpenCode sessions. It has no slash command and ships outside
the plugin and skill installers.

## Start a project

Use Node.js 24 or newer, Git and OpenCode with `run --standalone --format json`
support. [Set up the OpenCode skills and profiles](../../setup.md) from the
same checkout. Configure models you can access in OpenCode. The runner uses
`agenticale/coordinator` by default. With an installation that omits that
profile, use `--no-agent`.

Choose a clean, dedicated Git worktree on a named branch with an initial
commit. Keep other writers out of this worktree. The runner **commits changes
locally** after each accepted task. It never pushes. Use a trusted repository
where this policy is permitted. OpenCode runs with `--auto` by default, which
approves permissions unless explicitly denied. Use `--no-auto` to disable it.
Instructions limiting models to particular actions are not a sandbox.

Run the app **from the root of the project you want it to work on**.
Set `AGENTICALE` to the absolute path of your AgenticAle checkout. You can
put the export in your shell profile so it works across projects.

```sh
export AGENTICALE="$HOME/dev/alefranz/AgenticAle"
cd /path/to/your/project
node "$AGENTICALE/autonomous/run.mjs" -- "Add CSV export with tests"
```

The current directory selects the project. To preview the command without
starting OpenCode or writing a plan, add `--dry-run` before `--`.

### Inspect a plan before execution

For a new project, limit the first invocation to one session. Inspect the
planned tasks, then resume in the same directory without repeating the goal.

```sh
node "$AGENTICALE/autonomous/run.mjs" --max-sessions 1 -- "Add CSV export with tests"
cat "$(git rev-parse --absolute-git-dir)/agenticale/state.json"
node "$AGENTICALE/autonomous/run.mjs"
```

Omit the one-session limit to proceed directly through execution. Use
`--model provider/model` for the coordinator and `--planner-model provider/model`
to override it during planning and assessment. The ledger retains explicit model IDs on resume.
Pass new IDs to change them. Worker roles use the [installed profiles](../../guides/model-routing.md).

## What runs

1. A planner proposes up to eight tasks with acceptance criteria and
   dependencies. The supervisor rejects cycles and missing dependencies.
2. The first ready task gets a new coordinator running [Work](../work/index.md)
   unattended. The supervisor checks the task ID, reported evidence and exact
   changed paths before staging and committing. Review and check results are
   model reports. The supervisor does not rerun project tests itself.
3. A fresh assessment compares the original goal with the results. It can
   close the goal, report a blocker or propose the next milestone. Repeating
   the same set of task titles stops the run.

## Inspect, pause and recover

In the target repository, find the worktree-specific state directory.

```sh
state="$(git rev-parse --absolute-git-dir)/agenticale"
cat "$state/state.json"
```

The supervisor owns `state.json`. It holds the goal, backlog, receipts,
session IDs, requested models, durations, reported tokens and costs. Missing
usage can be unknown. Session totals may exclude child usage. Keep this file
private. Starting a new goal archives a completed ledger locally.

Write instructions to `steering.md` in that directory. Include a line
`mode: pause` to stop before the next session. Remove the line and resume to
continue. Steering persists until edited or removed. An active project rejects
a second goal.

Use `--max-sessions` (default 30 per invocation) and `--max-session-minutes`
to bound work. Local 24-hour times for `--start`, `--no-new-after` and
`--hard-stop` allow overnight schedules. Explicit quota errors use a cooldown
(default 30 minutes) with up to eight retries, configurable with
`--quota-cooldown-minutes` and `--max-quota-retries`. The runner never changes
models automatically.

On an interruption or blocker, check that the previous process has stopped,
inspect the ledger, `git status` and the diff, then resolve the blocker.
Preserve any partial edits separately before returning the worktree to its
recorded clean revision. Resume with `--retry` to acknowledge the interruption.
For a pending commit, ordinary resume checks the recorded tree and parent
before retrying or recognising an already completed commit. Unexpected branch,
revision or index changes stop recovery for inspection.
