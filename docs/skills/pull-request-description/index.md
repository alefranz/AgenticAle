# Pull request description

`pull-request-description` prepares or revises a pull request body that
explains the change, reviewer-relevant context, risks, and meaningful
validation. Work loads it when a task includes PR writing. You
can also ask an assistant to draft or revise a PR body directly; implementation
does not have to be part of that request. The skill does not open or publish a
pull request by itself.

## At a glance

- **Outcome.** A concise, reusable PR body draft explaining the change's
  purpose, reviewer-relevant context, risks, and meaningful validation.
- **When to use it.** When you need PR text — Work loads this skill
  contextually before drafting or revising a body for PR delivery, and you
  can also ask an assistant to draft or revise one directly, with no
  implementation involved. Drafting text is not the same as publishing.
- **Realistic input.** `/work --pr Add CSV export to the report table` — or,
  for text only, `Draft a pull request description for the change summary
  and checks below`.
- **Expected output.** A draft grounded in the available issue, commits, code,
  and context, distinguishing facts from inferences and omitting file-by-file
  diff narration and empty sections.
- **Next step.** Ask for the draft to be opened or updated as a real pull
  request separately and explicitly — this skill itself never creates a
  branch, commits, pushes, opens a PR, or uses a Git-hosting service. A
  `/work --pr` request is the delivery path that does those things.

Examples:

- `/work --pr Add CSV export to the report table`
- `/work Open a PR for this branch and explain the migration tradeoffs`
- `Draft a pull request description for the change summary and checks below`

The slash form is conceptual; use the invocation supported by your client in
[installation and client setup](../../setup.md). For a PR, provide the target
behavior, any non-obvious tradeoff, and the checks that matter. The workflow
returns a concise reusable draft. If the intended change or validation is
unclear, it asks for the missing details; opening a pull request remains a
separate action that must be explicitly requested.

The writing guidance lives in the
[pull-request-description skill](https://github.com/alefranz/AgenticAle/blob/main/skills/pull-request-description/SKILL.md).
