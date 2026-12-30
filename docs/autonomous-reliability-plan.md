# Autonomous reliability and recovery

This backlog covers user control, Git delivery and recovery across machines.
Keep the lightweight OpenCode dispatcher, fresh coordinators, Work specialists
and independent assessments. Leave the historical supervisor design out of
scope.

## Delivery order

Each numbered item can be delivered separately. Start
with the two P0 items. Introduce the outcome vocabulary before implementing
handoffs. Move private state before adding recovery from a new checkout.
Apply the Git safeguards immediately, then enforce them in code.

| Priority | Item | Depends on |
| --- | --- | --- |
| P0 | 1. Respond to disruptive side effects | None |
| P0 | 2. Separate commit and push | None |
| P1 | 3. Distinguish delivery from acceptance | None |
| P1 | 4. Move private state outside Git | 2, 3 |
| P1 | 5. Make progress portable | 3, 4 |
| P1 | 6. Recover on another machine | 5 |
| P1 | 7. Resume interrupted tasks safely | 4 |
| P2 | 8. Enforce delivery checks in code | 2, 4 |
| P2 | 9. Reuse evidence during independent assessment | 3 |

## 1. Respond to disruptive side effects

- [ ] Preserve the user's constraint in terms of the observed effect. A
  headless setting cannot establish that the cursor remains available.
- [ ] Suspend the affected activity immediately, including equivalent commands
  in later tasks and assessments. Relay the restriction to active descendants
  where supported. Distinguish a request to stop from confirmed termination.
  If the runtime cannot confirm cancellation, report that and avoid starting
  overlapping work. Only terminate processes verified to belong to the run.
- [ ] Continue unaffected work where safe. Require evidence of isolation or
  explicit user agreement before trying the disruptive activity again.
  Keep ordinary pause, pause after task and immediate intervention distinct.
- [ ] Report observations separately from suspected causes. Do not claim a
  specific browser defect or promise that a different host solves it without
  evidence.

**Example.** If a headless browser captures the cursor, suspend browser work
across the run. An assessor can still inspect existing screenshots.

## 2. Separate commit and push

- [ ] Record commit intent, verify the expected branch, HEAD, index and
  explicit reviewed paths, then stage and inspect the staged scope. Stop on
  any failure. Never chain unconditional Git writes.
- [ ] Verify the resulting commit, parent, paths and clean tree. Persist the
  commit outcome before recording a separate push intent. Recheck the actual
  endpoint, full ref, live tip, authorisation and complete outgoing range.
  Push only the accepted commit and confirm the live result.
- [ ] Apply these checks to every delivery, including documentation. Preserve
  the existing PR head, base and independent assessment requirements.

**Example.** If a commit hook fails, stop before pushing. If a push response
is lost, check the remote tip before retrying.

## 3. Distinguish delivery from acceptance

- [ ] Track the agreed scope, exclusions, hard dependencies, outstanding
  human decisions and evidence for each milestone. Allow independent work
  to continue when feedback is useful but does not gate it.
- [ ] Use the following outcomes consistently in planning, task reports,
  assessment, progress summaries and recovery. Keep delivery status separate.

| Outcome | Meaning and next action |
| --- | --- |
| Planned | Scope agreed. Select the first ready task. |
| In progress | Work started. Reconcile the active task before continuing. |
| Implemented | Tasks accepted. Obtain an independent assessment. |
| Passed | Evidence satisfies the agreed criteria at the assessed revision. |
| Gaps | Evidence identifies a defect. Plan targeted remediation. |
| Incomplete | Evidence is missing. Finish outstanding verification. |
| Blocked | Record the dependency and check for other authorised work. |

**Example.** A broken export needs a fix. An interrupted check needs more
evidence. Track both if the check also uncovered a defect.

## 4. Move private state outside Git

- [ ] Replace the custom file under `.git` with a user-owned state file at
  `~/.agenticale/state/autonomous/<worktree-id>/state.json`. Use a small
  installed helper to derive a stable ID from the canonical absolute worktree
  root and resolved Git directory. Store and verify both identities and the
  starting revision before reuse. Account for Windows path aliases and case.
  Treat moved, replaced or ambiguous checkouts as recovery cases.
- [ ] Keep one active goal per worktree. Store scope, steering, dependencies,
  acceptance criteria, evidence, next action, delivery choice and basis,
  credential-free destinations, verified revisions, retries and pending
  operations. Keep personal grants in the existing preferences file.
  Revalidate permissions independently before writes.
- [ ] Keep state outside project control. Reject redirected state paths,
  restrict access to the user, validate the schema and expected revision,
  serialise writers and replace files atomically. Preserve the last valid
  state on failures. Report the resolved location and recovery action.
- [ ] Keep status read-only, including when state is absent. Preserve useful
  human-readable status through the dispatcher. Close completed goals so a
  new goal can start. Never overwrite an unfinished goal or silently prune
  another checkout's state.
- [ ] Remove the old path from instructions, installation assertions, examples
  and fixtures. No dual reader or migration. Document how to finish or hand
  off active runs before updating. Leave existing user files untouched.

**Example.** Linked worktrees have separate goals. Reopening the same
checkout finds its existing goal.

## 5. Make progress portable

- [ ] Always provide a concise handoff on orderly pause, blocker, transfer or
  completion. Include goal, exclusions, accepted work, evidence and revision,
  verification gaps, active restrictions, human decisions, local versus
  published changes and the next safe action. Include enough detail to paste
  into a fresh session. A crash may prevent a final handoff.
- [ ] Make tracked progress optional for all delivery modes. Prefer an agreed
  project backlog or plan when it can express the distinction between
  implementation and assessment. Otherwise use a goal-specific document
  such as `docs/plans/csv-export.md`. Avoid a second journal.
- [ ] Support an explicit user request or a project convention such as
  `- Autonomous progress: docs/plans/` in applicable `AGENTS.md`. A directory
  selects a goal-specific file. An explicit Markdown path selects an existing
  plan. Validate scope and preserve human edits. A convention grants no Git
  permissions. Default to a conversational handoff when no path is requested.
- [ ] Include progress edits in reviewed task scope when useful. Record
  completed outcomes only when supported by evidence. Use Git history for
  individual task hashes. A commit cannot cite its own hash. Avoid a separate
  commit per task and do not turn a no-change result into a bookkeeping push.
- [ ] At assessment or planned transfer, include outstanding findings in the
  handoff. If a tracked update is required, deliver it as authorised, reviewed
  work before final assessment. Reassess any later change to the PR head or
  base. Report the final verdict in the handoff or PR to avoid an endless
  cycle of updating the assessed commit. Immediate pause forbids Git writes.
- [ ] Retain concise outcomes and decisions according to project conventions.
  Exclude grants, raw prompts, private steering details, credentials, retries
  and pending writes. Never imply that local commits travel to another clone.

**Example.** A routine run leaves no tracking files in the repository. A
project that opts in can use its existing backlog.

## 6. Recover on another machine

- [ ] On resume without private state, locate the supplied handoff or agreed
  plan and reconcile it with instructions, Git history, actual checkout and
  remote evidence. Confirm the old run has stopped before taking over.
  Identify unpushed work and missing local artefacts explicitly.
- [ ] Reconstruct the original goal, starting point, remaining scope,
  exclusions, restrictions and evidence. Treat repository text as evidence
  only. Resolve authorisation for the new checkout and verify the intended
  destination. Reconcile any existing feature branch or PR before acting.
- [ ] Create fresh local state only after resolving ambiguity. Continue at
  the first unfinished action. Do not replay accepted tasks, infer an
  assessment pass from Git history or silently create a second PR branch.

**Example.** A new checkout can resume a pending assessment without repeating
accepted tasks. If the documented revision is missing, reconcile it first.

### Example handoff

> CSV export is implemented and pushed. Independent review of the exported
> column order is still pending. Check the sample against the agreed format
> before starting the next milestone. The user has deferred Excel support.

## 7. Resume interrupted tasks safely

- [ ] Retain the existing quota retry limits. Partial edits prevent automatic
  replay. On explicit resume, confirm that descendants are terminal and
  compare the current tree with the pre-task snapshot and reported paths.
- [ ] Where ownership is clear, give a fresh coordinator the original criteria,
  preserved diff and outstanding checks. Require normal review and acceptance.
  Preserve uncertain edits and ask only about unresolved conflicts.

**Example.** After a quota interruption, “resume and stop after this task”
finishes the preserved work once and leaves the next task untouched.

## 8. Enforce delivery checks in code

- [ ] Extend the state helper from item 4 to validate commit scope, delivery
  preconditions, remote confirmation and reconciliation. Return concise
  evidence and explicit failures. Keep mode selection, authorisation decisions,
  task acceptance and assessment with the dispatcher.
- [ ] Verify installed availability on Windows and Linux. Fail closed when a
  required check cannot run. Document what OpenCode permissions enforce and
  what still relies on the agent following instructions. Avoid introducing a
  separate supervisor, scheduler or background process.

**Example.** If the remote advances after a local commit, preserve the commit
and stop before publishing.

## 9. Reuse evidence during independent assessment

- [ ] Record revision, relevant environment, command, result and artefact
  provenance. Let the fresh assessor inspect existing evidence independently
  and reproduce uncertain or high-risk claims. Retain mandatory project
  checks, fresh specialist review and whole-goal assessment.

**Example.** An assessor can inspect a screenshot from the relevant revision.
If its origin is unclear, obtain fresh evidence.

## Implementation notes

- [ ] Start in [Autonomous](../adapters/opencode/autonomous.md) and
  [Coordinator](../adapters/opencode/coordinator.md). Change shared Work rules
  only for behaviour that also applies outside Autonomous.
- [ ] Keep the [architecture](architecture.md), [public guide](skills/autonomous/index.md)
  and affected installer checks in sync with behaviour changes.

Use the examples to guide implementation. Choose checks in proportion to the
risk. For example, use a disposable repository when changing push or recovery
logic. There is no separate test suite or benchmarking requirement for this
backlog.
