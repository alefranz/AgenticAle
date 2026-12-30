#!/usr/bin/env node
// The CLI runs in disposable homes and Git repos. No installed profile,
// developer checkout, credentials, or network services are used.

import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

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
const destination = { endpoint: "ssh://example.test/owner/repo", target };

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
      push: destination, prBase: { ...target, ref: "refs/heads/main" }, commits: [{ task: "t0", oid: head }],
      livePush: { tip: null, evidence: "Exact ref confirmed absent" }, prUrl: null,
    },
    pendingOperation: { kind: "commit", task: "t1", branch: data.branch, head, index: "clean", paths: [
      { path: "csv/old.txt", mode: null, content: null }, { path: "csv/output.txt", mode: "100644", content: "content fingerprint" },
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
  for (const pendingOperation of [
    { kind: "branch", from: data.branch, to: target.ref, head },
    { kind: "push", commit: head, destination, priorTip: null },
    // S1-03: no normalization of the encoded path or SSH login/endpoint.
    { kind: "push", commit: head, priorTip: null, destination: {
      endpoint: "https://Example.test/owner/My%20Repo.git", target: { ...target, repository: "Example.test/owner/My%20Repo" },
    } },
    { kind: "push", commit: head, priorTip: null,
      destination: { ...destination, endpoint: "git@Example.test:owner/repo.git" } },
    // R4-03: the saved login, port and spelling must survive in both fields.
    { kind: "push", commit: head, priorTip: null,
      destination: { ...destination, endpoint: "ssh://git@Example.test:2222/owner/repo.git" } },
    pr,
  ]) {
    const prior = ok(invoke(repo, ["status"])).state.revision;
    const delivery = pendingOperation.kind === "push" ? { ...rich.delivery, push: pendingOperation.destination } : rich.delivery;
    const updated = ok(invoke(repo, ["update", String(prior)], { ...rich, delivery, pendingOperation }));
    assert.deepEqual(updated.state.data, { ...rich, delivery, pendingOperation });
    assert.deepEqual(ok(invoke(repo, ["status"])), updated);
  }

  const settled = {
    ...rich, activePhase: null, pendingOperation: null, outcomes: ["Passed"],
    steering: {
      ...rich.steering, restrictions: [{
        ...rich.steering.restrictions[0], affected: [{ target: "child 12", stop: "confirmed", evidence: "Terminal status checked" }],
      }],
    },
    delivery: { ...rich.delivery, livePush: { tip: head, evidence: "Live ref verified" }, prUrl: "https://example.test/owner/repo/pulls/1" },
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
  const verified = ok(verify(["update", String(current.state.revision)], report(steered, [
    ...originalEvidence, { ...check, criterion: "Verify summary" },
  ])));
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
  ok(invoke(source, ["start", "absent"], goal(sourceStatus.checkout)));
  const copied = path.join(tmp, "other-volume");
  fs.cpSync(source, copied, { recursive: true });
  fs.rmSync(source, { recursive: true });
  assert.equal(rejects(invoke(copied, ["status"]), "recovery").location, sourceStatus.location);
  console.log("Autonomous state tests passed (identity, privacy, schema, lifecycle, CAS and failure preservation).");
} finally {
  fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 3 });
}
