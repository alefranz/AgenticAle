# AgenticAle

> Pronounced **agentic + Ale** (*uh-JEN-tik AH-leh*, with *Ale* as in *Alessio* — not *ale* like the beer).

AgenticAle is a free, open-source set of coding workflows for AI assistants.
In Work, when independent review is required, it separates duties instead of
asking one assistant to assess its own work: a coordinator keeps the task
bounded, a fresh context implements it, and a separate reviewer checks the
result. Only blocking findings return for targeted correction, and each step
reports its checks and evidence, keeping remaining gaps visible.

*Example: a Work task requiring independent review.*

```mermaid
flowchart LR
    A["Task"] --> B["Coordinator<br/>bounded scope"]
    B --> C["Implementation<br/>fresh context"]
    C --> D["Independent<br/>review"]
    D -->|"blocking findings"| C
    D -->|"clean / checks pass"| E["Report<br/>checks + evidence"]
```

![Task → coordinator hub → implementation / independent inspection loop with correction → checked change + evidence](docs/assets/reviewed-work.webp)

A clearly mechanical slice may close its iteration on its deterministic check
alone, without independent slice review — that closes iteration only and does
not replace the required independent acceptance review before delivery.

## When to use it — and when not to

Use a workflow when the task is bounded and worth checking independently:
a bug fix or feature with acceptance criteria, existing branch changes that
need a fresh look, or work you want delivered as a pull request. The overhead
is real — extra contexts, review rounds, and reporting — so ordinary
prompting is usually enough for a quick question, a one-off edit you will
inspect yourself, or throwaway exploration. Workflows start only when you
invoke them explicitly; an ordinary coding request does not start one.

## Choose a workflow

| Need | Use | What you get |
| --- | --- | --- |
| Do a bounded task, with checks and a report | [Work](docs/skills/work/index.md) | Implementation in fresh contexts, review at the warranted tier, focused fixes for blocking findings, uncommitted changes by default (or a PR with `--pr`). |
| Have existing changes independently reviewed | [Review](docs/skills/review/index.md) | A fresh reviewer over the branch's net changes — by default from the local merge base to the current working-tree result, including relevant uncommitted and untracked files. Findings only: no fixes, commits, or publishing. |
| Run a multi-task project over time on OpenCode | [Autonomous](docs/skills/autonomous/index.md) | Plans milestones and delegates through Work. `Start local` delivers reviewed commits without publishing. |
| Set per-role models or the Work round allowance | [Configure](docs/skills/configure/index.md) | A user-invoked setup skill that discovers what your host exposes and proposes exact content before writing anything. |
| Find how another codebase, dependency, or service behaves | [Source code lookup](docs/skills/source-code-lookup/index.md) | Focused evidence with repository, revision, and file references. Usually loaded by Work when a task depends on external code, not invoked directly. |
| Draft or revise a PR body | [Pull request description](docs/skills/pull-request-description/index.md) | A concise body explaining the change, risks, and validation. Loaded by Work for PR writing; it does not open a PR by itself. |

In Autonomous, “Pause” stops new dispatches and delivery writes, while “Pause
after this task” lets the current task finish. If a tool disrupts your
environment, describe the effect and ask to stop that activity now. Specialists
also suspend the activity immediately if they notice the disruption first.
The restriction survives a resume, and overlapping work stays on hold until
Autonomous confirms termination. See
[steer or stop work](docs/skills/autonomous/index.md#steer-or-stop-work).

Autonomous verifies and records each reviewed local commit before attempting
an authorized push. The push guard requires an unambiguous `file://` path to
a local bare Git repository; network remotes fail closed. A failed commit
stops delivery without resetting the index, and an unexpected destination
change preserves the local commit. See
[commit first, then publish](docs/skills/autonomous/index.md#commit-first-then-publish).

A pushed milestone may be **Implemented** but not yet **Passed**. Independent
assessment distinguishes defects from missing evidence and can reuse
trustworthy evidence without skipping required checks or review. See
[read milestone outcomes](docs/skills/autonomous/index.md#read-milestone-outcomes).

Autonomous keeps private state outside Git, separately for each worktree.
It uses a trusted Git installation on an absolute PATH entry outside the
project and refuses ambiguous worktrees.
Before upgrading from the Markdown-based version, finish active runs or
[pause and save a handoff](docs/skills/autonomous/index.md#before-updating-from-markdown-based-state).
Old plans are left untouched and are not imported.

## Install and first task

Install for your client from the [setup guide](docs/setup.md) — the
shortcuts below are starting points, not the whole setup:

- **GitHub Copilot (CLI):** `copilot plugin marketplace add alefranz/AgenticAle`, then `copilot plugin install agenticale@agenticale`. App and VS Code: [setup guide](docs/setup.md#github-copilot-app-cli-and-vs-code).
- **Codex (CLI and ChatGPT desktop app):** `codex plugin marketplace add alefranz/AgenticAle`, then `codex plugin add agenticale@agenticale`. [Codex plugin installation](docs/setup.md#codex-plugin-cli-vs-code-extension-and-chatgpt-desktop-app).
- **Codex in VS Code:** the extension does not support plugins, so install the standalone skills instead — from a clone of this repository, `node scripts/install-standalone.mjs --no-model --scope user`. [Standalone Codex skills](docs/setup.md#alternative-standalone-codex-skills).
- **OpenCode V2:** `curl -fsSL https://raw.githubusercontent.com/alefranz/AgenticAle/main/scripts/install.sh | sh` (Windows PowerShell: download `install.ps1` first). [OpenCode installation](docs/setup.md#opencode-v2-generated-profiles). The default install includes the Autonomous primary agent.
- **Qwen Code:** from a clone of this repository, `node scripts/install.mjs qwen-install --no-model`. [Qwen Code installation](docs/setup.md#qwen-code-flat-agent-profiles).
- **Google Antigravity:** from a clone of this repository, `agy plugin install ./plugins/agenticale`. [Antigravity installation](docs/setup.md#google-antigravity-app-and-cli).

Then start a new session and invoke a workflow explicitly, using the
invocation your client supports (the examples below use conceptual slash
syntax; see [getting started](docs/getting-started.md)):

```text
/work Fix the date filtering bug
/review main check the migration commit for regressions
```

## Model routing is optional

For Work and Review, each worker role can be given its own model, so
routine, high-volume work can use a cheaper or local model while stronger
models are reserved for hard implementation and independent review. How
routing is set up depends on your client; see
[model configuration](docs/guides/model-routing.md). A role you do not
configure inherits your session model, and Work and Review still run without
any routing configured.

On OpenCode, the default install includes Autonomous and its private state
and Git delivery helper. The helper verifies reviewed task commits and
authorized pushes; if a required check fails, Autonomous stops rather than
falling back to manual Git writes. See the
[Autonomous guide](docs/skills/autonomous/index.md) before updating an active run.
`--no-model` omits both (and the coordinator), with every worker role inheriting the session
model. With a custom `--models` map, include both `autonomous` and
`coordinator` to get Autonomous: omitting `autonomous` leaves it out, and
`autonomous` without `coordinator` is rejected. See
[model configuration](docs/guides/model-routing.md).

## Evidence, honestly stated

Live runtime evidence is narrow: two recorded OpenCode V2 passes — a
`/work` routing pass and a model-listing shape pass. Other runtimes and
capabilities are not recorded as live-tested. See
[runtime compatibility](docs/runtime-compatibility.md) before assuming a
client behaves as documented.

## Contribute

- [Getting started](docs/getting-started.md)
- [Installation and client options](docs/setup.md)
- [Model configuration](docs/guides/model-routing.md)
- [Troubleshooting](docs/guides/troubleshooting.md)
- [Site maintenance](docs/site-maintenance.md)
- [Contributing checks](CONTRIBUTING.md)
