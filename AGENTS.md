# Working in AgenticAle

For tasks that improve the skills' capabilities, start with the authored core
below. Read the relevant source and its direct dependencies before expanding
discovery. This is a repository development convention; editing a skill does
not invoke its workflow.

## Source map

| Concern | Authored source |
| --- | --- |
| Everyday task workflow | `skills/work/SKILL.md` |
| Standalone branch review | `skills/review/SKILL.md` |
| OpenCode Autonomous agent | `adapters/opencode/autonomous.md`, `adapters/opencode/coordinator.md` |
| Shared rounds, task packets, review and fix rules | `skills/work/references/rounds.md` |
| Specialist behavior | `skills/work/references/tasks/*.md` |
| Supporting capabilities | `skills/source-code-lookup/SKILL.md`, `skills/pull-request-description/SKILL.md`, `skills/configure/SKILL.md` (with `references/discovery/`), `examples/preferences.example.md` |
| Flat model config and shared validation | `adapters/opencode/models.json`, `scripts/model-config.mjs` |
| Plugin preference file (fragment) | `adapters/plugin/model-configuration.md` |

Runtime bindings in `skills/work/references/runtimes/`, presentation metadata
in `skills/*/agents/`, `adapters/opencode/`, and build/install scripts are also
authored source, but concern integration. Inspect them when the task involves
that boundary or a core change depends on an actual runtime capability.

`plugins/agenticale/`, `dist/`, installed copies, and the catalogs at
`.github/plugin/marketplace.json` and `.agents/plugins/marketplace.json` are
derived artifacts. Never edit them by hand or use them as alternative skill
source. Do not search duplicate copies to understand core behavior.

## Runtime priorities

Prioritize functionality and usability on OpenCode. Other clients receive
best-effort support where sharing functionality is straightforward. Autonomous
is OpenCode-only. Keep its primary agent outside skills and slash commands.

## Keep discovery focused

- Start searches in the relevant `skills/<name>/` directory. Follow shared
  references only as needed. Keep the OpenCode app outside every skill and
  command distribution. Its public guide is `docs/skills/autonomous/index.md`.
- Read the relevant sections of `docs/architecture.md` for context. Setup,
  compatibility matrices, historical plans, reviews, and development handoffs
  are task-specific context, not required reading for every skill improvement.
- State the intended behavior and acceptance examples, then make the smallest
  coherent source change. Keep portable behavior in the skills and task
  contracts; keep host dispatch details in runtime bindings and adapters.
- Expand scope when evidence requires it. Report a runtime dependency precisely
  instead of inventing a capability or turning a core task into a harness audit.

## Extending the workflows

Prefer extending existing workflows around user outcomes. Add commands, flags,
roles, or persistent state only when they provide a distinct capability that
existing concepts cannot express clearly.

Every Markdown file under `skills/` that a workflow reads whole in one
operation must stay ≤ 45 KiB (46,080 bytes) — OpenCode truncates skill loads
and whole-file reads at 50 KiB — and the installed skill file (entry plus
appended preference fragment) stays under that band; `scripts/validate.mjs`
enforces the budget and the skills' link and anchor integrity.

## Prefer one current design

Backward compatibility and migration are project-wide non-goals unless
explicitly requested. Choose the simplest design that meets current needs,
even when it breaks previous behavior. When replacing a workflow, state layout,
config format, or path, remove the superseded code and update its callers,
tests, and documentation together. Avoid compatibility flags, aliases,
fallbacks, dual readers, and migration scripts kept solely for older versions.
During review, ask what current use case requires each retained alternative.

## Public and repository-only documentation

Public documentation is the explicit allowlist in
`docs/.vitepress/published-pages.mjs`. User-facing skill explanations live at
`docs/skills/<name>/index.md`; other files under `docs/` can be repository-only
technical notes, development records, or fixtures (for example, the older
`docs/autonomous.md`). A file's location under `docs/` does not make it public.

When behavior changes, assess both user-facing public documentation and
repository-only contributor, technical, or reference documentation for
relevance to their audiences. Update each affected document; a change may
warrant updating one, both, or neither, and details need not be duplicated
mechanically. Skill sources define behavior, while documentation explains it
for its audience. For links and publication checks, follow
[`docs/site-maintenance.md`](docs/site-maintenance.md); run `npm run docs:check`
when changing public site content.

## Core-only work and later convergence

When the user asks for "core only", "focus on skill content", or to defer
convergence, complete the authored capability change and its relevant checks.
Leave artifact regeneration, installer changes, cross-client integration, and
release documentation for the later convergence task unless explicitly included.
This scope applies to implementation and review alike; pass it to any agents
used by an explicitly invoked workflow.

Run `node scripts/validate.mjs` and `git diff --check`. For model-config changes,
also run `node scripts/test-models.mjs`; use relevant behavior examples or
fixtures for instruction changes. Add checks when needed to establish the
requested behavior. Build and installer checks belong to convergence when the
change does not concern those layers. Do not claim live runtime verification
from source validation alone.

Finish with the changed source, verification results, and a compact convergence
handoff: affected bindings or docs, artifacts to regenerate, remaining checks,
and any unresolved capability assumptions. Keep this in the task report unless
durable notes are requested. Core completion does not mean release readiness;
generated copies may intentionally lag until convergence.

Without a request to defer convergence, retain focused discovery and complete
normal integration. For a convergence or release task, use
`node scripts/publish-default-plugin.mjs` to regenerate the plugin and catalogs,
then run the full verification sequence in [CONTRIBUTING.md](CONTRIBUTING.md).
Do not install into a personal client profile as part of repository validation.

## Autonomous delivery

- Autonomous delivery: PR (origin/main).

Autonomous work in this project uses the `pr` delivery mode: work from a
new feature branch created from the current HEAD before implementation,
commit each accepted task locally, and push each accepted changed task to
that feature branch before starting the next task. Open one PR against
`main` only after the whole goal passes independent assessment, and only
when the assessed commit is confirmed at the pushed feature-branch head.
Never commit or push directly to `main`, never merge, and never force-push.

The line above is an advisory recommendation, not authorization. It does
not grant local commits, branch creation, pushes or PRs; Autonomous still
needs explicit per-goal authorization or a matching personal grant in
`~/.agenticale/preferences.md`. An explicit user choice for a goal
overrides this recommendation.

## Plugin versioning and PR delivery

When a PR changes the distributed plugin or its marketplace metadata, increase
`pluginManifest.version` in `scripts/build.mjs` relative to the target branch,
then regenerate the plugin and both catalogs. Never edit generated versions by
hand. Use a patch bump for fixes, a minor bump for new capabilities, and a major
bump for breaking changes (use a minor bump for breaking changes before 1.0).
Documentation-only changes do not require a bump. Explicitly core-only tasks
defer the bump and regeneration to convergence; include both in the handoff.

Before opening or updating an integrated PR, run the full CONTRIBUTING checks
and `node scripts/check-plugin-version.mjs --base <target-branch-ref>`. If the
target branch advances, update the branch and recheck the version before merge.
The stable `Plugin version` CI check must be required on the target branch.

GitHub releases follow successful CI on `main` when the plugin version increases.
The release automation tags that exact tested commit as `vX.Y.Z`; it does not
bump manifests after publishing. See CONTRIBUTING.md for setup and recovery.
