# Autonomous projects on OpenCode

Select **agenticale/autonomous** in OpenCode to manage a long goal in plain
language. The default [OpenCode installation](../../setup.md) includes the
agent and supervisor. There is no slash command. Use Node.js 24 or newer,
Git and OpenCode with `run --standalone --format json` support. Custom model
maps must include `coordinator` to install the agent.

## Start in OpenCode

Choose a clean, dedicated Git worktree on a named branch with an initial
commit. Keep other writers out of this worktree. The runner **commits changes
locally** after each accepted task. It never pushes. Use a trusted repository
where this policy is permitted. OpenCode runs with `--auto` by default, which
approves permissions unless explicitly denied. Use `--no-auto` to disable it.
Instructions limiting models to particular actions are not a sandbox.

Launch OpenCode at the worktree root and switch to `agenticale/autonomous`.
Try these requests in order.

- “Plan CSV export with tests. Show me the backlog before implementing.”
- “How far along are we?”
- “Resume. For the next session, preserve the existing column order.”
- “Pause after the current session.”

Planning runs one session. To go straight through execution, ask to start
the project and authorize unattended work and local commits. The supervisor
runs in the background. Ask for status again to see results. Wait for a pause
to take effect before resuming. A chat pause clears on chat resume. A separate
`mode: pause` in `steering.md` must be removed manually. Use that file for
instructions that should persist across sessions.

By default Glimmer handles chat. Ask for an Astra analysis before starting
to get a read-only opinion from `consult-hard`. The Astra coordinator plans
the backlog, coordinates tasks and assesses milestones. See
[model routing](../../guides/model-routing.md) for custom assignments.

## Run directly for scheduling and diagnostics

The checkout CLI uses the same project state. With no installed coordinator,
pass `--no-agent`. Run the app **from the root of the project you want it to work on**.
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
   unattended. The supervisor checks the task ID, exact changed paths and
   explicit passing outcomes with evidence for checks and review before
   staging and committing. An investigation with no changes can explain why
   review was unnecessary. The supervisor relies on model reports for these
   outcomes and does not rerun project tests itself.
3. A fresh assessment compares the original goal with the results. It can
   close the goal, report a blocker or propose the next milestone. Repeating
   the same set of task titles stops the run.

The console shows the current task, elapsed time on progress updates and a
summary after acceptance. While a worker or reviewer runs in the background,
the coordinator can end its turn with a short progress update and resume when
the result arrives. Only the final report uses JSON. A blocker stops the run
for intervention. Use `--quiet` to suppress progress and summaries.

## Inspect, pause and recover

In the target repository, find the worktree-specific state directory.

```sh
state="$(git rev-parse --absolute-git-dir)/agenticale"
cat "$state/state.json"
```

The supervisor owns `state.json`. It holds the goal, backlog, receipts,
session IDs, requested models, durations, reported tokens and costs. The
supervisor records the active OpenCode session ID on its first event. Missing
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

If OpenCode reports a connection reset, refused connection, network timeout
or temporary DNS failure, the runner retries the same unit in fresh sessions
after 10, 20 and 40 seconds. These retries require a clean worktree, count
toward the session limit and respect the schedule. The delay and retry count
survive a restart. Partial edits or exhausted retries require inspection and
`--retry`.

### Resume an interrupted task

Check that the previous process has stopped. Inspect the ledger, `git status`,
the diff and any untracked files. Resolve the blocker and set aside unrelated
changes. Leave the stopped task's partial edits in the worktree, unstaged.

```sh
node "$AGENTICALE/autonomous/run.mjs" --retry --dry-run
node "$AGENTICALE/autonomous/run.mjs" --retry
```

To give the next session context without changing the goal, add
`--message`. For example, after inspecting the worktree and completing a
blocked manual check, run this in place of the retry above.

```sh
node "$AGENTICALE/autonomous/run.mjs" --retry --message "I ran the GPU browser tests on the current changes. They passed."
```

You can also use `--message` on an ordinary resume. Only the first session
of this invocation receives it, even if an automatic retry follows. Repeat
the flag after a dry run or pause. Use `steering.md` for ongoing instructions.

The preview shows the next prompt, including `partialFiles` when there are
edits to carry forward. Running with `--retry` authorizes the fresh session
to continue the same task with **all** current tracked changes and untracked
files that Git sees. The coordinator must check and review the entire task
and report every path still changed from the recorded revision before the
supervisor commits. The authorization applies only to this attempt.

Quota exhaustion with partial edits stops for inspection. Use the same retry
command after the cooldown. Clean quota retries continue automatically.
Planning and assessment require a clean worktree. A changed branch, HEAD or
staged index stops task recovery. For a pending commit, ordinary resume checks
the recorded tree and parent before retrying or recognising an already
completed commit.

## Inspect session timing and usage

From the same worktree, run the read-only timeline against the current ledger
and the local OpenCode V2 database.

```sh
node "$AGENTICALE/autonomous/timeline.mjs"
```

Use `--db PATH` for a custom database. The default is
`$XDG_DATA_HOME/opencode/opencode.db` or `~/.local/share/opencode/opencode.db`.
Compare child completion and result delivery times to see how long the
coordinator waited. The report includes provider transport errors and token
counts for each root and its descendants, including cache reads and writes.
Keep the output private. It includes session IDs and model names.
