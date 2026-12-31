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
  checkout's Markdown plan (`.agenticale/autonomous.md` by default), followed
  by review-checked changes and an assessment. Progress is summarized in the
  primary conversation; detailed sessions are the native child sessions.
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
    Assess -->|Incomplete| Verify[Finish verification]
    Verify --> Assess
    Assess -->|Goal passed, PR chosen, reviewed diff| PR[Open one PR]
    Assess -->|Goal passed, no PR needed| Done[Done<br/>with evidence]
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
still apply. Autonomous never force-overwrites history, merges, changes
remotes or changes permissions.

## Start a project

Use the same checkout throughout the project. Try these requests in order:

- “Plan CSV export with tests. Show me the backlog before implementing.”
- “Resume. You may commit each accepted task locally.”
- “What’s running and what passed review?”
- “Pause after this task.”
- “Resume and preserve the existing column order.”

To go straight through planning and execution, authorize local commits in
the request or set up [project preferences and trust](#defaults-and-authorization). Then a request
like “Start. Implement CSV export with tests” can proceed without a picker
if your delivery choice is settled and every action is already authorized.
Asking only for a plan or status never writes to Git or publishes anything.

## Steer or stop work

- **“Pause.”** Stop new dispatches and Git or hosting writes; an active child
  or operation may finish.
- **“Pause after this task.”** Finish just the current task's checks,
  acceptance and authorized delivery, then pause.
- **Immediate intervention** (for example, “Stop browser work now — even
  headless, it captured my cursor”). Autonomous suspends the affected activity
  and equivalent/indirect commands across the run immediately, records the
  restriction by **observed effect** (not the last CLI flag), relays and
  requests stops where supported, and keeps overlapping work on hold until
  termination is confirmed. Unaffected safe work continues without waiving
  required evidence (missing checks stay **Incomplete**). Restarting requires
  evidence of isolation or your explicit agreement.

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

### Defaults and authorization

Autonomous uses a simple two-layer `## Autonomous` section in
`.agenticale/preferences.md` (keeping Autonomous configuration out of
`AGENTS.md`). Configure does not edit this section — edit it by hand.

For a new goal, the first applicable delivery choice is:
1. Your explicit request for the goal.
2. `- Delivery:` under `## Autonomous` in `<project-root>/.agenticale/preferences.md`
   (for example `- Delivery: pr`, `- Delivery: pr (origin/main)`, or
   `- Delivery: trunk (origin/main)`).
3. `- Default delivery:` under `## Autonomous` in `~/.agenticale/preferences.md`
   (`local`, `trunk`, `pr`, `ask`, or `auto`).
4. **Local** if unset.

Explicit restrictions always override configured choices and opt-ins. Neither
`- Delivery:` nor `- Default delivery:` authorizes writes on its own.

To let a project opt in to Autonomous writes, set up both layers:

**1. Project file (`<project-root>/.agenticale/preferences.md`)** — safe to
commit when it only sets `- Delivery:` or `- Progress:`. Add `- Allow writes: yes`
to opt in to local commits and the configured delivery mode:

```markdown
## Autonomous
- Delivery: trunk (origin/main)
- Allow writes: yes
- Progress: docs/plans/
```

**2. Personal file (`~/.agenticale/preferences.md`)** — the trust gate so a
cloned third-party repository cannot authorize itself:

```markdown
## Autonomous
- Default delivery: auto
- Trust project preferences: /absolute/path/to/my-projects
```

- `- Trust project preferences:` is repeatable (one line per entry) and
  accepts either a canonical absolute directory path (exact checkout root or
  ancestor directory, strict path-boundary match) or `*` / `all` as an
  explicit global opt-in.
- If a checkout is untrusted (absent/commented trust entry, symlinked personal
  file, or outside your trusted paths), project `- Delivery:` and `- Progress:`
  still apply as advisory settings, while `- Allow writes: yes` is ignored and
  Autonomous asks.
- When trusted, `- Allow writes: yes` is a single opt-in covering local task
  commits plus the configured delivery mode's remote writes:
  - **`local`:** local commits of accepted tasks (no remote writes).
  - **`trunk (<remote>/<branch>)`:** local commits and direct pushes to that
    exact remote/branch (only when currently on that branch and preflight
    checks pass). `trunk` without `(<remote>/<branch>)` does not authorize
    pushes.
  - **`pr` / `pr (<remote>/<branch>)`:** local commits, creating a new
    feature branch from current HEAD, pushing accepted tasks there, and
    opening one PR into that base (or the verified live default branch when
    omitted) after whole-goal assessment.
  - **No `- Delivery:` line:** local commits, and — when personal
    `- Default delivery: auto` verifies the live default branch and rules —
    the verified `auto` route.
- A narrower explicit request (like `Start local` on a trusted `trunk` or `pr`
  project) stays authorized for local commits. A broader or different remote
  target (like `Start trunk` on a `local` or `pr` project) still requires
  confirmation.

### Commit first, then publish

Every accepted change (including documentation) runs commit and push as
separate, checked steps — never chained unconditionally. Autonomous records
commit intent, stages only the explicit reviewed paths, inspects the staged
diff, commits, and verifies the resulting commit and clean tree before
preparing any push. A failed commit or hook stops delivery before pushing.

In Trunk and PR modes, Autonomous records a separate push intent with the
verified commit OID, destination ref, expected prior live tip (or confirmed
absence), and outgoing commits. It checks the live remote tip and full
outgoing range, then pushes that single explicit refspec with
`--force-with-lease` against the recorded prior tip (never to overwrite
history) and confirms the live remote tip afterward. This works across
hosted Git, SSH, HTTPS, and local remotes. A plain “Resume” keeps the
goal's recorded mode and target; changing defaults does not change the
active goal.

## How a goal becomes a backlog

Give Autonomous your goal. It automatically opens a fresh
`agenticale/coordinator` session (Astra by default) for read-only planning.
You can skip writing a backlog or calling Astra yourself.

1. **The coordinator proposes the first milestone.** It returns scope,
   exclusions, ordered tasks, hard dependencies vs. non-gating feedback, and
   verifiable acceptance criteria.
2. **Autonomous saves the backlog** in the plan file
   (`.agenticale/autonomous.md` by default).
   If you asked to **plan**, it stops here so you can inspect the tasks
   and request changes. If you asked to **start**, it proceeds once the checkout
   is ready, you’ve authorized task commits and any requested remote delivery
   has a verified destination.
3. **Autonomous opens a fresh coordinator session for each task.** That
   coordinator loads the [Work skill](../work/index.md) and delegates to
   specialists. Autonomous checks the results, commits accepted changes
   locally, pushes if authorized, and updates the plan.
4. **A fresh coordinator assesses the milestone** against your original
   goal. Defects go to targeted remediation; missing evidence goes to
   outstanding verification. Both can apply at once.

## Milestone outcomes and evidence

The plan, task reports, assessment, progress summaries and recovery share the
same outcomes; delivery status (committed, pushed, PR) is tracked separately:

| Outcome | Meaning and next action |
| --- | --- |
| **Planned** | Scope agreed; pick the first ready task. |
| **In progress** | Work started; reconcile the active task before continuing. |
| **Implemented** | Tasks accepted; independent assessment pending. |
| **Passed** | Evidence satisfies agreed criteria at the assessed revision. |
| **Gaps** | Evidence shows a defect; plan targeted remediation. |
| **Incomplete** | Required evidence is missing; finish outstanding verification. |
| **Blocked** | Unresolved dependency or gating decision; check other authorized work. |

Each evidence item notes its criterion, revision (or working-tree scope),
environment, procedure, result, and provenance. A fresh assessor labels
**reused** evidence separately from checks it **reproduced** and reproduces
uncertain or high-risk claims where safe. Reuse never replaces mandatory
project checks, fresh specialist review for product changes, or whole-goal
assessment.

## Portable progress and handoffs

The plan file travels with the branch natively through Git. You can use the
default `.agenticale/autonomous.md` (removed in a final cleanup commit when
done) or point Autonomous at your own plan with an explicit request or under
`## Autonomous` in `<project-root>/.agenticale/preferences.md`:

- `- Progress: docs/plans/` — uses a goal-specific plan file such as
  `docs/plans/csv-export.md`.
- `- Progress: docs/backlog.md` — updates an existing Markdown plan that can
  distinguish implementation from assessment.

A progress setting never grants Git permissions. Autonomous preserves human
edits, excludes private details (personal trust settings, credentials, raw
prompts, retries, pending writes), and folds updates into reviewed task scope
rather than making bookkeeping-only pushes.

On orderly pause, blocker, transfer or completion, Autonomous also prints a
concise, pasteable handoff with the goal, exclusions, accepted work and
revision, verification gaps, active restrictions, human decisions, local vs.
published state, and next safe action.

## Follow the work

Open the native child sessions to inspect planning, individual tasks and
milestone assessment. The primary conversation summarizes results, checks
and blockers.

This requires two levels of subagents. The installer displays a prominent
warning to configure at least two levels. If your limit is lower, merge this
setting into your OpenCode config and check that the coordinator may dispatch
specialists. The installer leaves your settings unchanged.

```json
{
  "experimental": { "subagent_depth": 2 }
}
```

## Resume and recover

Keep OpenCode running while work proceeds. There is no background supervisor
or scheduled restart. Autonomous can retry an explicit provider quota failure
once per phase only when the failed child is terminal and the worktree and
HEAD are unchanged from before dispatch. It honors an explicit reset time and
allows one brief in-session backoff for a transient rate limit without a reset
time. If quota runs out without a known reset time, Autonomous pauses.

The project plan lives in one normal Markdown file in the checkout —
default **`.agenticale/autonomous.md`**, or an explicit Markdown path requested
by you or configured via `- Progress:` under `## Autonomous` in
`<project-root>/.agenticale/preferences.md` (for example,
`- Progress: docs/plans/` for a goal-specific file like
`docs/plans/csv-export.md`, or `- Progress: docs/backlog.md` for an
existing plan/backlog). The same lifecycle applies in **Local**, **Trunk**, and
**PR** modes: Autonomous updates the plan file and commits it along with
accepted task changes, and when the whole goal passes assessment it removes
the default `.agenticale/autonomous.md` in one final cleanup commit. User- or
project-specified plan files stay in place unless you ask to remove them.

Autonomous never stores credentials, secrets, or raw personal trust settings
in the plan file (personal trust settings stay only in
`~/.agenticale/preferences.md`).

On **explicit resume** in the same checkout:

- Autonomous reads the plan file and reconciles pending branch, commit, push,
  or PR writes read-only against their live state before retrying anything
  uncertain.
- If an interrupted task left partial edits, Autonomous confirms descendants
  stopped, compares the diff against the task snapshot, and hands preserved
  edits and remaining checks to a fresh coordinator when ownership is clear
  (or asks you about unresolved conflicts).

On **another machine**: pull the branch containing the plan file (or paste
the handoff from an orderly pause/blocker/completion). Autonomous reconciles
it with repo instructions, Git history, the checkout, and remote branch/PR
state, resolves authorization for the new checkout, and continues at the first
unfinished step without replaying accepted tasks or inferring **Passed** from
Git history.
