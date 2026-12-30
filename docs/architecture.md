# Architecture

AgenticAle is a set of portable coding skills with per-role model
configuration, distributed as one Agent Plugins 1.0 package. It carries
everyday reviewed task work (`work`), standalone branch review (`review`),
and three supporting skills
(`source-code-lookup`, `pull-request-description`, and the user-invoked
`configure` setup skill). Runtime specifics are kept
out of the skills, and the workflow never resolves a model at activation:
Copilot, Codex, and Antigravity dispatch native children with per-spawn
model selection, while OpenCode and Qwen Code get generated agent profiles
carrying the per-role model from install time as compatibility adapters —
OpenCode's under `agents/agenticale/` with command entries, Qwen Code's as
flat `agents/agenticale-<role>.md` files with natively exposed skill slash
commands. Each may also generate an optional coordinator profile when the
config assigns one, with different binding semantics (see below).

Live runtime behavior is tracked in
[runtime-compatibility.md](runtime-compatibility.md): most capabilities remain
**not tested**, with one narrow recorded OpenCode `/work` routing pass and one
narrow recorded OpenCode model-listing shape pass.

## The authored core

Four concerns are separated so each can change independently:

| Concern | Where |
| --- | --- |
| Workflow skills | `skills/work/SKILL.md`, `skills/review/SKILL.md` |
| Task contracts | `skills/work/references/tasks/<role>.md` (five: `explore`, `implement`, `review`, `review-deep`, `consult`) |
| Flat model config | `adapters/opencode/models.json` (the packaged build and OpenCode installer default: role → `"provider/model[#variant]"`, plus the optional top-level `coordinator` session key; unlisted roles inherit); `adapters/qwen-code/models.json` is the Qwen Code installer default |
| Plugin preference fragment | `adapters/plugin/model-configuration.md` (appended to the workflow skills in plugin and standalone outputs) |
| Runtime bindings | `skills/work/references/runtimes/<host>.md` (six: `copilot`, `copilot-local`, `codex`, `opencode`, `qwen-code`, `antigravity`) |
| Outcome-evaluation protocol (opt-in) | `skills/work/references/outcome-evaluation.md` (Work only; loaded only when invoked with `--outcome`) |
| Work conditional references | `skills/work/references/pr-delivery.md` (`--pr`), `skills/work/references/decomposition.md` (multi-slice/experiment) |

The two workflow skills and the `configure` setup skill are explicit-only:
each sets `disable-model-invocation: true` and `opencode/autoinvoke: false`,
and the OpenAI metadata (`agents/openai.yaml`) disables implicit invocation.
The invoking session is the coordinator, and there is no `commands/` entry in
the authored core (the OpenCode binding ships three thin command entries — see
the generated binding below). On OpenCode the flat config may optionally
assign a `coordinator` session model: the build then generates one visible
dual-mode `agenticale/coordinator` profile and binds the workflow command
entries to it, so the workflow runs in the current session on that model from
the first turn; the `configure` command
entry always stays a caller-session launcher. On Qwen Code a `coordinator`
value must be Qwen-direct and generates a flat `agenticale-coordinator`
agent file whose body the coordinating session adopts as posture, but there
is no session-primary switch or command binding — the requested model takes
effect only when the user selects it in the session. A codex-routed value
is skipped (with a `coordinatorSkipped` record) by the shared build but
rejected by `qwen-install` before it writes to its target; use a
Qwen-direct value or omit the key. Without a configured
coordinator the invoking session coordinates on its own model. The session
owns its own model and effort, and it dispatches fresh children using the
task-specific instructions; it never selects a model.

Each workflow skill splits into an entry plus reference files with explicit
load points because OpenCode truncates skill loads and whole-file reads at
50 KiB (51,200 bytes): every file a workflow reads whole stays at or under a
45 KiB (46,080-byte) authored budget; `scripts/validate.mjs` enforces the
budget and the skills' link and anchor integrity.

The standalone review skill (`skills/review/SKILL.md`) is self-contained and
reviews the current branch's net changes from the merge base to the current
working-tree result — the committed branch review on a clean tree — without
loading the multi-round `rounds.md` contract, returning findings without fixing.
Work can start from a requested outcome, existing changes, or a same-session
preceding review's findings, entering at the first necessary step.

`skills/work/references/rounds.md` is the shared round contract loaded by
`work`. It defines the child task packet, compact reports, reset criteria,
the shared routing policy, the review/fix gate with progressive independent
assurance, and the simplified **24-round** task worker budget. Slices converge
at the lowest sufficient tier (Tier 0 deterministic check, Tier 1 `review`, or
Tier 2 `review-deep` standing in for high-risk slices), and before delivery any
code/config/test/behavior changeset passes a fresh-context acceptance review
stepped up one tier above implementation (never past `review-deep`, and reused
if an un-invalidated review already covers the complete changeset at that
tier). Work continues productive implementation → verify → re-review loops
unattended while worker budget remains, running a periodic reassessment every 4
worker rounds (or sooner on stall/oscillation) to evaluate progress, route or
complexity upgrades, strategy shifts or `consult`, and style-drift settlement,
stopping only on genuine unresolved non-convergence or repeated child
interruption. Every review needs changed evidence, a required slice or
progressive acceptance review, bounded interrupted-review recovery, or an
explicit user request (never a review-only loop over unchanged code), and any
pending required slice or acceptance review of the last allowed worker still
runs at zero worker budget. A limit or safeguard stop with remaining work is
always an incomplete stop carrying a self-contained continuation prompt.
The five task contracts are capability-neutral (the hard dispatch roles
share the `implement` and `consult` contracts): they carry only the role's
instructions, with no host-specific protocol. `implement` and `implement-hard` share the same implementation contract, and
`consult` and `consult-hard` share the consultation contract; the hard roles
are dispatch roles, not separate contracts. Review remediation uses the
implementation contract and consumes the same worker budget as initial work.

`skills/work/references/outcome-evaluation.md` carries Work's opt-in
outcome-evaluation protocol, loaded only when a task is invoked with the bare
`--outcome` option. It pre-registers a lean outcome card before implementation,
drives one candidate at a time against the pinned baseline through the existing
worker rounds and the unchanged applicable gate, and reuses the
existing worker-round allowance and stop/continuation machinery. It is
instruction-level: no generic verdict script, no metric framework, no new
orchestration, and no new dispatch role.

`pull-request-description` is read before writing or revising a PR body;
`source-code-lookup` is read when another codebase's behavior matters. Both are
loaded in full when their task triggers apply. Lookup evidence uses the active
state policy, and an unavailable configured source root is reported rather than
silently replaced.

`skills/configure/SKILL.md` is the user-initiated setup skill for model
routing and the Work worker-round allowance: it detects the actual runtime
surface, discovers capabilities through a degradation ladder (live native
listing → user-supplied names → safe session-model inheritance), proposes
exact preference-file content — or a flat `--models` JSON plus an install
refresh on OpenCode and Qwen Code — and writes only on explicit confirmation
of the exact
path and content, re-reading the target before the write. Every proposed
model name comes from live host evidence or the user; no packaged inventory
of names ships. Its per-host discovery notes live in
`skills/configure/references/discovery/` (unconfirmed capabilities stay
marked unconfirmed), and the commented preferences starter is authored once
at `examples/preferences.example.md`. Configure adds no scaffold command, no
profile management, and no persistent state; the workflows never invoke it
and never write preference files themselves.

[Autonomous](skills/autonomous/index.md) is a lightweight OpenCode outer
dispatcher rendered from `adapters/opencode/autonomous.md` with the
`autonomous` model. Its fresh `agenticale/coordinator` children use the
`coordinator` model to plan milestones, execute one task at a time through the
Work skill, and assess completed milestones. Custom model maps must include
both keys for Autonomous. The coordinator uses mode `all` so commands can
select it directly and Autonomous can delegate to fresh coordinator children.
They dispatch specialists at depth two. The children do not write to Git or
the hosting service; only the parent maintains private worktree state and delivers
accepted tasks. A new goal takes the explicit choice, applicable `AGENTS.md`
recommendation, personal `## Autonomous` default, or `local`, in that order.
The three concrete modes are `local` (commits only), `trunk` (direct per-task
pushes to the current branch), and `pr` (new feature branch in the same
checkout, per-task pushes and one PR gated on independent whole-goal
assessment). No worktree is created. `auto` is opt-in and evaluates hosting
rules on the intended remote repository's live default branch. A PR-required
default permits only an authorized PR into that branch; direct delivery is
automatic only when the current branch is the verified default and the exact
push is allowed and authorized. Auto never switches to the default branch.
Explicit current-branch pushes do not use the default-branch heuristic.
Unavailable evidence or permission leads to `ask`. Remote delivery also
requires a supported exact-ref receiver; a selected mode cannot override
that gate. The parent uses OpenCode's
native `question` picker to select or confirm available actions and exact
targets for the goal.

Selection and authorization are separate. Local task commits always need
authority: user instructions, goal confirmation or a matching personal
grant for the exact canonical Git checkout root. Remote actions require
separate authority: user instructions, goal confirmation or a matching remote
grant for exact repositories and refs, not Git aliases. When a new PR goal
doesn't specify a head, a uniquely available exact grant may supply it after
the repository and base are resolved. Grants come only from the user-controlled
`~/.agenticale/preferences.md`; they must continue to match before writes.
A project recommendation and a personal default confer no authority. Binding
restrictions always win. Configure does not save Autonomous settings, and
project preference files do not participate.

The private worktree plan records each milestone's agreed scope, exclusions,
hard dependencies, outstanding human decisions, criteria, evidence and next
action. The plan, coordinator reports, assessment, progress and resume use the
same outcomes: **Planned** (ready to select work), **In progress** (reconcile
active work), **Implemented** (tasks accepted, assessment pending), **Passed**
(criteria met at the assessed revision), **Gaps** (targeted remediation),
**Incomplete** (outstanding verification) and **Blocked** (unresolved
dependency). Defects and missing evidence can coexist. Useful but non-gating
feedback does not stop other safe, independent, authorized work; existing
gates still apply.

Only OpenCode Autonomous uses this state. The installed Node.js helper
derives a slot at `~/.agenticale/state/autonomous/<worktree-id>/state.json`
from the canonical absolute worktree root and resolved Git directory.
Linked worktrees have separate slots. Before accessing state, the helper
checks both links between a linked worktree and its registered Git directory,
or verifies an absorbed submodule's staged gitlink and `.gitmodules` mapping
and its Git directory's `core.worktree` backlink. Absorbed modules use the
superproject worktree's own administrative `modules/` directory, including in
a linked superproject. The helper compares actual HEAD and
the branch (or detached HEAD) with Git's worktree registration. It invokes Git by its resolved absolute executable
path, ignoring relative PATH entries and executables in checkouts or Git
directories. It verifies the saved identities and starting revision,
refuses unsafe storage and ambiguous checkout reuse, and serializes
revision-checked writes with atomic replacement. During a search for a moved
checkout it can check a previous schema's locator fields without reading that
schema as a plan. An unrelated older slot does not block a new checkout;
a matching or ambiguous slot still requires recovery, not migration.
Status only reads state and checkout metadata, even when no state exists.
The dispatcher does not use `git status` or `review` to answer Status;
it reports the resolved location and recovery action without claiming index
or working-tree cleanliness. Unfinished goals
cannot be overwritten by a new goal.

Delivery is tracked separately: the plan stores the concrete selection,
authorization basis (evidence only), exact credential-free destination
(including non-secret SSH login names and explicit SSH URL ports),
and pending and verified Git/host operations. A pushed milestone can be **Implemented** without being
**Passed**. For any accepted change, including documentation, the dispatcher
matches the helper's read-only `review` snapshot to independent review
evidence and saves a commit intent. `commit` checks identity, branch, HEAD,
the clean index and raw content and modes, stages only the literal task paths,
and checks the entire staged diff before committing. Git's built-in
normalization can change the staged blob, so the snapshot binds both raw and
staged OIDs. Review rejects unsupported index entries and will not
fingerprint a reviewed path with an external clean filter. Unchanged
stage-zero gitlinks are allowed, but dirty submodules and added, updated or
removed gitlinks are not task delivery inputs. During delivery, Git `status` may
still execute a tracked file's configured external clean filter before
fingerprinting can reject it; the checks are not a filter sandbox.
The helper verifies the resulting commit's sole parent, tree changes and
clean checkout, then atomically records the outcome in the commit ledger.
Updates cannot replace a delivered task's accepted path set, and closure
checks that set against the verified commit's actual tree changes.
The dispatcher must save a separate push intent from that outcome. Local
delivery ends at the commit; no-change tasks write neither a commit nor a push.

The helper's `push` re-resolves the configured remote's single effective
push endpoint, inspects the exact concrete live ref, and compares the complete outgoing
range with the explicitly approved OIDs from the commit ledger. It checks
fast-forward ancestry for an existing ref or the starting revision's ancestry
and exact live base for a new ref (the intended PR base in PR mode).
The helper retains the prior expectation per destination across state
updates, even if an unattempted push intent is cancelled or the route is
deselected. Only a verified push advances the expectation. It rejects local
refs shadowing the accepted OID before transport and uses an object
expression rather than a bare OID as the explicit refspec source so a ref
created after the check cannot replace the object. The push uses an exact
`--force-with-lease=<full-ref>:<expected>` with the recorded prior OID, or an
empty expectation for recorded absence. The lease is a remote-state
precondition, not permission to replace history. A concurrent advance or
creation that invalidates the expectation blocks the update, even if the
push would otherwise fast-forward. The lease is not a test of ref type:
`receive-pack` can dereference a symbolic destination, and upload-pack's
advertisement can omit symref information. Network transports are unavailable
until the client can verify and enforce the concrete ref at receive time.
The supported receiver is an unredirected local bare `file://` repository with
the files backend and no existing receive hooks or custom receive routing.
The helper rejects ambiguous literal URL path components before they can be
normalized away and checks the path Git actually passes to the receiver
against the verified directory. A late URL rewrite cannot redirect delivery
or silently deliver to the preflight directory instead.
A command-local reference transaction hook rejects a redirected, symbolic,
or different update while Git holds the prepared ref locks; it does not
edit the receiver's configuration or replace an existing hook policy. The
helper confirms the exact concrete live tip
and saves the push outcome; a failure preserves the local commit. Commit and
push mark the attempt under the revision lock before writing Git. Once the
old invocation is terminal, `reconcile` can record a verified commit or live
push without replaying any Git write. An unverified result leaves the
attempted intent in place. A lost receiver response also retains the temporary
private guard: removing it while a descendant may still be running could leave
that receive transaction unguarded. A definitive failure observed by the
helper can instead carry a `"failed"` receipt. For example, when staging
finishes but a staged-scope check stops delivery before commit, the helper
can issue the receipt after verifying the original checkout, branch and HEAD
and that no Git operation is in progress. `abandon` clears only that failed
intent under the revision lock, without changing Git, the commit ledger or
the saved lease. It does not retry or clean up partially staged work; resolve
the index and review the actual changes again. There is no unguarded fallback.

Mode, grants, host rules, mapping credential-free endpoints to repository
identities, task acceptance and assessment remain dispatcher decisions. The
helper does not read preferences or grant authority. The dispatcher also
retains branch and PR operations: PR creation still requires independent
assessment tied to the exact pushed head and assessed base. This is separate
from Work's PR delivery; only PR body guidance is shared. OpenCode can
restrict the tool or shell invocation, not the individual Git subprocesses
inside Node.js. The helper is not a sandbox for Git configuration, hooks or
transport; use a trusted Git setup and keep other local writers out.

Evidence records tie each check to the criterion, tested revision or exact
working-tree content, relevant environment, command or procedure, result
and artifact provenance. A fresh assessor independently inspects applicable
evidence and distinguishes reuse from reproduction. It reproduces uncertain
or high-risk claims when safe and reports unavailable required evidence as
**Incomplete**. Reuse waives neither mandatory project checks nor fresh
specialist review for product changes or independent whole-goal assessment.
The dispatcher preserves agreed goal criteria when updating the state and
records user steering separately. It closes the goal only once a passing
whole-goal assessment covers every agreed goal criterion at current HEAD,
required delivery is verified, and no active phase, pending write or
unconfirmed stop remains. The helper checks the actual branch, revision and
structural coverage, matches accepted changed tasks to their verified commits
in the assessed history, and checks the actual concrete pushed tip for remote
delivery. PR delivery also needs the assessed base and a recorded verified PR,
unless there is no net PR diff. The dispatcher verifies the live base and
host PR result; the dispatcher and assessor judge whether evidence proves the criteria.
On resume, the dispatcher reads the plan first and reconciles restrictions,
outcomes, evidence and delivery with actual state. It resumes an unassessed
push at assessment rather than replaying accepted tasks or inferring a pass.

Quota retries are limited to one per phase, require explicit host/provider
evidence and an unchanged worktree and HEAD, and honor a reported reset time.

Disruptive side effects trigger immediate suspension of the affected activity
and equivalent ways of doing it, rather than an ordinary pause (no new
dispatches or delivery writes) or a pause after task acceptance and authorized
delivery. Immediately after suspension, the dispatcher records the effect-based
restriction as steering in the private plan and marks potentially running
affected work as unconfirmed, before relaying the restriction or requesting
a stop where supported. It includes the restriction in every later dispatch,
including retries, resumed work and assessment. Coordinators apply it to
their checks and pass it to specialists. Every specialist packet carries the
stop protocol, even if no restriction is known yet. Specialists suspend the
affected and equivalent activity immediately whether they observe the effect
first or receive notice of it, and request supported stops for their own
affected operations. At every level, terminate only verified run-owned
processes, check for actual termination, and promptly report unavailable
controls and unconfirmed stops. A stop request is not termination evidence.
On resume after an interrupted stop, the dispatcher restores the restriction
and keeps overlapping work on hold until termination is confirmed and
recorded. Confirmation updates stop status without clearing the restriction.
Specialists wait for Autonomous's restart clearance via their coordinator.
Safe unaffected work may continue within existing gates; restarting the
affected activity requires evidence of isolation or explicit user agreement.
Reports separate observations from suspected causes, not treating a different
tool setting or host as proof of isolation.

These controls and recovery rely on agent instructions, OpenCode permissions,
and whichever live relay, cancellation and status controls the runtime exposes.
There is no independent process enforcing the loop or validating handoffs, and
no guarantee that a message interrupts an in-flight tool.

Everyday `work` uses session state and its 24-round worker allowance for task
coordination.

The flat model config is a flat per-role inventory: a role with no entry
inherits the session model, and the packaged config is an inventory, not a
verified account mapping. The optional worker route (`consult-hard`) renders only when listed, and the optional top-level
`coordinator` key assigns the coordinating session's model on OpenCode
(and, Qwen-direct only, generates the adopted-posture coordinator file on
Qwen Code).
Fresh-agent review can use the same model as the
worker. Work reports explicit provider quota exhaustion to its caller;
Autonomous may make one safe bounded phase retry when its state requirements
are met. There is no background retry or scheduled recovery.

The authored source-of-truth layout is what `scripts/validate.mjs` asserts
exists: the two workflow skills plus their `agents/openai.yaml`, the shared
`rounds.md`, `pr-delivery.md`, `decomposition.md`, and `outcome-evaluation.md`
references, the `session-stats.mjs` and OpenCode-only `autonomous-state.mjs`
helpers, the six
runtime bindings, the five task contracts, the `adapters/opencode/` metadata, the
`adapters/qwen-code/` metadata, the plugin preference fragment
(`adapters/plugin/model-configuration.md`), the three supporting skills
(including `configure` with its `agents/openai.yaml` and six discovery
references), and `examples/preferences.example.md`.
The retired layout (`commands/`, `agents/autonomous/`,
`skills/work-mode`, `skills/autonomous-mode`) and the retired routing paths
(`ROUTING.md`, `routing.json`, `preferences.example.md`, and
`scripts/routing.mjs` under `skills/work/`) must be absent.

## Model configuration

Model selection is a build-time input only: the workflow never resolves a
model at activation. Three authored files own it:

- `adapters/opencode/models.json` — the flat model config: a JSON object
  mapping a role to `"provider/model"` or `"provider/model[#variant]"`, plus
  the optional top-level `coordinator` key (a session assignment, not a
  worker role). Missing roles inherit the session model; there are no tiers,
  fallbacks, runtime sections, or profiles. It is the packaged build and
  OpenCode installer default and is also a usable `--models` path.
- `adapters/qwen-code/models.json` — the Qwen Code installer default, in the
  same flat shape. The shared build still renders Qwen Code profiles from
  the build's `--models` config (the OpenCode default when none is given);
  only `qwen-install` substitutes this file when neither `--models` nor
  `--no-model` is given.
- `adapters/plugin/model-configuration.md` — the preference fragment the
  build appends as the final top-level section of the workflow skills in the
  plugin and standalone outputs (not the OpenCode or Qwen Code outputs, not
  the three non-workflow skills). It documents the one optional preference file the
  workflow reads at activation on per-spawn hosts: the seven child worker keys
  (no coordinator key — the host owns the session model), the combined
  `provider/model[#variant]` value form alongside the legacy comma-effort
  form, the optional routes' fallback semantics, metavariable-only examples,
  and the one non-blocking no-file note pointing at the user-invoked
  `configure` skill and its bundled starter.

The preferences starter is authored once at `examples/preferences.example.md`
and copied verbatim by the build into every output at
`configure/references/preferences.example.md` (install-relative); the
packaged configure skill's starter link is repointed at that copy, while the
authored skill keeps the source-checkout link.

The build never discovers user files, so generated packages remain
reproducible; the installers never create, overwrite, migrate, or remove
user preference files, except that `scripts/install.mjs setup` creates the
personal preferences file with the user's explicit consent.

### Build and install options

The build and every installer accept the same model options:

- `--models PATH|PRESET` — the flat config from a JSON file or a bundled
  preset (`example`, `local`, `openai`, `gpt`, `zen`, the example files in
  `examples/`); a missing role inherits the session model.
- `--no-model` — every generated OpenCode and Qwen Code profile inherits
  the session model. On preference-file outputs (the plugin and standalone
  builds), it does not disable or override the preference file: assignments
  in the active preference file still control dispatch where the host can
  honor per-spawn model selection, and only unassigned roles inherit the
  session model.

The standalone installer requires one of the two options (it has no
packaged-default fallback); other installers use their packaged default
when neither is given. These are explicit build-time operations, not
remembered invocation preferences.

### The preference file (per-spawn hosts)

Where the build splices the preference fragment, the workflow may read one
optional preference file at activation:
`<project-root>/.agenticale/preferences.md` first, then
`~/.agenticale/preferences.md`; a project file wins, and a missing file is
normal (no customization). The format is a list of direct role assignments,
one per line (`- <role>: <provider/model[#variant]>`, or the legacy
`- <role>: <model>` / `- <role>: <model>, <effort>` forms);
nothing else is interpreted. A leading `--profile NAME` selects
`preferences.NAME.md` at the same locations instead — on preference-file
hosts only: OpenCode does not support `--profile` and Qwen Code has no
preference-file role selection at all. A missing selected file
is a concise, actionable error listing the files that exist, never a silent
fallback. The selected file is read once at activation and stays fixed for
the activation. Work also reads the top-level `## Work` section for its
worker-round allowance. The OpenCode Autonomous agent independently reads
`## Autonomous` from the personal file only. Where a host
cannot select a model per child, a role assignment has no effect; the
workflow creates or modifies no configuration file. The user-invoked
`configure` skill is the guided setup path for this file (and for OpenCode's
`--models` config); it writes only on explicit confirmation of the exact path
and content.

## Generated OpenCode binding

OpenCode V2's documented subagent interface selects a preconfigured profile
with no documented per-call model override — Qwen Code is likewise
profile-based (see [Generated Qwen Code binding](#generated-qwen-code-binding)) —
so the flat model config is materialized as generated profiles under
`agents/agenticale/`:
the **six base worker profiles** always render — `explore`, `implement`,
`implement-hard`, `review`, `review-deep`, and `consult` — while `consult-hard`
renders only when the config lists it.
When the config assigns the top-level `coordinator` key, the build also
generates one visible dual-mode `agenticale/coordinator` profile (no step
ceiling, normal ability to dispatch children) from the adapter-owned
coordinator body; it is a session assignment, never a worker route.
Autonomous additionally requires the `autonomous` key and renders as the
`agenticale/autonomous` primary profile; custom maps that omit either key do
not provide Autonomous or its `agenticale-autonomous/autonomous-state.mjs`
helper. The installed profile embeds the exact absolute helper path under the
physical user-controlled config target, including custom targets. It checks
both files against the install inventory before using the helper; a retained
modified file does not establish a current installation. Build-only staging
output has no installed path, and the dispatcher does not search the
project or other profiles for executable code. These checks are dispatcher
instructions, not an independent OpenCode permission boundary.
`implement` and `implement-hard` are distinct profiles that
reuse the `implement` task-contract body, and `consult`/`consult-hard` reuse
the `consult` body; their models come from the flat config like every other
role. Each generated profile carries the adapter's `mode`, `steps`, and
`permissions` frontmatter plus the matching neutral task-contract body. A role
with an explicit config entry writes one `model:` line in
`provider/model[#variant]` form into the profile frontmatter (the reasoning
variant rides on the model line; there is no separate effort field); a role
with no entry omits the `model:` line so the profile inherits the session
model.

The binding also carries three command entries, `commands/work.md`,
`commands/review.md`, and `commands/configure.md`,
rendered from the adapter-owned templates in `adapters/opencode/commands/`.
Each is a thin launcher that explicitly loads the matching skill by its exact
ID and passes through `$ARGUMENTS`; they are the only way OpenCode V2 exposes
`/work`, `/review`, and `/configure`, because OpenCode does not
interpret the skills' `slash` portability field. When the config assigns the
coordinator, each workflow command additionally binds
`agent: agenticale/coordinator` with `subagent: false`, running the workflow
in the current session on the coordinator's model from the first turn;
without it the commands stay caller-session launchers. The configure command
declares `bindCoordinator: false` and always stays a caller-session launcher:
setup is a user-owned conversation, not a workflow round. The workflow rules
stay in the skills; the commands carry none of them.

The adapter metadata lives at `adapters/opencode/` (`adapter.json`, the
`commands/` templates, and `README.md`) and is the only machine-readable
description the build reads to render the OpenCode binding. Step ceilings and
permission denials are OpenCode adapter concerns; they are not claimed on the
other hosts.

Customization follows the same model on OpenCode: the flat model config
determines which profiles render — the six base workers always, plus optional
`consult-hard` and the coordinator when listed — with exactly one
generated profile per configured role and no per-call model override. To
change a role's model, rerun the checkout-based installer with a different
`--models` configuration (adding `--replace` when the generated profiles
differ). OpenCode picks up the refreshed profiles without an app restart: a
running server reloads them automatically after a save (`/reload` forces a
full reload), and the next fresh workflow invocation dispatches with them.
The installer leaves `opencode.jsonc` and
`default_agent` unchanged and updates only the generated profiles it owns.
Preference-file role lines do not apply to an OpenCode installation — its
`## Work` section does. A role whose installed profile is missing or
unreadable blocks only that role's dispatch and is reported with the installer
rerun rather than silently substituted; an optional route that is simply
unconfigured falls back to its base route by the shared routing policy.
Whether an optional route is configured is established from the installer's
ownership manifest (`.agenticale-install.json`) at the effective install
root — read-only, at most once per activation — not from the available
profiles alone: the latest successful install inventory is authoritative,
so an omitted route has no entry even when a modified file was preserved
and left behind. A missing, unreadable, or ambiguous manifest leaves intent
unestablished and is reported as a conservative limitation without blocking
unrelated base roles.

## Generated Qwen Code binding

Qwen Code likewise has no per-call model parameter by default, so the flat
model config is materialized at install time from the authored adapter at
`adapters/qwen-code/` (`adapter.json`, `coordinator.md`, and the install
default `models.json`). The build renders flat `agents/agenticale-<role>.md`
files at the agents root (the host scans only the top level of
`.qwen/agents/` or `~/.qwen/agents/`): the six base worker profiles always,
`consult-hard` only when listed, and `agenticale-coordinator` only for a
Qwen-direct `coordinator` value. A direct value renders one bare `model:`
line (resolved against the host's `settings.json` provider registry); an
`openai/` value renders a pinned Codex executor block instead. Qwen Code
exposes the skills' `slash` fields natively as `/work`, `/review`, and
`/configure`, so no command entries are rendered. Configured-route intent
and coordinator adoption are established read-only, once at activation,
from the installer's `.agenticale-install.json` at the effective install
root; sessions read `agents/` at startup, so a reinstall needs a fresh
session. Preference-file role lines and `--profile` do not apply here; the
`## Work` allowance section does. `scripts/install.mjs qwen-install` is the
installer entry point.

## Distribution

One modern Agent Plugins 1.0 package carries the five public skills, their
task and reference resources, and optional OpenAI presentation metadata
(`agents/openai.yaml`). Package identity: name `agenticale`, author
"Ale Franz", MIT license, schema
`https://agent-plugins.org/schemas/1.0.0/plugin.schema.json`; the current
version is `pluginManifest.version` in `scripts/build.mjs`.

```text
plugins/agenticale/                 committed generated default modern package
.github/plugin/marketplace.json     Copilot catalog
.agents/plugins/marketplace.json    OpenAI catalog
```

The two catalogs use their respective schemas but point to the same generated
package. `scripts/publish-default-plugin.mjs` regenerates the package and both
catalogs; `--check` verifies all artifacts are current.

## Build output

`scripts/build.mjs` reads the authored core and the OpenCode and Qwen Code
adapters and writes four output roots beneath `--output` (default `dist`):

| Output root | Contents |
| --- | --- |
| `<output>/plugin/agenticale` | Agent Plugins 1.0 package (`plugin.json` + the five skills and their resources, with the preference fragment appended to the workflow skills) |
| `<output>/standalone/.agents/skills` | the five standalone skills, no plugin dependency, with the preference fragment appended to the workflow skills |
| `<output>/opencode` | the six base worker profiles, optional `consult-hard`, and the `coordinator` and `autonomous` profiles when configured — nine with the packaged default — plus the Autonomous state helper when enabled, the same skills, and three command entries |
| `<output>/qwen-code` | the flat `agents/agenticale-<role>.md` worker profiles (six base roles, optional `consult-hard`, and the flat coordinator when configured — seven profiles with the shared build default and eight with the Qwen installer default), the same five skills; codex-routed model values render a pinned codex executor block instead of a model line |

The build writes `.agenticale-build.json` (schemaVersion 3) describing the
package, the model config source, the no-model flag, the rendered profiles,
and the Qwen Code render modes (including a `coordinatorSkipped` record when
the coordinator value is codex-routed). Build output must not target the
repository root or a source directory. Disposable `dist/` artifacts are
ignored and never edited by hand.

## Installers

Each installer owns a distinct destination and records its own state so updates
and removal touch only owned, unmodified files. Modified files are preserved and
reported; replacements are backed up.

| Installer | Installs | State |
| --- | --- | --- |
| `scripts/install-copilot.mjs` | the modern shared plugin, via `copilot plugin install` | managed by the Copilot plugin store |
| `codex plugin marketplace add` + `codex plugin add` | the shared plugin from `.agents/plugins/marketplace.json` | managed by the Codex plugin store |
| `scripts/install-standalone.mjs` | the five standalone skills to project scope (`<cwd>/.agents/skills`, default) or user scope (`~/.agents/skills`) | `.agenticale-standalone-install.json` (schema 1) |
| `scripts/install.mjs` | generated OpenCode skills, worker and optional profiles, three command entries, and the state helper when Autonomous is configured | `.agenticale-install.json` (package `opencode-agenticale`) |
| `scripts/install.mjs qwen-install` | generated Qwen Code skills and flat `agenticale-*` profiles | `.agenticale-install.json` |

The OpenCode installer is copy-only. It builds to a temporary root and copies the
generated output into the OpenCode configuration directory; it does not link to
the repository source. An omitting reinstall or uninstall removes the helper
only if its bytes match the ownership digest. Neither touches private run
state or reads or migrates the retired Markdown plan.
The standalone installer provides an alternative local skill install for Codex
CLI, the VS Code extension, and Codex in the ChatGPT desktop app.
The Qwen Code installer is copy-only with no legacy migrations. It reuses the
OpenCode ownership, backup, and rollback mechanics but records its own package
identifier in the shared state file name, so it refuses to manage a state file
written by a different AgenticAle package.

## Safety and state boundaries

The coordinator is intentionally thin: children receive compact packets and
return reports. Work keeps task evidence in session context and leaves
changes uncommitted by default. Git operations follow the requested endpoint
and applicable repository instructions.

Before implementation, the coordinator runs a brief material-risk assessment
— which independently mutable sources the request would touch (local working
trees, remote branches or pull requests, persisted state such as databases or
caches) and which of them other actors can also mutate, external side effects
that would survive an interruption, concurrent humans, ownership-sensitive
cleanup, and compatibility surfaces — and inspects only as much as the
request's concrete uncertainties require. Everyday work may answer
small questions with direct reads. Once the worker allowance is exhausted,
Work still runs any required review of the last worker's changes. If work
remains, it reports verified progress, blockers, and a continuation prompt.
See the
[work-coordination examples](https://github.com/alefranz/AgenticAle/blob/main/docs/work-coordination-fixtures.md)
for the expected decisions.

Skills can request a model and effort but cannot prevent host-side fallback. An
adapter documents which guarantees are enforced by the harness and which are
only prompt conventions. The target project's `AGENTS.md` is optional; when
present, worker and review rounds read it for local conventions, and when absent
round prompts skip it.
