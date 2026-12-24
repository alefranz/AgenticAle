# AgenticAle

> Pronounced **agentic + Ale** (*uh-JEN-tik AH-leh*, with *Ale* as in *Alessio* — not *ale* like the beer).

AgenticAle is a free, open-source collection of coding skills for AI assistants.
Its everyday workflow coordinates implementation, independent review, and
focused fixes. A separate Node.js app runs long projects on OpenCode.

The workflow is designed to lower model cost by using fast, inexpensive, or
local models for routine high-volume work, and stronger models for difficult
implementation and independent review. Slices converge at the lowest sufficient
tier — clearly mechanical changes close by deterministic checks, routine work
uses independent review — and before delivery, changes pass a stepped-up
fresh-context acceptance review so your attention goes to merge-ready work.

Describe the outcome you want and invoke a workflow explicitly. The session
where you invoke it coordinates the work. On OpenCode you can optionally
configure a coordinator model at install time; the workflow commands then run
in the current session on the generated `agenticale/coordinator` profile.
Other hosts keep the invoking session as the coordinator.

```text
/work Fix the date filtering bug
/work Investigate why export is slow and recommend a fix
/work --pr Add CSV export to the report table
/review main check the migration commit for regressions
```

These examples use conceptual slash syntax. Select the skill or use the
invocation supported by your client, as described in the
[installation guide](https://alefranz.github.io/AgenticAle/setup.html).
On OpenCode, add `--stats` to a `/work` invocation to include a session
usage summary — duration, per-session token counts, and a per-provider
breakdown — in the final report.

**[Open the documentation site](https://alefranz.github.io/AgenticAle/)** for
[getting started](https://alefranz.github.io/AgenticAle/getting-started.html),
[skill guides](https://alefranz.github.io/AgenticAle/skills/work/),
[installation and model configuration](https://alefranz.github.io/AgenticAle/setup.html),
and [contributing](https://github.com/alefranz/AgenticAle/blob/main/CONTRIBUTING.md).

## Start here

Choose the client setup in the [installation guide](https://alefranz.github.io/AgenticAle/setup.html).
The five skills are `work`, `review`, `source-code-lookup`,
`pull-request-description`, and `configure`. The two workflow skills and
`configure` are explicit-only; the other supporting skills are loaded when
their tasks call for them.

### GitHub Copilot (App, CLI, and VS Code)

With the Copilot CLI, install the published plugin from the AgenticAle
marketplace:

```bash
copilot plugin marketplace add alefranz/AgenticAle
copilot plugin install agenticale@agenticale
```

In the GitHub Copilot app, open these links. Each one asks you to confirm, then
opens a pre-filled form:

1. [Add the marketplace](ghapp://plugins/marketplace/add?source=alefranz%2FAgenticAle) (`alefranz/AgenticAle`)
2. [Install the plugin](ghapp://plugins/install?source=agenticale%40agenticale) (`agenticale@agenticale`)

Or do it by hand: **Customize → + Add → Marketplace** with `alefranz/AgenticAle`,
then **+ Add → Plugin** with `agenticale@agenticale`.

Start a new session and try one that only reads:

```text
/agenticale:review main
```

You get an independent review back: the blocking findings, the nits, and the
checks it ran. Nothing gets changed, committed, or pushed.

See [Copilot installation](https://alefranz.github.io/AgenticAle/setup.html#github-copilot-app-cli-and-vs-code).

### Codex (CLI, VS Code extension, and ChatGPT desktop app)

See [Codex plugin installation](https://alefranz.github.io/AgenticAle/setup.html#codex-plugin-cli-vs-code-extension-and-chatgpt-desktop-app)
or the [standalone skill option](https://alefranz.github.io/AgenticAle/setup.html#alternative-standalone-codex-skills).

#### Alternative: install standalone skills

See the [standalone skills installation guide](https://alefranz.github.io/AgenticAle/setup.html#alternative-standalone-codex-skills).

### OpenCode V2

Quick start without a checkout:
`curl -fsSL https://raw.githubusercontent.com/alefranz/AgenticAle/main/scripts/install.sh | sh`
(Windows PowerShell: download `install.ps1`, then
`powershell -ExecutionPolicy Bypass -File install.ps1`). See
[OpenCode installation](https://alefranz.github.io/AgenticAle/setup.html#opencode-v2-generated-profiles)
for options and the local-checkout flow.

### Google Antigravity (App and CLI)

See [Antigravity installation](https://alefranz.github.io/AgenticAle/setup.html#google-antigravity-app-and-cli).

## What happens when you use it

Work completes a bounded task through focused implementation, lowest-sufficient-tier
verification (deterministic checks for clearly mechanical slices, independent
review for routine slices), focused fixes for blocking findings, and a stepped-up
fresh-context acceptance review before delivery. When investigation is needed, it
gathers evidence first. Each workflow reports its checks and remaining limitations.

Before dispatching implementation, the coordinator briefly assesses what the
request would touch — which sources other actors can also mutate, which side
effects would survive an interruption, and which compatibility surfaces are
involved — and inspects only as much as a concrete uncertainty requires. A
small question is answered with a direct read; a focused exploration round runs
only when a question needs its own context, so no discovery round is mandatory.
A complex finding that needs concurrency, durability, state-machine, or
ownership reasoning is routed to `implement-hard` under the shared finding
policy.

Both workflows keep you informed: a concise decision summary precedes each
substantive step. When an allowance is exhausted, the stop report says which
allowance is spent, what is completed and what is blocked, and recommends a
bounded correction, a bounded replan, or a stop that preserves the current
work. Where your host offers choices, it offers them — for example one
additional fix-and-review cycle — and a granted extension adds exactly the
named rounds without resetting counters or granting extra rights; declining
ends the stop. Every incomplete stop includes a copy-pasteable continuation
prompt. Provider quota exhaustion is separate: Work stops without durable
recovery.

## Customize model configuration

Each worker role gets its own model — six base roles plus the optional
`consult-hard` route — set at install time on OpenCode, or in one optional preference file
on the other hosts. The user-invoked
[configure skill](https://alefranz.github.io/AgenticAle/skills/configure/)
(`/configure` on OpenCode) discovers what your host exposes and proposes the
exact content before anything is written. The details are in the
[model configuration guide](https://alefranz.github.io/AgenticAle/guides/model-routing.html).

## Choose where the task finishes

Work leaves changes ready for your review unless you ask it to prepare and open
a pull request. See the [Work guide](https://alefranz.github.io/AgenticAle/skills/work/).

## Long-running projects with OpenCode

[Autonomous](https://alefranz.github.io/AgenticAle/skills/autonomous/) is a standalone
Node.js app for OpenCode only. From your project root, run
`node /path/to/AgenticAle/autonomous/run.mjs -- "Your goal"`. See the guide for arguments and setup. No plugin,
standalone skill bundle, or client installer includes the app or exposes an
Autonomous skill or command.

## Other included skills

The supporting [source code lookup](https://alefranz.github.io/AgenticAle/skills/source-code-lookup/)
and [pull request description](https://alefranz.github.io/AgenticAle/skills/pull-request-description/)
guides explain when each skill is loaded and what it returns. The
[configure guide](https://alefranz.github.io/AgenticAle/skills/configure/)
covers the user-invoked setup skill for model routing and the Work
worker-round allowance.

## Customize or contribute

- [Installation, updates, and client options](https://alefranz.github.io/AgenticAle/setup.html)
- [Model configuration](https://alefranz.github.io/AgenticAle/guides/model-routing.html)
- [Troubleshooting](https://alefranz.github.io/AgenticAle/guides/troubleshooting.html)
- [Site maintenance](https://github.com/alefranz/AgenticAle/blob/main/docs/site-maintenance.md)
- [Contributing checks](https://github.com/alefranz/AgenticAle/blob/main/CONTRIBUTING.md)
