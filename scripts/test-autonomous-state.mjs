#!/usr/bin/env node

import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtemp, mkdir, rm, stat, symlink, writeFile, readFile } from "node:fs/promises";
import { realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const repo = resolve(import.meta.dirname, "..");
const helper = join(repo, "adapters", "opencode", "autonomous-state.mjs");
const scratch = await mkdtemp(join(tmpdir(), "autonomous-state-test-"));
const windows = process.platform === "win32";

function baseEnv(homeDir, extra = {}) {
  const cleaned = Object.fromEntries(
    Object.entries(process.env).filter(([key]) => !/^GIT_/i.test(key)),
  );
  return {
    ...cleaned,
    HOME: homeDir,
    USERPROFILE: homeDir,
    ...extra,
  };
}

function runHelper(args, { cwd, home, stdin, envExtra } = {}) {
  const r = spawnSync(process.execPath, [helper, ...args], {
    cwd,
    input: stdin,
    encoding: "utf8",
    env: baseEnv(home, envExtra),
  });
  return {
    status: r.status,
    stdout: r.stdout || "",
    stderr: r.stderr || "",
    json() {
      return JSON.parse(this.stdout);
    },
  };
}

function git(cwd, args) {
  return execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    env: baseEnv(scratch, {
      GIT_AUTHOR_NAME: "Test",
      GIT_AUTHOR_EMAIL: "test@example.com",
      GIT_COMMITTER_NAME: "Test",
      GIT_COMMITTER_EMAIL: "test@example.com",
    }),
  }).trim();
}

async function makeRepo(name) {
  const dir = join(scratch, name);
  await mkdir(dir, { recursive: true });
  git(dir, ["init", "-b", "main"]);
  await writeFile(join(dir, "README.md"), "# Test\n", "utf8");
  git(dir, ["add", "README.md"]);
  git(dir, ["commit", "-m", "Initial commit"]);
  return dir;
}

try {
  const home = join(scratch, "home");
  await mkdir(home, { recursive: true });

  // 1. --help prints usage without requiring a Git repo.
  {
    const r = runHelper(["--help"], { cwd: scratch, home });
    assert.equal(r.status, 0, "--help exits 0");
    assert.ok(r.stdout.includes("status") && r.stdout.includes("init") && r.stdout.includes("save") && r.stdout.includes("close"));
  }

  // 2. Status is strictly read-only when absent.
  const mainRepo = await makeRepo("repo-main");
  const initialHead = git(mainRepo, ["rev-parse", "HEAD"]);
  {
    const r = runHelper(["status"], { cwd: mainRepo, home });
    assert.equal(r.status, 0, "status exits 0 when absent");
    const data = r.json();
    assert.equal(data.state, null);
    assert.equal(data.plan, null);
    assert.equal(data.checkout.branch, "refs/heads/main");
    assert.equal(data.checkout.head, initialHead);
    await assert.rejects(() => stat(join(home, ".agenticale")), "status must not create ~/.agenticale");
  }

  // 3. Save and close fail cleanly when absent.
  {
    const saveMissing = runHelper(["save"], { cwd: mainRepo, home, stdin: "# Plan\n" });
    assert.notEqual(saveMissing.status, 0, "save fails when goal is absent");
    const closeMissing = runHelper(["close"], { cwd: mainRepo, home });
    assert.notEqual(closeMissing.status, 0, "close fails when goal is absent");
  }

  // 4. Init creates the state slot, meta.json and plan.md, and rejects overwrites.
  let slotLocation;
  {
    const r = runHelper(["init"], { cwd: mainRepo, home, stdin: "# Goal\n\nAdd CSV export.\n" });
    assert.equal(r.status, 0, `init exits 0 (stderr: ${r.stderr})`);
    const data = r.json();
    slotLocation = data.location;
    assert.equal(data.state.status, "active");
    assert.equal(data.state.startingRevision, initialHead);
    assert.equal(data.state.matchesCheckout, true);
    assert.equal(await readFile(data.planPath, "utf8"), "# Goal\n\nAdd CSV export.\n");

    if (!windows) {
      const mode = (await stat(data.location)).mode & 0o777;
      assert.equal(mode, 0o700, "state dir should be 0o700 on POSIX");
    }

    const dup = runHelper(["init"], { cwd: mainRepo, home, stdin: "# Overwrite\n" });
    assert.notEqual(dup.status, 0, "init refuses to overwrite an active goal");
  }

  // 5. Status reads back the active goal and plan; save replaces atomically.
  {
    const updated = "# Goal\n\nAdd CSV export.\n\n- [x] Task 1\n";
    const saved = runHelper(["save"], { cwd: mainRepo, home, stdin: updated });
    assert.equal(saved.status, 0, "save exits 0");

    const st = runHelper(["status"], { cwd: mainRepo, home }).json();
    assert.equal(st.location, slotLocation);
    assert.equal(st.state.status, "active");
    assert.equal(st.state.matchesCheckout, true);
    assert.equal(st.plan, updated);
  }

  // 6. Close marks goal closed while preserving plan.md; a new init can then start.
  {
    const closed = runHelper(["close"], { cwd: mainRepo, home });
    assert.equal(closed.status, 0, "close exits 0");
    assert.equal(closed.json().state.status, "closed");

    const st = runHelper(["status"], { cwd: mainRepo, home }).json();
    assert.equal(st.state.status, "closed");
    assert.ok(st.plan.includes("Task 1"), "close preserves plan.md");

    const saveClosed = runHelper(["save"], { cwd: mainRepo, home, stdin: "# Nope\n" });
    assert.notEqual(saveClosed.status, 0, "save fails on a closed goal");

    const restart = runHelper(["init"], { cwd: mainRepo, home, stdin: "# Second Goal\n" });
    assert.equal(restart.status, 0, "init succeeds after close");
    assert.equal(restart.json().state.status, "active");
    assert.equal(runHelper(["status"], { cwd: mainRepo, home }).json().plan, "# Second Goal\n");
  }

  // 7. Linked worktrees get separate slots; reopening same checkout resolves same ID.
  {
    const wtDir = join(scratch, "repo-wt");
    git(mainRepo, ["worktree", "add", "-b", "feat/wt", wtDir]);
    const wtStatus = runHelper(["status"], { cwd: wtDir, home }).json();
    assert.notEqual(wtStatus.worktreeId, runHelper(["status"], { cwd: mainRepo, home }).json().worktreeId);
    assert.equal(wtStatus.state, null, "linked worktree starts with its own empty state");
    assert.equal(wtStatus.checkout.branch, "refs/heads/feat/wt");
  }

  // 8. Detached HEAD is rejected on init.
  {
    const detachedDir = join(scratch, "repo-detached");
    git(mainRepo, ["worktree", "add", "--detach", detachedDir, initialHead]);
    const r = runHelper(["init"], { cwd: detachedDir, home, stdin: "# Detached\n" });
    assert.notEqual(r.status, 0, "init rejects detached HEAD");
  }

  // 9. Git redirection env overrides are rejected.
  {
    const r = runHelper(["status"], {
      cwd: mainRepo,
      home,
      envExtra: { GIT_DIR: join(mainRepo, ".git") },
    });
    assert.notEqual(r.status, 0, "rejects GIT_DIR override");

    const r2 = runHelper(["status"], {
      cwd: mainRepo,
      home,
      envExtra: { GIT_WORK_TREE: mainRepo },
    });
    assert.notEqual(r2.status, 0, "rejects GIT_WORK_TREE override");
  }

  // 10. Rejects state directory inside the checkout or redirected by symlink.
  {
    const insideHome = join(mainRepo, "fake-home");
    await mkdir(insideHome, { recursive: true });
    const r = runHelper(["status"], { cwd: mainRepo, home: insideHome });
    assert.notEqual(r.status, 0, "rejects state inside the Git checkout");
  }
  if (!windows) {
    const linkHome = join(scratch, "symlink-home");
    const target = join(scratch, "real-agenticale");
    await mkdir(linkHome, { recursive: true });
    await mkdir(target, { recursive: true });
    await symlink(target, join(linkHome, ".agenticale"));
    const r = runHelper(["status"], { cwd: mainRepo, home: linkHome });
    assert.notEqual(r.status, 0, "rejects symlinked ~/.agenticale");
  }

  // 11. Windows path-case stability (or canonical path stability on POSIX).
  {
    const canonicalRoot = realpathSync.native(mainRepo);
    const variant = windows ? canonicalRoot.toUpperCase() : canonicalRoot;
    const st1 = runHelper(["status"], { cwd: canonicalRoot, home }).json();
    const st2 = runHelper(["status"], { cwd: variant, home }).json();
    assert.equal(st1.worktreeId, st2.worktreeId, "worktreeId is stable across path casing");
  }

  console.log("Autonomous state helper tests passed.");
} finally {
  await rm(scratch, { recursive: true, force: true });
}
