# Setup and customization

Choose your client below to install AgenticAle. This page is the canonical
installation guide; the [getting started page](getting-started.md) is the short
reader entry point. Live runtime behavior is tracked separately in
[runtime compatibility](runtime-compatibility.md): most capabilities remain
**not tested**, with only narrow recorded OpenCode passes.

The package exposes two public workflows, both explicit-only. The bare
`/work` and `/review` spellings below are the OpenCode and Qwen Code forms.
Copilot uses the `/agenticale:` namespaced forms, Codex uses `$work` and
`$review`, and VS Code shows a suggested autocomplete entry. On Antigravity,
open the `/` menu and select the installed Work or Review skill when
offered; if the skill is not offered, use explicit skill selection instead.
Don’t assume `/work` or `/review` works as a typed command there. See the
client sections below:

- `/work [task]` (optionally `/work --pr <task>`) for a reviewed everyday task;
- `/review [base or criteria]` (optionally `/review --deep`) for an
  independent review of the current branch's net changes up to the
  working-tree result. A leading `--profile NAME` selects a named
  preference file (`preferences.NAME.md`) only on the preference-file
  hosts — Copilot, Codex, and Antigravity plugin or standalone installs.
  It is unsupported on OpenCode and is not part of the Qwen Code binding.

For long-running projects, select [Autonomous](skills/autonomous/index.md)
as the `agenticale/autonomous` primary agent in OpenCode. The default install
supports native delegation. Allow two levels of subagents for task specialists.

The other three skills are supporting: `source-code-lookup` and
`pull-request-description` are loaded by the workflows when their tasks
arise, and `configure` is the user-invoked, explicit-only setup skill for
model routing and the Work worker-round allowance (`/configure` on OpenCode
and Qwen Code; explicit skill selection on the other clients). The session
you invoke a skill in is the coordinator. Coordinator *binding* is
OpenCode-specific: you may optionally configure a coordinator model at
install time, and then the `/work` and `/review` command entries run in the
current session on the generated `agenticale/coordinator` profile from the
first turn; without it they stay caller-session launchers. The `/configure`
command entry always stays a caller-session launcher. There is no
`commands/` entry in the authored core. Qwen Code is different: a
Qwen-direct `coordinator` value generates a flat
`agenticale-coordinator` agent file whose body the coordinating session
adopts as posture, but there is no session-primary switch and no command
binding — the requested model only takes effect when you select it in the
session (for example with `/model <id>`). On the remaining hosts the
invoking session coordinates on its own model.

## Install: choose your client

Before installing, make sure the client for your section is installed and
authenticated as that client requires. Checkout-based installers below are
Node scripts run from a clone of this repository (the repository declares
Node.js 24 or later); the OpenCode download wrappers require Node.js 20 or
later plus `curl` and `tar`. Installing is not invoking: after installing,
start a fresh session in the client and then invoke a workflow explicitly —
an ordinary prompt does not start one. An installer default (such as the
packaged `adapters/opencode/models.json` or the Qwen Code install default)
is an inventory of provider/model names, not a guarantee that your account
or provider registry exposes them; check availability in the client or use
the `configure` skill. On OpenCode and Qwen Code, use `--no-model` (or omit
a role in a `--models` config) to inherit the session model instead; on
preference-file hosts (Copilot, Codex, and Antigravity), leave a role
unassigned — no line for it in the active preference file — for the same
session-model inheritance.

### GitHub Copilot (App, CLI, and VS Code)

With Copilot CLI installed and authenticated, install the published plugin from
the AgenticAle marketplace:

```sh
copilot plugin marketplace add alefranz/AgenticAle
copilot plugin install agenticale@agenticale
```

Restart the Copilot session and invoke a workflow directly; there is no agent
picker. For example, from the CLI:

```text
/agenticale:work Fix the date filtering bug
/agenticale:work Address the review feedback on this branch
/agenticale:work Investigate why export is slow and suggest an approach
/agenticale:work --pr Add CSV export
```

VS Code discovers the same plugin. Its autocomplete may display the work skill
as `/agenticale work` even though the CLI uses `/agenticale:work`; select the
suggested autocomplete entry in VS Code.

#### In the GitHub Copilot app

The app installs the same published plugin from the same marketplace. Open
these links in the app; each one asks you to confirm, then opens a pre-filled
form:

1. [Add the marketplace](ghapp://plugins/marketplace/add?source=alefranz%2FAgenticAle) (`alefranz/AgenticAle`)
2. [Install the plugin](ghapp://plugins/install?source=agenticale%40agenticale) (`agenticale@agenticale`)

Or do it by hand: **Customize → + Add → Marketplace** with `alefranz/AgenticAle`,
then **+ Add → Plugin** with `agenticale@agenticale`. Nothing is added or
installed until you confirm each form in the app.

Start a new session and try one that only reads:

```text
/agenticale:review main
```

You get an independent review back: the blocking findings, the nits, and the
checks it ran. Nothing gets changed, committed, or pushed.

#### Alternative: install from a local checkout

Alternatively, clone this repository or use your current checkout, then run the
installer from the repository root:

```sh
node scripts/install-copilot.mjs
```

The installer accepts `--models PATH|PRESET` and `--no-model` and retains
them in the build state, but for the Copilot plugin the workflow roles' models
are set at activation time through the preference file (see the
[model configuration guide](guides/model-routing.md#other-hosts-the-preference-file)).
Remove the plugin with:

```sh
copilot plugin uninstall agenticale
```

<a id="codex-plugin-cli-vs-code-extension-and-chatgpt-desktop-app"></a>

### Codex plugin (CLI and ChatGPT desktop app)

The published `plugins/agenticale` package contains all five skills, including
`agents/openai.yaml` metadata for the `work`, `review`, and
`configure` skills. This plugin path below is for the Codex CLI and the
ChatGPT desktop app only; the VS Code extension does not support plugins, so
do not use the `codex plugin` commands for it — install for the extension
with the standalone skills in the next section instead.
The repository also contains a Codex marketplace at
`.agents/plugins/marketplace.json`. Install it with the Codex CLI:

```sh
codex plugin marketplace add alefranz/AgenticAle
codex plugin add agenticale@agenticale
```

For a local checkout during development, use
`codex plugin marketplace add /absolute/path/to/AgenticAle` instead of the
GitHub source. Then install with
the same `codex plugin add` command. You can also open Plugins in the ChatGPT
desktop app, select the AgenticAle marketplace, and install the plugin there.
Start a new chat or session afterward. In the CLI, use `/skills` or
mention `$work` or `$review`; in the desktop app, open Skills
or mention the skill in your prompt. For the VS Code extension, use the
standalone skills in the next section — the plugin install above does not
install anything for the extension.

Refresh a Git-backed marketplace with
`codex plugin marketplace upgrade agenticale`. Inspect installs with
`codex plugin list` and remove this plugin
with `codex plugin remove agenticale@agenticale`. See the [official Codex plugin
commands](https://learn.chatgpt.com/docs/developer-commands#codex-plugin).

### Alternative: standalone Codex skills

Installs the five skill folders directly under a `.agents/skills` directory.
Codex CLI, the official VS Code extension, and Codex mode in the ChatGPT
desktop app can discover these standalone skills. The installer requires no
native agent or plugin.

A build-time model selection is required (`--models PATH|PRESET` or
`--no-model`); the installer passes it to the build, but neither option
embeds model assignments in the standalone skills themselves. `--no-model`
therefore does not guarantee session-model inheritance here: on
preference-file hosts, assignments in the active preference file still
control dispatch where the host can honor per-spawn model selection, and
only a role with no active assignment inherits the session model. The
examples below show each. The default
destination is project scope, `<cwd>/.agents/skills`. Because of the overlap
guard, running it from a checkout of this repository installs into the
repository itself and is rejected, so from a checkout use user scope:

```sh
node scripts/install-standalone.mjs --no-model --scope user
```

From another project, invoke the checkout's script by absolute path so the
skills land in that project's own `<project>/.agents/skills`:

```sh
node /path/to/AgenticAle/scripts/install-standalone.mjs --no-model
```

`--scope user` installs to `~/.agents/skills` (Codex's user-level skill
discovery location; on Windows `%USERPROFILE%\.agents\skills`). `--target PATH`
overrides the destination entirely. The state file is
`.agenticale-standalone-install.json` (schema 1). Like the OpenCode
installer, it prints a non-blocking
`notice: another AgenticAle install appears present (<path>)` if the target
already carries the other layout's
marker.

After installation, start a new chat or session in the chosen client. In Codex
CLI and the VS Code extension, type `$work Fix the date filtering bug`
or `$review main`. The `/skills` command also lists available
skills. In the ChatGPT desktop app's Codex mode, open Skills in the sidebar or
mention the skill in your prompt. Use one install scope for the same machine
unless you intentionally want separate copies: Codex may show both skills if
their names occur in user and project scopes. The plugin install can also
duplicate a standalone install. See the [official OpenAI skill
documentation](https://learn.chatgpt.com/docs/build-skills) for discovery and
invocation details.

### OpenCode V2 (generated profiles)

Installs the *generated* OpenCode binding: the five skills, the six base
worker profiles under `agents/agenticale/` (plus the optional
`consult-hard` worker profile and the optional primary
`coordinator` profile when your model config lists them,
plus the `autonomous` primary agent and its state helper
when both `autonomous` and `coordinator` are configured), and the three
command entries `commands/work.md`, `commands/review.md`,
and `commands/configure.md` that expose `/work`,
`/review`, and `/configure` in the OpenCode TUI. It copies into
the OpenCode configuration directory and does not link to the repository
source. The default target is
`$XDG_CONFIG_HOME/opencode` when set, otherwise `~/.config/opencode`.

**Autonomous requires two levels of subagents.** If your limit is lower,
set `experimental.subagent_depth` to at least 2. The installer displays a
reminder and leaves your OpenCode settings unchanged.
See [Autonomous setup](skills/autonomous/index.md) for the JSON example.

**Updating an older Autonomous installation?** Before updating, finish
any active run or [pause and save a handoff](skills/autonomous/index.md#before-updating-from-markdown-based-state).
Existing Markdown plans are left untouched and are not imported.

Quick start without a checkout, POSIX (Linux, macOS, WSL):

```sh
curl -fsSL https://raw.githubusercontent.com/alefranz/AgenticAle/main/scripts/install.sh | sh
```

Windows PowerShell:

```powershell
powershell -NoProfile -Command "Invoke-WebRequest -Uri https://raw.githubusercontent.com/alefranz/AgenticAle/main/scripts/install.ps1 -OutFile install.ps1"
powershell -ExecutionPolicy Bypass -File install.ps1
```

The one-liner `powershell -NoProfile -Command "irm https://raw.githubusercontent.com/alefranz/AgenticAle/main/scripts/install.ps1 | iex"` is equivalent: it runs the same script without saving it.

To install a specific release, pass the release tag to the wrapper with
`--version TAG`: pinning the tag in the wrapper URL alone does **not** pin
the installed release — both wrappers still resolve the latest release unless
told otherwise. POSIX (the options go after `sh -s --`, which hands them to
the wrapper's own parser):

```sh
curl -fsSL https://raw.githubusercontent.com/alefranz/AgenticAle/v0.17.0/scripts/install.sh | sh -s -- --version v0.17.0
```

Windows PowerShell:

```powershell
powershell -NoProfile -Command "Invoke-WebRequest -Uri https://raw.githubusercontent.com/alefranz/AgenticAle/v0.17.0/scripts/install.ps1 -OutFile install.ps1"
powershell -ExecutionPolicy Bypass -File install.ps1 --version v0.17.0
```

Using the same release tag in the wrapper URL as in `--version` also pins the
wrapper itself to that release. In either case the wrapper prints the release
tag, downloads that release's source archive, and runs the installer from the
extracted archive; it never launches an AI session and cleans up its temporary
directory. Prerequisites: Node.js 20 or later plus `curl` and `tar` (Windows
10 or later provides `curl.exe` and `tar`). With no model selection the
wrapper passes the downloaded release's packaged default model config
(`adapters/opencode/models.json`) to the installer explicitly; releases that
predate the packaged config fall back to session-model inheritance
(`--no-model`).

| Option | Effect |
| --- | --- |
| *(none)* | The downloaded release's packaged default model config (`adapters/opencode/models.json`) is used; releases without it fall back to session-model inheritance (`--no-model`). |
| `--version TAG` | Install that release tag instead of resolving the latest. |
| `--models PATH\|PRESET` | Flat per-role model config: a JSON file mapping roles to `"provider/model[#effort]"`, or a bundled preset (`example`, `local`, `openai`, `gpt`, `zen`); a missing role inherits the session model. |
| `--no-model` | Worker roles inherit the session model; no coordinator or Autonomous profile and no Autonomous helper. |
| `--source-root PATH` | Embed a different default source-lookup root into the installed skill. |
| `--replace` | Back up and replace differing destinations during install/update. |
| `--dry-run` | Print the planned operation without changing the filesystem. |
| `--setup` | Also create the personal AgenticAle preferences file (`~/.agenticale/preferences.md`) after a successful install. |

For the model flags and the preference file, see
[model configuration](guides/model-routing.md).

After a successful install the wrapper offers a consented setup step: with
`--setup` it runs unconditionally; on a terminal without `--setup` it asks
"Create a personal AgenticAle preferences file (~/.agenticale/preferences.md)?
[y/N]" (default no); non-interactive runs skip it and print a one-line tip.
The step creates the personal `~/.agenticale/preferences.md` only when it is
absent — a minimal scaffold with no active entries, so the models configured
at install time apply — and it never overwrites, migrates, or removes a
preference file or creates the project-scope file. On an OpenCode
installation the scaffold states that role lines in the file do not apply
(the models are fixed in the generated agent profiles; rerun the installer
with a different `--models` configuration to change them) while the top-level
`## Work` section does apply (worker-round allowance; a project file
`<repo>/.agenticale/preferences.md` takes precedence over the personal file).
It then prints the file's path, that guidance, and a ready-to-paste prompt
for an OpenCode session to walk through the `## Work` changes.

After the install — or after any reinstall with a different model
configuration — you can verify your model configuration. The installer prints
a ready-to-paste prompt for an OpenCode session; it reads the generated agent
profiles and reports each role's model and reasoning variant (a profile with
no model line inherits the session model), and notes that role lines in a
preference file do not apply to this installation while the preference
file's `## Work` section does. OpenCode picks up refreshed profiles without
an app restart: a running server reloads them automatically after a save,
and `/reload` forces a full reload; the next fresh workflow invocation uses
the refreshed profiles. See the
[model configuration guide](guides/model-routing.md) for details.

#### Alternative: install from a local checkout

From a clone or your current checkout (offline or local use), run the
installer from the repository root:

```sh
node scripts/install.mjs
```

With no model selection the installer uses the packaged default model config
(`adapters/opencode/models.json`); pass `--no-model` to make every role
inherit the session model instead. This installer is copy-only: it no longer
offers a link mode. The ownership manifest (`.agenticale-install.json`)
is also the workflow's read-only evidence
for configured-route intent: its current inventory distinguishes an optional
route omitted at install time from a configured profile that later went
missing, even when a preserved modified file is left behind (see the
[model configuration guide](guides/model-routing.md)).

Autonomous needs a user-controlled install target outside the project. The
installer embeds the absolute path to `agenticale-autonomous/autonomous-state.mjs`
from that target in the profile. This works with the default target or
an explicit `--target PATH`, including paths with spaces. Reinstall into the
intended target rather than moving or manually copying the generated files.
Omitting Autonomous on reinstall (or uninstalling the binding) removes the
unchanged helper and preserves modified files; it does not delete private
worktree state or personal preferences.

If the target already carries another AgenticAle marker (for example a
standalone `.agenticale-standalone-install.json`), the installer surfaces a
non-blocking `notice: another AgenticAle install appears present (<path>)`
line instead of failing. Review it and remove the duplicate layout if the
two installs were meant to be a single one.

### Qwen Code (flat agent profiles)

Installs the *generated* Qwen Code binding, rendered from the authored
adapter at `adapters/qwen-code/` (`adapter.json`, `models.json`,
`coordinator.md`, and its README): the five skills, plus the flat
`agents/agenticale-<role>.md` worker profiles — the six base roles, the
optional `consult-hard` role, and a flat
`agents/agenticale-coordinator.md` agent file when your model config assigns
a Qwen-direct `coordinator` value. Qwen Code exposes the installed skills as
the slash commands `/work`, `/review`, and `/configure`
directly, so no separate command entries are installed. Unlike OpenCode,
there is no session-primary switch or command binding: the coordinator
file's body is adopted as posture by the coordinating session, and its
model only takes effect when you select it in the session.

Prerequisites: Qwen Code installed, and a clone or checkout of this
repository with Node.js available — the installer builds the generated
bundle from the authored sources and then copies it into the Qwen Code
configuration directory; it does not link to the checkout. Register any
direct-provider models in your Qwen Code `settings.json` before installing
with a packaged or custom default that names them (see the model forms
below). The packaged default (used when neither `--models` nor
`--no-model` is given) names `openai/` routes (`review-deep` and
`consult-hard`), so those routes' prerequisites apply without a custom
`--models` config: the `codex` executable on `PATH`, authenticated by
Codex's own means, a non-safe, non-container session mode, and folder
trust in both Codex's and Qwen Code's configuration (see the model forms
below).

From a clone or your current checkout, run the installer from the repository
root:

```sh
node scripts/install.mjs qwen-install --no-model
# or, with a flat per-role model config:
node scripts/install.mjs qwen-install --models example
```

`--target PATH` selects the Qwen Code configuration directory (default
`~/.qwen`; a project `.qwen` directory is a valid target for a
project-scoped install). With neither `--models` nor `--no-model`, the
packaged Qwen Code install default (`adapters/qwen-code/models.json`) is
used. The install owns only the `agenticale-*` agent files and the AgenticAle
skill files: other agents, skills, or settings in the directory are never
touched, and the install state (`.agenticale-install.json`, Qwen
package) is the workflow's read-only evidence for configured-route intent.
`qwen-uninstall` removes only owned, unmodified files; a modified owned file
is preserved and reported.

Model values render in one of two forms by the value's provider:

- **Direct providers** — the profile carries one `model:` line with the bare
  model id, resolved against the providers registered in your Qwen Code
  `settings.json` (for example a local llama OpenAI-compatible endpoint or
  the Qwen Code / Alibaba token plan). Register the provider first; an
  unresolvable model id silently falls back to the session model.
- **`openai/` values** — the profile carries a Codex executor block that pins
  the model (and the `#effort` level) through `codex -c` overrides.
  Prerequisites: the `codex` executable on `PATH`, authenticated by Codex's
  own means, a non-safe, non-container session mode, the working folder
  trusted in Codex's configuration, and the workspace trusted by Qwen Code
  itself. If the session mode or folder trust is unmet, the route is
  reported unavailable without substituting another route.

A `coordinator` value must be Qwen-direct: `qwen-install` rejects a
codex-routed (`openai/…`) coordinator value before writing anything to the
target, so use a Qwen-direct value or omit the `coordinator` key. (The
shared `scripts/build.mjs` is different: it skips a codex-routed
coordinator, records `coordinatorSkipped` in the build state, and renders
no coordinator file, rather than failing.) After installing, start a fresh
Qwen Code session and paste the verification prompt the installer prints. See the
[model configuration guide](guides/model-routing.md) for the flat-config
contract.

### Google Antigravity (App and CLI)

Antigravity uses the `agy` command-line tool and installs plugins from a local
clone of this repository. The plugin package is the `plugins/agenticale`
directory — its manifest is `plugins/agenticale/plugin.json` (there is no
plugin manifest at the repository root). Clone or pull this repository, then
install that plugin directory from inside the clone:

```sh
agy plugin install ./plugins/agenticale
```

From another directory, pass the absolute path to the plugin directory, not
the repository root:

```sh
agy plugin install /path/to/AgenticAle/plugins/agenticale
```

The command discovers the plugin definition in `plugins/agenticale/plugin.json`
and installs the
package into the user plugin root (`~/.gemini/config/plugins/agenticale`, or
`%USERPROFILE%\.gemini\config\plugins\agenticale` on Windows), where both the
Antigravity desktop IDE and the `agy` CLI discover it.

Verify that the plugin is recognized and active:

```sh
agy plugin list
```

Expected output:

```text
Installed plugins:
- agenticale (enabled, <version>)
    Source:     antigravity
```

This guide does not assert a component count from `agy plugin list` output:
the authored package ships five skills (`work`, `review`, `configure`,
`pull-request-description`, and `source-code-lookup`). After installing or
updating, restart any running CLI or IDE session, then in the App or CLI
open the `/` menu and select the installed Work or Review skill when
offered. Don’t assume `/work` or `/review` works as a typed command. If
the skill is not offered in the menu, fall back to explicit skill
selection instead.

To update after pulling new changes in your local clone, rerun the install
command for the plugin directory from the repository root:

```sh
git pull
agy plugin install ./plugins/agenticale
```

To remove the plugin:

```sh
agy plugin uninstall agenticale
```

#### Alternative: install via the interactive session

Inside an interactive Antigravity chat or CLI session, run the `/plugin`
command, select **Discover** > **Install from local directory**, and choose the
`plugins/agenticale` directory inside the checkout — not the repository root,
which has no plugin manifest.

See the [Antigravity installation reference](https://antigravity.google/docs/cli/install/)
and [model configuration guide](guides/model-routing.md).

## Model configuration

The complete model configuration — install-time model flags, the preference
file, and the Work worker-round allowance — lives in
[the model configuration guide](guides/model-routing.md). The following
legacy section anchors remain available for existing links.

### Routing options

See [install-time model options](guides/model-routing.md#opencode-models-are-set-at-install-time)
in the focused guide.

### Customizing model routing

See [the preference file](guides/model-routing.md#other-hosts-the-preference-file)
for the preference file locations and format.

### Choosing models: cheap by default, strong when it matters

See [the seven worker roles](guides/model-routing.md#the-seven-worker-roles) for
the per-role model intent.

### OpenCode permissions

See the [OpenCode permissions guidance](guides/troubleshooting.md#opencode-permissions).

## Source lookup configuration

Set `SOURCE_ROOT` to your local source directory to customize lookup without
rebuilding or reinstalling. This works with directly installed Copilot plugins
as well as standalone and OpenCode copy installs. For example, in PowerShell:

```powershell
$env:SOURCE_ROOT = 'V:\dev'
[Environment]::SetEnvironmentVariable('SOURCE_ROOT', 'V:\dev', 'User')
```

The first line sets the current shell's value; the second persists it for future
processes. Restart an already-running editor or CLI to inherit the new value.
On POSIX shells, use `export SOURCE_ROOT=/path/to/repos` and add it to your
shell startup configuration if desired. Use an existing absolute directory.

Lookup uses an explicit task override first, then a non-empty `SOURCE_ROOT`,
then the installed default (`~/dev` unless customized). An invalid or
unavailable configured root is reported rather than silently replaced with the
default. Alternatively, embed a different default in an install with
`--source-root /path/to/repos`; the installer writes that default into the
installed skill and `SOURCE_ROOT` still takes precedence at lookup time.
Reinstalling with a different path requires `--replace`, which backs up the
previous copy.

Missing repositories are cloned into the source root for future reuse, and
inspecting another revision does not disturb existing working files or
branches.

## Preview, update, and uninstall

Preview an install without touching the install target. The dry runs report
the planned changes; the Qwen Code dry run additionally builds the bundle in
a temporary tree (removed again afterwards) because it validates the same
generated content a real install would copy:

```sh
node scripts/install.mjs --dry-run --no-model
node scripts/install.mjs qwen-install --dry-run --no-model
node scripts/install-standalone.mjs --dry-run --no-model
```

Update an existing install after fetching a newer version:

```sh
# OpenCode (explicit session-model inheritance shown here)
node scripts/install.mjs --replace --no-model

# Qwen Code (without --models or --no-model the packaged default model
# config applies; pass one only to change the model routing)
node scripts/install.mjs qwen-install --replace

# Antigravity (re-run install for the plugin directory from the updated
# local checkout's repository root)
git pull
agy plugin install ./plugins/agenticale
```

Uninstall removes only the files owned by the package and deletes its state
file:

```sh
node scripts/install.mjs uninstall
node scripts/install.mjs qwen-uninstall
node scripts/install-standalone.mjs uninstall
copilot plugin uninstall agenticale
agy plugin uninstall agenticale
```

The installers record their ownership, refuse to overwrite differing files by
default, and create a backup before an explicitly approved replacement.
Modified files are preserved during uninstall.

## Troubleshooting

See the focused [troubleshooting guide](guides/troubleshooting.md) for common
invocation, model-configuration, and OpenCode permission issues.

## Limitations

- Live runtime support per client is recorded in
  [runtime-compatibility.md](runtime-compatibility.md). Most capabilities
  remain **not tested**; one narrow OpenCode `/work` routing pass and one
  narrow model-listing shape pass are recorded
  there. Do not treat the inspected client versions as verified.
- OpenCode enforces the generated per-profile step and permission rules. Copilot
  has no equivalent per-profile hard step ceiling, and some child-session
  restrictions are prompt conventions when a client does not support the
  corresponding custom-agent field.
- Skills can request a model and effort but cannot prevent host-side fallback.
  A host that silently substitutes a model without detection or control does not
  get a strict model-selection claim; that limitation is recorded per host,
  not here.
- A fresh child context provides independence, but it does not automatically
  mean a different model family; use `--models` or the preference file for
  explicit model separation.
- Prompt instructions complement OpenCode permissions; they cannot make an
  inherently irreversible operation safe.
- Unattended operation still needs bounded budgets and final human inspection.
