# Persistence policies, gates, and checkpoints

## Git persistence policy

Record one policy in `BACKLOG.md` at setup and pass it verbatim to every child (only the coordinator commits or pushes; children leave verified changes in the working tree):

- **Commit and push (default):** commit and push each completed task, stop-boundary WIP checkpoints, and state-only reconciliation/handoff checkpoints.
- **Commit:** user or `AGENTS.md` restricts to local commits only; commit at the same boundaries without pushing.
- **Working tree:** user or `AGENTS.md` forbids commits; leave changes in the tree and record `git status`/`git diff` evidence.

Keep the recorded policy across resumes unless the user explicitly changes it (an upgrade re-evaluates completed tasks whose work is still unpersisted under the new policy without re-reviewing). Never silently strengthen a policy, create branches, change remotes, force-push, merge, open PRs, or publish releases. Commit changed repositories in dependency order and update outer-repo submodule pins.

## Bounded state-only persistence sequence

Every state-only boundary (task handoff, milestone acceptance handoff, reconciliation checkpoint, stop close, final close, and cleanup) follows this finite sequence:

1. Update `BACKLOG.md` (and write or delete `.agenticale/active.md` as required by the boundary) and confirm on disk.
2. Under commit / commit-and-push, make one state-only commit (`BACKLOG.md`, `.agenticale/` — never product changes or unrelated edits).
3. Under commit-and-push, push to the verified upstream destination and confirm success.
4. Never write a commit's own hash back into the files it commits (later records read it from git history).

## Task, milestone, and final close gates

A clean review never completes a task until its persistence gate closes:

1. **All gates closed:** the task passed its required slice check/review, and at a milestone / run-close boundary the milestone acceptance review (plus any follow-up fixes and scoped confirmation) passed.
2. **Verify push destination (before pushing):** stop (`STOP_REASON: persistence-blocked`) if the branch is `main`/`master` or protected, has no configured upstream, has ambiguous remotes, or contains unrelated outgoing commits.
3. **Coherent task commits:** stage only the task's accepted product changes (preserving unrelated staged/unstaged work, concurrent human edits, and secrets; stop with `STOP_REASON: needs-user` if overlapping edits cannot be attributed safely). Reuse any recorded WIP checkpoint commits rather than duplicating them, committing only remaining deltas. Investigation-only tasks create no artificial product commits.
4. **Push & collapse receipt:** push under commit-and-push, then collapse the completed task's `BACKLOG.md` entry to a 1-line `[x]` confirmed result receipt (commit hashes + push destination + any accepted known limitations).
5. **Session handoff close (`--task` or `--milestone`):**
   - **After a task under `--task`:**
     - If later tasks remain in the current milestone: write `.agenticale/active.md` with `STOP_REASON: task-handoff` and `NEXT: <next task ID>`, persist via the bounded state-only sequence, and stop cleanly.
     - If that task was the milestone's last open task (and strict mode with product changes requires milestone acceptance): write `.agenticale/active.md` with `STOP_REASON: milestone-acceptance` and `NEXT: Run M<k> acceptance review`, persist via the bounded state-only sequence, and stop cleanly.
   - **After milestone acceptance (under `--task` or `--milestone`) while later milestones remain in `BACKLOG.md`:** mark the milestone acceptance checkbox `[x]` and collapse the completed milestone's `[x]` receipts in `BACKLOG.md` to a 1-line milestone summary, unconditionally write `.agenticale/active.md` with `STOP_REASON: milestone-handoff` and `NEXT: <next milestone first task>`, persist via the bounded state-only sequence, and stop cleanly.
6. **Consolidated final close (all milestones/tasks complete):** once final acceptance (and any follow-up fix commits) is confirmed and pushed, collapse the last task/milestone in `BACKLOG.md`, delete `.agenticale/active.md` (its absence signals completion to outer loops), and persist in one bounded state-only commit (+ push under commit-and-push). Never delete `.agenticale/active.md` while any task or persistence is unconfirmed.

## Stop-boundary WIP and reconciliation checkpoints

- **WIP checkpoints (on incomplete stop):** under commit / commit-and-push, commit attributable unfinished product changes per repo (`WIP: <task-id> — <summary>`), push under commit-and-push, and write `.agenticale/active.md` with `STOP_REASON:` (`paused`, `needs-user`, `blocked`, `quota-wait`), `TASK:`, `BASE:` (**pre-WIP review base** — commit before the task's first WIP commit), concise `OPEN` / question+options, and `NEXT:`. A WIP checkpoint never counts as task completion.
- **Reconciliation checkpoints:** immediately commit/push state-only changes whenever invocation steering or replanning alters backlog tasks, acceptance, order, or deferred/blocked notes.

## Blocked, failed, or uncertain persistence

If any commit/push fails, is rejected (e.g., non-fast-forward), or is uncertain, **stop terminally local-only** before any further commit, push, or task selection: write exact hashes, destination, error, and `STOP_REASON: persistence-blocked` into `.agenticale/active.md` (and update `BACKLOG.md` if needed) without rewriting history or force-pushing. On resume, inspect local git history and remote read-only (`git fetch` / `ls-remote`), push existing unpushed commits as-is without duplicating them, and complete any missing record writes before starting new work.
