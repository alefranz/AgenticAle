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

## Your first exercise: make an end date inclusive

Do this in a disposable project of your own, not in the AgenticAle checkout.
You will create two small files, watch a test fail for the right reason, make
a local baseline commit yourself, and then ask Work to fix the code. You need
Git and a Node.js installation with the built-in `node:test` runner. There is
no `npm install` and no dependency: both files use only Node built-ins.

### 1. Create an empty disposable directory and a local Git repository

Create a new empty folder outside this checkout and open it in your terminal.
This guide uses the name `first-exercise`; any name is fine.

```sh
mkdir first-exercise
cd first-exercise
git init
```

### 2. Create the starting code

Create `filter.mjs` with exactly this content. The function compares
timestamps, and its end comparison is intentionally exclusive: `start` and
`end` are ISO date-only strings, so `Date.parse(end)` is midnight at the
start of the end date, and `<` drops every event on that date.

```js
export function filterByDateRange(events, start, end) {
  return events.filter((event) => {
    const timestamp = Date.parse(event.timestamp);
    return timestamp >= Date.parse(start) && timestamp < Date.parse(end);
  });
}
```

Create `filter.test.mjs` with exactly this content. The tests use only the
built-in `node:test` runner and `node:assert/strict`, with fixed UTC
timestamps (`Z`) and the date-only bounds `2026-01-10` and `2026-01-20`:

```js
import test from 'node:test';
import assert from 'node:assert/strict';
import { filterByDateRange } from './filter.mjs';

const events = [
  { id: 'before', timestamp: '2026-01-09T23:59:59.999Z' },
  { id: 'start', timestamp: '2026-01-10T00:00:00.000Z' },
  { id: 'end-midnight', timestamp: '2026-01-20T00:00:00.000Z' },
  { id: 'late-end', timestamp: '2026-01-20T23:59:59.999Z' },
  { id: 'following', timestamp: '2026-01-21T00:00:00.000Z' },
];

const ids = filterByDateRange(events, '2026-01-10', '2026-01-20').map((event) => event.id);

test('includes an event at the start of the start date', () => {
  assert.ok(ids.includes('start'));
});

test('includes an event at midnight on the end date', () => {
  assert.ok(ids.includes('end-midnight'));
});

test('includes an event later on the end date', () => {
  assert.ok(ids.includes('late-end'));
});

test('excludes an event before the start date', () => {
  assert.ok(!ids.includes('before'));
});

test('excludes an event at midnight on the day after the end date', () => {
  assert.ok(!ids.includes('following'));
});
```

### 3. Confirm the baseline fails, then commit it yourself

Run:

```sh
node --test filter.test.mjs
```

Before Work runs, this must exit non-zero. Three tests pass and exactly two
fail: the event at midnight on the end date and the event later on the end
date are missing. If all five pass, or a different test fails, stop and
check that you copied both files exactly.

Now make a local baseline commit. This is reader setup, not Work delivery:
Work has not run yet, and this commit goes to no remote and opens no pull
request. Name the two files explicitly, so any project-scoped install files
you add later stay untracked and out of the baseline.

Git needs an author identity for this commit (`user.name` and `user.email`);
set them locally first if they are not already configured. Then:

```sh
git add filter.mjs filter.test.mjs
git commit -m "Baseline: exclusive end date filter"
```

Record the baseline commit for step 5:

```sh
git rev-parse HEAD
```

Copy the full hash it prints into a note that survives this terminal
session — do not rely on a shell variable, which a new session would lose.
Step 5 substitutes that exact hash wherever it shows `<baseline-hash>`.

### 4. Install AgenticAle, then submit one shared prompt

Install first, following the [setup guide](./setup.md) for your client, and
then start a fresh session opened on the disposable directory. Installation
is not invocation: a plain prompt does not start Work. The task text below
is shared; only the invocation form changes by client (and by UI variant).

| Client | How to submit this exercise |
| --- | --- |
| GitHub Copilot CLI | `/agenticale:work` followed by the shared prompt |
| GitHub Copilot in VS Code | Select the suggested autocomplete entry, shown as `/agenticale work`, then add the shared prompt. Do not assume the CLI's colon form appears there |
| GitHub Copilot app | Use the namespaced `/agenticale:work` form for the shared prompt. The setup guide's read-only app example uses the same namespaced pattern for Review (`/agenticale:review main`) |
| Codex CLI | `$work` followed by the shared prompt, or open `/skills` and choose the Work skill |
| Codex VS Code extension | Use the standalone skills only — the Codex plugin does not install for the extension. Use `$work` followed by the shared prompt, or open `/skills` and choose the Work skill |
| ChatGPT desktop app (Codex) | Open **Skills** or mention the Work skill in your prompt, then add the shared prompt |
| OpenCode V2 | `/work` followed by the shared prompt |
| Qwen Code | `/work` followed by the shared prompt |
| Google Antigravity (App and CLI) | Open the `/` menu and select the installed Work skill when offered. If it is not offered, use explicit skill selection. Do not assume `/work` works as a typed command |

Shared prompt — copy the text after your client's invocation form:

```text
Fix filter.mjs so filterByDateRange treats both ISO date-only bounds as inclusive UTC calendar dates: include events at any time on the start date and on the end date, and exclude events before the start date and from the following UTC midnight onward. Do not change filter.test.mjs: preserve every assertion and expected value exactly. Changing the end comparison from < to <= against the end date's midnight is not enough, because events later on the end date must also pass. Verify by rerunning node --test filter.test.mjs. Do not commit, push, publish, or open a pull request.
```

#### Project-scoped installation

The setup guide documents a project-scoped install for only two routes, and
the disposable directory is the right place for them: standalone Codex
skills (default `<project>/.agents/skills`, installed by running the
checkout's installer by absolute path from the disposable project) and Qwen
Code (`qwen-install` with `--target` set to the project's `.qwen`
directory). For Copilot, the Codex plugin, OpenCode, and Antigravity, the
setup guide documents marketplace, user-scope, configuration-directory, and
user plugin-root installs instead — use that documented install and do not
invent a project-scoped flag for them. Whichever route you use, start a
fresh session in the disposable directory afterwards, and use one install
scope per machine unless you intentionally want separate copies (Codex can
show duplicate skills when both user and project scopes are installed).

### 5. Verify the result yourself

After Work reports back, rerun the identical command in the disposable
directory:

```sh
node --test filter.test.mjs
```

Require a successful exit with all five assertions passing. Then inspect
the diff against the baseline hash recorded in step 3, replacing
`<baseline-hash>` with that exact hash — a plain `git diff` compares only
the index, so staged or committed changes to the tests could hide:

```sh
git diff <baseline-hash> -- filter.mjs
git diff <baseline-hash> -- filter.test.mjs
git rev-parse HEAD
git status --short
```

The `filter.mjs` diff should show only the end-boundary fix. The
`filter.test.mjs` diff should be empty: the expectations must be unchanged,
whether the change was left unstaged, staged, or committed. The
`git rev-parse HEAD` output must be identical to the baseline hash: a
different value means something was committed. Read Work's report as a
claim to check, not as proof — the passing command and the checks above
are the evidence. Nothing should have been committed, pushed, or
published; do not add `--pr` for this exercise.

> **Hypothetical independent review — not a result.** Work normally checks
> its change with a separate fresh review context. As a purely hypothetical
> illustration, such a reviewer might accept a fix that moves the end
> boundary to the next UTC midnight (or compares UTC calendar dates) and
> reject a `<` to `<=` change because `late-end` still fails. That
> illustration is not evidence that any client ran this exercise, and it is
> separate from the deterministic `node --test` result: only the command
> exit and the diff you inspected above verify the fix.

When you are done, delete the whole disposable directory. Nothing in it
needs to be kept — the local baseline commit was setup scaffolding for this
exercise, not a delivery.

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
