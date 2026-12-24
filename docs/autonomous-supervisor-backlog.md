# OpenCode project supervisor

Deliver a long development goal in fresh, bounded OpenCode sessions. Minimise total cost per accepted task while preserving independent review and human control. Keep the supervisor operational while a hosted provider is unavailable.

## Decisions

- Ship a Node application in this checkout. Remove the autonomous skill, slash command and portable distribution. Keep work, review, configuration and helper skills portable.
- Use one execution path. Every project starts with planning. Each task and each milestone assessment gets a fresh session. No compatibility mode, Markdown checkpoint reader or state migration.
- The supervisor owns task selection, validation, progress, scheduling, local Git commits, steering, retry limits and recovery. Models report evidence. Only the supervisor updates project state.
- Keep model selection in OpenCode. Use a capable planner and coordinator, try local Glimmer 1.5 for bounded worker roles and OpenAI for escalation and review. Never silently change models on quota exhaustion.
- Defer a local secretary until measurements identify a useful decision beyond deterministic scheduling. It would summarise and recommend, without approval or mutation rights.

## Acceptance backlog

- [x] Remove the portable autonomous entry points. Verify every remaining distribution and installer inventory.
- [x] Launch fresh OpenCode sessions and validate structured final results against the current unit. Reject malformed, stale, incomplete or failed reports.
- [x] Persist an atomic project ledger, choose ready tasks deterministically and reject missing dependencies and cycles.
- [x] Reuse work for a single reviewed task. Require checks and review evidence. Keep Git and project writes under one owner.
- [x] Reassess the original goal against milestone results. Require evidence to finish and bound repeated planning.
- [x] Exercise pause, steering, lock contention, interruption, quota cooldown, failed persistence and resume. Never discard partial edits.
- [x] Record per-session model requests, duration, reported cost and token usage. Distinguish missing billing data from zero.

## Post-merge evaluation

- [ ] Verify live model routing and event formats in a disposable project. Compare identical pinned tasks with a previous checkout. Measure accepted results, worker-inclusive usage, elapsed time, rework and interventions. Avoid double counting child costs.
- [ ] Evaluate local specialists and only pilot a read-only secretary if its measurable value justifies the extra inference.
