#!/usr/bin/env node
// The CLI runs in disposable homes and Git repos. No installed profile,
// developer checkout, credentials, or network services are used.

import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

const helper = path.resolve(import.meta.dirname, "../adapters/opencode/autonomous-state.mjs");
const tmp = fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()), "agenticale-state-"));
const windows = process.platform === "win32";
const home = path.join(tmp, "home");
fs.mkdirSync(home, { mode: 0o700 });
const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^GIT_/i.test(key)));
Object.assign(env, { HOME: home, USERPROFILE: home, XDG_CONFIG_HOME: path.join(home, ".config"), GIT_CONFIG_NOSYSTEM: "1" });
// The fixture's Git ignores user/system configuration. The *helper* should
// not accept a GIT_CONFIG_* override, so that key stays out of helper calls.
const cliEnv = { ...env };
delete cliEnv.GIT_CONFIG_NOSYSTEM;

function git(cwd, ...args) {
  return execFileSync("git", ["-c", "user.name=Fixture", "-c", "user.email=fixture@example.test", ...args], {
    cwd, env, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"],
  }).trim();
}

function repoAt(dir) {
  fs.mkdirSync(dir);
  git(dir, "init", "-q", "-b", "main");
  git(dir, "commit", "-qm", "initial", "--allow-empty");
  return dir;
}

function invoke(cwd, args, data, { override, preload } = {}) {
  return spawnSync(process.execPath, [...(preload ? ["--import", preload] : []), helper, ...args], {
    cwd, env: { ...cliEnv, ...override }, input: input(data), encoding: "utf8", timeout: 60000,
  });
}

const input = (data) => typeof data === "string" ? data : data === undefined ? undefined : JSON.stringify(data);
const ok = (r) => { assert.equal(r.status, 0, r.stderr || r.error?.message); return JSON.parse(r.stdout); };
function rejects(r, code) {
  assert.equal(r.status, 1, `${r.stdout}\n${r.stderr || r.error?.message}`);
  assert.equal(r.stdout, "");
  const error = JSON.parse(r.stderr.trim().split("\n").at(-1));
  assert.equal(error.code, code, r.stderr);
  assert.ok(error.recovery);
  assert.ok(Object.hasOwn(error, "location"));
  return error;
}

function scope(scope = "One bounded task") {
  return { scope, exclusions: ["No additional delivery"], dependencies: [], decisions: [], criteria: ["Check"], evidence: [], nextAction: "Run check" };
}

function goal({ head, branch }, name = "Fixture goal") {
  return {
    goal: name, ...scope(), branch, currentHead: head, outcomes: ["Planned"], assessment: null,
    milestones: [], steering: { pause: "none", instructions: [], restrictions: [] },
    activePhase: null, retries: [],
    delivery: { mode: "pending", source: null, reason: "Not selected", basis: [], push: null, prBase: null, commits: [], livePush: null, prUrl: null },
    pendingOperation: null,
  };
}

const target = { repository: "example.test/owner/repo", ref: "refs/heads/demo" };
const destination = { endpoint: "ssh://example.test/owner/repo", target, remote: "origin" };

function richData(data, head) {
  const evidence = [{
    criterion: "Check", revision: head, content: null, environment: "Node 24",
    procedure: "node test", result: "Failed assertion; later checks remain unchecked", provenance: "Child 12, result artifact",
  }];
  return {
    ...data, dependencies: [{ description: "Build first", gates: ["test"] }],
    decisions: [{ description: "Confirm output format", gates: [], resolution: null }],
    evidence, outcomes: ["Gaps", "Incomplete"], assessment: { head, baseTip: head, outcomes: ["Gaps", "Incomplete"], evidence },
    milestones: [{
      id: "m1", ...scope(), outcomes: ["In progress"], assessment: null, tasks: [{
        id: "t1", scope: "Add export", criteria: ["Check"], evidence, acceptance: "not-ready",
        changedPaths: ["csv/output.txt"], review: "Needs a fix", nextAction: "Preserve edits",
      }],
    }],
    steering: {
      pause: "immediate", instructions: ["Do not dispatch"], restrictions: [{
        effect: "Cursor captured", restriction: "Keep the cursor available", restartBasis: null,
        affected: [{ target: "child 12", stop: "unconfirmed", evidence: "Stop sent, no terminal event" }],
      }],
    },
    activePhase: { kind: "task", id: "t1", child: "child 12", before: { head, branch: data.branch, status: "?? filename\0", index: "clean" } },
    retries: [{ kind: "task", id: "t1", count: 1, evidence: "Quota signal", retryAfter: "provider reset" }],
    delivery: {
      mode: "pr", source: "explicit", reason: "Requested", basis: [
        { action: "commit", source: "personal-grant", scope: "This canonical worktree and accepted tasks" },
        { action: "push", source: "confirmation", scope: "Only the recorded destination" },
      ],
      push: destination, prBase: { ...target, ref: "refs/heads/main" }, commits: [],
      livePush: { tip: null, evidence: "Exact ref confirmed absent" }, prUrl: null,
    },
    pendingOperation: { kind: "commit", task: "t1", branch: data.branch, head, index: "clean", attempted: false, paths: [
      { path: "csv/old.txt", mode: null, content: null, stagedContent: null },
      { path: "csv/output.txt", mode: "100644", content: head, stagedContent: head },
    ] },
  };
}

function concurrently(cwd, action, data) {
  return new Promise((resolve, reject) => {
    const p = spawn(process.execPath, [helper, ...action], { cwd, env: cliEnv, stdio: ["pipe", "pipe", "pipe"] });
    const result = { stdout: "", stderr: "" };
    p.stdout.setEncoding("utf8").on("data", (s) => { result.stdout += s; });
    p.stderr.setEncoding("utf8").on("data", (s) => { result.stderr += s; });
    p.on("error", reject);
    p.on("close", (status) => resolve({ ...result, status }));
    p.stdin.end(input(data));
  });
}

function preloadGit(body) {
  return `data:text/javascript,${encodeURIComponent(`
import cp from "node:child_process";
import { syncBuiltinESMExports } from "node:module";
const exec = cp.execFileSync;
cp.execFileSync = (file, args, options) => {
  let i = 3; // --no-optional-locks -C <worktree>
  while (args[i] === "--literal-pathspecs" || args[i] === "-c") i += args[i] === "-c" ? 2 : 1;
  const verb = args[i];
  ${body}
  return exec(file, args, options);
};
syncBuiltinESMExports();`)}`;
}

function deliveryFixture(name, { feature = false, advanceBeforeStart = false, moduleSource = null } = {}) {
  const repo = repoAt(path.join(tmp, `delivery-${name}`));
  git(repo, "config", "user.name", "Fixture");
  git(repo, "config", "user.email", "fixture@example.test");
  git(repo, "config", "core.autocrlf", "false");
  git(repo, "config", "commit.gpgSign", "false");
  fs.writeFileSync(path.join(repo, "old file"), "remove\n");
  if (moduleSource) git(repo, "-c", "protocol.file.allow=always", "submodule", "add", "--name", "product",
    moduleSource, "modules/product");
  git(repo, "add", "--", "old file");
  git(repo, "commit", "-qm", "baseline");
  const bare = path.join(tmp, `bare ${name}.git`);
  git(repo, "init", "--bare", "-b", "main", bare);
  const endpoint = pathToFileURL(bare).href;
  const initial = git(repo, "rev-parse", "HEAD");
  const live = advanceBeforeStart ?
    git(repo, "commit-tree", `${initial}^{tree}`, "-p", initial, "-m", "unrelated remote advance") : initial;
  git(repo, "push", endpoint, `${live}:refs/heads/main`);
  // Deliberately distinct fetch and push URLs. Also exercise pushInsteadOf
  // for the configured alias; the actual push must use the pinned result.
  const fetch = pathToFileURL(path.join(tmp, "must-not-use.git")).href;
  git(repo, "remote", "add", "origin", fetch);
  git(repo, "config", `url.${endpoint}.pushInsteadOf`, fetch);
  if (feature) git(repo, "checkout", "-b", "feature");
  const { checkout } = ok(invoke(repo, ["status"]));
  const push = { endpoint, remote: "origin", target: { repository: `fixture.test/${name}`, ref: checkout.branch } };
  const base = { endpoint, target: { ...push.target, ref: "refs/heads/main" }, tip: checkout.head };
  const seed = goal(checkout, name);
  Object.assign(seed.delivery, { mode: feature ? "pr" : "trunk", push, prBase: feature ? base.target : null,
    livePush: { tip: feature ? null : live, evidence: "Fixture preflight exact live ref" } });
  let value = ok(invoke(repo, ["start", "absent"], seed));
  const command = (cmd, data, options) => invoke(repo, [cmd, String(value.state.revision)], data, options);
  const take = (cmd, data, options) => (value = ok(command(cmd, data, options)));
  const load = () => (value = ok(invoke(repo, ["status"])));
  const update = (data) => take("update", data);
  function commitIntent(id, paths = ok(invoke(repo, ["review"])).paths) {
    const data = value.state.data;
    const task = { id, scope: id, criteria: [], evidence: [], acceptance: "accepted",
      changedPaths: paths.map((e) => e.path), review: "Reviewed fixture fingerprint", nextAction: "Deliver" };
    const milestone = { id: `milestone-${id}`, ...scope(), outcomes: [], assessment: null, tasks: [task] };
    return update({ ...data, milestones: [...data.milestones, milestone], pendingOperation: {
      kind: "commit", task: id, branch: checkout.branch, head: data.currentHead, index: "clean", paths, attempted: false,
    } });
  }
  function pushIntent(outgoing = [value.state.data.currentHead], overrides = {}) {
    const data = value.state.data;
    return update({ ...data, pendingOperation: { kind: "push", commit: data.currentHead,
      destination: push, priorTip: data.delivery.livePush.tip, base: feature && data.delivery.livePush.tip === null ? base : null,
      outgoing, attempted: false, ...overrides } });
  }
  return { repo, bare, base, push, checkout, command, take, load, update, commitIntent, pushIntent,
    ref: (ref = checkout.branch) => git(bare, "rev-parse", "--verify", ref),
    refs: () => git(bare, "for-each-ref", "--format=%(objectname) %(refname)"),
    get value() { return value; },
    write: (name, content = "reviewed bytes\n") => fs.writeFileSync(path.join(repo, name), content) };
}

function passing(data) {
  return { ...data, outcomes: ["Passed"], assessment: {
    head: data.currentHead, baseTip: null, outcomes: ["Passed"],
    evidence: data.criteria.map((criterion) => ({
      criterion, revision: data.currentHead, content: null, environment: null,
      procedure: "Fixture assessment", result: "Passed", provenance: null,
    })),
  } };
}

function testSubmoduleAndStatus() {
  const source = repoAt(path.join(tmp, "module-source"));
  const fixture = deliveryFixture("modules", { moduleSource: source });
  const product = path.join(fixture.repo, "modules", "product");
  assert.ok(fs.statSync(path.join(product, ".git")).isFile());
  const productState = ok(invoke(product, ["status"]));
  assert.equal(productState.checkout.identity.root, fs.realpathSync.native(product));
  assert.equal(productState.checkout.identity.gitDir, fs.realpathSync.native(path.join(fixture.repo, ".git", "modules", "product")));
  assert.notEqual(productState.location, fixture.value.location);
  assert.ok(ok(invoke(product, ["start", "absent"], goal(productState.checkout))).state);
  fixture.write("README.md", "Reviewed docs change\n");
  assert.deepEqual(ok(invoke(fixture.repo, ["review"])).paths.map((entry) => entry.path), ["README.md"]);
  fixture.commitIntent("docs");
  fixture.take("commit", JSON.stringify("Unrelated documentation"));
  fixture.pushIntent();
  fixture.take("push");

  // R3-01: git submodule update absorbs into the linked superproject's
  // worktree admin directory, not the main superproject's module namespace.
  const linked = path.join(tmp, "linked-superproject");
  git(fixture.repo, "worktree", "add", "-qb", "linked-superproject", linked);
  git(linked, "-c", "protocol.file.allow=always", "submodule", "update", "--init");
  const linkedProduct = path.join(linked, "modules", "product");
  const linkedAdmin = git(linked, "rev-parse", "--absolute-git-dir");
  const linkedState = ok(invoke(linkedProduct, ["status"]));
  assert.equal(linkedState.checkout.identity.root, fs.realpathSync.native(linkedProduct));
  assert.equal(linkedState.checkout.identity.gitDir, fs.realpathSync.native(path.join(linkedAdmin, "modules", "product")));
  assert.notEqual(linkedState.location, productState.location);
  assert.equal(linkedState.state, null);
  assert.equal(fs.existsSync(linkedState.location), false);
  const linkedMarker = path.join(linkedProduct, ".git");
  const originalLink = fs.readFileSync(linkedMarker);
  fs.writeFileSync(linkedMarker, `gitdir: ${productState.checkout.identity.gitDir}\n`);
  rejects(invoke(linkedProduct, ["status"]), "checkout");
  fs.writeFileSync(linkedMarker, originalLink);

  // Local product checkout with only a changed gitlink or nested dirt is
  // not an ordinary superproject task change, even if Git normally ignores it.
  git(fixture.repo, "config", "submodule.product.ignore", "all");
  fs.writeFileSync(path.join(product, "untracked"), "dirt\n");
  rejects(invoke(fixture.repo, ["review"]), "scope");
  fs.unlinkSync(path.join(product, "untracked"));
  git(product, "commit", "-qm", "new gitlink", "--allow-empty");
  rejects(invoke(fixture.repo, ["review"]), "scope");
  git(fixture.repo, "add", "--", "modules/product");
  rejects(invoke(fixture.repo, ["review"]), "scope");
  git(fixture.repo, "reset", "-q", "HEAD", "--", "modules/product");
  fs.renameSync(product, path.join(tmp, "removed-product"));
  rejects(invoke(fixture.repo, ["review"]), "scope");
  fs.renameSync(path.join(tmp, "removed-product"), product);

  // Two absorbed modules at the same commit are not interchangeable.
  git(fixture.repo, "-c", "protocol.file.allow=always", "submodule", "add", "--name", "peer", source, "modules/peer");
  const marker = path.join(product, ".git");
  const prior = fs.readFileSync(marker);
  fs.writeFileSync(marker, fs.readFileSync(path.join(fixture.repo, "modules", "peer", ".git")));
  rejects(invoke(product, ["status"]), "checkout");
  fs.writeFileSync(marker, prior);

  const observed = repoAt(path.join(tmp, "read-only-status"));
  fs.writeFileSync(path.join(observed, ".gitattributes"), "tracked filter=fixture\n");
  fs.writeFileSync(path.join(observed, "tracked"), "tracked\n");
  git(observed, "add", ".");
  git(observed, "commit", "-qm", "tracked filter path");
  const hooks = path.join(observed, ".git", "hooks");
  for (const type of ["filter", "monitor"]) {
    const script = path.join(hooks, `fixture-${type}`);
    fs.writeFileSync(script, `#!/bin/sh\n: > .git/ran-${type}\n${type === "filter" ? "cat" : "exit 1"}\n`, { mode: 0o755 });
  }
  git(observed, "config", "filter.fixture.clean", ".git/hooks/fixture-filter");
  git(observed, "config", "core.fsmonitor", ".git/hooks/fixture-monitor");
  const tracked = path.join(observed, "tracked");
  fs.writeFileSync(tracked, "changed\n"); // Same size, so Git needs content comparison.
  fs.utimesSync(tracked, new Date(2000, 0, 1), new Date(2000, 0, 1));
  const index = path.join(observed, ".git", "index");
  const trace = path.join(observed, "trace");
  const bytes = fs.readFileSync(index);
  const unopened = ok(invoke(observed, ["status"], undefined, { override: { GIT_TRACE_PERFORMANCE: trace } }));
  assert.equal(unopened.state, null);
  assert.equal(fs.existsSync(unopened.location), false);
  assert.equal(fs.existsSync(trace), false);
  for (const type of ["filter", "monitor"]) assert.equal(fs.existsSync(path.join(observed, ".git", `ran-${type}`)), false);
  assert.deepEqual(fs.readFileSync(index), bytes);
  // Positive control (only in this disposable fixture): ordinary porcelain
  // status, even without optional locks, executes both configured commands.
  git(observed, "--no-optional-locks", "status", "--porcelain");
  for (const type of ["filter", "monitor"]) assert.ok(fs.existsSync(path.join(observed, ".git", `ran-${type}`)));
}

function testDelivery() {
  // Literal filenames, additions, deletions, modes, and full staged scope.
  // This also runs on Windows (shell scripts run with Git for Windows).
  const success = deliveryFixture("success");
  success.write("[literal] $name");
  success.write("-dash");
  success.write(".gitattributes", "crlf.txt text eol=crlf\n");
  success.write("crlf.txt", "first\r\nsecond\r\n");
  fs.unlinkSync(path.join(success.repo, "old file"));
  if (!windows) {
    fs.chmodSync(path.join(success.repo, "-dash"), 0o755);
    fs.symlinkSync("[literal] $name", path.join(success.repo, "symlink"));
  }
  const files = ok(invoke(success.repo, ["review"])).paths;
  assert.deepEqual(files.find((e) => e.path === "old file"), { path: "old file", mode: null, content: null, stagedContent: null });
  const crlf = files.find((e) => e.path === "crlf.txt");
  assert.notEqual(crlf.content, crlf.stagedContent);
  assert.equal(files.find((e) => e.path === "-dash").mode, windows ? "100644" : "100755");
  if (!windows) assert.equal(files.find((e) => e.path === "symlink").mode, "120000");
  const prepared = success.commitIntent("task", files);
  rejects(success.command("push"), "intent");
  success.write("crlf.txt", "first\nsecond\n"); // Same staged blob, different reviewed bytes.
  rejects(success.command("commit", JSON.stringify("Task")), "scope");
  success.write("crlf.txt", "first\r\nsecond\r\n");
  success.write("-dash", "unreviewed bytes");
  rejects(success.command("commit", JSON.stringify("Task")), "scope");
  if (!windows) {
    success.write("-dash");
    fs.chmodSync(path.join(success.repo, "-dash"), 0o644);
    rejects(success.command("commit", JSON.stringify("Task")), "scope");
    fs.chmodSync(path.join(success.repo, "-dash"), 0o755);
  } else success.write("-dash");
  git(success.repo, "add", "--", "[literal] $name");
  rejects(success.command("commit", JSON.stringify("Task")), "index");
  assert.equal(success.load().state.revision, prepared.state.revision);
  git(success.repo, "reset", "-q", "HEAD");
  const committed = success.take("commit", JSON.stringify("Task"));
  const { oid: accepted } = committed.deliveryEvidence;
  assert.equal(committed.state.revision, prepared.state.revision + 2);
  assert.equal(committed.deliveryEvidence.parent, success.checkout.head);
  assert.equal(git(success.repo, "rev-parse", "HEAD"), accepted);
  assert.equal(git(success.repo, "rev-parse", "HEAD:crlf.txt"), crlf.stagedContent);
  assert.equal(git(success.repo, "status", "--porcelain"), "");
  assert.equal(committed.state.data.pendingOperation, null);
  assert.equal(committed.state.data.delivery.commits[0].oid, accepted);
  assert.equal(success.ref(), success.checkout.head);
  rejects(success.command("update", { ...committed.state.data,
    delivery: { ...committed.state.data.delivery, commits: [] } }), "intent");
  rejects(success.command("update", { ...committed.state.data,
    delivery: { ...committed.state.data.delivery, livePush: { tip: accepted, evidence: "fabricated" } } }), "intent");
  success.pushIntent();
  git(success.repo, "tag", "-am", "Tag must not follow", "private-tag");
  git(success.repo, "branch", "secondary");
  git(success.repo, "config", "push.followTags", "true");
  git(success.repo, "config", "push.recurseSubmodules", "on-demand");
  git(success.repo, "config", "push.pushOption", "must-not-send");
  git(success.repo, "config", "remote.origin.mirror", "true");
  git(success.repo, "config", "remote.origin.push", "refs/heads/*:refs/heads/*");
  const pushed = success.take("push");
  assert.equal(pushed.deliveryEvidence.observed, "confirmed");
  assert.equal(pushed.state.data.delivery.livePush.tip, accepted);
  assert.equal(success.refs(), `${accepted} refs/heads/main`);
  assert.equal(pushed.state.data.pendingOperation, null);
  success.update(pushed.state.data); // A verified push advances the saved expectation.
  success.update(passing(success.value.state.data));

  // R2-01: a delivered ID is not evidence for an extra uncommitted path.
  const altered = structuredClone(success.value.state);
  const changedTask = altered.data.milestones[0].tasks[0];
  changedTask.changedPaths.push("not-committed");
  success.write("not-committed");
  rejects(success.command("update", altered.data), "intent");
  assert.deepEqual(success.load().state.data, passing(pushed.state.data));
  // Also catch an incompatible task record saved by an earlier installation.
  const stateFile = success.value.location;
  const priorBytes = fs.readFileSync(stateFile);
  fs.writeFileSync(stateFile, JSON.stringify(altered));
  rejects(success.command("close"), "unfinished");
  fs.writeFileSync(stateFile, priorBytes);
  fs.rmSync(path.join(success.repo, "not-committed"));
  const reordered = structuredClone(success.value.state.data);
  reordered.milestones[0].tasks[0].changedPaths.reverse();
  success.update(reordered); // Order does not change the committed set.
  assert.equal(success.take("close").state.status, "closed");

  const incomplete = deliveryFixture("incomplete-close");
  incomplete.write("reviewed");
  incomplete.commitIntent("missing");
  const savedIntent = incomplete.value.state.data.pendingOperation;
  const undelivered = passing({ ...incomplete.value.state.data, pendingOperation: null });
  incomplete.update(undelivered);
  rejects(incomplete.command("close"), "unfinished"); // Accepted task without a commit.
  incomplete.update({ ...undelivered, pendingOperation: savedIntent });
  const waiting = incomplete.take("commit", JSON.stringify("Not yet pushed"));
  incomplete.update(passing(waiting.state.data));
  rejects(incomplete.command("close"), "unfinished");
  incomplete.pushIntent();
  incomplete.take("push");
  git(incomplete.bare, "update-ref", incomplete.checkout.branch, incomplete.checkout.head);
  rejects(incomplete.command("close"), "unfinished"); // Saved evidence alone is not enough.
  assert.equal(incomplete.load().state.status, "active");

  const hook = deliveryFixture("hook");
  hook.write("edited");
  hook.commitIntent("fails-hook");
  fs.writeFileSync(path.join(hook.repo, ".git", "hooks", "pre-commit"), "#!/bin/sh\nprintf 'PRIVATE_HOOK_OUTPUT\\n' >&2\nexit 1\n", { mode: 0o755 });
  const hookError = rejects(hook.command("commit", JSON.stringify("Do not publish")), "git-delivery");
  assert.doesNotMatch(JSON.stringify(hookError), /PRIVATE_HOOK_OUTPUT/);
  assert.equal(hook.ref(), hook.checkout.head);
  assert.equal(git(hook.repo, "rev-parse", "HEAD"), hook.checkout.head);
  assert.equal(git(hook.repo, "diff", "--cached", "--name-only"), "edited");
  const retained = hook.load().state.data;
  assert.equal(retained.pendingOperation.attempted, "failed");
  assert.deepEqual(retained.delivery.commits, []);
  rejects(hook.command("commit", JSON.stringify("No replay")), "intent");
  rejects(hook.command("reconcile"), "intent");
  rejects(hook.command("update", { ...retained, pendingOperation: null }), "intent");
  git(hook.repo, "checkout", "-qb", "same-head");
  rejects(hook.command("abandon"), "checkout-changed");
  git(hook.repo, "checkout", "main");
  const disposition = hook.take("abandon");
  assert.equal(disposition.state.data.pendingOperation, null);
  assert.deepEqual(disposition.state.data.delivery, retained.delivery);
  assert.equal(git(hook.repo, "diff", "--cached", "--name-only"), "edited", "Abandon must not reset the staged work");
  rejects(hook.command("abandon"), "intent");

  const filter = deliveryFixture("filter");
  filter.write(".gitattributes", "reviewed filter=unspecified\n");
  filter.write("reviewed");
  git(filter.repo, "config", "filter.unspecified.clean", "exit 42");
  rejects(invoke(filter.repo, ["review"]), "scope");

  const dirtyStage = deliveryFixture("staged");
  dirtyStage.write("reviewed");
  dirtyStage.commitIntent("unexpected-stage");
  const afterAdd = preloadGit(`if (verb === "commit") throw new Error("Commit must never launch");
  if (verb === "add") {
    const result = exec(file, args, options);
    exec(file, ["-C", ${JSON.stringify(dirtyStage.repo)}, "rm", "--", "old file"], { ...options, input: "" });
    return result;
  }`);
  rejects(dirtyStage.command("commit", JSON.stringify("Do not commit"), { preload: afterAdd }), "scope");
  assert.equal(git(dirtyStage.repo, "rev-parse", "HEAD"), dirtyStage.checkout.head);
  const stagedScope = git(dirtyStage.repo, "diff", "--cached", "--raw");
  assert.equal(git(dirtyStage.repo, "diff", "--cached", "--name-only"), "old file\nreviewed");
  const rejectedStage = dirtyStage.load().state.data;
  assert.equal(rejectedStage.pendingOperation.attempted, "failed");
  rejects(dirtyStage.command("reconcile"), "intent");
  rejects(dirtyStage.command("commit", JSON.stringify("Do not replay")), "intent");
  const abandonedStage = dirtyStage.take("abandon").state.data;
  assert.equal(abandonedStage.pendingOperation, null);
  assert.deepEqual(abandonedStage.delivery, rejectedStage.delivery);
  assert.equal(git(dirtyStage.repo, "diff", "--cached", "--raw"), stagedScope);
  rejects(invoke(dirtyStage.repo, ["review"]), "index");

  const wrongCommit = deliveryFixture("wrong-commit");
  wrongCommit.write("reviewed");
  wrongCommit.commitIntent("unexpected-commit");
  fs.writeFileSync(path.join(wrongCommit.repo, ".git", "hooks", "pre-commit"),
    "#!/bin/sh\ngit rm -- 'old file' >/dev/null\n", { mode: 0o755 });
  rejects(wrongCommit.command("commit", JSON.stringify("Hook changed the commit")), "scope");
  assert.notEqual(git(wrongCommit.repo, "rev-parse", "HEAD"), wrongCommit.checkout.head);
  assert.deepEqual(wrongCommit.load().state.data.delivery.commits, []);
  rejects(wrongCommit.command("reconcile"), "scope");
  assert.equal(wrongCommit.ref(), wrongCommit.checkout.head);

  const lostCommit = deliveryFixture("lost-commit");
  lostCommit.write("reviewed");
  lostCommit.commitIntent("lost");
  const lost = (command) => preloadGit(`if (verb === ${JSON.stringify(command)}) {
    exec(file, args, options);
    throw new Error("injected lost response after real Git write");
  }`);
  const noWrites = preloadGit(`if (["add", "commit", "push"].includes(verb)) throw new Error("Unexpected Git write");`);
  rejects(lostCommit.command("commit", JSON.stringify("Interrupted"), { preload: lost("commit") }), "git-delivery");
  const liveCommit = git(lostCommit.repo, "rev-parse", "HEAD");
  assert.notEqual(liveCommit, lostCommit.checkout.head);
  assert.equal(lostCommit.load().state.data.pendingOperation.attempted, true);
  rejects(lostCommit.command("abandon"), "intent");
  assert.equal(lostCommit.take("reconcile", undefined, { preload: noWrites }).deliveryEvidence.oid, liveCommit);
  lostCommit.pushIntent();
  rejects(lostCommit.command("push", undefined, { preload: lost("push") }), "git-delivery");
  assert.equal(lostCommit.ref(), liveCommit);
  assert.equal(lostCommit.load().state.data.delivery.livePush.tip, lostCommit.checkout.head);
  const guardSlot = path.dirname(lostCommit.value.location);
  assert.ok(fs.readdirSync(guardSlot).some((entry) => entry.startsWith(".receive-") &&
    fs.existsSync(path.join(guardSlot, entry, "reference-transaction"))), "Uncertain transport must retain its receiver guard");
  rejects(lostCommit.command("abandon"), "intent");
  rejects(lostCommit.command("push"), "intent");
  assert.equal(lostCommit.take("reconcile", undefined, { preload: noWrites }).deliveryEvidence.observed, "reconciled");
  assert.equal(lostCommit.value.state.data.delivery.livePush.tip, liveCommit);

  const already = deliveryFixture("already");
  already.write("reviewed");
  already.commitIntent("already");
  const alreadyOid = already.take("commit", JSON.stringify("Already published")).deliveryEvidence.oid;
  already.pushIntent();
  git(already.repo, "push", already.push.endpoint, `${alreadyOid}:${already.checkout.branch}`);
  assert.equal(already.take("push", undefined, { preload: noWrites }).deliveryEvidence.observed, "already-live");

  const unrelated = deliveryFixture("unrelated");
  git(unrelated.repo, "commit", "--allow-empty", "-qm", "Unrelated local history");
  const foreign = git(unrelated.repo, "rev-parse", "HEAD");
  unrelated.update({ ...unrelated.value.state.data, currentHead: foreign });
  unrelated.write("reviewed");
  unrelated.commitIntent("good");
  unrelated.take("commit", JSON.stringify("Accepted but not the ancestor"));
  unrelated.pushIntent();
  rejects(unrelated.command("push"), "range");
  assert.equal(unrelated.ref(), unrelated.checkout.head);

  const diverging = deliveryFixture("diverging", { advanceBeforeStart: true });
  diverging.write("reviewed");
  diverging.commitIntent("task");
  diverging.take("commit", JSON.stringify("Diverging local commit"));
  diverging.pushIntent();
  rejects(diverging.command("push"), "range");
  assert.equal(diverging.ref(), diverging.value.state.data.delivery.livePush.tip);

  // R8-02: cancelling an unattempted intent and temporarily clearing the
  // route must not let an update rebase its lease onto a newly observed tip.
  const reset = deliveryFixture("reset-expectation");
  reset.write("one");
  reset.commitIntent("first");
  const first = reset.take("commit", JSON.stringify("First accepted task")).deliveryEvidence.oid;
  reset.write("two");
  reset.commitIntent("second");
  const second = reset.take("commit", JSON.stringify("Second accepted task")).deliveryEvidence.oid;
  const preparedReset = reset.pushIntent([first, second]).state.data;
  git(reset.repo, "push", reset.push.endpoint, `${first}:${reset.checkout.branch}`);
  const cleared = reset.update({ ...preparedReset, pendingOperation: null,
    delivery: { ...preparedReset.delivery, push: null, livePush: null } }).state;
  rejects(reset.command("update", { ...cleared.data, delivery: { ...preparedReset.delivery,
    livePush: { tip: first, evidence: "Newly observed remote tip" } } }), "intent");
  assert.deepEqual(reset.load().state, cleared);
  reset.update({ ...cleared.data, delivery: preparedReset.delivery });
  reset.pushIntent([first, second]);
  rejects(reset.command("push"), "remote-changed");
  assert.equal(reset.ref(), first);
  assert.equal(reset.load().state.data.pendingOperation.priorTip, reset.checkout.head);

  // R8-01: Git can treat a bare source OID as a local ref name. An exact
  // destination lease alone does not stop it sending the tag's unrelated tip.
  const shadow = deliveryFixture("shadow-oid");
  shadow.write("reviewed");
  shadow.commitIntent("task");
  const shadowOid = shadow.take("commit", JSON.stringify("Accepted")).deliveryEvidence.oid;
  const shadowPrepared = shadow.pushIntent().state;
  const otherRoot = git(shadow.repo, "commit-tree", `${shadow.checkout.head}^{tree}`, "-m", "Unrelated root");
  const shadowTag = `refs/tags/${shadowOid}`;
  git(shadow.repo, "update-ref", shadowTag, otherRoot);
  const beforeShadow = shadow.refs();
  const result = shadow.command("push");
  assert.equal(shadow.refs(), beforeShadow, "The ambiguous source must not update any remote ref");
  rejects(result, "source");
  assert.deepEqual(shadow.load().state, shadowPrepared);
  git(shadow.repo, "update-ref", "-d", shadowTag);
  const lateShadow = preloadGit(`if (verb === "push") {
    exec(file, ["-C", ${JSON.stringify(shadow.repo)}, "update-ref", ${JSON.stringify(shadowTag)},
      ${JSON.stringify(otherRoot)}], options);
  }`);
  assert.equal(shadow.take("push", undefined, { preload: lateShadow }).deliveryEvidence.tip, shadowOid);
  assert.equal(git(shadow.repo, "rev-parse", "--verify", shadowTag), otherRoot);
  assert.equal(shadow.refs(), `${shadowOid} refs/heads/main`);

  const changed = deliveryFixture("changed");
  changed.write("reviewed");
  changed.commitIntent("task");
  changed.take("commit", JSON.stringify("Accepted"));
  changed.pushIntent();
  git(changed.repo, "config", "remote.origin.pushurl", "file:///never-use.git");
  rejects(changed.command("push"), "endpoint");
  assert.equal(changed.load().state.data.pendingOperation.attempted, false);
  git(changed.repo, "config", "remote.origin.pushurl", changed.push.endpoint);
  git(changed.repo, "config", "--add", "remote.origin.pushurl", "file:///second-never-use.git");
  rejects(changed.command("push"), "endpoint");
  // The alias resolves to the approved endpoint via pushInsteadOf, but an
  // ordinary insteadOf would apply if that result were used as a new URL.
  git(changed.repo, "config", "--unset-all", "remote.origin.pushurl");
  git(changed.repo, "config", "url.file:///second-never-use.git.insteadOf", changed.push.endpoint);
  assert.equal(git(changed.repo, "remote", "get-url", "--push", "--all", "origin"), changed.push.endpoint);
  rejects(changed.command("push"), "endpoint");
  assert.equal(changed.load().state.data.pendingOperation.attempted, false);
  assert.equal(changed.ref(), changed.checkout.head);

  const race = deliveryFixture("race");
  race.write("one");
  race.commitIntent("first");
  const intermediate = race.take("commit", JSON.stringify("First accepted task")).deliveryEvidence.oid;
  race.write("two");
  race.commitIntent("second");
  const latest = race.take("commit", JSON.stringify("Second accepted task")).deliveryEvidence.oid;
  race.pushIntent([intermediate, latest]);
  const concurrent = (fixture, advance) => preloadGit(`if (verb === "push") {
    exec(file, ["-C", ${JSON.stringify(fixture.repo)}, "push", ${JSON.stringify(fixture.push.endpoint)},
      ${JSON.stringify(`${advance}:${fixture.checkout.branch}`)}], options);
  }`);
  // Even though the new live tip would fast-forward to the accepted commit,
  // the conditional update must lose; this occurs after ls-remote preflight.
  rejects(race.command("push", undefined, { preload: concurrent(race, intermediate) }), "git-delivery");
  assert.equal(race.ref(), intermediate);
  assert.equal(git(race.repo, "rev-parse", "HEAD"), latest);
  assert.equal(race.load().state.data.pendingOperation.attempted, "failed");
  rejects(race.command("reconcile"), "intent");
  assert.equal(race.take("abandon").state.data.pendingOperation, null);
  assert.equal(race.value.state.data.delivery.livePush.tip, race.checkout.head);
  assert.deepEqual(race.value.state.data.delivery.commits.map((item) => item.oid), [intermediate, latest]);
  race.pushIntent([intermediate, latest]);
  rejects(race.command("push"), "remote-changed");

  for (const kind of ["new", "new-race", "base-advanced"]) {
    const feature = deliveryFixture(kind, { feature: true });
    feature.write("reviewed");
    feature.commitIntent("feature");
    const featureOid = feature.take("commit", JSON.stringify("First feature commit")).deliveryEvidence.oid;
    assert.equal(feature.refs(), `${feature.checkout.head} refs/heads/main`);
    feature.pushIntent();
    if (kind === "base-advanced") {
      const baseAdvance = git(feature.repo, "commit-tree", `${feature.checkout.head}^{tree}`, "-p", feature.checkout.head, "-m", "base advance");
      git(feature.repo, "push", feature.push.endpoint, `${baseAdvance}:refs/heads/main`);
      rejects(feature.command("push"), "remote-changed");
      assert.equal(feature.refs(), `${baseAdvance} refs/heads/main`);
      continue;
    }
    if (kind === "new") {
      assert.equal(feature.take("push").deliveryEvidence.tip, featureOid);
      assert.equal(feature.ref(), featureOid);
      const assessed = passing(feature.value.state.data);
      feature.update({ ...assessed, assessment: { ...assessed.assessment, baseTip: feature.base.tip } });
      rejects(feature.command("close"), "unfinished"); // No verified PR result.
      feature.update({ ...feature.value.state.data, delivery: {
        ...feature.value.state.data.delivery, prUrl: "https://fixture.test/new/pulls/1",
      } });
      assert.equal(feature.take("close").state.status, "closed");
    } else {
      rejects(feature.command("push", undefined, { preload: concurrent(feature, feature.checkout.head) }), "git-delivery");
      assert.equal(feature.ref(), feature.checkout.head);
    }
    assert.equal(feature.ref("refs/heads/main"), feature.checkout.head);
  }

  const noDiff = deliveryFixture("no-pr-diff", { feature: true });
  noDiff.write("temporary");
  noDiff.commitIntent("add");
  const added = noDiff.take("commit", JSON.stringify("Add temporary file")).deliveryEvidence.oid;
  fs.unlinkSync(path.join(noDiff.repo, "temporary"));
  noDiff.commitIntent("remove");
  const removed = noDiff.take("commit", JSON.stringify("Remove temporary file")).deliveryEvidence.oid;
  noDiff.pushIntent([added, removed]);
  noDiff.take("push");
  const assessed = passing(noDiff.value.state.data);
  noDiff.update({ ...assessed, assessment: { ...assessed.assessment, baseTip: noDiff.base.tip } });
  assert.equal(noDiff.take("close").state.status, "closed", "No net PR diff requires no PR");
}

function testConcreteDestination() {
  const alternate = "refs/heads/not-authorized";
  for (const mode of ["resolved", "already-live", "dangling", "late", "opaque", "reconcile"]) {
    const feature = mode === "dangling";
    const fixture = deliveryFixture(`ref-${mode}`, { feature });
    fixture.write("reviewed");
    fixture.commitIntent("accepted");
    const { oid: accepted } = fixture.take("commit", JSON.stringify("Approved task")).deliveryEvidence;
    const dest = fixture.checkout.branch;
    if (mode === "opaque") {
      const network = "https://opaque.invalid/owner/repo";
      git(fixture.repo, "config", "remote.origin.pushurl", network);
      const { delivery } = fixture.value.state.data;
      const route = { ...delivery.push, endpoint: network };
      fixture.update({ ...fixture.value.state.data, delivery: { ...delivery, push: route } });
      fixture.pushIntent([accepted], { destination: route });
      const noTransport = preloadGit(`if (["push", "ls-remote"].includes(verb)) throw new Error("unexpected transport");`);
      rejects(fixture.command("push", undefined, { preload: noTransport }), "remote-proof");
      assert.equal(fixture.load().state.data.pendingOperation.attempted, false);
      continue;
    }
    fixture.pushIntent();
    if (mode === "reconcile") {
      // A response lost after a real successful push is still uncertain.
      const lostPush = preloadGit(`if (verb === "push") {
        exec(file, args, options);
        throw new Error("lost");
      }`);
      rejects(fixture.command("push", undefined, { preload: lostPush }), "git-delivery");
      fixture.load();
    }
    if (mode === "already-live" || mode === "reconcile") {
      git(fixture.repo, "push", fixture.push.endpoint, `${accepted}:${alternate}`);
    } else if (!feature) {
      git(fixture.bare, "update-ref", alternate, fixture.checkout.head);
    }
    if (mode === "late") {
      // pre-push runs after receive-pack's advertisement. The alias
      // resolves to exactly the prior OID: the prepared transaction guard,
      // rather than the preflight or receiver startup check, must stop it.
      const b = fixture.bare.replaceAll("\\", "/").replaceAll("'", "'\\''");
      fs.writeFileSync(path.join(fixture.repo, ".git", "hooks", "pre-push"),
        `#!/bin/sh\nexec git --git-dir='${b}' symbolic-ref '${dest}' '${alternate}'\n`, { mode: 0o755 });
      rejects(fixture.command("push"), "git-delivery");
      assert.equal(fixture.ref(alternate), fixture.checkout.head);
      assert.equal(git(fixture.bare, "symbolic-ref", dest), alternate);
      // Some Git versions abort the transport without a porcelain rejection
      // row. The helper must not mistake that for an unattempted operation.
      const attempted = fixture.load().state.data.pendingOperation.attempted;
      assert.ok(attempted === true || attempted === "failed");
      if (attempted === true) rejects(fixture.command("abandon"), "intent");
      continue;
    }
    git(fixture.bare, "symbolic-ref", dest, alternate);
    const before = fixture.refs();
    rejects(fixture.command(mode === "reconcile" ? "reconcile" : "push"), "remote-proof");
    assert.equal(fixture.refs(), before);
    assert.equal(git(fixture.bare, "symbolic-ref", dest), alternate);
    assert.equal(fixture.load().state.data.pendingOperation.attempted, mode === "reconcile");
  }

  const hooked = deliveryFixture("existing-receive-policy");
  hooked.write("reviewed");
  hooked.commitIntent("accepted");
  hooked.take("commit", JSON.stringify("Approved task"));
  hooked.pushIntent();
  const existing = "#!/bin/sh\nexit 1\n";
  const hook = path.join(hooked.bare, "hooks", "pre-receive");
  fs.writeFileSync(hook, existing, { mode: 0o755 });
  rejects(hooked.command("push"), "remote-proof");
  assert.equal(hooked.ref(), hooked.checkout.head);
  assert.equal(fs.readFileSync(hook, "utf8"), existing);
  assert.equal(hooked.load().state.data.pendingOperation.attempted, false);
}

function testFileEndpointIdentity() {
  const fixture = deliveryFixture("file-endpoint-identity");
  fixture.write("reviewed");
  fixture.commitIntent("accepted");
  const { oid: accepted } = fixture.take("commit", JSON.stringify("Approved task")).deliveryEvidence;
  const elsewhere = path.join(tmp, "elsewhere");
  fs.mkdirSync(elsewhere);
  const other = path.join(elsewhere, path.basename(fixture.bare));
  git(tmp, "clone", "--bare", fixture.bare, other);
  const otherURL = pathToFileURL(other).href;
  git(other, "update-ref", "refs/heads/endpoint-marker", fixture.checkout.head);
  const refs = (root) => git(root, "for-each-ref", "--format=%(objectname) %(refname)");
  const prior = [refs(fixture.bare), refs(other)];
  const recorded = fixture.value.state.data;
  const checkAmbiguous = (endpoint) => {
    git(fixture.repo, "config", "remote.origin.pushurl", endpoint);
    const route = { ...fixture.push, endpoint };
    fixture.update({ ...recorded, delivery: { ...recorded.delivery, push: route } });
    fixture.pushIntent([accepted], { destination: route });
    rejects(fixture.command("push", undefined, { preload: preloadGit(`if (verb === "push") throw new Error("Unexpected push");`) }),
      "remote-proof");
    assert.equal(fixture.load().state.data.pendingOperation.attempted, false);
    assert.deepEqual([refs(fixture.bare), refs(other)], prior);
    fixture.update(recorded);
  };

  const slash = fixture.push.endpoint.lastIndexOf("/");
  const endpointWith = (component) => `${fixture.push.endpoint.slice(0, slash)}/${component}${fixture.push.endpoint.slice(slash)}`;
  checkAmbiguous(endpointWith("."));
  if (!windows) {
    const child = path.join(elsewhere, "child");
    fs.mkdirSync(child);
    fs.symlinkSync(child, path.join(tmp, "link"));
    const ambiguous = endpointWith("link/..");
    assert.equal(new URL(ambiguous).href, fixture.push.endpoint);
    assert.match(git(fixture.repo, "ls-remote", "--heads", ambiguous), /\trefs\/heads\/endpoint-marker$/m,
      "Git itself resolves the configured spelling to the other receiver");
    checkAmbiguous(ambiguous);
  }

  git(fixture.repo, "config", "remote.origin.pushurl", fixture.push.endpoint);
  fixture.pushIntent();
  // A rewrite after preflight reaches the receiver command with a different
  // argument. It must not write either repo, even if both meet the lease.
  const lateRewrite = preloadGit(`if (verb === "push") {
    args.splice(i, 0, "-c", ${JSON.stringify(`url.${otherURL}.insteadOf=${fixture.push.endpoint}`)});
  }`);
  rejects(fixture.command("push", undefined, { preload: lateRewrite }), "git-delivery");
  const pending = fixture.load().state.data;
  assert.equal(pending.pendingOperation.attempted, true);
  assert.deepEqual(pending.delivery, recorded.delivery);
  assert.equal(git(fixture.repo, "rev-parse", "HEAD"), accepted);
  assert.deepEqual([refs(fixture.bare), refs(other)], prior);
}

try {
  const repo = repoAt(path.join(tmp, "ExampleRepo"));
  const absent = ok(invoke(repo, ["status"]));
  const otherAncestor = path.join(tmp, "separate-home");
  const otherHome = path.join(otherAncestor, "container", "home");
  fs.mkdirSync(otherHome, { recursive: true, mode: 0o700 });
  const otherEnv = { override: { HOME: otherHome, USERPROFILE: otherHome } };
  const absentElsewhere = ok(invoke(repo, ["status"], undefined, otherEnv));
  assert.equal(absentElsewhere.checkout.worktreeId, absent.checkout.worktreeId);
  assert.notEqual(absentElsewhere.location, absent.location);
  assert.equal(absent.state, null);
  assert.equal(absent.checkout.identity.root, fs.realpathSync.native(repo));
  assert.deepEqual(fs.readdirSync(home), []);
  assert.match(absent.location, /[\\/]autonomous[\\/][0-9a-f]{64}[\\/]state\.json$/);
  const data = goal(absent.checkout);
  const icacls = windows && path.join(process.env.SystemRoot, "System32", "icacls.exe");
  if (windows) {
    // S1-04: an ancestor can allow creation of siblings but not replacement
    // of the home path, even when the ACE is not inherited by its children.
    execFileSync(icacls, [otherAncestor, "/grant:r", "*S-1-1-0:(AD)"], { stdio: "pipe" });
    assert.deepEqual(ok(invoke(repo, ["status"], undefined, otherEnv)), absentElsewhere);
    try {
      execFileSync(icacls, [otherAncestor, "/grant:r", "*S-1-1-0:(DC)"], { stdio: "pipe" });
      rejects(invoke(repo, ["status"], undefined, otherEnv), "unsafe-storage");
      rejects(invoke(repo, ["start", "absent"], data, otherEnv), "unsafe-storage");
      assert.deepEqual(fs.readdirSync(otherHome), []);
    } finally {
      execFileSync(icacls, [otherAncestor, "/remove:g", "*S-1-1-0"], { stdio: "pipe" });
    }
  }
  const indexPath = path.join(repo, ".git", "index");
  const indexBefore = fs.existsSync(indexPath) ? fs.readFileSync(indexPath) : null;
  const refsBefore = git(repo, "show-ref");

  rejects(invoke(repo, ["start", "absent"], "{not json}"), "invalid-schema");
  rejects(invoke(repo, ["start", "absent"], `{"\\u0067oal":"Ambiguous",${JSON.stringify(data).slice(1)}`), "invalid-schema");
  rejects(invoke(repo, ["start", "absent"], { ...data, personalGrants: ["not state"] }), "invalid-schema");
  rejects(invoke(repo, ["start", "absent"], { ...data, currentHead: "0".repeat(40) }), "checkout");
  rejects(invoke(repo, ["status"], undefined, { override: { GIT_DIR: path.join(repo, ".git") } }), "checkout");
  rejects(invoke(repo, ["status"], undefined, { override: { GIT_CONFIG_COUNT: "0" } }), "checkout");
  assert.deepEqual(fs.readdirSync(home), []);

  const first = ok(invoke(repo, ["start", "absent"], data));
  assert.equal(first.state.startingRevision, first.checkout.head);
  assert.equal(first.state.status, "active");
  assert.equal(first.state.revision, 1);
  assert.deepEqual(first.state.data, data);
  assert.deepEqual(first, ok(invoke(repo, ["status"])));
  const file = first.location;
  const slot = path.dirname(file);
  const base = path.dirname(slot);
  if (windows) {
    execFileSync(icacls, [file, "/grant", "*S-1-1-0:(R)"], { stdio: "pipe" });
    rejects(invoke(repo, ["status"]), "unsafe-storage");
    execFileSync(icacls, [file, "/remove:g", "*S-1-1-0"], { stdio: "pipe" });
  } else {
    assert.equal(fs.statSync(file).mode & 0o777, 0o600);
    for (const dir of [slot, base, path.dirname(base), path.join(home, ".agenticale")]) {
      assert.equal(fs.statSync(dir).mode & 0o777, 0o700);
    }
  }
  const sub = path.join(repo, "subdir");
  fs.mkdirSync(sub);
  const alias = path.join(tmp, "alias");
  fs.symlinkSync(repo, alias, windows ? "junction" : "dir");
  assert.equal(ok(invoke(path.join(alias, "subdir"), ["status"])).location, file);
  if (windows) assert.equal(ok(invoke(path.join(tmp, "eXAMPLErEPO"), ["status"])).location, file);
  assert.equal(git(repo, "show-ref"), refsBefore);
  assert.deepEqual(fs.existsSync(indexPath) ? fs.readFileSync(indexPath) : null, indexBefore);
  // S1-01: a merely planned goal stays active and can still be updated.
  assert.equal(rejects(invoke(repo, ["close", "1"]), "unfinished").location, file);
  assert.deepEqual(ok(invoke(repo, ["status"])), first);
  rejects(invoke(repo, ["start", "absent"], data), "stale");
  rejects(invoke(repo, ["start", "1"], goal(first.checkout, "Different goal")), "lifecycle");
  rejects(invoke(repo, ["update", "1"], goal(first.checkout, "Different goal")), "lifecycle");

  const rich = richData(data, first.checkout.head);
  for (const invalid of [
    { ...rich, retries: [{ ...rich.retries[0], count: 2 }] },
    { ...rich, pendingOperation: { ...rich.pendingOperation, paths: [{ path: "../outside", mode: null, content: null }] } },
    { ...rich, delivery: { ...rich.delivery, push: { ...destination, endpoint: "https://secret@example.test/repo" } } },
    { ...rich, delivery: { ...rich.delivery, push: { ...destination, endpoint: "https://example.test/repo?token=secret" } } },
    ...["https://%65xample.test/My%20Repo", "https://example.test/My%20Repo%3Ftoken%3Dx",
      "ssh://git:secret@example.test:2222/owner/repo.git", "ssh://git:@example.test/owner/repo.git",
      "ssh://git%3Asecret@example.test/owner/repo.git", "ssh://git@@example.test/owner/repo.git",
      "ssh://git@example.test/owner@repo.git", "ssh://git@example.test/owner/repo.git?token=secret",
      "ssh://git@example.test/owner/repo.git#secret", "ssh://git@example.test:65536/owner/repo.git",
      "https://git@example.test:2222/owner/repo.git",
      "git:secret@example.test:repo.git", "ext::ssh/repo", "C:/owner/repo.git"]
      .map((endpoint) => ({ ...rich, delivery: { ...rich.delivery, push: { ...destination, endpoint } } })),
    { ...rich, delivery: { ...rich.delivery, prBase: { ...target, repository: "user:token@example.test/owner/repo" } } },
  ]) rejects(invoke(repo, ["update", "1"], invalid), "invalid-schema");
  const second = ok(invoke(repo, ["update", "1"], rich));
  assert.equal(second.state.revision, 2);
  assert.deepEqual(ok(invoke(repo, ["status"])).state.data, rich);
  rejects(invoke(repo, ["close", "2"]), "unfinished");
  rejects(invoke(repo, ["update", "1"], data), "stale");

  const head = first.checkout.head;
  const pr = { kind: "pr", head: target, base: rich.delivery.prBase, headOid: head, baseOid: head };
  let prior = second;
  const fakePush = { kind: "push", commit: head, destination, priorTip: null, attempted: false, base: null, outgoing: [head] };
  for (const pendingOperation of [
    { kind: "branch", from: data.branch, to: target.ref, head },
    fakePush,
    // S1-03: no normalization of the encoded path or SSH login/endpoint.
    { ...fakePush, destination: { ...destination,
      endpoint: "https://Example.test/owner/My%20Repo.git", target: { ...target, repository: "Example.test/owner/My%20Repo" },
    } },
    { ...fakePush,
      destination: { ...destination, endpoint: "git@Example.test:owner/repo.git" } },
    // R4-03: the saved login, port and spelling must survive in both fields.
    { ...fakePush,
      destination: { ...destination, endpoint: "ssh://git@Example.test:2222/owner/repo.git" } },
    pr,
  ]) {
    const delivery = pendingOperation.kind === "push" ? { ...rich.delivery, push: pendingOperation.destination } : rich.delivery;
    prior = ok(invoke(repo, ["update", String(prior.state.revision)], { ...rich, delivery, pendingOperation: null }));
    const updated = ok(invoke(repo, ["update", String(prior.state.revision)], { ...rich, delivery, pendingOperation }));
    assert.deepEqual(updated.state.data, { ...rich, delivery, pendingOperation });
    assert.deepEqual(ok(invoke(repo, ["status"])), updated);
    prior = updated;
  }

  const settled = {
    ...rich, activePhase: null, pendingOperation: null, outcomes: ["Passed"],
    steering: {
      ...rich.steering, restrictions: [{
        ...rich.steering.restrictions[0], affected: [{ target: "child 12", stop: "confirmed", evidence: "Terminal status checked" }],
      }],
    },
    delivery: { ...rich.delivery, prUrl: "https://example.test/owner/repo/pulls/1" },
  };
  const beforeAssessment = ok(invoke(repo, ["status"])).state.revision;
  const gaps = ok(invoke(repo, ["update", String(beforeAssessment)], settled));
  rejects(invoke(repo, ["close", String(gaps.state.revision)]), "unfinished");
  const completed = { ...settled, assessment: {
    ...settled.assessment, outcomes: ["Passed"], evidence: settled.assessment.evidence.map((e) => ({ ...e, result: "Passed" })),
  } };
  const previous = gaps.state.revision;
  const results = await Promise.all([concurrently(repo, ["update", String(previous)], completed),
    concurrently(repo, ["update", String(previous)], { ...completed, nextAction: "Other writer" })]);
  const winners = results.filter((result) => result.status === 0);
  assert.equal(winners.length, 1, JSON.stringify(results));
  const winner = ok(winners[0]);
  const loser = results.find((result) => result.status !== 0);
  rejects(loser, JSON.parse(loser.stderr).code === "busy" ? "busy" : "stale");
  assert.equal(winner.state.revision, previous + 1);
  assert.deepEqual(ok(invoke(repo, ["status"])), winner);

  const lock = path.join(base, ".write-lock");
  fs.writeFileSync(lock, "", { flag: "wx", mode: 0o600 });
  assert.equal(rejects(invoke(repo, ["close", String(winner.state.revision)]), "busy").location, lock);
  assert.deepEqual(ok(invoke(repo, ["status"])), winner);
  assert.equal(fs.existsSync(lock), true);
  fs.unlinkSync(lock);

  const bytes = fs.readFileSync(file);
  // S1-02: replace revision N with N+1 after the helper has read and closed
  // the old file, before it leaves inspection. Only the external update wins.
  const replacement = path.join(slot, ".external-update");
  const external = { ...winner.state, revision: winner.state.revision + 1,
    data: { ...winner.state.data, nextAction: "Outside-lock update" } };
  const outsideBytes = JSON.stringify(external);
  fs.writeFileSync(replacement, outsideBytes, { flag: "wx", mode: 0o600 });
  const replaceAfterRead = `data:text/javascript,${encodeURIComponent(`import fs from "node:fs";
const [file, replacement] = ${JSON.stringify([file, replacement])};
const open = fs.openSync, close = fs.closeSync;
let target;
fs.openSync = (p, ...args) => {
  const fd = open(p, ...args);
  if (p === file) target = fd;
  return fd;
};
fs.closeSync = (fd) => {
  close(fd);
  if (fd === target && fs.existsSync(replacement)) fs.renameSync(replacement, file);
};`)}`;
  assert.equal(rejects(invoke(repo, ["update", String(winner.state.revision)], completed, { preload: replaceAfterRead }), "unsafe-storage").location, file);
  assert.equal(fs.readFileSync(file, "utf8"), outsideBytes);
  assert.deepEqual(ok(invoke(repo, ["status"])).state, external);
  assert.deepEqual(fs.readdirSync(slot), ["state.json"]);
  assert.equal(fs.existsSync(lock), false);
  fs.writeFileSync(file, bytes);

  // Inject two I/O failures without public test flags or depending on disk
  // limits: a staged-file flush and the atomic replacement itself.
  for (const method of ["fsyncSync", "renameSync"]) {
    const preload = `data:text/javascript,${encodeURIComponent(`import fs from "node:fs";
fs.${method} = () => { throw Object.assign(new Error("fixture"), {code:"EIO"}); };`)}`;
    assert.equal(rejects(invoke(repo, ["close", String(winner.state.revision)], undefined, { preload }), "io").location, file);
    assert.deepEqual(fs.readFileSync(file), bytes);
    assert.deepEqual(fs.readdirSync(slot), ["state.json"]);
    assert.equal(fs.existsSync(lock), false);
  }

  // Corrupt/redirected files are not silently replaced; no paths outside the
  // private tree get read or written through links.
  const oldSchema = JSON.stringify({ ...winner.state, schemaVersion: 1 });
  fs.writeFileSync(file, oldSchema);
  assert.equal(rejects(invoke(repo, ["status"]), "recovery").location, file);
  assert.equal(fs.readFileSync(file, "utf8"), oldSchema);
  const badOid = { ...winner.state, startingRevision: "0".repeat(head.length) };
  fs.writeFileSync(file, JSON.stringify(badOid));
  assert.equal(rejects(invoke(repo, ["status"]), "recovery").location, file);
  fs.writeFileSync(file, `{"status":"closed",${bytes.toString().slice(1)}`);
  assert.equal(rejects(invoke(repo, ["status"]), "invalid-schema").location, file);
  const falseClosure = JSON.stringify({ ...winner.state, status: "closed", data });
  fs.writeFileSync(file, falseClosure);
  rejects(invoke(repo, ["start", String(winner.state.revision)], goal(first.checkout, "Do not overwrite")), "invalid-schema");
  assert.equal(fs.readFileSync(file, "utf8"), falseClosure);
  fs.writeFileSync(file, "{}");
  assert.equal(rejects(invoke(repo, ["update", String(winner.state.revision)], settled), "invalid-schema").location, file);
  assert.equal(fs.readFileSync(file, "utf8"), "{}");
  fs.writeFileSync(file, bytes);
  const stash = path.join(tmp, "stash");
  fs.renameSync(slot, stash);
  fs.symlinkSync(stash, slot, windows ? "junction" : "dir");
  rejects(invoke(repo, ["status"]), "unsafe-storage");
  rejects(invoke(repo, ["close", String(winner.state.revision)]), "unsafe-storage");
  assert.deepEqual(fs.readFileSync(path.join(stash, "state.json")), bytes);
  fs.unlinkSync(slot);
  fs.renameSync(stash, slot);
  const hardlink = path.join(tmp, "hardlink");
  fs.linkSync(file, hardlink);
  rejects(invoke(repo, ["status"]), "unsafe-storage");
  fs.unlinkSync(hardlink);
  if (!windows) {
    fs.chmodSync(file, 0o644);
    rejects(invoke(repo, ["status"]), "unsafe-storage");
    fs.chmodSync(file, 0o600);
    fs.renameSync(file, hardlink);
    fs.symlinkSync(hardlink, file);
    rejects(invoke(repo, ["status"]), "unsafe-storage");
    fs.unlinkSync(file);
    fs.renameSync(hardlink, file);
  }
  const linkHome = path.join(tmp, "link-home");
  fs.mkdirSync(linkHome, { mode: 0o700 });
  const link = path.join(linkHome, ".agenticale");
  fs.symlinkSync(path.join(home, ".agenticale"), link, windows ? "junction" : "dir");
  rejects(invoke(repo, ["status"], undefined, { override: { HOME: linkHome, USERPROFILE: linkHome } }), "unsafe-storage");
  rejects(invoke(repo, ["status"], undefined, { override: { HOME: repo, USERPROFILE: repo } }), "unsafe-storage");

  // Changed HEAD does not hide saved intent. Starting revision remains tied
  // to the first goal until it closes and the next one starts.
  git(repo, "commit", "-qm", "advanced", "--allow-empty");
  const advanced = ok(invoke(repo, ["status"]));
  assert.notEqual(advanced.checkout.head, head);
  assert.equal(advanced.state.startingRevision, head);
  rejects(invoke(repo, ["close", String(winner.state.revision)]), "unfinished");
  assert.deepEqual(ok(invoke(repo, ["status"])), advanced);

  // S1-01: neither a vacuous Passed record nor rewriting the agreed criteria
  // can allow close followed by start to replace an unfinished goal.
  const verify = (args, data) => invoke(repo, args, data, otherEnv);
  const planning = { ...goal(advanced.checkout), criteria: [] };
  const draft = ok(verify(["start", "absent"], planning));
  const assessmentHead = advanced.checkout.head;
  const check = { ...completed.assessment.evidence[0], revision: assessmentHead };
  const report = (goalData, evidence) => ({
    ...goalData, outcomes: ["Passed"],
    assessment: { head: assessmentHead, baseTip: null, outcomes: ["Passed"], evidence },
  });
  const replacementGoal = goal(advanced.checkout, "Replacement");
  function staysActive(current) {
    const saved = fs.readFileSync(current.location);
    const revision = current.state.revision;
    assert.equal(rejects(verify(["close", String(revision)]), "unfinished").location, current.location);
    rejects(verify(["start", String(revision + 1)], replacementGoal), "stale");
    rejects(verify(["start", String(revision)], replacementGoal), "lifecycle");
    assert.deepEqual(ok(verify(["status"])), current);
    assert.deepEqual(fs.readFileSync(current.location), saved);
  }
  const emptyPass = ok(verify(["update", String(draft.state.revision)], report(planning, [])));
  staysActive(emptyPass);
  const verificationGoal = { ...planning, criteria: ["Check", "Verify output"] };
  let current = ok(verify(["update", String(emptyPass.state.revision)], verificationGoal));
  const agreed = fs.readFileSync(current.location);
  for (const [criteria, evidence] of [
    [[], []],
    [["Check"], [check]],
    [["Check", "Verify title"], [check, { ...check, criterion: "Verify title" }]],
  ]) {
    rejects(verify(["update", String(current.state.revision)], report({ ...verificationGoal, criteria }, evidence)), "lifecycle");
    staysActive(current);
    assert.deepEqual(fs.readFileSync(current.location), agreed);
  }
  for (const evidence of [
    [],
    [{ ...check, criterion: "Unrelated", revision: head }],
    [{ ...check, revision: head }, { ...check, criterion: "Verify output" }],
    [check, { ...check, criterion: "Unrelated" }],
  ]) {
    current = ok(verify(["update", String(current.state.revision)], report(verificationGoal, evidence)));
    staysActive(current);
  }
  const steered = {
    ...verificationGoal, scope: "Include the summary",
    criteria: [...verificationGoal.criteria, "Verify summary"],
    steering: { ...verificationGoal.steering, instructions: ["Also check the summary"] },
  };
  const originalEvidence = [
    check, { ...check, criterion: "Verify output" }, { ...check, criterion: "Unrelated", revision: head },
  ];
  current = ok(verify(["update", String(current.state.revision)], report(steered, originalEvidence)));
  staysActive(current);
  const ready = report(steered, [
    ...originalEvidence, { ...check, criterion: "Verify summary" },
  ]);
  const modePending = ok(verify(["update", String(current.state.revision)], ready));
  staysActive(modePending);
  const verified = ok(verify(["update", String(modePending.state.revision)], {
    ...ready, delivery: { ...ready.delivery, mode: "local" },
  }));
  git(repo, "checkout", "-qb", "same-oid-other-branch");
  assert.equal(ok(verify(["status"])).checkout.head, advanced.checkout.head);
  rejects(verify(["close", String(verified.state.revision)]), "unfinished");
  git(repo, "checkout", "--detach");
  rejects(verify(["close", String(verified.state.revision)]), "unfinished");
  git(repo, "checkout", advanced.checkout.branch.slice("refs/heads/".length));
  assert.equal(ok(verify(["close", String(verified.state.revision)])).state.status, "closed");

  const assessed = ok(invoke(repo, ["update", String(winner.state.revision)], {
    ...completed, currentHead: advanced.checkout.head,
    assessment: {
      ...completed.assessment, head: advanced.checkout.head,
      evidence: completed.assessment.evidence.map((e) => ({ ...e, revision: advanced.checkout.head, result: "Passed on reassessment" })),
    },
  }));
  const closed = ok(invoke(repo, ["close", String(assessed.state.revision)]));
  assert.equal(closed.state.status, "closed");
  rejects(invoke(repo, ["update", String(closed.state.revision)], data), "lifecycle");
  const next = ok(invoke(repo, ["start", String(closed.state.revision)], goal(advanced.checkout, "Next goal")));
  assert.equal(next.state.revision, closed.state.revision + 1);
  assert.equal(next.state.startingRevision, advanced.checkout.head);
  rejects(invoke(repo, ["update", "1"], next.state.data), "stale");

  const linked = path.join(tmp, "linked");
  git(repo, "worktree", "add", "-qb", "feature", linked);
  const linkedEmpty = ok(invoke(linked, ["status"]));
  assert.equal(linkedEmpty.state, null);
  assert.notEqual(linkedEmpty.location, next.location);
  assert.equal(linkedEmpty.checkout.identity.commonDir, next.checkout.identity.gitDir);
  const linkedData = goal(linkedEmpty.checkout, "Linked goal");
  // R4-01: A and B share a commit but their Git directories are not interchangeable.
  const peer = path.join(tmp, "peer");
  git(repo, "worktree", "add", "-qb", "peer", peer);
  const peerEmpty = ok(invoke(peer, ["status"]));
  assert.equal(linkedEmpty.checkout.head, peerEmpty.checkout.head);
  assert.notEqual(linkedEmpty.checkout.branch, peerEmpty.checkout.branch);
  const marker = path.join(linked, ".git");
  const markerBefore = fs.readFileSync(marker);
  const redirectHome = path.join(tmp, "redirect-home");
  fs.mkdirSync(redirectHome, { mode: 0o700 });
  const redirectEnv = { override: { HOME: redirectHome, USERPROFILE: redirectHome } };
  try {
    fs.writeFileSync(marker, fs.readFileSync(path.join(peer, ".git")));
    assert.equal(rejects(invoke(linked, ["status"], undefined, redirectEnv), "checkout").location, null);
    assert.equal(rejects(invoke(linked, ["start", "absent"], linkedData, redirectEnv), "checkout").location, null);
    assert.deepEqual(fs.readdirSync(redirectHome), []);
  } finally {
    fs.writeFileSync(marker, markerBefore);
  }
  assert.deepEqual(ok(invoke(linked, ["status"])), linkedEmpty);
  assert.deepEqual(ok(invoke(peer, ["status"])), peerEmpty);
  // Independently reject a stale registered branch even with a valid backlink.
  const staleList = `data:text/javascript,${encodeURIComponent(`import cp from "node:child_process";
import { syncBuiltinESMExports } from "node:module";
const exec = cp.execFileSync;
cp.execFileSync = (file, args, options) => {
  const result = exec(file, args, options);
  return args.includes("worktree") && args.includes("list")
    ? result.replace("branch refs/heads/feature\\0", "branch refs/heads/old-feature\\0") : result;
};
syncBuiltinESMExports();`)}`;
  assert.equal(rejects(invoke(linked, ["status"], undefined, { preload: staleList }), "checkout").location, null);
  git(peer, "checkout", "--detach");
  git(linked, "checkout", "--detach");
  const detached = ok(invoke(linked, ["status"])).checkout;
  assert.equal(detached.branch, null);
  assert.equal(ok(invoke(peer, ["status"])).checkout.branch, null);
  assert.equal(detached.head, peerEmpty.checkout.head);
  try {
    // Matching OID *and* detached HEAD still cannot substitute the Git directory.
    fs.writeFileSync(marker, fs.readFileSync(path.join(peer, ".git")));
    assert.equal(rejects(invoke(linked, ["status"], undefined, redirectEnv), "checkout").location, null);
  } finally {
    fs.writeFileSync(marker, markerBefore);
  }
  git(linked, "checkout", "feature");
  const starts = await Promise.all([concurrently(linked, ["start", "absent"], linkedData),
    concurrently(linked, ["start", "absent"], { ...linkedData, goal: "Competing linked goal" })]);
  assert.equal(starts.filter((result) => result.status === 0).length, 1, JSON.stringify(starts));
  const linkedStarted = ok(starts.find((result) => result.status === 0));
  const losingStart = starts.find((result) => result.status !== 0);
  rejects(losingStart, JSON.parse(losingStart.stderr).code === "busy" ? "busy" : "stale");
  assert.deepEqual(ok(invoke(repo, ["status"])), next);
  const linkedMoved = path.join(tmp, "linked moved");
  git(repo, "worktree", "move", linked, linkedMoved);
  assert.equal(rejects(invoke(linkedMoved, ["status"]), "recovery").location, linkedStarted.location);
  const slotsBefore = fs.readdirSync(base);
  const movedData = goal(linkedStarted.checkout, "Do not create");
  assert.equal(rejects(invoke(linkedMoved, ["start", "absent"], movedData), "recovery").location, linkedStarted.location);
  assert.deepEqual(fs.readdirSync(base), slotsBefore);

  const gitDir = path.join(repo, ".git");
  const originalGitDir = path.join(tmp, "saved-git");
  fs.renameSync(gitDir, originalGitDir);
  fs.cpSync(originalGitDir, gitDir, { recursive: true });
  assert.equal(rejects(invoke(repo, ["status"]), "recovery").location, file);
  fs.rmSync(gitDir, { recursive: true });
  fs.renameSync(originalGitDir, gitDir);
  assert.deepEqual(ok(invoke(repo, ["status"])), next);

  const moved = path.join(tmp, "original moved");
  fs.renameSync(repo, moved);
  assert.equal(rejects(invoke(moved, ["status"]), "recovery").location, file);
  repoAt(repo);
  assert.equal(rejects(invoke(repo, ["status"]), "recovery").location, file);
  assert.equal(rejects(invoke(repo, ["start", "absent"], goal({ head: git(repo, "rev-parse", "HEAD"), branch: "refs/heads/main" })), "recovery").location, file);

  const foreign = repoAt(path.join(tmp, "redirected"));
  fs.renameSync(path.join(foreign, ".git"), path.join(tmp, "foreign-git"));
  fs.writeFileSync(path.join(foreign, ".git"), `gitdir: ${path.join(repo, ".git")}\n`);
  rejects(invoke(foreign, ["status"]), "checkout");

  // Simulate an across-volume copy + deletion: both paths and file IDs
  // differ, and there is no active checkout left to disambiguate the move.
  const source = repoAt(path.join(tmp, "source-volume"));
  git(source, "commit", "-qm", "unique cross-volume start", "--allow-empty");
  const sourceStatus = ok(invoke(source, ["status"]));
  const original = ok(invoke(source, ["start", "absent"], goal(sourceStatus.checkout)));
  const { pushExpectations: _, ...older } = original.state;
  const oldBytes = JSON.stringify({ ...older, schemaVersion: 1 });
  fs.writeFileSync(original.location, oldBytes);
  rejects(invoke(source, ["status"]), "recovery"); // No old-schema resume or migration.
  const unrelatedOld = repoAt(path.join(tmp, "unrelated-to-older-slot"));
  const unrelatedStatus = ok(invoke(unrelatedOld, ["status"]));
  assert.equal(unrelatedStatus.state, null);
  ok(invoke(unrelatedOld, ["start", "absent"], goal(unrelatedStatus.checkout)));
  assert.equal(fs.readFileSync(original.location, "utf8"), oldBytes);
  const sameVolume = path.join(tmp, "old-schema-moved");
  fs.renameSync(source, sameVolume);
  assert.equal(rejects(invoke(sameVolume, ["status"]), "recovery").location, sourceStatus.location);
  fs.renameSync(sameVolume, source);
  const copied = path.join(tmp, "other-volume");
  fs.cpSync(source, copied, { recursive: true });
  fs.rmSync(source, { recursive: true });
  assert.equal(rejects(invoke(copied, ["status"]), "recovery").location, sourceStatus.location);
  testSubmoduleAndStatus();
  testDelivery();
  testConcreteDestination();
  testFileEndpointIdentity();
  console.log("Autonomous state and delivery tests passed (identity, privacy, closure, CAS, submodules, Status, concrete refs, leases and recovery).");
} finally {
  fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 3 });
}
