# Work

Work coordinates an everyday coding task through focused implementation,
independent review, and focused fixes, optionally delivered as a pull request
when you request it. It can start from a requested outcome, from existing
branch changes (committed or uncommitted), or from a preceding
[Review](../review/index.md)'s findings in the same session.

Work uses progressive independent assurance: slices converge using the lowest
sufficient tier — a clearly mechanical change closes by its deterministic
check, routine slices use `review`, and high-risk slices can stand in with
`review-deep` — and before delivery, any code, config, test, or behavior
change passes a fresh-context acceptance review stepped up one tier above
implementation. Routine rounds can run on a capable lower-cost or local model
that may still cost less overall than using the strongest model throughout.
Added rounds count toward total effort, and savings and quality depend on the
task, models, provider, and account.

Work starts only when explicitly invoked, and the invoking session
coordinates the task. Throughout the task, concise progress narration keeps
the decisions visible in the main conversation, even when your client
collapses the subagent activity.

## At a glance

- **Outcome.** A bounded task implemented in fresh contexts, checked, and
  independently reviewed at the lowest sufficient tier — finished as
  uncommitted changes on the current branch, or delivered as a pull request
  when you ask for `--pr`.
- **When to use it.** A feature, bug fix, investigation that should end in a
  concrete recommendation, existing changes to finish, or review findings to
  address. See [When to use it](#when-to-use-it).
- **Realistic input.** `/work Fix the date filtering bug in the report view`
  (add `--pr` for PR delivery, `--consult` for a task-framing recommendation
  first, or `--outcome` for a measured objective).
- **Expected output.** The implemented change with verification and review
  evidence, and any remaining limitations. An investigation-only request
  returns findings and a recommended next step instead of code.
- **Next step.** Check the reported checks and diff; request more rounds or a
  replan if a bounded stop left work unfinished, or ask for `--pr` delivery
  in a fresh invocation if you want a pull request.

```mermaid
flowchart TD
    Task[Task] --> Slice[One slice]
    Slice --> Gate[Check / review]
    Gate -->|Blockers| Fix[Focused fix]
    Fix --> Gate
    Gate -->|Pass| More{More slices?}
    More -->|Yes| Slice
    More -->|No| Accept[Acceptance<br/>all slices]
    Accept -->|Blockers| FixAccept[Focused<br/>acceptance fix]
    FixAccept --> Confirm[Scoped<br/>confirmation]
    Confirm -->|Pass| Report[Finish / deliver<br/>with evidence]
    Confirm -->|Blockers| FixAccept
    Accept -->|Pass| Report
```

In prose: implement one slice at a time, check it at the lowest sufficient
tier, and fix blocking findings until it passes; repeat until every slice
passes. Only then run a stepped-up acceptance review over the complete
change. If acceptance finds blockers, correct them with a focused fix and
re-check with a scoped confirmation pass — not another full acceptance
review. A passing scoped confirmation leads to finish or delivery; a
failing one loops back to a focused acceptance fix. Finish or deliver
only after acceptance passes, reporting the verification and review
evidence. The two detailed diagrams
in [How a change request moves through Work](#how-a-change-request-moves-through-work)
are the advanced reference for tier selection and the findings gate.

Two distinctions matter. A **mechanical closure** (Tier 0) closes only that
slice when its deterministic check passes; it does not replace the final
**product-change acceptance review**, which still runs before finishing or
PR delivery and steps one tier above the highest tier used during
implementation, up to the Tier 2 ceiling — Tier 2 stays at Tier 2. A
passing prior independent review at the required acceptance tier already
satisfies acceptance only when it covered the complete, unchanged
deliverable; any later product edit invalidates that coverage. **Bounded
stops** are deliberate: Work defaults to 24 worker rounds (including
remediation), reassesses every 4 rounds, and the worker allowance gates
worker dispatch only — any pending required slice or acceptance review of
the last allowed worker still runs at zero allowance. When the allowance
or a non-convergence stop is reached and work or blocking findings
remain, it stops incomplete with verified progress and a copyable
continuation prompt — it does not silently keep going. The default Git
policy leaves accepted changes **uncommitted on the current branch**;
commits and pushes happen only for `--pr` delivery or an explicit
user or repository instruction.

## Try Work

Invoke the installed skill for a bounded task and describe the outcome you want:

- `/work Fix the date filtering bug`
- `/work Add CSV export for the report table`
- `/work Investigate why export is slow and recommend a fix`

Add `--pr` when you want Work to deliver the finished task as a pull request:
it completes the implementation and its checks, converges each slice at the
lowest sufficient tier, passes a stepped-up fresh-context acceptance review over
the complete changeset, makes coherent commits, pushes, and opens the pull
request, or updates the task branch's existing open PR when one already exists.
Leading options —
`--pr` (or `--pr=<PR URL>`), `--consult`, `--outcome`, `--stats`, and the
`--` delimiter — may appear in any order, with everything after the options as
the task text:

- `/work --pr fix the flaky test`
- `/work --consult --pr Redesign the onboarding flow`

You can also start from existing branch changes with an integration-level
audit before any implementation:

```text
/work First perform a deep review of the current branch changes.
If there are blocking findings, fix them, verify the fixes,
then commit, push, and create or update the PR.
Otherwise, report the clean review and stop.
```

The explicit request runs the review-deep contract on the branch's net
changes — the same comparison, scope, and review-deep role as
`/review --deep` — before any implementation round. Blocking findings go through the normal fix and
re-review loop, and your delivery instructions are honored as written: the
example's clean path reports the review and stops without committing,
pushing, or publishing. This initial deep review of existing changes is never
started on Work's own initiative — Work's deep reviews come only from its own
triggers — and the explicit entry adds no flag or general command chaining.

## Continue working on the same PR

Refine the same pull request across invocations. The first request creates it,
a later `--pr` request updates it, and an exact URL targets it from another
chat or checkout:

- `/work --pr Add CSV export for the report table` — creates the pull request
- `/work --pr Tweak the CSV column widths` — updates that same pull request
- `/work --pr=https://github.com/alefranz/AgenticAle/pull/123 Fix the last review comment` — commits and pushes to that exact pull request's head branch

| Request form | Delivery behavior |
| --- | --- |
| `/work <task>` (no options) | Current branch; changes uncommitted by default. |
| `/work --consult <task>` | An independent task-framing consultation runs before implementation; Work then proceeds normally. |
| `/work --outcome <task>` | The opt-in outcome-evaluation protocol: a pre-registered outcome card, a measured baseline, one candidate at a time, and a report that separates the outcome from correctness. |
| `/work` (no task) | Selects the task from an unambiguous active task, a preceding same-session `/review`, or coherent existing branch and working-tree changes; asks what to work on when no selection is safe; uncommitted by default. |
| `/work --pr <task>` | Complete, check, review, commit, and push; updates the task branch's open pull request or creates one. |
| `/work --pr` (no task) | The same task selection as an empty `/work`, plus PR delivery for the selected existing work. |
| `/work --pr=<PR URL> <task>` | Commits and pushes to that exact pull request's head branch. |
| Explicit "first perform a deep review of the current branch changes" request | The review-deep contract reviews the branch's net changes before implementation; commits, push, and publication follow the task text's delivery instructions, including conditional ones — the clean path stops without publishing. |

An empty `/work` adopts coherent existing changes — committed or uncommitted,
including a clean feature branch with existing commits — or asks what to work
on. A `/work` that follows a same-session `/review` uses that review's findings
and scope directly, without copying the report or restating the task. The full
task-selection and intent rules are in the
[skill source](https://github.com/alefranz/AgenticAle/blob/main/skills/work/SKILL.md).

Publishing intent is task-scoped: a fresh `/work` without `--pr` does not
inherit a previous task's pull request endpoint, and merely mentioning a pull
request or asking to address its feedback does not publish. A closed, merged,
inaccessible, or ambiguous explicit target is not replaced by a different pull
request — Work preserves the completed work and reports what is needed to
continue.

Work never selects a model at activation: each role's model comes from the
installation — the generated agent profiles on OpenCode, or the preference
file on per-spawn hosts (where `--profile NAME` selects the named preference
file). See [model configuration](../../guides/model-routing.md).

The examples use conceptual slash syntax; select the installed skill or use the
client-specific invocation described in [setup](../../setup.md). Work starts
only when explicitly invoked. The invoking session coordinates the task; on
OpenCode an optionally configured coordinator runs it in the current session
on the `agenticale/coordinator` profile from the first turn, and without one
there is no separate coordinator agent to choose.

## When to use it

Use Work for a bounded feature, bug fix, investigation that should produce a
concrete recommendation, or review feedback on a pull request. It is a good fit
when the task can be divided into clear implementation and review steps.

Work also finishes existing work: with no task text it adopts coherent changes
already on your branch or in your working tree, and after a same-session
`/review` it uses that review's findings and scope directly. In either case it
enters at the first necessary step — review, focused fixes, and delivery —
instead of re-implementing what already exists. An explicit request can begin
that entry with a deep review of the existing branch changes, before any
implementation.

## Model configuration

Work never selects a model at activation. Each role gets its model from the
installation: on OpenCode the generated `agenticale/<role>` agent profiles
carry the model (with its reasoning variant) from install time, and on other
hosts (plugin or standalone installs) the skill's "Model configuration (this
installation)" section documents the optional preference files —
`<project-root>/.agenticale/preferences.md` and
`~/.agenticale/preferences.md` — resolved per concern (role lines, `## Work`,
and `## Autonomous`; no merging within a section, so a project file with only
`## Autonomous` does not shadow personal settings). `--profile NAME` selects
`preferences.NAME.md` project-first instead. A missing preference file is
normal. See
[model configuration](../../guides/model-routing.md).

The preference file's top-level `## Work` section can set Work's
worker-round allowance (default 24); see
[Work worker-round allowance](../../guides/model-routing.md#work-worker-round-allowance).

## How a change request moves through Work

The coordinator reads the project instructions and current changes, then
briefly assesses what the request would touch: sources other actors can also
mutate, side effects that would survive an interruption, concurrent humans,
and compatibility surfaces. It inspects only as much as a concrete
uncertainty requires — a small question is answered with a direct read, and a
focused exploration round runs only when the question needs its own context,
with one question and a stop condition. No discovery round is mandatory, and a
question about subtle semantics is not automatically a fit for the `explore`
role. It then sends a compact task packet to an implementation agent. Each implemented slice converges at the lowest sufficient tier: a clearly
mechanical change closes by its deterministic check (Tier 0), routine slices get
an independent `review` (Tier 1), and high-risk slices warranting an
integration-level audit use one `review-deep` standing in as the slice gate
(Tier 2). Before finishing or PR delivery with product changes (skipping
investigation-only or zero-change runs), the complete changeset passes a
fresh-context acceptance review assessing merge readiness, stepped up one tier
above the highest tier required during implementation (`Tier 0 → review`,
`Tier 1 → review-deep`, `Tier 2 → review-deep` — already satisfied if an
un-invalidated review at that tier already covers the full changeset). The
coordinator routes review findings through the shared implementation policy,
verifies the result, and delivers it according to your request.

### Advanced reference: detailed flow

The compact flow in [At a glance](#at-a-glance) is enough for most tasks. The
two diagrams below expand it: the first covers exploration, tier selection,
and acceptance; the second covers how blocking findings close.

```mermaid
flowchart TD
    Task[Task] --> ExploreNeeded{Explore first?}
    Task -->|"initial deep review requested (entry)"| NamedRangeAudit["Deep review of the user-named range (initial audit of existing changes: merge-base to working tree when unnamed) · review-deep role"]
    NamedRangeAudit --> ExploreNeeded
    ExploreNeeded -->|Yes| Explore[Focused exploration · explore role]
    ExploreNeeded -->|No| Implement[Routine implementation · implement role]
    Explore --> Implement
    Implement --> Mechanical{Clearly mechanical?}
    Mechanical -->|Yes| DeterministicCheck[Deterministic check · Tier 0]
    Mechanical -->|No| Level{High risk warranting an integration-level audit?}
    Level -->|Yes| DeepSlice[Deep review stands in for slice · Tier 2 review-deep]
    Level -->|No| Review[Independent review · Tier 1 review]
    DeterministicCheck -->|pass| RiskWarrants{Risk warrants a review?}
    DeterministicCheck -->|fail| FixCheck[Implement remediation · implement or implement-hard]
    FixCheck --> DeterministicCheck
    RiskWarrants -->|Yes| Level
    RiskWarrants -->|No| SliceAccepted[Slice accepted]
    DeepSlice -->|gate passed| SliceAccepted
    Review -->|gate passed| SliceAccepted
    SliceAccepted --> MoreSlices{More slices useful?}
    MoreSlices -->|Yes| Implement
    MoreSlices -->|No| AcceptanceReuse{Passing independent review<br/>at required acceptance tier<br/>covers complete, unchanged<br/>deliverable?}
    AcceptanceReuse -->|Yes| Checks[Acceptance checks and report]
    AcceptanceReuse -->|No| AcceptanceTier{Highest tier required<br/>during implementation?}
    AcceptanceTier -->|Tier 0 only| AcceptReview[Acceptance review · Tier 1 review]
    AcceptanceTier -->|Tier 1 or Tier 2| AcceptDeep[Acceptance review · Tier 2 review-deep]
    AcceptReview -->|passed| Checks
    AcceptDeep -->|passed| Checks
```

Reuse is distinct from slice coverage: a review that covered only a slice,
or that a later product change invalidated, does not satisfy acceptance.
When reuse does not apply, missing acceptance coverage is Tier 1 if
implementation required Tier 0 only, and Tier 2 if it required Tier 1 or
Tier 2. Tier 2 is the ceiling, not a bypass — a Tier 2 slice review alone
still requires a Tier 2 acceptance review of the complete deliverable.

Work uses the [shared routing policy](https://github.com/alefranz/AgenticAle/blob/main/skills/work/references/rounds.md#routing-policy).
It routes mechanical, routine, straightforward work and remediation to
`implement`, complex work to `implement-hard`, and unclear approaches through
consultation before implementation. All implementation and remediation rounds
consume the same worker budget.

Every review uses the same findings gate:

```mermaid
flowchart TD
    Review[Review] --> Findings{Blocking findings?}
    Findings -->|No| AllClosed
    Findings -->|Yes| Fix[Implement remediation · implement or implement-hard]
    Fix -->|mechanical iterative finding| Check[Deterministic check]
    Check -->|pass| AllClosed{All iterative blockers closed?}
    AllClosed -->|no| Fix
    AllClosed -->|yes| Accepted[Accept this review]
    Check -->|fail| Fix
    Fix -->|judgmental finding| Review
```

After an initial full-deliverable acceptance pass finds blocking issues and
remediation lands, follow-up acceptance runs as a **scoped confirmation pass**
at the existing high-water tier — verifying each cited finding ID, targeted
regressions on the remediation diff, and deterministic exit checks without
reopening unchanged areas or launching fresh sweeps over historical notes. A
deterministic check can close an iterative mechanical finding, but it cannot
replace independent acceptance confirmation after a product change.

When a review reports multiple blocking findings, every blocker must close
before the review is accepted: a mechanical finding by its deterministic
check, a judgmental finding by an independent re-review — a passing check
alone never accepts while another blocker is still open. A re-review closes
the loop over the earlier report: each prior finding is
reported by ID as fixed, partially fixed, still open, or regressed, with new
defects kept separate from the consequences of an earlier unresolved issue.
When the acceptance involves recovery or interruption behavior, the evidence
comes through the real user entry or command selection that reaches that path,
including the interruption boundary around its external side effects — not
internal method tests alone. Targeted checks bound each slice; full-suite and
publishing checks belong to the integration boundary.

Work gives each task a default allowance of **24 worker rounds** for
exploration and implementation, including remediation (overridable via an
explicit invocation instruction or the `## Work` section of the preference file).
It is available budget, not a work target: Work finishes as soon as your
requested outcome is complete, and leftover allowance is not spent on extra
rounds. Splitting or replanning never replenishes consumed counts.

Productive remediation loops continue unattended within the worker backstop up
to **3 remediation cycles per slice** and **2 remediation + scoped-confirmation
cycles for acceptance**: Work never stops an implementation → verify →
re-review loop prematurely before those caps while genuine defects are closing.
Instead, every 4 worker rounds on the same task or slice (and sooner on 2
consecutive stalled or oscillating cycles), the coordinator reassesses:
1. **Progress:** whether cycles are converging, or stalling, oscillating across
   fixes, or hitting **reviewer style drift** (all functional checks pass, yet
   reviews keep opening purely stylistic or wording blockers).
2. **Complexity and routing:** route remaining mechanical, routine, or
   straightforward work to `implement`, and complex work to `implement-hard`;
   use consultation when the approach is unclear or the design has failed.
3. **Strategy and consultation:** whether repeated root-cause invariant
   failures need a strategy shift, re-slicing, or a bounded read-only `consult` /
   `consult-hard` instead of another local patch.
4. **Settlement or stop:** purely stylistic drift after functional checks pass
   is classified as non-blocking nits (confirmed once if ambiguous); Work stops
   incomplete and asks you when reassessment cannot restore progress or when a
   remediation cap is reached with blockers still open.

Every review must be justified by changed evidence, a required slice or
progressive acceptance review, bounded interrupted-review recovery, or an
explicit user request — never a review-only loop over unchanged code. The worker
budget gates worker dispatch only: any pending required slice or acceptance
review of the last allowed worker still runs at zero worker budget.

When the allowance is exhausted or unresolved non-convergence stops the loop, Work stops
without another worker round, reports what is completed and blocked, offers
next options (e.g., `+N` extra rounds, replan, or stop preserving work), and
carries a self-contained copyable continuation prompt (including exact delivery
target when `--pr` is active).

Cold-path capabilities — PR delivery (`pr-delivery.md`), multi-slice
decomposition (`decomposition.md`), and measurable optimization (`--outcome` →
`outcome-evaluation.md`) — are loaded on demand only when used.

Each slice converges at its lowest sufficient tier before Work moves to the
next one. Before delivery or finish with product changes, progressive
independent assurance runs a fresh-context acceptance review over the complete
changeset stepped up one tier above the highest tier required during
implementation (`Tier 0 → review`, `Tier 1 → review-deep`, `Tier 2 → review-deep`,
with no escalation beyond the highest configured tier). An earlier review
already satisfies acceptance if it covered the complete changeset at the
required tier and was not invalidated by subsequent edits — for instance, a
single high-risk slice whose standing-in `review-deep` passed clean with no later
edits, or an initial explicit `review-deep` request that stayed clean.
A deterministic check can close an iterative mechanical finding, but it
does not replace independent confirmation after acceptance remediation:
after an acceptance pass finds blockers and remediation lands, a scoped
confirmation pass at the changeset's required acceptance tier still
confirms each cited finding by ID, targeted regressions, and the
deterministic acceptance checks. Judgemental findings likewise return
through normal fix routing (converging cheaply first if substantial) and
close via that scoped confirmation pass. Non-functional prose polish or edge-case hairsplitting
in internal design/spike notes when behavior and acceptance checks pass stay
non-blocking nits.
An investigation-only request ends after exploration with findings and a
recommended next step. Work opens a pull request only when you explicitly
request PR delivery (committing cleanly only after acceptance passes); otherwise
it reports what it checked and any limitations.

## Progress narration

Before the first assignment, the coordinator explains the intended outcome and
first step. Subsequent updates link the last result to the next step. For example:

> The checks passed, but verification found that the rename breaks migration
> from older installs. I'm assigning a focused fix to preserve those paths.

Then, once that fix has been checked:

> The migration fix passes the targeted checks. An independent reviewer will
> now check the full change, including compatibility with older installs.

These updates explain the purpose of each assignment, significant trade-offs,
and what remains uncertain. Model names and routine round counters stay out of
the normal updates. A model-configuration limitation is explained when it
affects the work; an approaching budget limit is called out when it constrains
the next step. You can ask for model choices or configuration details when
useful.

This makes the main conversation a readable account of the work, with detailed
subagent activity available according to the client's interface. Where that
activity is collapsed, the progress updates let you follow the task without
opening every subtask. The skill controls the summaries, not the client's layout.

Narration adds tokens. The deliberate trade-off is a few sentences at meaningful
transitions to make decisions and verification easier to follow; the cost varies
with the task and number of rounds. Code shows the resulting behavior, while
these updates can explain why an approach changed, which trade-offs mattered,
and what was checked. They complement the diff and test evidence, and help you
decide where a closer look is worthwhile.

## What to provide

Describe the outcome you want, the relevant behavior, and any constraints that
affect the solution. Include a reproduction, expected result, or acceptance
examples when they clarify a bug or feature. Work reads the current checkout
and any applicable `AGENTS.md` instructions, so point out files or context that
are outside the repository when they matter.

For an investigation, say whether you want a recommendation or an implemented
fix. For pull request delivery, include `--pr` (or `--pr=<PR URL>` to target an
exact existing pull request) or clearly ask Work to commit and push the task's
updates to a pull request. Without that request, changes stay uncommitted in
the current branch by default.
For a named preference file, include `--profile NAME` or give an unambiguous
instruction — the selected file stays fixed for that activation, and a fresh
activation without a selector uses the ordinary preference file. See
[model configuration](../../guides/model-routing.md#other-hosts-the-preference-file).
For a measurable objective you want evaluated — not just mentioned — include
`--outcome`; a number or performance goal in the task text alone stays ordinary
context and never starts the protocol.
Work asks for your input when a meaningful behavior choice is unresolved,
required information is missing, a pull request destination is ambiguous, or
existing user edits overlap the requested change and cannot be safely attributed.

If the host explicitly reports provider quota or rate-limit exhaustion, Work
stops and reports the affected role, evidence, partial work, unchecked work, and
any supplied retry information. It preserves partial changes and does not
automatically retry, wait, switch models, or create durable recovery state.
Missing output or generic network, authentication, billing, or `429` errors
alone do not establish quota exhaustion. This stop is separate from an
allowance stop above. See
[troubleshooting](../../guides/troubleshooting.md#provider-quota-exhaustion).

## What you receive

Work returns the implemented change, relevant verification results, and any
remaining limitations. [Progress narration](#progress-narration) keeps the
decisions visible along the way, and an incomplete stop ends with the
copy-pasteable continuation prompt. If you request a PR, it prepares the change for review
and returns the PR link. If the task is investigation-only, it returns the
findings and a concrete next step.

## Session usage summary (OpenCode)

Add `--stats` to a `/work` invocation to ask for a session usage summary in
the final report. It is opt-in per invocation, and it is supported on the
OpenCode surface only; on another client the report says the option is
unsupported.

The summary covers the coordinator session and every child session it
spawned: overall duration, a per-session table with the agent, model, and
token counts (input, output, cache read and write, reasoning), totals, and a
per-provider breakdown with cost. It reads the session data through the
OpenCode API with read-only queries — it makes no model calls and changes
nothing.

When the summary is produced, the final report includes it verbatim as its
last section, in a fenced text block with the same fixed structure as the
sample below. The single defined exception: when the per-session table has
more than 15 rows, the report shows only its first 15 rows, followed by a
`… N more sessions omitted` line; the header, totals, and per-provider
breakdown stay complete.

This is a sample report from a multi-session run. The session identifier
and task titles are shortened and illustrative, and the model names are
currentized for illustration only — they do not come from a live run with
those models. The report structure and numeric usage values are recorded
from the original real run:

```text
Add CSV export for the report table
Coordinator: build on local-llama/qwen3.8-27b (medium)
Session: ses_...
Duration: 18m 44s
Sessions: 5

Agent                   Task                                 Model                                 In     Out    Cache R  Cache W  Reason      Total  Cost
build                   Add CSV export for the report table  local-llama/qwen3.8-27b (medium)  58,532  23,512  1,350,400        0       0  1,432,444  0.00
  agenticale/implement  Implement the CSV export slice       local-llama/qwen3.8-27b           61,811  20,146  1,242,498        0       0  1,324,455  0.00
  agenticale/review     Review the CSV export changes        openai/gpt-6.2-sol                23,749     775     65,536        0     220     90,060  0.00
  agenticale/implement  Implement the review findings              local-llama/qwen3.8-27b           11,969   3,578     88,429        0       0    103,976  0.00
  agenticale/review     Re-review the fix                    openai/gpt-6.2-sol                 5,610     968     40,320        0      15     46,898  0.00

Totals (Total excludes Reasoning, which may already be counted in Output):
Sessions   : 5
Input      : 161,671
Output     : 48,979
Cache read : 2,787,183
Cache write: 0
Reasoning  : 235
Total      : 2,997,833
Cost       : 0.00

BY PROVIDER
Provider     Sessions       In     Out    Cache R  Cache W  Reason      Total  Cost
local-llama         3  132,312  47,236  2,681,327        0       0  2,860,875  0.00
openai              2   29,359   1,743    105,856        0     235    136,958  0.00
```

## Task-framing consultation

Add `--consult` when you want an independent recommendation on what to build and
how to approach it before implementation starts. It runs after a brief
inspection so the consultant has real context, then dispatches a read-only
consult round in its task-framing mode: it challenges the framing and returns
one recommendation with proposed scope, acceptance criteria, an approach, and
any consequential unresolved choices.

Work incorporates the recommendation, asks you only about the choices that
genuinely need your input, and then continues the normal implementation and
review flow — there is no separate approval checkpoint. `--consult` is opt-in:
without it, consultation stays optional. It consumes the single consultation
allowance per task, so it combines with `--pr` but cannot also trigger a
later focused-decision consult in the same run. You keep control over
scope and preferences: the coordinator still owns the final task definition, and
the consultation recommends rather than deciding for you.

A consult is not only for stuck loops: one bounded focused decision — a
clear, direct, complex choice — can warrant an independent second opinion
before Work commits to it. Where your installation configures the optional
`consult-hard` route, a decision with conflicting evidence, interacting
constraints, or a costly reversal uses it directly; it is read-only, carries
the same consult contract, and consumes the same single consultation
allowance. Unconfigured, the decision runs on `consult`.

## Outcome-driven evaluation (opt-in)

Add `--outcome` when the task carries an explicitly requested measurable
objective — for example, a speed-up target measured with a named benchmark.
It is a bare leading option like `--stats`: it takes no value, combines with
`--pr`, `--consult`, and `--stats` in any order, and does not change model
configuration. Without it, a number or performance goal in the task text is
ordinary context and the task proceeds exactly as today.

When it is present, Work pre-registers a lean outcome card before any
implementation: the objective, the metric (direction and units), the
instrument, the measured baseline on a pinned ref, the acceptance criteria,
the constraints that must not regress, the noise policy, the iteration budget
(bounded by the existing worker-round allowance, not a new one), and the stop
conditions. If a required field is blank, Work asks instead of iterating. Once
established, the objective, the measurement procedure, and the acceptance
criteria are not changed silently to make a candidate look successful; a
material change is a new card version that requires your explicit approval.

Work then drives one candidate at a time through the existing rounds, runs the
agreed instrument under the same conditions as the baseline, and compares every
candidate against the original pinned baseline, never a moving best. The
applicable gate is unchanged: a candidate that meets the metric but fails its
applicable gate — a blocking review finding, or a failed deterministic check —
is not reported as done, and after any outcome-affecting fix it is re-measured
before the outcome can count. A delta
inside the noise policy is reported as inconclusive, never as a win, and no
statistical confidence is invented. There is no generic verdict script: the
measurement is a reproducible command or test, preferably an existing project
instrument, and Work interprets the recorded evidence against the
pre-registered criteria.

The final report distinguishes three states and says which holds — **outcome
achieved** (the measurement criteria were satisfied), **correctness verified**
(the acceptance checks and the applicable gate passed), and **task
completed** (both) — along with the baseline and final measurements, the
method and noise, the attempts made including rejected and inconclusive
candidates, and the remaining limitations.

## Implementation source

This guide explains the user-facing workflow. The authoritative instructions
are the [Work skill source](https://github.com/alefranz/AgenticAle/blob/main/skills/work/SKILL.md),
[shared round contract](https://github.com/alefranz/AgenticAle/blob/main/skills/work/references/rounds.md),
and [implementation task contract](https://github.com/alefranz/AgenticAle/blob/main/skills/work/references/tasks/implement.md).
Installation remains in the [setup guide](../../setup.md);
architecture and runtime support remain in the canonical
[architecture](../../architecture.md)
and [runtime compatibility](../../runtime-compatibility.md)
references.
