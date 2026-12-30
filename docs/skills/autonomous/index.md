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
  assessment against the original goal. Commits require your authorization
  and stay local unless you authorize [remote delivery](#choose-how-to-deliver).
- **When to use it.** A project that spans many tasks over time on
  **OpenCode only**. Autonomous is a primary agent, not a skill or slash
  command: select **`agenticale/autonomous`** as the OpenCode primary agent
  (the default installation includes it). It is not available on other
  clients.
- **Realistic input.** In a clean checkout on a named branch with an
  initial commit: “Plan CSV export with tests. Show me the backlog before
  implementing.”
- **Expected output.** An ordered backlog with acceptance criteria in the
  worktree's private state, followed by review-checked changes and an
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
    Accept -->|Accepted change| Commit[Verify and record local commit]
    Accept -->|No changes| Record[Record outcome]
    Commit -->|Local only| More{More tasks?}
    Commit -->|Push authorized| Push[Recheck destination and confirm task push]
    Push --> More
    Record --> More
    More -->|Yes| Task
    More -->|Paused| Pause
    More -->|No| Assess
    Assess -->|Gaps| Plan
    Assess -->|Incomplete| Verify[Finish outstanding verification]
    Verify --> Assess
    Assess -->|Goal passed, PR chosen, reviewed diff| PR[Open one PR]
    Assess -->|Goal passed, no PR needed| Done[Done<br/>with evidence]
    PR --> Done
```

Autonomous plans one milestone with a fresh coordinator, then uses Work
to check each task before committing it. A task with no changes records its
outcome without a commit or push. Once every task in the milestone is accepted
and its required delivery is confirmed, a fresh coordinator assesses the
milestone against the original goal. In PR mode, Autonomous opens the PR only
after a passing whole-goal assessment of a non-empty PR diff, with the
assessed commit confirmed at the live PR head and the assessed base still
current.

**Boundaries.** Execution uses the current clean checkout, including an
already-open dedicated worktree, on a named branch with an initial commit.
Keep other writers out. Autonomous never creates a worktree for you.
Delegation is two levels deep —
Autonomous → `agenticale/coordinator` children → their specialists — so
`experimental.subagent_depth` must be at least 2. Only the parent records
private state, commits, pushes or opens a PR. Repository rules and OpenCode
permissions still apply. OpenCode can block the helper's shell invocation;
it does not separately approve the Git commands inside Node.js. Only the
dispatcher checks your authorization and decides what work to accept.
Use trusted Git configuration and hooks. Autonomous never replaces published
history, merges, changes remotes or changes permissions.

## Start a project

Use the same checkout throughout the project. Try these requests in order:

- “Plan CSV export with tests. Show me the backlog before implementing.”
- “Resume. You may commit each accepted task locally.”
- “What’s running and what passed review?”
- “Pause after this task.”
- “Resume and preserve the existing column order.”

To go straight through planning and execution, authorize local commits in
the request or set up a [personal grant](#defaults-and-grants). Then a request
like “Start. Implement CSV export with tests” can proceed without a picker
if your delivery choice is settled and every action is already authorized.
Asking only for a plan or status never writes to Git or publishes anything.
“Status” also leaves private state unchanged and reports when there is no
active goal, without creating one. It reads saved progress and checkout
metadata, not working-tree cleanliness: it does not run `git status`, clean
filters or filesystem monitor hooks.

## Steer or stop work

- **“Pause.”** Stop new dispatches and Git or hosting writes. A child or
  operation already running may still finish.
- **“Pause after this task.”** Let the current task finish its checks,
  acceptance and authorized delivery, then stop before the next task or
  assessment.
- **“Stop browser work now. Even headless, it captured my cursor; I need
  the cursor to stay available.”** This is an immediate intervention, not a
  request to finish the task first. Once Autonomous receives it, it suspends
  browser work across the run, including tests that launch a browser
  indirectly. Before requesting a stop, it records the restriction and what
  may still be running. It passes the restriction to active descendants where
  supported and to later tasks, retries and assessments, even after “Resume.”

A specialist that notices the disruption first suspends the affected and
equivalent activity immediately, without waiting for a stop order. A
specialist that receives a restriction does the same. Both request supported
stops for their own affected operations and report the effect and stop status
to their coordinator promptly.

Neither a stop request nor a missing stop control confirms that a child or tool
stopped. Each level checks what actually stopped, terminates only processes
verified to belong to the run, and reports what may still be running.
Overlapping work stays on hold until termination is confirmed. Unaffected work
can continue where safe: an assessor can inspect an existing screenshot without
launching a browser if reading it is safe. Any required check that cannot safely
run stays unchecked.

Specialists wait for restart clearance from Autonomous through their
coordinator. Before clearing a restart, Autonomous must reconcile any overlap
and have evidence the new setup isolates the effect or your explicit agreement
to try again. A headless setting doesn't establish that your cursor will remain
available. Autonomous reports what happened separately from possible causes;
it doesn't assume a browser defect or promise another host will fix it.

## Choose how to deliver

Use plain English, not slash commands or flags. For a goal you’ve already
described, `Start local`, `Start trunk` and `Start PR` select a mode. You can
also name the goal and authorize actions in the same request:

| Mode | What it does | Example request |
| --- | --- | --- |
| **Local** | Commit each accepted change locally; no remote writes. | “Start CSV export with tests. You may commit each accepted task locally.” |
| **Trunk** | Push each accepted change directly to the current branch on the named remote; no new branch or PR. | “Start CSV export with tests. Commit each accepted task and push it directly to `origin/main`, my current branch. Don't open a PR.” |
| **PR** | Create a feature branch in this checkout, push accepted changes to it, and open one PR only when the whole goal passes assessment. | “Start CSV export with tests. Create `feat/csv-export` in this checkout, commit and push each accepted task to that branch on `origin`, then open one PR into `origin/main` when the whole goal passes assessment.” |

`Start auto` checks the live default branch of the intended remote repository
and applies the rules for that branch, not the branch you happen to be on.
It selects **PR** into that default branch if it requires a PR and the exact
route is verified and authorized. If the default branch allows direct pushes,
Auto selects **Trunk** only when you're already on that branch and the exact
push is authorized. It never switches to the default branch. If there's no
remote, Auto selects **Local** with commit authorization. If a destination,
rule or permission is unclear, or you're on a different branch and direct
pushes are allowed on the default, Autonomous asks. An explicit request to
push to your current branch still uses that branch's rules. Say “Start, and ask
me how to deliver” to choose for yourself.

A short start request selects a mode or strategy, but doesn't grant write
permission. When a choice or confirmation is needed, Autonomous presents the
available modes in OpenCode's picker, recommends one based on the repository,
and names the actions and targets your selection would authorize. It asks in
the conversation if the picker is unavailable. It explains the decision and
targets before proceeding and remembers the confirmed choice for that goal.

Remote modes require a supported exact-ref receiver. The current helper can
push to a guarded local bare Git repository, but cannot safely use a hosted
or other network Git endpoint. It stops rather than switching modes or doing
an unguarded push. See [commit first, then publish](#commit-first-then-publish).

### Defaults and grants

For a new goal, the first applicable choice is your explicit request, a
recommendation in the applicable `AGENTS.md`, your personal default, or
finally **Local**. The project can recommend a mode and optionally its
target (the destination for Trunk, or the base for PR), for example
`- Autonomous delivery: PR.` or `- Autonomous delivery: trunk (origin/main).`
Project recommendations never authorize writes. Explicit restrictions
override choices and grants.

To set your personal default, edit `~/.agenticale/preferences.md` by hand.
For example, add `- Default delivery: auto` under `## Autonomous`.
Valid defaults are `local`, `trunk`, `pr`, `ask`, and `auto`.
This section is ignored in project preference files, and Configure does not
set it. A default does not authorize commits or publication.

Add only the explicit grants you want under that same personal section.
The local commit grant and remote grants are independent. For example:

```markdown
## Autonomous
- Default delivery: auto
- Allow Autonomous local commits: /absolute/path/to/checkout
- Allow Autonomous direct pushes: github.com/OWNER/REPO#refs/heads/main
- Allow Autonomous PR delivery: github.com/OWNER/REPO#refs/heads/feat/csv-export -> github.com/OWNER/REPO#refs/heads/main
```

For local commits, use the canonical absolute path of the Git checkout root
(resolve any symlinks in the path from `git rev-parse --show-toplevel`).
The grant works without a remote, covers only accepted task commits, and
doesn't apply to another clone or linked worktree at a different path.
Remove the grant before reusing that path for another repository. With just
this grant and no configured delivery choice, “Start. Implement CSV export
with tests” can proceed locally without a picker.

For remote grants, replace `OWNER/REPO` and the refs with the exact
repositories and branches you intend. For a fork, specify the fork as the PR
head and the target repository as the base. Don't use wildcards, aliases or
credentials. A PR grant authorizes creating and pushing its feature branch
and opening one reviewed PR, not committing locally or pushing to the base.
If you haven't requested a head branch for a new PR goal, Autonomous can use
the one available head that matches your grant and the verified repositories
and base. Unless a base branch is provided, that base is the verified live
default branch of the intended base repository. This lets you choose the
head branch in advance instead of guessing what name Autonomous will
generate. If the head is ambiguous or unverified, Autonomous asks.

Autonomous checks the live destination, applicable restrictions, tool access
and outgoing commits before starting remote delivery. It stops on conflicting
state or missing access. A plain “Resume” keeps the goal's recorded mode and
target; changing defaults does not change the active goal. Grants relied on
must still match when Autonomous writes. Say explicitly if you want to change
the goal's delivery. Autonomous does not pick a different target or publish
earlier local commits on its own.

### Commit first, then publish

Autonomous uses its installed Node.js helper to record intent, stage only
reviewed files, check the complete staged content and file modes, and verify
the resulting commit. The same checks apply to documentation-only tasks.
Once committed, the accepted task's path list stays tied to that commit.
Track follow-up changes as a separate task.
Clean, unchanged submodules do not block unrelated delivery. Dirty
submodules and gitlink changes cannot be included in a task commit.
Unexpected changes, a failed commit hook, or an unavailable required check
stop delivery without a manual fallback. In Local mode, the verified commit
is the end of delivery. Use a trusted Git setup: during delivery, working-tree
inspection can run a tracked file's configured external clean filter before
the helper rejects that file for fingerprinting. That inspection is not used
to answer “Status.”

In Trunk and PR modes, Autonomous records the verified local commit before
preparing a separate push. The dispatcher checks authorization; the helper
verifies the actual push endpoint and branch, its live tip and the complete
set of outgoing commits. A first push to a new branch also checks the live
base. The push requires the branch to still match the recorded tip (or still be
absent for a new branch). Cancelling an unattempted push does not refresh
that expectation. Autonomous uses Git's explicit lease for this
check, not to replace history: updates to existing branches must still be
fast-forwards. An unexpected advance or creation after the checks blocks
the update, even if it would otherwise fast-forward. If the required
guard is unavailable or the push is rejected, Autonomous stops and keeps
the local commit. A Git lease does not prevent a symbolic ref from redirecting
the update to a different branch. The helper therefore checks the concrete ref
and guards the prepared receive transaction. This requires a recent Git and
an unredirected bare `file://` repository using Git's files ref backend, with
no existing receive hooks or custom receive routing. Use a literal absolute
path without `.` or `..` components. A hosted or other network remote cannot
currently supply that guarantee. Autonomous confirms the exact live ref
before moving on.

To finish a goal, the current branch and commit must match the saved passing
assessment, and required delivery must be complete. A different branch at the
same commit is not sufficient. Changed Trunk or PR work needs the assessed
commit on the intended live branch. A PR with a net diff also needs a verified
PR result; no-change work does not need publication.

## How a goal becomes a backlog

Give Autonomous your goal. It automatically opens a fresh
`agenticale/coordinator` session (Astra by default) for read-only planning.
You can skip writing a backlog or calling Astra yourself.

1. **The coordinator proposes the first milestone.** It can inspect the
   repository directly. A separate explorer session is optional. The plan
   records scope, exclusions, ordered tasks, hard dependencies, outstanding
   decisions, verifiable acceptance criteria and the evidence needed. Useful
   feedback that doesn't gate a task can wait while safe, independent,
   authorized tasks proceed through the same checks and delivery gates.
2. **Autonomous saves the backlog** in the worktree’s private state.
   If you asked to **plan**, it stops here so you can inspect the tasks
   and request changes. If you asked to **start**, it proceeds once the checkout
   is ready, you’ve authorized task commits and any requested remote delivery
   has a verified destination.
3. **Autonomous opens a fresh coordinator session for each task.** That
   coordinator loads the [Work skill](../work/index.md) and delegates to
   specialists. Autonomous checks the results, commits accepted changes
   locally, pushes if authorized, and updates the state.
4. **A fresh coordinator assesses the milestone** against your original
   goal. Defects go to targeted remediation; missing evidence goes to
   outstanding verification. Both can apply to the same milestone.

Autonomous keeps the agreed goal criteria when you steer the work and
records your instructions separately for the assessor. Once the whole goal
passes at the current revision and any required delivery is verified,
Autonomous closes it so you can start another goal in that checkout.

## Read milestone outcomes

The plan, task reports, assessment, progress summaries and resume use the same
milestone outcomes. Delivery (what was committed locally, pushed, or opened
as a PR) is reported separately.

| Outcome | What it means and what happens next |
| --- | --- |
| **Planned** | Scope is agreed; pick the first ready task. |
| **In progress** | Work has started; reconcile the active task before continuing. |
| **Implemented** | Tasks were accepted; independent assessment is pending. |
| **Passed** | Evidence meets the agreed criteria at the assessed revision. |
| **Gaps** | Evidence shows a defect; plan a targeted fix. |
| **Incomplete** | Required evidence is missing; finish outstanding verification. |
| **Blocked** | A dependency or gating decision is unresolved; check for other authorized work. |

For example, a feature branch can be fully pushed while the milestone is
still **Implemented**, not **Passed**. If an interrupted CSV check found
incorrect column order and never reached encoding, report both **Gaps** for
the wrong order and **Incomplete** for the missing encoding evidence.

### What counts as assessment evidence?

Evidence records identify the tested revision (or exact reviewed files before
commit), relevant environment, command or procedure, result, and where the
artifact came from. A fresh assessor can independently inspect a screenshot
from a known run that matches the assessed result, without launching a
browser if reading it is safe. A stale or unattributed screenshot does not
establish the criterion. The assessor distinguishes evidence it reused
from checks it reproduced and reproduces uncertain or high-risk claims where
safe. If a required check cannot run safely and valid evidence is missing,
the result stays **Incomplete**. Reuse does not waive mandatory checks or
replace fresh specialist review for product changes or independent whole-goal
assessment.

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
once per phase only when the failed child and its descendants are terminal
and the worktree and HEAD are unchanged from before dispatch. It honors an
explicit reset time and allows one brief in-session backoff for a transient
rate limit without a reset time. If quota runs out without a known reset time,
Autonomous pauses. It stops when partial work needs reconciliation or the
reset cannot be reached in this session.

If the session ends, reopen the same worktree and ask Autonomous to resume.
It reads the plan first, restores active restrictions and checks for active
children and unfinished edits. While any stop remains unconfirmed, overlapping
work stays on hold. Confirmed termination does not lift the restriction.
Autonomous reconciles the recorded outcomes and delivery with actual state,
then continues where safe with pending delivery, the first unfinished task,
or outstanding assessment. If all changes were pushed but not assessed,
it resumes at assessment rather than repeating accepted tasks or assuming
they passed. Once the prior operation has stopped, the helper can verify and
record an interrupted commit or check whether the original remote branch
already points to the intended commit, without repeating either write. An
unchanged local HEAD or remote ref does not prove an interrupted operation
cannot still take effect. The dispatcher also checks the remote
result of interrupted PR creation before considering another attempt. If
the outcome remains uncertain, it stops and reports what to reconcile.
When the helper records a definitive failure, such as a staged-scope mismatch
that stops delivery before commit, Autonomous can abandon that failed intent
without replaying the operation or changing the index, local commit or saved
remote expectation. Staged changes stay in the index for inspection. Resolve
the failure and review the actual changes again before any new authorized
delivery. Do not clear uncertain attempts or edit private state manually.

The worktree's private state lives outside Git at
`~/.agenticale/state/autonomous/<worktree-id>/state.json`. Ask Autonomous
for “Status” to see the resolved location, current work, restrictions,
delivery and next safe action. Keep the same worktree until you finish.
Linked worktrees and tracked absorbed product submodules have separate goals,
including absorbed submodules in a linked superproject.
If a checkout moved, was replaced,
or points at a different worktree's Git directory, Autonomous stops before
using its state. It also stops if it cannot verify private storage.
Preserve the file rather than editing or copying it into a different
checkout. If Git cannot be found, add a trusted installation outside any
checkout or Git directory to your PATH using an absolute directory.

### Before updating from Markdown-based state

Finish the active run in the old installation, or pause it and confirm
that its children and delivery operations have stopped before updating.
If you cannot finish, save a handoff from the old session: goal, scope and
restrictions, accepted work and its revision, checks still owed, local and
published work, and the next safe action. Reconcile that handoff manually
before starting work with the new installation. The new agent does not read,
import, or remove the retired Markdown plan; “Resume” does not transfer it.

### Before updating from an older JSON state format

The delivery helper also refuses the previous JSON format, whose commit
ledger was recorded by the dispatcher rather than verified by the helper.
Finish or hand off the active goal in the matching installation before
updating. Leave that record untouched until work and delivery are reconciled.
Then archive the old state privately before starting a new goal in that
checkout. An unrelated checkout can start normally without touching the
older slot; a possible move still requires recovery.
