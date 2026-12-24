# Autonomous project supervisor

Reduce total cost per accepted task while preserving review quality and project direction across long runs. Keep the supervisor available during hosted quota outages. Work requiring an unavailable model waits or stops at the configured limit.

The Node runner owns process lifetime, locks, schedules, pause, cooldown and retry decisions. A fresh capable coordinator owns each task, including instructions to specialists and evaluation of evidence. A separate capable planner owns strategic decisions. A local secretary can summarise evidence and request reassessment. It cannot approve work, change scope, bypass a blocker or substitute models.

## Design constraint

Aim for one execution path. The initial opt-in is an experiment. Benchmark
against a pinned checkout of the previous version so the runner can drop the
superseded path. If separate planning wins, start every new project with a
planning session. Let model configuration choose who plans without changing
the workflow. Resume current checkpoints after interruptions. Leave legacy
state formats and migration tooling out of scope.

## Implementation order

- [x] **Separate initial planning.** Opt in with a planner model. A new goal produces a durable backlog and first task checkpoint before execution. A fresh coordinator resumes from disk. Test incomplete plans, session limits, model routing and existing state.
- [ ] **Measure the baseline.** Run identical pinned tasks in separate disposable worktrees with the same worker models and review criteria. Compare current routing with a capable coordinator and separate planner. Record total provider cost including failed attempts and workers, local compute time, tokens by role, elapsed time, review cycles, interventions and accepted outcomes. Report unavailable costs as unknown. Check for duplicate billing across parent and child reports.
- [ ] **Unify task execution.** Share the reviewed task contract with work. Keep autonomous Git policy and checkpoints under a single writer. Return task ID, base and resulting revision, checks, review evidence, unresolved issues and next action. Reject stale or malformed receipts. Exercise crashes before and after persistence without duplicating work.
- [ ] **Reassess direction.** At milestone boundaries, material discoveries and backlog exhaustion, compare the original goal and steering against verified results. Close on evidence, add only necessary in-scope tasks, or request a decision. Test a satisfied goal, a missing requirement, contradictory steering and repeated identical plans. Bound no-progress retries.
- [ ] **Pilot a local secretary.** Supply bounded reports in a read-only session. Validate recommendations in code. Simulate unavailable inference, malformed output, stale summaries, provider cooldown and restart. No concurrent writers or repeated paid dispatch during cooldown.
- [ ] **Select the final workflow.** Measure reassessment and the secretary independently. Keep each only if quality holds and cost per accepted task improves. Remove losing paths and experiment switches. Verify the chosen workflow and update the supported host documentation.
