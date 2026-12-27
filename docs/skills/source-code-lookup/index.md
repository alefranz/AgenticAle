# Source code lookup

`source-code-lookup` helps when a task depends on how another codebase,
dependency, service, or API behaves. It locates the relevant source, checks the
applicable revision, and returns focused evidence with file references. Work
loads it when that investigation is needed.

## At a glance

- **Outcome.** Focused evidence about how another codebase, dependency,
  service, or API behaves — repository URL, exact inspected commit, relevant
  files, and any version uncertainty.
- **When to use it.** When a task depends on external behavior that the
  current repo alone does not establish. Work loads this skill contextually
  when that trigger applies; you do not normally invoke it directly, and it
  is skipped for ordinary navigation in the current repo.
- **Realistic input.** `/work Check how our HTTP client retries timeouts
  before changing this code` — name the dependency or repository and the
  behavior the task needs to establish.
- **Expected output.** A compact report identifying the repository URL, the
  exact inspected commit, and the relevant file locations — not raw search
  output or large excerpts.
- **Next step.** Let Work use the evidence in the task, or supply the missing
  repository or revision details if the lookup was ambiguous.

**Side effects to expect.** Lookup may clone a canonical repository into
the configured source root (`~/dev` by default, unless overridden) for
reuse, and may fetch missing objects needed for the inspected revision.
It may also inspect a revision needing checked-out files in a temporary
detached worktree outside the active project, removing that temporary
worktree when finished. It never switches, resets, or edits an existing
checkout, never clones inside the active project, leaves existing checked-out
files and local branches unchanged, and reports an unavailable configured
source root instead of silently falling back.

## Typical requests include:

- `/work Check how our HTTP client retries timeouts before changing this code`
- `/work Find where this event is produced in the companion service`

The slash form is conceptual; invoke the workflow through the syntax your
client supports in [installation and client setup](../../setup.md). You do not
normally invoke this supporting skill directly. Describe the dependency or
repository and the behavior the task needs to establish. The workflow checks
the configured source root and repository identity, then inspects the relevant
revision. If the canonical repository is missing, it may clone it into the
configured source root for reuse. The result identifies the repository URL,
exact inspected commit, relevant files, and any version uncertainty. If the
repository or behavior is ambiguous, the workflow asks for the missing
repository or revision details before treating the lookup as reliable.

The authoritative lookup procedure is in the
[source-code-lookup skill](https://github.com/alefranz/AgenticAle/blob/main/skills/source-code-lookup/SKILL.md).
Its configuration is covered in [setup](../../setup.md#source-lookup-configuration).
