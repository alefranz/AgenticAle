# Contributing

This project is an experimental multi-client agent workflow bundle. Small,
focused changes with clear verification are easiest to review.

## Before a change

- Follow [AGENTS.md](AGENTS.md) for focused core development and the explicit
  core-only scope. Read the relevant skill source and architecture sections;
  defer packaging and cross-client convergence when requested.
- Keep Autonomous in the OpenCode adapter. Only the OpenCode bundle
  with a coordinator ships the primary Autonomous agent.
  Keep it out of skills, commands and other clients. See the
  [guide](docs/skills/autonomous/index.md).
- The two workflow skills are `skills/work` and `skills/review`;
  the three supporting skills are `skills/pull-request-description`,
  `skills/source-code-lookup`, and the user-invoked `skills/configure` setup
  skill. The OpenCode adapter lives under
  `adapters/opencode`, with the flat model config at
  `adapters/opencode/models.json`, the model-configuration fragment at
  `adapters/plugin/model-configuration.md`, and the shared module at
  `scripts/model-config.mjs`. Do not add retired-layout paths
  (`commands/`, `agents/autonomous/`, `skills/work-mode`,
  `skills/autonomous-mode`) at the repository root. The adapter-owned OpenCode
  command templates under `adapters/opencode/commands/` are part of the
  generated OpenCode binding, not the retired layout.
- Do not edit the generated plugin or catalog files under `plugins/agenticale/`,
  `.github/plugin/marketplace.json`, or `.agents/plugins/marketplace.json` by
  hand; regenerate them with `node scripts/publish-default-plugin.mjs`.
  Disposable `dist/` output remains uncommitted.
- Keep provider, model, machine, account, and project assumptions out of the
  installable bundle. The packaged model config is an inventory, not a
  verified account mapping.
- Update the README, setup, or architecture documentation when behavior or
  setup changes. Record live runtime results in `docs/runtime-compatibility.md`;
  do not mark a capability verified without a live pass.

## Verify

Use Node.js 20 or later for repository scripts. The documentation site requires
Node.js 24 or later. For an explicitly core-only task, use the scoped checks
and convergence handoff in [AGENTS.md](AGENTS.md#core-only-work-and-later-convergence).
For integrated changes and release readiness, run the full sequence in this order:

```sh
node scripts/validate.mjs
node scripts/test-models.mjs
node scripts/test-session-stats.mjs
node scripts/test-installer.mjs
node scripts/test-build.mjs
node scripts/test-plugin-version.mjs
node scripts/test-release-plugin.mjs
node scripts/publish-default-plugin.mjs --check
node scripts/check-plugin-version.mjs --base public/main
git diff --check
```

- `validate.mjs` checks the authored source of truth: 45 required files
  (including the flat model config at `adapters/opencode/models.json`, the
  model-configuration fragment at `adapters/plugin/model-configuration.md`,
  the adapter-owned coordinator and Autonomous bodies, the OpenCode-only
  `autonomous-state.mjs` helper, the `session-stats.mjs` helper, the
  configure skill's five discovery references, and the authored root
  preferences starter at `examples/preferences.example.md`), 5
  capability-neutral task contracts, 7 OpenCode adapter worker profiles plus
  the conditional coordinator entry, 3 OpenCode
  command templates, the absence of the retired layout, and sanitation.
- `test-models.mjs` covers the flat model configuration
  (`scripts/model-config.mjs`) and its build/installer behavior: validation of
  the flat role map (seven worker roles plus the optional coordinator session
  key), rejection of retired `fix` and `implement-easy` assignments, rendering
  of the OpenCode profiles from the flat config (six base workers always;
  `consult-hard` when configured and both OpenCode primary agents with a coordinator), the build state's `modelsSource`,
  the model-configuration fragment spliced into the plugin/standalone
  workflow skills (seven child keys, no coordinator assignment, no retired
  `deep-review` key, the combined `#variant` form and the legacy comma-effort
  form, metavariable-only examples, and the non-blocking no-file note), the
  absence of
  any routing artifact in build output, and the installer's ownership
  semantics for generated profiles.
- `test-session-stats.mjs` covers the work skill's session usage stats
  helper: the paginated session tree walk with the cycle guard, normalization
  of null and missing fields, totals (reasoning excluded from total), the
  per-provider grouping, duration and number formatting, and table rendering.
  `--live` additionally exercises the CLI against the running OpenCode server
  for the calling session, and skips cleanly when it is unavailable.
- `test-installer.mjs` covers the OpenCode and standalone
  installers, including ownership, uninstall directory cleanup, and per-role model
  selection (`--models PATH|PRESET` or `--no-model`) rendered into the
  generated profiles, in isolated temporary directories. It runs the
  installed Autonomous CLI through review, commit and push in disposable
  homes, checkouts and local bare remotes.
- `test-autonomous-state.mjs` exercises the helper's identity, privacy,
  state schema and lifecycle, revision checks, reviewed Git scope, exact
  push leases, and interrupted-operation reconciliation. The on-demand
  cross-platform workflow runs both suites on Windows and macOS.
- `test-install-wrappers.mjs` tests the POSIX wrapper with a local fixture
  server and verifies an installed Autonomous helper runs after the release
  archive has been cleaned up.
- `test-build.mjs` covers the four build output roots, per-role model
  rendering from the flat model config, argument behavior, and artifact drift.
- `publish-default-plugin.mjs --check` verifies the committed plugin and both
  catalogs are current.
- `check-plugin-version.mjs` compares the final distributed plugin and both
  catalogs with the target branch, ignoring only their version fields. Changed
  content requires a greater version; invalid versions and downgrades fail too.
  Use your target branch ref instead of `public/main` when it differs.
- `test-plugin-version.mjs` and `test-release-plugin.mjs` exercise version
  enforcement and release safety with isolated Git fixtures and mocked GitHub
  responses. They do not publish releases or change repository settings.
- `git diff --check` catches whitespace errors in the LF markdown files.

Installer tests use temporary directories and must not target a real OpenCode
profile. For a manual release check, follow `docs/smoke-test.md` (OpenCode) and
`docs/copilot-smoke-test.md` (Copilot). Standalone review
interpretation examples live in [docs/review-fixtures.md](docs/review-fixtures.md).
Autonomous delivery selection examples live in
[docs/autonomous-delivery-fixtures.md](docs/autonomous-delivery-fixtures.md).
Live model-configuration and workflow checks are recorded in
[docs/runtime-compatibility.md](docs/runtime-compatibility.md).

Please describe the problem, the chosen behavior, and the verification in a
pull request. Do not include credentials, private endpoints, generated build
output, or personal client configuration.

## Versions and GitHub releases

For a PR that changes the distributed plugin or marketplace metadata, bump
`pluginManifest.version` in `scripts/build.mjs` and run
`node scripts/publish-default-plugin.mjs`. Commit the generated plugin manifest
and both catalogs in the same PR. Use stable `MAJOR.MINOR.PATCH` versions: patch
for fixes, minor for new capabilities, major for breaking changes (minor for
breaking changes before 1.0). Documentation-only PRs need no bump. Core-only
tasks defer versioning to convergence, as described in AGENTS.md.

CI checks the PR's final package against its target branch, including after
review corrections at the same bumped version. Merge groups use their target
branch too; only pushes to `main` compare against the previous push. Pushes
to feature branches no longer trigger a direct CI run; the checks for that
work come from the associated pull request or merge group event. The `Node 24
/ windows-latest` and `Node 24 / macos-latest` checks are on-demand: run the
Cross-platform workflow (Actions tab or `gh workflow run cross-platform.yml`,
with `--ref <branch>` to test a feature branch) when cross-platform coverage
is needed, for example after installer or build changes.

In GitHub Settings → Rules → Rulesets, configure the rule for `main` to require
`Plugin version`
and the `Node 24 / ubuntu-latest` check, with branches up to date before merging
(or use a merge queue). This repository includes merge-group checks. The
windows and macOS `Node 24` checks exist only when the on-demand Cross-platform
workflow is run, so requiring them in the ruleset would force a manual run
before every merge. These repository settings are separate from workflow files:
merely adding a job does not prevent merging a failing PR. Recheck the bump
after updating the branch; two PRs must not publish different plugin contents
with the same version.

On a push to `main` in `alefranz/AgenticAle`, the release job waits for all CI
checks. If the version increased, it creates `vX.Y.Z` and a GitHub release with
generated notes at the exact tested commit. Only this job has `contents: write`;
it uses the built-in `GITHUB_TOKEN`, with no additional secret. Documentation
pushes and pushes in forks do not publish releases. The package and catalogs
are already committed before tagging; GitHub releases do not update them.

If publishing fails, rerun the failed job in the original CI run. A matching
existing tag and published release are safe to rerun. A tag pointing elsewhere
or an existing draft/prerelease causes a failure for investigation; automation
never moves tags or overwrites releases. Check repository Actions permissions
if GitHub denies creation. Automated release publishing still needs a live
post-merge pass; source tests use mocked API responses.
