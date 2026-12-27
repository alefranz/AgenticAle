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

![Task → coordinator hub → implementation / independent inspection loop with correction → checked change + evidence](./assets/reviewed-work.webp)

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
| Do a bounded task, with checks and a report | [Work](./skills/work/index.md) | Implementation in fresh contexts, review at the warranted tier, focused fixes for blocking findings, uncommitted changes by default (or a PR with `--pr`). |
| Have existing changes independently reviewed | [Review](./skills/review/index.md) | A fresh reviewer over the branch's net changes — by default from the local merge base to the current working-tree result, including relevant uncommitted and untracked files. Findings only: no fixes, commits, or publishing. |
| Run a multi-task project over time on OpenCode | [Autonomous](./skills/autonomous/index.md) | Plans milestones, delegates through Work, and commits accepted changes locally with your authorization. Explicitly opt in to pushing each accepted change to the current branch, or to a new feature branch with one PR after the whole goal passes assessment. |
| Set per-role models or the Work round allowance | [Configure](./skills/configure/index.md) | A user-invoked setup skill that discovers what your host exposes and proposes exact content before writing anything. |
| Find how another codebase, dependency, or service behaves | [Source code lookup](./skills/source-code-lookup/index.md) | Focused evidence with repository, revision, and file references. Usually loaded by Work when a task depends on external code, not invoked directly. |
| Draft or revise a PR body | [Pull request description](./skills/pull-request-description/index.md) | A concise body explaining the change, risks, and validation. Loaded by Work for PR writing; it does not open a PR by itself. |

## Install and first task

**[Get started](./getting-started.md)** · **[Install for your client](./setup.md)** · **[Explore the Work skill](./skills/work/index.md)**

Choose your client in the [setup guide](./setup.md), install, then start a
new session and invoke a workflow explicitly, using the invocation your
client supports (the examples below use conceptual slash syntax):

```text
/work Fix the date filtering bug
/review main check the migration commit for regressions
```

Model routing is optional for Work and Review: each worker role can be given
its own model, so routine, high-volume work can use a cheaper or local model
while stronger models are reserved for hard implementation and independent
review. How routing is set up depends on your client; see
[model configuration](./guides/model-routing.md). A role you do not
configure inherits your session model, and Work and Review still run without
any routing configured.

On OpenCode, the default install includes the Autonomous primary agent —
select `agenticale/autonomous` in OpenCode for multi-task projects; it is part
of that install, not a separate application to install. `--no-model` omits
Autonomous (and the coordinator) instead, with every worker role inheriting
the session model. With a custom `--models` map, include both `autonomous`
and `coordinator` to get Autonomous: omitting `autonomous` leaves it out, and
`autonomous` without `coordinator` is rejected. See
[model configuration](./guides/model-routing.md).

Live runtime evidence is narrow: two recorded OpenCode V2 passes — a
`/work` routing pass and a model-listing shape pass. Other runtimes and
capabilities are not recorded as live-tested. See
[runtime compatibility](./runtime-compatibility.md) and
[architecture](./architecture.md); for focused help, see
[troubleshooting](./guides/troubleshooting.md).
