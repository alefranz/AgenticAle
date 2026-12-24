import { execFileSync } from "node:child_process";
import { mkdir, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { readOptionalFile } from "./opencode.mjs";

export function repository(cwd) {
  const git = (...args) => execFileSync("git", args, { cwd, encoding: "utf8" }).trimEnd();
  if (git("rev-parse", "--show-prefix")) throw new Error("Run from the worktree root");
  const dir = join(git("rev-parse", "--absolute-git-dir"), "agenticale");
  const file = join(dir, "state.json");
  const head = () => git("rev-parse", "HEAD");
  const branch = () => git("symbolic-ref", "--short", "HEAD");
  const paths = () => [
    ...git("diff", "--name-only", "--no-renames", "-z", "HEAD").split("\0"),
    ...git("ls-files", "--others", "--exclude-standard", "-z").split("\0"),
  ].filter(Boolean).sort();

  async function save(state) {
    await mkdir(dir, { recursive: true });
    await writeFile(file + ".tmp", JSON.stringify(state, null, 2) + "\n", { mode: 0o600, flush: true });
    await rename(file + ".tmp", file);
  }

  async function load(goal, dryRun) {
    const raw = await readOptionalFile(file);
    const state = raw === null ? null : JSON.parse(raw);
    if (state && !goal) return state;
    if (!goal) throw new Error("Supply a new project goal after --");
    if (state && !state.complete) throw new Error("Active project exists. Resume without a goal.");
    if (paths().length) throw new Error("New projects require a clean worktree");
    const base = head();
    if (state && !dryRun) await rename(file, join(dir, 'completed-' + Date.now() + '.json'));
    return { goal, base, head: base, branch: branch(), tasks: [], milestones: [], sessions: [], retries: 0 };
  }

  function changes(state) {
    if (branch() !== state.branch || head() !== state.head) throw new Error("Branch or HEAD changed");
    if (git("diff", "--cached", "--name-only")) throw new Error("Unexpected staged changes");
    return paths();
  }

  function verify(state, files = []) {
    if (JSON.stringify(changes(state)) !== JSON.stringify([...files].sort())) {
      throw new Error("Worktree differs from expected files. Inspect git status before retrying.");
    }
  }

  // Save the exact approved tree before committing. A restart can distinguish
  // an uncommitted index from a commit whose receipt was not yet recorded.
  async function finishCommit(state) {
    const { tree, index, report } = state.pending;
    if (branch() !== state.branch) throw new Error("Branch changed during commit");
    if (head() === state.head) {
      if (git("write-tree") !== tree || git("diff", "--name-only") || git("ls-files", "--others", "--exclude-standard")) {
        throw new Error("Pending index or worktree changed");
      }
      git("commit", "-m", "Autonomous: " + state.tasks[index].title.split("\n")[0]);
    }
    if (git("show", "-s", "--format=%P:%T", "HEAD") !== state.head + ":" + tree) {
      throw new Error("Pending commit does not match the approved tree");
    }
    state.head = head();
    state.tasks[index].receipt = { ...report, revision: state.head };
    delete state.pending;
    delete state.active;
    await save(state);
  }

  async function accept(state, unit, report) {
    verify(state, report.files);
    if (report.status === "done") {
      if (report.files.length) {
        git("--literal-pathspecs", "add", "--", ...report.files);
        git("diff", "--cached", "--check");
        state.pending = { index: unit.index, report, tree: git("write-tree") };
        await save(state);
        return finishCommit(state);
      }
      state.tasks[unit.index].receipt = { ...report, revision: state.head };
    } else {
      if (unit.role === "assess") {
        state.milestones.at(-1).assessment = report.summary;
        state.milestones.at(-1).receipts = state.tasks;
      }
      if (report.status === "complete") state.complete = report.summary;
      else {
        state.tasks = report.tasks;
        state.milestones.push({ summary: report.summary, fingerprint: report.fingerprint });
      }
    }
    delete state.active;
    await save(state);
  }

  return { dir, load, save, changes, verify, accept, finishCommit };
}
