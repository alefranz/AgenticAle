# AgenticAle preferences (starter)

<!--
Copy-pasteable starter for the optional AgenticAle preference file.

To use it:
1. Copy this file to <project-root>/.agenticale/preferences.md (one
   project) or ~/.agenticale/preferences.md (personal). For Work and
   preference-file model routing, the project file wins; the files are
   never merged. Autonomous reads its section only from the personal file.
2. Replace each <placeholder> with a real model name from your host's live
   model listing (or one you know your account exposes), then uncomment
   the lines you want. The `configure` skill can discover the names with
   you and propose the exact content before anything is written.
3. As shipped, every assignment below is commented: this file makes no
   assignments. A missing or empty preference file is a valid
   configuration — every role inherits the host's session model.

Host notes:
On OpenCode, role lines in this file do NOT apply — models are fixed in
the generated agent profiles at install time. Use the configure skill (or
the installer's --models option) to change them. The ## Work section applies
to Work on OpenCode. The ## Autonomous section is for the OpenCode Autonomous
agent only and is edited by hand, not by Configure.
On Antigravity, only the fixed enum values inherit, flash_lite, flash, and
pro are valid model selections, and no #variant/effort is accepted.
On hosts without per-child effort control, omit the #variant suffix.
Value forms: `- <role>: <provider/model[#variant]>` (combined), or the
legacy `- <role>: <model>` / `- <role>: <model>, <effort>`. Use one form
per line. Variants: low, medium, high, xhigh, max — where the host
supports them.
Role routing has no tiers, runtime sections or merging.
There is no coordinator key; the host owns the session model.
-->

<!--
Cheap, fast, capable models for discovery and routine work (low–medium
variant where the host supports effort):
-->
<!-- - explore: <provider/model#variant> -->
<!-- - implement: <provider/model#variant> -->

<!--
Strong reasoning for risk-visible implementation and fixes (high/xhigh
where supported):
-->
<!-- - implement-hard: <provider/model#variant> -->

<!--
Strongest reasoning for independent review and consultation (high/xhigh
where supported):
-->
<!-- - review: <provider/model#variant> -->
<!-- - review-deep: <provider/model#variant> -->
<!-- - consult: <provider/model#variant> -->

<!--
Optional route — unlisted by default. When consult-hard is not listed, the
shared routing policy dispatches `consult` with its existing assignment: a defined fallback,
not an error. Uncomment it only to opt in. A listed route the host cannot
honor surfaces a limitation — it is never silently substituted.
-->
<!-- - consult-hard: <provider/model#variant> -->

## Work

<!--
The Work worker-round allowance: a positive integer, default 24 when
absent. An explicit entry here overrides the default. It is how many worker
rounds are available to a Work task, not how many must run. Work-only:
Autonomous Mode keeps its own budgets. An invalid value is an actionable error,
never silently defaulted or clamped. A change applies to new Work
invocations; an active invocation keeps the allowance it read at
activation.
-->
<!-- - worker rounds: 24 -->

## Autonomous

<!--
Optional, only in ~/.agenticale/preferences.md. The default selects a
mode (local, trunk, pr) or strategy (ask, auto) for new goals; it does not
authorize writes. A goal's explicit choice or project recommendation
overrides it. With no applicable choice, use local once commits are authorized.
The optional local commit grant must name the exact canonical absolute Git
checkout root. It covers accepted task commits there, not other worktrees,
branch creation or remote writes. Remote grants are separate opt-ins that
never authorize local commits. Uncomment only the grants you intend, replacing
the checkout path or OWNER, REPO and the example branches. No aliases or
wildcards. A PR grant covers the exact feature head and PR base, not a direct
push to the base. If no head was requested, a single available granted head
can supply the new feature branch. No grant overrides restrictions.
Autonomous and Configure never set these lines.
-->
<!-- - Default delivery: auto -->
<!-- - Allow Autonomous local commits: /absolute/path/to/checkout -->
<!-- - Allow Autonomous direct pushes: github.com/OWNER/REPO#refs/heads/main -->
<!-- - Allow Autonomous PR delivery: github.com/OWNER/REPO#refs/heads/feat/csv-export -> github.com/OWNER/REPO#refs/heads/main -->

<!--
Packaging: this authored root copy is the canonical starter. The build
copies it verbatim into every packaged output at
skills/configure/references/preferences.example.md (configure/references/
preferences.example.md in a standalone skills install), so plugin,
standalone, and OpenCode installs reach it install-relative; the configure
skill and the model-configuration fragment point at that packaged copy.
-->
