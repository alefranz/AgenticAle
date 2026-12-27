# Getting started

## Why you might use it

One explicit invocation of Work gives you focused implementation, an
independent review of the result, and focused fixes for blocking findings — as
one task, optionally delivered as a pull request. Each worker role can be
assigned its own model where the client supports it; a role with no assignment
inherits the session model.

## Choose your client, then invoke explicitly

Installation and invocation are separate steps. Install once for the client
you use, start a fresh session, then invoke a workflow explicitly in that
session. An ordinary coding request does not start Work or Review.

| Client | Install | How to invoke |
| --- | --- | --- |
| GitHub Copilot CLI | [Copilot setup](./setup.md#github-copilot-app-cli-and-vs-code) | Namespaced: `/agenticale:work Fix the date filtering bug`, or `/agenticale:review main` |
| GitHub Copilot in VS Code | [Copilot setup](./setup.md#github-copilot-app-cli-and-vs-code) | Select the suggested autocomplete entry, which the setup guide shows as `/agenticale work` — do not assume the CLI's colon form appears there |
| GitHub Copilot app | [Copilot app setup](./setup.md#in-the-github-copilot-app) | Install from the app's marketplace links, then follow that section; its read-only example is `/agenticale:review main` |
| Codex CLI / ChatGPT desktop app (plugin) | [Codex plugin setup](./setup.md#codex-plugin-cli-vs-code-extension-and-chatgpt-desktop-app) | CLI: `/skills` or mention `$work` / `$review`; desktop app: open Skills or mention the skill in your prompt |
| Codex VS Code extension | [Standalone Codex skills](./setup.md#alternative-standalone-codex-skills) | `/skills` or `$work Fix the date filtering bug` / `$review main` |
| OpenCode V2 | [OpenCode setup](./setup.md#opencode-v2-generated-profiles) | Slash commands from generated command entries: `/work`, `/review`, `/configure` |
| Qwen Code | [Qwen Code setup](./setup.md#qwen-code-flat-agent-profiles) | Slash commands exposed natively by the installed skills: `/work`, `/review`, `/configure` |
| Google Antigravity (App and CLI) | [Antigravity setup](./setup.md#google-antigravity-app-and-cli) | Open the `/` menu and select the installed Work or Review skill when offered. Don’t assume `/work` or `/review` works as a typed command. If the skill is not offered, use explicit skill selection instead |

Configure is the user-invoked setup skill for model routing: `/configure` on
OpenCode and Qwen Code, and explicit skill selection on the other clients. It
proposes exact content with you before anything is written.

## Before you start

- **Client and sign-in.** Each setup section assumes its client is installed
  and authenticated as that client requires. Checkout-based installers are
  Node scripts run from a clone of this repository; the OpenCode download
  wrappers additionally require Node.js 20 or later plus `curl` and `tar`.
- **Open the project first.** Invoke workflows from the repository you want
  Work to change or Review to inspect.
- **Packaged defaults are not account guarantees.** An installer default is a
  list of provider/model names from `adapters/opencode/models.json` (or
  `adapters/qwen-code/models.json` for Qwen Code). Whether your account or
  provider registry exposes a named model is a separate question — check the
  client's live listing or let `configure` discover names from live evidence
  or from you. Roles left unlisted inherit the session model, and a model
  that cannot be resolved is reported or falls back according to that host's
  documented behaviour, not silently verified.
- **Model routing differs by client.** OpenCode and Qwen Code bake role
  models into generated profiles at install time (change them by reinstalling
  with a different `--models` configuration). Copilot, Codex, and Antigravity
  installs read an optional preference file instead; see the
  [model configuration guide](./guides/model-routing.md). A leading
  `--profile NAME` selects a named preference file only on those
  preference-file hosts — it is unsupported on OpenCode and is not part of
  the Qwen Code binding.

## An illustrative example: an inclusive end date

> **Illustrative only.** The steps below are a sample walkthrough written to
> show the shape of a Work run. The sample findings, commands, and results
> are not actual test evidence and do not record a run of this repository.

Suppose a report filters events by a start and end date, but records on the
end date itself are missing. Using your client's invocation from the table
above, ask for the fix — for example, on OpenCode or Qwen Code:

```text
/work Fix the date filtering bug: events on the end date are excluded
```

A sample run might look like this:

1. **Implementation.** A fresh implementation context changes the end-date
   comparison to include the end date and adds a regression test: an event
   dated on the end date is included, and one dated the day after is not.
   The initial test uses a date-only (midnight) timestamp for the end-date
   event, so it passes even though records later on that day are still
   excluded.
2. **Independent finding.** A separate fresh review context checks the
   sample diff and reports a blocking finding: the end date is parsed as
   midnight, so records later on that day are still excluded by the
   comparison. The first implementation is not accepted as-is.
3. **Focused fix.** Work addresses only that finding — for example, by
   comparing dates rather than timestamps, or by treating the end date as
   inclusive through its end — and extends the regression test to cover a
   record later on the end date.
4. **Verification.** The regression test and the focused existing tests are
   re-run, and the changed result is reviewed again. In the sample, the
   reviewer reports no blocking findings.
5. **Uncommitted result.** Without `--pr`, the changes stay in your working
   tree. Nothing is committed, pushed, or published by default.

**What you inspect next.** Read the delivery report, then check the diff and
the new regression test yourself (`git status` and `git diff` in the project)
before committing, pushing, or asking for a pull request with `--pr`.

## Review an existing branch, read-only

If the branch already has changes, use Review instead of starting Work. It
reviews the current branch's net changes from the local merge base to the
current working-tree result with one fresh reviewer and returns findings to
you — it never implements, fixes, commits, or publishes. Use the Review
invocation for your client from the table above: `/review main` on OpenCode
and Qwen Code, `/agenticale:review main` on the Copilot CLI and Copilot
app, the suggested autocomplete entry in VS Code, `$review main` on Codex,
and, on Antigravity, open the `/` menu and select the installed Review
skill when offered (if it is not offered, use explicit skill selection;
don’t assume `/review` works as a typed command). Add `--deep` where the client
supports it for the deeper review contract. Read the [Review skill guide](./skills/review/index.md) for
its scope, bases, and outputs.

Read the [Work skill guide](./skills/work/index.md) for Work's process,
examples, inputs, and outputs, and the [model configuration](./guides/model-routing.md)
and [troubleshooting](./guides/troubleshooting.md) guides for focused help.
For architecture and runtime support, use the canonical
[architecture](./architecture.md) and
[runtime compatibility](./runtime-compatibility.md) references. Live
runtime status is recorded there: most capabilities remain **not tested**,
with only narrow recorded OpenCode passes.
