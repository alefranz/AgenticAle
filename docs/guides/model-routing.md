# Model configuration

## The seven worker roles

AgenticAle gives each worker role its own model — and, where the host
supports it, its own reasoning variant. Six roles always exist; `consult-hard`
is optional and appears only when configured:

| Role | Used for |
| --- | --- |
| `explore` | Focused codebase and external-source discovery |
| `implement` | Mechanical, routine, and straightforward implementation and remediation |
| `implement-hard` | Complex implementation and remediation |
| `review` | Independent review of changes |
| `review-deep` | Integration-level audits |
| `consult` | Task-framing consultation and second opinions on one bounded focused decision |
| `consult-hard` | Optional: a focused decision with conflicting evidence, interacting constraints, or a costly reversal |

Work uses the [shared routing policy](https://github.com/alefranz/AgenticAle/blob/main/skills/work/references/rounds.md#routing-policy). It sends mechanical, routine, straightforward work and findings to `implement`, and complex work or findings to `implement-hard`. Unclear approaches go through bounded consultation before implementation; fundamental design failures get a fresh implementation assignment after the direction is settled. Initial work and remediation share the current worker budget.

How a role gets its model depends on the host:

- **OpenCode** — the models are fixed at install time and baked into the
  generated `agenticale/<role>` agent profiles. Dispatching the role *is* the
  routing; the workflow never resolves a model at activation.
- **Other hosts (Copilot, Codex, Antigravity)** — the workflows dispatch the
  role, and the role's model can come from one optional preference file you
  can edit at any time.

## OpenCode installer defaults

With no model flags, the OpenCode installer reads `adapters/opencode/models.json`.
The [Autonomous agent](../skills/autonomous/index.md) keeps your conversation
on local Glimmer. It delegates planning, each task and milestone assessment
to fresh Astra coordinator sessions.

| Roles | OpenCode model |
| --- | --- |
| `autonomous` | `local-llama/muse-glimmer-1.5#medium` |
| `coordinator` | `openai/gpt-6.3-astra#medium` |
| `review-deep`, `consult-hard` | `openai/gpt-6.3-astra#high` |
| `explore` | `local-llama/muse-glimmer-1.5#medium` |
| `implement` | `local-llama/muse-glimmer-1.5#high` |
| `implement-hard` | `openai/gpt-6.2-sol#high` |
| `review`, `consult` | `openai/gpt-6.2-sol#medium` |

Check `opencode models` for these
provider and model IDs before installing. Use a custom map if yours differ.
Qwen Code has a separate installer default.

## Getting started: the configure skill

The user-invoked [`configure`](../skills/configure/index.md) skill is the
guided path to a working configuration: on OpenCode invoke `/configure`, on
the other hosts use your client's explicit skill invocation. It is
explicit-only — it never starts on its own and never runs inside a workflow
round. It detects the actual host surface, discovers what your account
exposes (a live model listing where the host confirms one; otherwise it asks
you for names), proposes the exact content with you, and writes only after
you confirm the exact target path and content. Every proposed name comes from
live host evidence or from you; role mappings are labelled proposals to tune,
not verified rankings.

You can also configure by hand from the bundled starter,
[`examples/preferences.example.md`](https://github.com/alefranz/AgenticAle/blob/main/examples/preferences.example.md):
a copy-pasteable preference file with all seven roles documented, every
assignment commented, and the optional routes unlisted. Installed copies ship
it inside the configure skill (`configure/references/preferences.example.md`),
so it is reachable without a source checkout. Replace each placeholder with a
real model name your host exposes, then uncomment the lines you want.

On OpenCode, configure proposes a flat `--models` JSON plus a separately
confirmed installer rerun instead of preference-file role lines (below). The
preference file's `## Work` worker-round allowance is editable through
configure on every host, and a Work-only allowance edit needs no model
discovery.

## OpenCode: models are set at install time

The installer bakes the model configuration into the generated agent
profiles under `agents/agenticale/` in your OpenCode configuration directory:
the six base worker profiles always render, `consult-hard` renders only when your config lists it, and an optional
`coordinator` profile renders only when your config assigns the top-level
`coordinator` key. To include Autonomous in a custom map, assign both
session models. For example, this map lets the base workers inherit their
session model.

```json
{
  "autonomous": "local-llama/muse-glimmer-1.5#medium",
  "coordinator": "openai/gpt-6.3-astra#medium"
}
```

Omitting `autonomous` leaves it out of the installation. The installer
rejects an `autonomous` assignment without a `coordinator`.

```sh
# No model selection: the packaged default config is used
node scripts/install.mjs

# A flat per-role model config: a JSON file or a bundled preset
node scripts/install.mjs --models examples/local.json
node scripts/install.mjs --models openai

# Every role inherits the session model
node scripts/install.mjs --no-model
```

The `--models` value is a JSON object mapping role names to
`"provider/model[#variant]"` strings; a role you omit inherits the session
model. The bundled presets are `example`, `local`, `openai`, `gpt`, and `zen`
(the example files live in `examples/`). A flagless install (no `--models`
and no `--no-model`) uses the packaged default,
`adapters/opencode/models.json`. The `example` preset is a mixed-provider
inventory — it assumes every named provider, model, and variant is configured
on your account; it is an example, not a verified account mapping.

### The optional coordinator

The top-level `coordinator` key is a session assignment, not a worker route.
When it is present, the build generates one visible primary
`agenticale/coordinator` profile and binds the `/work` and `/review`
command entries to it (`agent: agenticale/coordinator`,
`subagent: false`): the command then runs in the current session on the
coordinator's configured model from the first turn. The `/configure` command entry always stays a
caller-session launcher, even with a configured coordinator: setup is a user
conversation, not a workflow round. Without a configured coordinator (or under
`--no-model`) the commands stay caller-session launchers: the session you
invoke them in coordinates on its own model. The installer never changes
`default_agent` or `opencode.jsonc`; the other hosts keep the invoking
session as the coordinator. On Qwen Code the coordinator works differently
than on OpenCode: a Qwen-direct value generates the flat
`agenticale-coordinator` agent file whose body the workflow adopts as the
coordinating session's posture, but the requested model only becomes
effective when the user selects it in the session (`/model <id>` or a
session default) — never a global `settings.json` rewrite. A codex-routed
coordinator value can never be a session model, so `qwen-install` refuses
such a config outright; the coordinating session then runs on its own
session model.

To change the models on an existing install, rerun the installer with a
different `--models PATH|PRESET` (or `--no-model`) configuration, adding
`--replace` when the generated profiles differ. OpenCode picks up the
refreshed profiles without an app restart: a running server reloads them
automatically after a save, and `/reload` forces a full reload; the next
fresh workflow invocation dispatches with the refreshed profiles. After the
install — and after any reinstall with a
different model configuration — the installer prints a ready-to-paste
verification prompt: an OpenCode session reads the generated profiles and
reports each role's model and reasoning variant (a profile with no model line
inherits the session model).

The installer's setup step (`node scripts/install.mjs setup`) can also create
a minimal personal `~/.agenticale/preferences.md` scaffold. On an OpenCode
installation the role lines in that file do **not** apply — the models are
fixed in the generated profiles — but its `## Work` section does.

### Optional routes: omitted versus missing

The workflow establishes whether an optional route is configured by reading
the installer's ownership manifest, `.agenticale-install.json`, in the
same configuration directory — read-only, at most once per activation,
whenever a needed optional assignment must be decided. The manifest records
the latest successful install's profile inventory, so the available profiles
alone cannot decide the case: an install that omitted `consult-hard`, one
that configured it but whose profile was later deleted, and one that omitted
it while leaving a preserved modified file behind can all look identical on
disk.

- An optional route whose entry is listed was configured in the latest
  successful install: a deleted or unreadable profile then blocks only that
  role's dispatch, reported with the installer rerun — never silently
  replaced by the base route. Deleting a profile file does not rewrite the
  manifest, so the entry stays.
- A valid manifest without the entry means the route was omitted at the
  latest successful install, and the defined base-route fallback applies —
  even when a modified profile file was preserved (`preserve-modified`) and
  still sits in the profiles directory. That leftover is unowned: the
  workflow never dispatches it, and deleting it changes nothing about the
  omission. A reinstall that still lists the route keeps the entry; with
  `--replace` it backs your modification up and regenerates the profile.
- If the manifest is absent (for example a manually copied install),
  unreadable, or ambiguous — another configuration scope also defines
  `agenticale/*` profiles — configured intent is not established: the
  workflow reports an actionable limitation instead of silently falling
  back or dispatching a present optional profile, and unrelated base roles
  continue. Rerunning the installer into the effective configuration
  directory restores the profiles and the manifest evidence.

The manifest never selects models; it only establishes which routes the
install configured.

## Other hosts: the preference file

On Copilot, Codex, and Antigravity (plugin or standalone installs), the
installed workflow skills carry a "Model configuration (this installation)"
section. It documents one optional Markdown preference file:

- `<project-root>/.agenticale/preferences.md` for one repository, or
  `~/.agenticale/preferences.md` for all repositories. Precedence is per
  concern (top-level role lines, `## Work`, and `## Autonomous`): when the
  project file defines a concern, it wins for that concern; otherwise the
  personal file applies, and entries within a concern are never merged across
  files (so a project file containing only `## Autonomous` never shadows
  personal role lines or `## Work`). Missing files are normal — they mean no
  customization. When the default lookup finds no role assignments in either
  file, the workflow adds one non-blocking note that every role inherits the
  session model, pointing at the `configure` skill and its bundled starter; a
  missing named `--profile` file remains an error.

The format is a list of direct role assignments, one per line. Each line is
either one combined `provider/model[#variant]` value, or the earlier
comma-effort form — both are accepted, and existing files keep working. The
`<...>` tokens below are placeholders, not usable assignments: replace them
with real names from your host's live listing (or ones you know your account
exposes) before use — the [`configure`](../skills/configure/index.md) skill
can discover the names with you:

```markdown
- review: <provider/model#variant>
- review-deep: <provider/model>, <effort>
```

- `<role>` is one of the seven worker keys above; a role that is not listed
  uses the host default (the session model). There is no coordinator key:
  the host owns the session model, and the preference file never changes it —
  select the session model in the host itself.
- The `#variant` suffix is optional where the host supports it; on hosts
  with separate model and effort fields, the variant is passed as the effort
  selection. The legacy forms `- <role>: <model>` (no effort) and
  `- <role>: <model>, <effort>` mean the same assignment; use one form or
  the other on a line.
- `consult-hard` is optional: unlisted, the work runs
  on the base route with its existing assignment (a defined fallback, not an
  error). Listed but unhonorable, the workflow surfaces the limitation — it
  never silently substitutes a weaker route.
- Nothing else is interpreted: no tiers, no runtime sections, and no merging
  within a concern across files.

A leading `--profile NAME` on `/work` or `/review` selects the
file `preferences.NAME.md` at the same locations (project first, then
personal) instead of `preferences.md`. A missing selected file is a concise,
actionable error listing the files that exist at the checked locations —
never a silent fallback. The selected file is read once at activation and
stays fixed for that activation; start a new workflow activation to load a
change.

The effective selection is established only from native host evidence
(runtime metadata or local traces), never from a child's self-reported model
name; an unknown effective setting stays unknown.

## Work worker-round allowance

The same preference file may carry a top-level `## Work` section that sets
the Work workflow's worker-round **allowance**:

```markdown
## Work
- worker rounds: 24
```

The value is how many worker rounds are available to a Work task, not how
many must run. The default is twenty-four; an explicit entry here — like an
explicit invocation-time allowance — overrides the default. The project file
wins over the personal file. An invalid value (not a positive integer) is an
actionable error naming the file and the value — it is never silently defaulted
and never clamped. The setting applies only to Work. The
[`configure`](../skills/configure/index.md) skill edits this section
on every host — including OpenCode, where it is the only preference-file
section that applies — and a Work-only allowance edit needs no model
discovery.

## What changed from the old tier system

The earlier tier-based routing — a packaged `routing.json` baseline, four
capability tiers, named profiles inside preference files, and the legacy
`routing.md` filename — is gone, with no compatibility support: files written
in the old format are simply not read. Per-role model selection is now
configured either at install time (OpenCode) or in the one preference file
above.

The `deep-review` role was renamed to `review-deep`. This is a breaking
rename with no alias: model configs and preference lines using `deep-review`
are rejected with an error naming the new key (the flat-config loader points
at `review-deep`), and the generated OpenCode profile is now
`agenticale/review-deep`. The user-facing wording is unchanged — you still
ask for a "deep review" and invoke `/review --deep`. Update any saved
`--models` JSON or preference file to the new key and install the current profiles.
