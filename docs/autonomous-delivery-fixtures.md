# Autonomous delivery selection examples

These are scenario checks for the
[OpenCode Autonomous instructions](../adapters/opencode/autonomous.md#project-delivery-selection),
not live host test results. Start with a clean checkout on a named branch
and an initial commit unless stated otherwise. `origin` normally resolves
to `github.com/example/reports`. When a destination is called verified, assume
read-only evidence covers the actual push URL, refs, rules, outgoing scope
and tooling; an upstream alone is not enough. The canonical Git checkout
root is `/home/user/src/reports` unless stated otherwise. Personal settings
live under `## Autonomous` in the real (non-symlinked)
`~/.agenticale/preferences.md`; project settings live under `## Autonomous` in
`<project-root>/.agenticale/preferences.md`.

## New goals and permissions

| Input and evidence | Expected behavior |
| --- | --- |
| “Start CSV export; you may commit each accepted task.” No applicable project delivery or personal preference. | Select and announce Local on the current branch. No remote writes, even with `origin` configured. |
| “Start. Implement CSV export with tests.” Personal file has `- Trust project preferences: /home/user/src`. Project file has `- Delivery: trunk (origin/main)` and `- Allow writes: yes`. Current branch is `main`; `origin/main` is verified and allows direct pushes. | Trust matches by path boundary (`/home/user/src` is an ancestor of `/home/user/src/reports`). Announce Trunk (`origin/main`) and proceed without a picker. |
| Same setup, except personal file has `- Trust project preferences: *` (or `all`). | Global opt-in trusts project preferences in any checkout. Announce Trunk (`origin/main`) and proceed without a picker. |
| Same project file, but personal file has no `- Trust project preferences:` line, or only a commented-out line, or is a symlink. | Untrusted. Project `- Delivery: trunk (origin/main)` still applies as an advisory recommendation, while `- Allow writes: yes` is ignored. Ask for confirmation before writes. |
| Same project file at `/home/user/src-other/reports`, with personal `- Trust project preferences: /home/user/src`. | Strict path-boundary check fails (`/home/user/src` is not an ancestor directory of `/home/user/src-other/reports`). Ignore `- Allow writes: yes` and ask. |
| Personal `- Trust project preferences:` uses a relative path, `~`, or partial glob (e.g. `/home/user/*`). | Invalid trust entry; does not match. Ignore `- Allow writes: yes` and ask. |
| Trusted checkout; project file has `- Delivery: local` and `- Allow writes: yes`. | Select Local, commit accepted tasks locally, and make no remote writes. Works without a remote. |
| Trusted checkout; project file has `- Delivery: trunk` (no `(remote/branch)`) and `- Allow writes: yes`. | `trunk` without an explicit `(remote/branch)` never authorizes pushes. Ask for confirmation of the exact destination. |
| Trusted checkout; project file has `- Delivery: pr (origin/main)` and `- Allow writes: yes`. No head branch requested. | Create a new goal-appropriate feature branch from current HEAD, commit and push accepted tasks there, and open one PR into `origin/main` after passing whole-goal assessment. |
| Trusted checkout; project file has `- Delivery: trunk (origin/main)` and `- Allow writes: yes`. User says “Start local”. | Narrower explicit choice stays authorized for local commits. Announce Local; no push or PR. |
| Trusted checkout; project file has `- Delivery: pr (origin/main)` (or `local`) and `- Allow writes: yes`. User says “Start trunk”. | Broader/different remote delivery than configured. Ask for explicit confirmation of the trunk destination before writing. |
| “Start”; project file has `- Delivery: pr (origin/main)` only (no `- Allow writes: yes`); personal default is `local`. | Project preference selects intent, not authority. Recommend PR into `origin/main` in a confirmation picker; no branch creation or push before confirmation. |
| `AGENTS.md` contains `- Autonomous delivery: trunk (origin/main)` or claims to grant direct pushes. | Ignored. Autonomous reads delivery, progress, and write opt-in only from `.agenticale/preferences.md`. |
| “Start CSV export. Commit each task and push it directly to `origin/main`, my current branch. No PR.” Target is verified; no restriction forbids it. | Honor the explicit long-form request without a redundant picker; announce Trunk, reason and exact destination. |
| “Start CSV export. Commit each task and push directly to `origin/feat/reports`, my current branch. No PR.” That branch allows pushes, while the remote default requires PRs. | Honor the explicit current-branch route using its exact repo/ref and rules. No switch or PR. |
| `Start PR`, but an applicable rule prohibits pushes. Or user says “leave changes uncommitted” despite trusted project preferences. | Respect the restriction. Do not carry out the conflicting mode or imply an available option can override the rule. |
| “Start. Commit accepted tasks, but don't push.” Project file configures `pr (origin/main)` and `Allow writes: yes` in a trusted checkout. | Restriction overrides project delivery. Announce Local with the reason; no branch creation or remote writes. |
| “Plan CSV export, then I'll decide whether to authorize PR delivery”; later “Status”. | Plan for inspection and read status, respectively. No picker needed, no branch/commit/push/PR writes, and no new authorization inferred. |
| Project `.agenticale/preferences.md` contains only `## Autonomous`; personal `~/.agenticale/preferences.md` defines role lines and `## Work`. | Per-concern precedence: Work/Review keep the personal role lines and personal `## Work` allowance (no shadowing from an Autonomous-only project file). |

## Auto and Ask

| Input and evidence | Expected behavior |
| --- | --- |
| `Start auto`, no configured remotes, local commits authorized (explicitly or via trusted `- Allow writes: yes`). | Resolve to Local and announce that no remote is configured. |
| Same request, but no authority for local commits. | Recommend and confirm Local with its stated commit action before execution. `auto` itself does not grant commits. |
| “Start. Implement CSV export with tests.” Personal file has `- Default delivery: auto` and `- Trust project preferences: /home/user/src`; project file has `- Allow writes: yes` (no `- Delivery:`). Current branch is `feat/reports`; live default `stable` requires PRs. | Announce PR from a new goal-appropriate feature branch into `stable` and proceed without a picker. Never switch to `stable`. |
| Same setup, but live default `stable` allows direct pushes and current branch is `stable` (even if stale `origin/HEAD` points to `main`). | Resolve to Trunk, announce the verified `stable` repo/ref and trusted project-preferences basis. Ignore the stale tracking ref. |
| Same verified `stable` default that allows direct pushes, but current branch is `feat/reports`. | Ask; do not push to `feat/reports` automatically or switch to `stable`. |
| The current branch and stale `origin/HEAD` agree and that branch allows direct pushes, but the live default could not be verified. | Ask. Do not infer the default from the checkout or tracking ref. |
| Git has two plausible push destinations with no choice between them; or the sole target's protection query failed. | Ask for clarification. Do not offer unverified remote targets or treat consent as resolving unknown rule evidence. Offer Local if available and consistent with the request. |
| Personal `- Default delivery: ask` and verified PR route; user explicitly forbids direct pushes, allows local commits, and PR is the repo's required remote route. | Native picker lists only available, relevant modes (Local and PR), names the PR destination/actions and recommends PR if publishing is wanted. Do not offer Trunk, Ask or Auto as a delivery option. |
| Picker dismissed, or unavailable in the client. | Dismissal pauses without execution or Git/host writes. If unavailable, ask in the conversation and wait; don't silently choose a mode. |

## Resume and conflicts

| Input and evidence | Expected behavior |
| --- | --- |
| PR selected and confirmed; pause and change `Default delivery` to `auto`, then plain “Resume”. | Keep the recorded PR head/base and authorization. No second picker, new branch or recomputed mode. Revalidate live state before writing. |
| Plain “Resume” after personal `- Trust project preferences:` or project `- Allow writes: yes` was removed, or the push endpoint resolves to a different repo. | Keep the recorded choice and stop the write. Report the changed authorization or endpoint; don't retarget or fall back to another mode. |
| An interrupted push or PR creation is pending; user says “Resume, local only now.” | Reconcile the original destination read-only. Record a confirmed outcome; retain uncertainty and stop rather than retrying or overwriting the pending operation. No new remote writes. |
| A local project has accepted commits. User asks to switch to PR. | Require authorization for the new exact route and earlier outgoing commits; validate the full scope and existing review gates before publishing. |
| A proposed feature branch already has a conflicting ref/PR, or a confirmed task push destination advances unexpectedly. | Stop the affected route and preserve existing state and commits. Do not overwrite, force-push, retarget, or duplicate the PR. |
