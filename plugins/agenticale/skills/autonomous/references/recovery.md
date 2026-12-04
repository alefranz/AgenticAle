# Recovery: resume, interruptions, and provider quota

Read this reference only on a fresh resume/crash reconcile, an interrupted child, or provider quota exhaustion.

## Reconcile on resume or crash

Before dispatching on resume:
1. Read `BACKLOG.md`, `.agenticale/active.md` (if present), `.agenticale/steering.md` (if present), and inspect `git status` / `git log -n 5`.
2. Reconcile against real working tree and git history:
   - If `.agenticale/active.md` records `STOP_REASON: persistence-blocked` or unpushed local commits exist, inspect local git history and remote read-only (`git fetch` / `ls-remote`), push existing unpushed commits as-is without duplicating them, and complete any missing `BACKLOG.md` receipt writes before starting new work.
   - If `.agenticale/active.md` records `STOP_REASON: task-handoff`, `milestone-acceptance`, or `milestone-handoff`, confirm `BACKLOG.md` reflects that boundary and proceed directly to the recorded `NEXT` unit (next task or milestone acceptance).
   - If `.agenticale/active.md` is missing or stale after a crash, derive state strictly from `BACKLOG.md` and git history/working tree (check whether uncommitted WIP or an unrecorded commit already completed the active task).
   - If `.agenticale/active.md` records `STOP_REASON: needs-user` or `blocked` with no new user steering/resolution, do not silently retry the blocked decision — report the open question/blocker and stop unless new user input resolved it.
3. Clear any prior `STOP_REASON:` (delete `.agenticale/active.md` when resuming clean into the next unit, or keep only WIP `BASE:`/`TRIED` context in memory for the resumed WIP task).

## Interrupted-round recovery

If the host ends a child without a valid report (turn/step limit or crash):
- Never treat partial output as complete. Reconcile against `git status` / `git diff` and start a fresh child of the **same role** from the inspected working tree state and remaining work.
- If the same task is interrupted twice consecutively without material progress or decision, persist WIP per [persistence.md](persistence.md), write `STOP_REASON: blocked` in `.agenticale/active.md`, and stop cleanly.

## Provider quota recovery

Check host/dispatch output for explicit provider quota or rate-limit evidence (e.g., `The usage limit has been reached`, `Allocated quota exceeded`) **before** report repair or interruption handling. Never infer quota exhaustion from empty output, generic crashes, timeouts, or auth/billing errors.

When quota exhaustion is confirmed:
1. Confirm the child is terminal (never overlap a replacement child with a live one).
2. Persist any attributable WIP per [persistence.md](persistence.md) if safe, and write `.agenticale/active.md` with `STOP_REASON: quota-wait`, `TASK:`, `BASE:` (if WIP exists), affected role/slice, exact evidence, `RETRY_AFTER: <ISO-8601 UTC timestamp>` (reliable host reset time if later, else **30-minute cooldown**), consecutive no-work retry count (starting at `0`), and `NEXT:`.
3. Check a reliable clock against `RETRY_AFTER` and never dispatch early. If the host exposes a supported timer-backed foreground wait, wait for the remaining duration (re-checking the clock; honoring explicit user stop/cancel requests; never busy-polling). Otherwise preserve `RETRY_AFTER` and stop cleanly (**quota-wait stop** — outer runners like `opencode-loop.mjs` handle the sleep-and-retry).
4. Allow up to **8 consecutive no-work cooldown retries** across sessions (resetting to `0` only on resumed material progress); at 8, stop with `STOP_REASON: blocked` and a resumable snapshot.
