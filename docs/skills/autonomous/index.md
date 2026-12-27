# Autonomous projects on OpenCode

Select **agenticale/autonomous** in OpenCode to manage a project across
multiple tasks. The default [installation](../../setup.md) includes this
primary agent. Local Glimmer keeps the conversation and checklist open
while fresh Astra coordinators plan, supervise tasks and assess results.
To choose your own models, include both `autonomous` and `coordinator` in
your [model map](../../guides/model-routing.md#opencode-models-are-set-at-install-time).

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

## Follow the work

Open the native child sessions to inspect planning, individual tasks and
milestone assessment. Each task coordinator loads the work skill and
dispatches its own specialists. The primary conversation summarizes results,
checks and blockers. A fresh assessment checks the milestone against your
goal before the agent declares completion or plans more work.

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
