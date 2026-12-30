#!/usr/bin/env node

import { execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const WINDOWS = process.platform === "win32";
const SCHEMA_VERSION = 1;
const MAX_PLAN_BYTES = 512 * 1024;
const GIT_OVERRIDE_ENV = /^GIT_(?:DIR|WORK_TREE|COMMON_DIR|INDEX_FILE|OBJECT_DIRECTORY|ALTERNATE_OBJECT_DIRECTORIES)$/i;

const USAGE = `Usage: node autonomous-state.mjs <command>
  status   Read-only checkout identity, state metadata, and plan.md (creates nothing)
  init     Create a new active goal from UTF-8 Markdown on stdin (when absent or closed)
  save     Atomically replace plan.md for the active goal from UTF-8 Markdown on stdin
  close    Mark the active goal closed while preserving plan.md
  --help   Show this help text`;

function die(message) {
  process.stderr.write(`${message}\n`);
  process.exit(1);
}

function pathKey(p) {
  const resolved = path.resolve(p);
  return WINDOWS ? resolved.replaceAll("/", "\\").toLowerCase() : resolved;
}

function canonical(p) {
  return fs.realpathSync.native(p);
}

function isInside(parent, child) {
  const rel = path.relative(pathKey(parent), pathKey(child));
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
}

function worktreeIdFor(root, gitDir) {
  return createHash("sha256")
    .update(`${pathKey(root)}\0${pathKey(gitDir)}`, "utf8")
    .digest("hex");
}

function lstatOrNull(p) {
  try {
    return fs.lstatSync(p);
  } catch (err) {
    if (err && err.code === "ENOENT") return null;
    throw err;
  }
}

function assertNoSymlinkChain(targetPath, stopAt) {
  let current = path.resolve(targetPath);
  const limit = path.resolve(stopAt);
  while (true) {
    const info = lstatOrNull(current);
    if (info && info.isSymbolicLink()) {
      die(`Refusing to use symlinked state path: ${current}`);
    }
    if (pathKey(current) === pathKey(limit)) break;
    const parent = path.dirname(current);
    if (parent === current) break;
    current = parent;
  }
}

function runGit(args, { allowFail = false } = {}) {
  try {
    return execFileSync("git", args, {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    }).replace(/\r?\n$/, "");
  } catch (err) {
    if (allowFail) return null;
    const detail = err.stderr?.toString().trim() || err.message;
    die(`Git command failed (git ${args.join(" ")}): ${detail}`);
  }
}

function discover() {
  for (const key of Object.keys(process.env)) {
    if (GIT_OVERRIDE_ENV.test(key)) {
      die(`Refusing to run with Git redirection override ${key} set.`);
    }
  }
  const rawRoot = runGit(["rev-parse", "--path-format=absolute", "--show-toplevel"]);
  const rawGitDir = runGit(["rev-parse", "--path-format=absolute", "--git-dir"]);
  if (!rawRoot || !rawGitDir) {
    die("Could not resolve Git worktree root and Git directory.");
  }
  const root = canonical(rawRoot);
  const gitDir = canonical(rawGitDir);
  const branch = runGit(["symbolic-ref", "--quiet", "HEAD"], { allowFail: true });
  const head = runGit(["rev-parse", "--verify", "--quiet", "HEAD^{commit}"], { allowFail: true });
  return {
    root,
    gitDir,
    branch: branch || null,
    head: head || null,
  };
}

function resolveStorage(checkout) {
  const home = os.homedir();
  if (!home || !path.isAbsolute(home)) {
    die("Could not resolve a valid home directory for Autonomous state.");
  }
  const base = path.join(home, ".agenticale");
  const stateRoot = path.join(base, "state", "autonomous");
  const worktreeId = worktreeIdFor(checkout.root, checkout.gitDir);
  const location = path.join(stateRoot, worktreeId);
  const metaPath = path.join(location, "meta.json");
  const planPath = path.join(location, "plan.md");

  for (const forbidden of [checkout.root, checkout.gitDir]) {
    if (isInside(forbidden, base) || isInside(forbidden, location)) {
      die(`Refusing to store Autonomous state inside the Git checkout or Git directory: ${location}`);
    }
  }
  assertNoSymlinkChain(location, home);
  return { home, base, stateRoot, worktreeId, location, metaPath, planPath };
}

function readMeta(storage, checkout) {
  const info = lstatOrNull(storage.metaPath);
  if (!info) return null;
  if (info.isSymbolicLink() || !info.isFile()) {
    die(`State metadata path is not a regular file: ${storage.metaPath}`);
  }
  let parsed;
  try {
    parsed = JSON.parse(fs.readFileSync(storage.metaPath, "utf8"));
  } catch (err) {
    die(`State metadata is invalid JSON at ${storage.metaPath}: ${err.message}`);
  }
  if (!parsed || typeof parsed !== "object" || parsed.schemaVersion !== SCHEMA_VERSION) {
    die(`Unsupported or invalid state metadata schema at ${storage.metaPath}.`);
  }
  if (parsed.status !== "active" && parsed.status !== "closed") {
    die(`Invalid goal status in ${storage.metaPath}: ${String(parsed.status)}`);
  }
  const matchesCheckout =
    parsed.worktreeId === storage.worktreeId &&
    typeof parsed.root === "string" &&
    typeof parsed.gitDir === "string" &&
    pathKey(parsed.root) === pathKey(checkout.root) &&
    pathKey(parsed.gitDir) === pathKey(checkout.gitDir);
  return {
    status: parsed.status,
    root: parsed.root,
    gitDir: parsed.gitDir,
    startingRevision: parsed.startingRevision ?? null,
    matchesCheckout,
  };
}

function readPlan(storage) {
  const info = lstatOrNull(storage.planPath);
  if (!info) return null;
  if (info.isSymbolicLink() || !info.isFile()) {
    die(`State plan path is not a regular file: ${storage.planPath}`);
  }
  if (info.size > MAX_PLAN_BYTES) {
    die(`State plan exceeds ${MAX_PLAN_BYTES} bytes: ${storage.planPath}`);
  }
  return fs.readFileSync(storage.planPath, "utf8");
}

function readStdinPlan() {
  const buf = fs.readFileSync(0);
  if (buf.length === 0) die("Expected non-empty UTF-8 Markdown plan on stdin.");
  if (buf.length > MAX_PLAN_BYTES) die(`Plan exceeds ${MAX_PLAN_BYTES} bytes.`);
  const text = buf.toString("utf8");
  if (text.trim().length === 0) die("Expected non-empty UTF-8 Markdown plan on stdin.");
  return text;
}

function ensurePrivateDir(dirPath) {
  fs.mkdirSync(dirPath, { recursive: true, mode: 0o700 });
  if (!WINDOWS) {
    fs.chmodSync(dirPath, 0o700);
  }
}

function writeAtomic(filePath, content) {
  const tmpPath = `${filePath}.tmp-${process.pid}-${randomUUID()}`;
  const fd = fs.openSync(tmpPath, "wx", 0o600);
  try {
    fs.writeFileSync(fd, content, "utf8");
  } finally {
    fs.closeSync(fd);
  }
  try {
    fs.renameSync(tmpPath, filePath);
  } catch (err) {
    try { fs.unlinkSync(tmpPath); } catch {}
    throw err;
  }
}

function out(payload) {
  process.stdout.write(`${JSON.stringify(payload, null, 2)}\n`);
}

function main() {
  const args = process.argv.slice(2);
  if (args.length === 1 && (args[0] === "--help" || args[0] === "-h")) {
    process.stdout.write(`${USAGE}\n`);
    return;
  }
  if (args.length !== 1 || !["status", "init", "save", "close"].includes(args[0])) {
    die(USAGE);
  }
  const cmd = args[0];
  const checkout = discover();
  const storage = resolveStorage(checkout);
  const state = readMeta(storage, checkout);

  if (cmd === "status") {
    const plan = state ? readPlan(storage) : null;
    out({
      location: storage.location,
      planPath: storage.planPath,
      worktreeId: storage.worktreeId,
      checkout,
      state,
      plan,
    });
    return;
  }

  if (cmd === "init") {
    if (!checkout.branch || !checkout.branch.startsWith("refs/heads/")) {
      die("Cannot start a goal on a detached HEAD. Check out a named branch first.");
    }
    if (!checkout.head) {
      die("Cannot start a goal without an initial commit.");
    }
    if (state && state.status === "active") {
      die(`An active goal already exists at ${storage.location}. Close or reconcile it before starting a new goal.`);
    }
    const plan = readStdinPlan();
    assertNoSymlinkChain(storage.location, storage.home);
    ensurePrivateDir(storage.base);
    ensurePrivateDir(path.join(storage.base, "state"));
    ensurePrivateDir(storage.stateRoot);
    ensurePrivateDir(storage.location);
    writeAtomic(storage.planPath, plan);
    const meta = {
      schemaVersion: SCHEMA_VERSION,
      worktreeId: storage.worktreeId,
      root: checkout.root,
      gitDir: checkout.gitDir,
      startingRevision: checkout.head,
      status: "active",
    };
    writeAtomic(storage.metaPath, `${JSON.stringify(meta, null, 2)}\n`);
    out({
      location: storage.location,
      planPath: storage.planPath,
      worktreeId: storage.worktreeId,
      state: {
        status: meta.status,
        root: meta.root,
        gitDir: meta.gitDir,
        startingRevision: meta.startingRevision,
        matchesCheckout: true,
      },
    });
    return;
  }

  if (!state) {
    die(`No Autonomous goal exists at ${storage.location}.`);
  }
  if (!state.matchesCheckout) {
    die(`State at ${storage.location} does not match this checkout identity (${checkout.root}). Reconcile before modifying.`);
  }
  if (state.status !== "active") {
    die(`Goal at ${storage.location} is already closed.`);
  }

  if (cmd === "save") {
    const plan = readStdinPlan();
    writeAtomic(storage.planPath, plan);
    out({
      location: storage.location,
      planPath: storage.planPath,
      worktreeId: storage.worktreeId,
      state,
    });
    return;
  }

  if (cmd === "close") {
    const meta = {
      schemaVersion: SCHEMA_VERSION,
      worktreeId: storage.worktreeId,
      root: state.root,
      gitDir: state.gitDir,
      startingRevision: state.startingRevision,
      status: "closed",
    };
    writeAtomic(storage.metaPath, `${JSON.stringify(meta, null, 2)}\n`);
    out({
      location: storage.location,
      planPath: storage.planPath,
      worktreeId: storage.worktreeId,
      state: {
        status: meta.status,
        root: meta.root,
        gitDir: meta.gitDir,
        startingRevision: meta.startingRevision,
        matchesCheckout: true,
      },
    });
  }
}

try {
  main();
} catch (err) {
  die(err instanceof Error ? err.message : String(err));
}
