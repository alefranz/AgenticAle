#!/usr/bin/env node
// OpenCode Autonomous's private state store. This helper never writes to Git,
// reads preferences, or authorizes delivery. Treat all saved text as data.
// Run with --help for the protocol; the schema and test fixture define `data`.

import { execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs";
import { isIP } from "node:net";
import os from "node:os";
import path from "node:path";

const windows = process.platform === "win32";
const limit = 1024 * 1024;
const slotName = /^[0-9a-f]{64}$/;
const revision = (v) => Number.isSafeInteger(v) && v >= 1;
const oid = (v) => typeof v === "string" && /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(v);
const plain = (v) => typeof v === "string" && v.trim().length > 0 && !v.includes("\0");
const canonical = (p) => fs.realpathSync.native(p);

class StateError extends Error {
  constructor(code, message, recovery, location) {
    super(message);
    Object.assign(this, { code, recovery, location });
  }
}

function fail(code, message, recovery, location) {
  throw new StateError(code, message, recovery, location);
}

function checkoutError(message) {
  fail("checkout", message, "Open the original registered checkout with no Git overrides, or reconcile the checkout and saved state before continuing.");
}

function unsafe(location, message) {
  fail("unsafe-storage", message, "Inspect ownership, permissions and redirects at the reported path. Restore a real, private user-owned path; do not follow links or delete saved state.", location);
}

// Native realpath resolves aliases (including Windows long names and
// junctions). Fold Windows case for slot lookup, but also check physical
// identity: distinct directories in a case-sensitive Windows tree must not
// reuse one another's state even when the spelling folds to the same key.
function pathKey(p) {
  const normalized = path.normalize(p);
  return windows ? normalized.replace(/^\\\\\?\\UNC\\/i, "\\\\").replace(/^\\\\\?\\/, "").toLowerCase() : normalized;
}

function inside(parent, child) {
  const rel = path.relative(pathKey(parent), pathKey(child));
  return !rel || (rel !== ".." && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel));
}

function idFor(root, gitDir) {
  return createHash("sha256").update(JSON.stringify([pathKey(root), pathKey(gitDir)])).digest("hex");
}

function stat(p) {
  return fs.lstatSync(p, { bigint: true, throwIfNoEntry: false });
}

function stamp(s) {
  return s ? `${s.dev}:${s.ino}:${s.birthtimeNs}` : null;
}

function directoryStamp(p) {
  const s = stat(p);
  if (!s?.isDirectory() || s.ino <= 0n || s.birthtimeNs <= 0n) {
    checkoutError("Stable filesystem identity is unavailable for a checkout directory.");
  }
  return stamp(s);
}

// Do not silently inspect a different worktree, index, ref namespace or
// object store. Block lazy fetching too; discovery is strictly local.
const gitOverrides = /^(?:GIT_(?:DIR|WORK_TREE|COMMON_DIR|INDEX_FILE|OBJECT_DIRECTORY|ALTERNATE_OBJECT_DIRECTORIES|IMPLICIT_WORK_TREE|GRAFT_FILE|SHALLOW_FILE|NAMESPACE|QUARANTINE_PATH|REPLACE_REF_BASE|PREFIX|CONFIG(?:_.*)?))$/i;

function inGitTree(file) {
  for (let dir = path.dirname(file); ; dir = path.dirname(dir)) {
    if (stat(path.join(dir, ".git")) || (stat(path.join(dir, "HEAD")) &&
        (stat(path.join(dir, "objects")) || stat(path.join(dir, "commondir"))))) return true;
    if (path.dirname(dir) === dir) return false;
  }
}

function findGitExecutable() {
  // Trust the user's absolute installation PATH entries, not cwd lookup
  // (implicit on Windows), relative entries, or paths in Git checkouts/data.
  for (const entry of (process.env.PATH ?? "").split(path.delimiter)) {
    const dir = windows ? entry.replace(/^"(.*)"$/, "$1") : entry;
    if (!path.isAbsolute(dir) || (windows && path.parse(dir).root.length === 1)) continue;
    const candidate = path.join(dir, windows ? "git.exe" : "git");
    try {
      const executable = canonical(candidate);
      if (windows && path.extname(executable).toLowerCase() !== ".exe") continue;
      if (!stat(executable)?.isFile() || inGitTree(candidate) || inGitTree(executable)) continue;
      fs.accessSync(executable, fs.constants.X_OK);
      return executable;
    } catch (error) {
      if (!["ENOENT", "ENOTDIR", "EACCES", "EPERM", "ELOOP"].includes(error.code)) throw error;
    }
  }
  fail("checkout", "No trusted Git executable was found on PATH.",
    "Put an absolute directory for a trusted Git installation outside any checkout or Git directory on PATH, then retry.");
}

let gitExecutable;

function git(cwd, ...args) {
  return gitWithInput(cwd, args, "");
}

function gitWithInput(cwd, args, input, allowDetached = false) {
  const executable = gitExecutable ??= findGitExecutable();
  try {
    return execFileSync(executable, ["--no-optional-locks", "-C", cwd, ...args], {
      cwd: path.dirname(executable), encoding: "utf8", timeout: 10000, maxBuffer: 4 * limit,
      env: { ...process.env, GIT_TERMINAL_PROMPT: "0", GIT_NO_LAZY_FETCH: "1", GIT_ALLOW_PROTOCOL: "", GIT_NO_REPLACE_OBJECTS: "1" },
      input, stdio: ["pipe", "pipe", "pipe"], windowsHide: true,
    });
  } catch (error) {
    if (allowDetached && error.status === 1 && error.stdout === "" && error.stderr === "") return null;
    checkoutError(`Read-only git ${args[0]} failed.`);
  }
}

function discover() {
  const override = Object.keys(process.env).find((key) => gitOverrides.test(key));
  if (override) checkoutError(`Git identity override present: ${override}.`);
  const cwd = canonical(process.cwd());
  const reported = git(cwd, "rev-parse", "--path-format=absolute", "--show-toplevel", "--absolute-git-dir", "--git-common-dir")
    .replace(/\r?\n$/, "").split(/\r?\n/);
  if (reported.length !== 3 || reported.some((p) => !path.isAbsolute(p) || p.includes("\uFFFD"))) {
    checkoutError("Git did not report three unambiguous absolute checkout paths.");
  }
  const [root, gitDir, commonDir] = reported.map(canonical);
  const dotGitPath = path.join(root, ".git");
  const dotGit = stat(dotGitPath);
  const rootId = directoryStamp(root);
  const gitDirId = directoryStamp(gitDir);
  const commonDirId = directoryStamp(commonDir);
  if (!inside(root, cwd) || !(dotGit?.isDirectory() || (dotGit?.isFile() && dotGit.nlink === 1n))) {
    checkoutError("The current directory does not belong to an unredirected Git worktree.");
  }
  if (dotGit.isDirectory()) {
    if (stamp(dotGit) !== gitDirId || pathKey(gitDir) !== pathKey(commonDir) || gitDirId !== commonDirId) {
      checkoutError("The main worktree's .git directory disagrees with Git.");
    }
  } else {
    // Worktree registration lists roots and refs, not their administrative
    // directories. Require the linked worktree's two metadata pointers to
    // agree, even when two registered worktrees point at the same commit.
    const admin = path.join(commonDir, "worktrees");
    const backlink = path.join(gitDir, "gitdir");
    const link = stat(backlink);
    if (pathKey(path.dirname(gitDir)) !== pathKey(admin) ||
        directoryStamp(admin) !== directoryStamp(path.dirname(gitDir)) ||
        !link?.isFile() || link.nlink !== 1n || link.size > 128n * 1024n) {
      checkoutError("The resolved Git directory is not a registered linked worktree directory.");
    }
    const value = fs.readFileSync(backlink, "utf8").trimEnd();
    let to;
    if (value && !/[\0\r\n\uFFFD]/.test(value)) {
      try { to = canonical(path.resolve(gitDir, value)); }
      catch (error) { if (!["ENOENT", "ENOTDIR"].includes(error.code)) throw error; }
    }
    if (!to || pathKey(to) !== pathKey(dotGitPath) || !sameFile(stat(to), dotGit)) {
      checkoutError("The linked Git directory does not point back to this worktree's .git file.");
    }
    const from = git(root, "rev-parse", "--resolve-git-dir", dotGitPath).replace(/\r?\n$/, "");
    const resolved = path.isAbsolute(from) && canonical(from);
    if (!resolved || pathKey(resolved) !== pathKey(gitDir) || directoryStamp(resolved) !== gitDirId) {
      checkoutError("The linked worktree's .git file disagrees with Git.");
    }
  }

  const registered = git(root, "worktree", "list", "--porcelain", "-z").split("\0\0").filter(Boolean).map((entry) => {
    const [rootLine, ...fields] = entry.split("\0");
    const p = rootLine.slice("worktree ".length);
    if (!rootLine.startsWith("worktree ") || !path.isAbsolute(p) || p.includes("\uFFFD")) {
      checkoutError("Git worktree registration is ambiguous.");
    }
    let real = null;
    try { real = canonical(p); } catch (error) { if (error.code !== "ENOENT") throw error; }
    return { p: real ?? path.resolve(p), real, fields };
  });
  const matches = registered.filter((entry) => pathKey(entry.p) === pathKey(root));
  if (matches.length !== 1 || !matches[0].real || directoryStamp(matches[0].real) !== rootId ||
      matches[0].fields.some((f) => f === "bare" || f.startsWith("prunable"))) {
    checkoutError("The current root is not a unique, available registered Git worktree.");
  }
  const head = git(root, "rev-parse", "--verify", "HEAD^{commit}").trim();
  const branch = gitWithInput(root, ["symbolic-ref", "--quiet", "HEAD"], "", true)?.replace(/\r?\n$/, "") ?? null;
  const heads = matches[0].fields.filter((f) => f.startsWith("HEAD "));
  const refs = matches[0].fields.filter((f) => f === "detached" || f.startsWith("branch "));
  if (!oid(head) || heads.length !== 1 || heads[0] !== `HEAD ${head}` || refs.length !== 1 ||
      (branch === null ? refs[0] !== "detached" : !ref(branch) || refs[0] !== `branch ${branch}`)) {
    checkoutError("The actual HEAD or branch disagrees with the worktree registration.");
  }
  const identity = { root, gitDir, commonDir, rootId, gitDirId, commonDirId };
  return { identity, id: idFor(root, gitDir), head, branch, projects: [...registered.map((e) => e.p), gitDir, commonDir] };
}

// Windows mode bits do not protect data. Use the built-in Windows PowerShell
// and .NET to check actual owner/access rules and to create directories with a
// private DACL (at creation, not a chmod-like follow-up). Arguments are data
// in the child environment, not PowerShell source. Never use a workspace shell.
const aclScript = `
$ErrorActionPreference = 'Stop'
$p = $env:AGENTICALE_ACL_PATH
$mode = $env:AGENTICALE_ACL_MODE
$me = [Security.Principal.WindowsIdentity]::GetCurrent().User
$sid = [Security.Principal.SecurityIdentifier]
$trusted = @($me.Value, 'S-1-5-18', 'S-1-5-32-544')
function Assert-SafeAcl($p, $mode) {
  $attrs = [IO.File]::GetAttributes($p)
  if ($attrs -band [IO.FileAttributes]::ReparsePoint) { exit 1 }
  $isDir = $attrs -band [IO.FileAttributes]::Directory
  if ($mode -ne 'private' -and -not $isDir) { exit 1 }
  $acl = if ($isDir) { [IO.Directory]::GetAccessControl($p) } else { [IO.File]::GetAccessControl($p) }
  $owner = $acl.GetOwner($sid).Value
  if ($mode -eq 'above-home') {
    if ($owner -notin $trusted) { exit 1 }
    $descriptor = [Security.AccessControl.RawSecurityDescriptor]::new($acl.GetSecurityDescriptorBinaryForm(), 0)
    if ($null -eq $descriptor.DiscretionaryAcl) { exit 1 }
  } elseif ($owner -ne $me.Value) { exit 1 }
  $ownerAllowed = $false
  foreach ($rule in $acl.GetAccessRules($true, $true, $sid)) {
    if ($rule.AccessControlType -ne 'Allow') { continue }
    if ($rule.IdentityReference.Value -eq $me.Value) { $ownerAllowed = $true; continue }
    if ($mode -ne 'private') {
      if ($rule.IdentityReference.Value -in $trusted) { continue }
      if ($mode -eq 'above-home') {
        # Descendant ACLs are checked separately. Creating a new sibling is
        # fine, but delete-child can replace even a child with a private DACL.
        # Also reject delete, ownership/DACL, attribute and generic writes.
        if ($rule.PropagationFlags -band [Security.AccessControl.PropagationFlags]::InheritOnly) { continue }
        if (-not ([int]$rule.FileSystemRights -band 0x500D0150)) { continue }
      } elseif (-not ([int]$rule.FileSystemRights -band 0x500D0156)) { continue }
    }
    exit 1
  }
  if ($mode -ne 'above-home' -and -not $ownerAllowed) { exit 1 }
}
if ($mode -eq 'create') {
  $acl = [Security.AccessControl.DirectorySecurity]::new()
  $acl.SetOwner($me)
  $acl.SetAccessRuleProtection($true, $false)
  $rule = [Security.AccessControl.FileSystemAccessRule]::new(
    $me, 'FullControl', 'ContainerInherit,ObjectInherit', 'None', 'Allow')
  $acl.AddAccessRule($rule)
  [void][IO.Directory]::CreateDirectory($p, $acl)
} elseif ($mode -eq 'home-chain') {
  $ancestors = [Collections.Generic.List[string]]::new()
  for ($dir = [IO.Directory]::GetParent($p); $null -ne $dir; $dir = $dir.Parent) {
    $ancestors.Add($dir.FullName)
  }
  for ($i = $ancestors.Count - 1; $i -ge 0; $i--) {
    Assert-SafeAcl $ancestors[$i] 'above-home'
  }
  Assert-SafeAcl $p 'ancestor'
} else {
  Assert-SafeAcl $p $mode
}
`;

function windowsAcl(p, mode) {
  const systemRoot = process.env.SystemRoot;
  if (!systemRoot || !path.isAbsolute(systemRoot)) unsafe(p, "Cannot locate Windows system tools to verify user-only permissions.");
  try {
    execFileSync(path.join(systemRoot, "System32", "WindowsPowerShell", "v1.0", "powershell.exe"), [
      "-NoLogo", "-NoProfile", "-NonInteractive", "-EncodedCommand", Buffer.from(aclScript, "utf16le").toString("base64"),
    ], { env: { ...process.env, AGENTICALE_ACL_PATH: p, AGENTICALE_ACL_MODE: mode },
      stdio: "ignore", timeout: 10000, windowsHide: true });
  } catch {
    unsafe(p, "Could not establish the required Windows owner, access rules or non-reparse path.");
  }
}

function storageObject(p, type, access = "private") {
  const s = stat(p);
  if (!s) return null;
  const rightType = type === "dir" ? s.isDirectory() : s.isFile() && s.nlink === 1n;
  if (!rightType || pathKey(canonical(p)) !== pathKey(p)) unsafe(p, `Refusing a redirected or non-${type === "dir" ? "directory" : "regular single-link file"} state path.`);
  if (windows) windowsAcl(p, access);
  else if (s.uid !== BigInt(process.getuid()) || (s.mode & (access === "private" ? 0o077n : 0o022n))) {
    unsafe(p, "State storage must be owned by the current user and not accessible to other users (ancestors must not be writable by others).");
  }
  return s;
}

function storage(repo) {
  const home = path.normalize(os.homedir());
  if (!path.isAbsolute(home)) unsafe(home, "The user home is not absolute.");
  const userRoot = path.join(home, ".agenticale");
  const stateRoot = path.join(userRoot, "state");
  const base = path.join(stateRoot, "autonomous");
  const location = path.join(base, repo.id, "state.json");
  if (repo.projects.some((p) => inside(p, base))) unsafe(location, "The private storage is inside this project's worktree or Git directory.");
  // On Unix, disallow replaceable ancestors above the home (a sticky
  // directory such as /tmp is safe with trusted owners of its children).
  if (!windows) {
    if (!storageObject(home, "dir", "ancestor")) unsafe(home, "The user home does not exist.");
    const uid = BigInt(process.getuid());
    for (let p = path.dirname(home); ; p = path.dirname(p)) {
      const s = stat(p);
      if (!s?.isDirectory() || (s.uid !== 0n && s.uid !== uid) || ((s.mode & 0o022n) && !(s.mode & 0o1000n))) {
        unsafe(p, "An ancestor of the user home is redirected or writable by another user.");
      }
      if (path.dirname(p) === p) break;
    }
  }
  return { home, base, location, parents: [userRoot, stateRoot, base] };
}

function storageParents(store, create = false) {
  if (windows && !storageObject(store.home, "dir", "home-chain")) unsafe(store.home, "The user home does not exist.");
  for (const [i, p] of store.parents.entries()) {
    if (!ensureDir(p, create, i === 0 ? "ancestor" : "private")) return false;
  }
  return true;
}

function ensureDir(p, create, access = "private") {
  let s = storageObject(p, "dir", access);
  if (!s && create) {
    if (windows) windowsAcl(p, "create");
    else {
      try { fs.mkdirSync(p, { mode: 0o700 }); } catch (error) { if (error.code !== "EEXIST") throw error; }
    }
    s = storageObject(p, "dir", access);
    if (!s) unsafe(p, "A private directory disappeared during creation.");
  }
  return s;
}

const bad = (at, type) => fail("invalid-schema", `${at}: expected ${type}.`, "Correct the input, or preserve the invalid file and reconcile it before attempting another write.");
const scalar = (test, type) => (v, at) => { if (!test(v)) bad(at, type); };
const text = scalar(plain, "non-empty text");
const string = scalar((v) => typeof v === "string", "a string");
const oneOf = (...values) => scalar((v) => values.includes(v), values.map((v) => JSON.stringify(v)).join(" | "));
const nullable = (check) => (v, at) => { if (v !== null) check(v, at); };
const array = (check) => (v, at) => {
  if (!Array.isArray(v)) bad(at, "an array");
  v.forEach((item, i) => check(item, `${at}[${i}]`));
};
function object(fields) {
  return (v, at) => {
    if (!v || typeof v !== "object" || Array.isArray(v) || Object.keys(v).some((key) => !Object.hasOwn(fields, key))) {
      bad(at, `an object with only ${Object.keys(fields).join(", ")}`);
    }
    for (const [key, check] of Object.entries(fields)) {
      if (!Object.hasOwn(v, key)) bad(`${at}.${key}`, "a field");
      check(v[key], `${at}.${key}`);
    }
  };
}

function ref(v) {
  return plain(v) && v.startsWith("refs/heads/") && !/[\s~^:?*[\\\x00-\x1f\x7f]|\.\.|@\{/.test(v) &&
    !v.endsWith(".") && v.split("/").every((part) => part && !part.startsWith(".") && !part.endsWith(".lock"));
}

const sshLogin = /^[a-z0-9_][a-z0-9_.-]*$/i;

function endpoint(v, protocols) {
  if (!plain(v) || /[\\?#\s\x00-\x1f\x7f]/.test(v)) return false;
  try {
    const u = new URL(v);
    const prefix = `${u.protocol}//`;
    const authority = v.slice(prefix.length).split("/", 1)[0];
    const at = authority.lastIndexOf("@");
    if (at !== -1 && (u.protocol !== "ssh:" || !sshLogin.test(authority.slice(0, at)) ||
        u.username !== authority.slice(0, at))) return false;
    // Allow encoded spaces in HTTPS paths, not escapes in the authority or
    // escapes that could hide URL syntax. Store the original spelling.
    if (v.includes("%") && (u.protocol !== "https:" || authority.includes("%") || /%(?!20)/.test(v))) return false;
    return protocols.includes(u.protocol) && v.startsWith(prefix) && u.pathname.length > 1 &&
      (u.protocol === "file:" || !!authority) &&
      !u.pathname.includes("@") && !u.password && (u.protocol === "file:" || !!u.host);
  } catch { return false; }
}

function scpEndpoint(v) {
  if (!plain(v) || /^[a-z]:/i.test(v)) return false; // ambiguous with a drive path
  // Git's [user@]host:path SSH syntax has no password or query. Restrict it
  // to literal paths and exclude remote-helper syntax and absolute URLs.
  const match = /^(?:([^@]+)@)?(\[[a-f0-9:.]+\]|[a-z0-9][a-z0-9.-]*):(\/?(?![/-])[a-z0-9._~+/-]+)$/i.exec(v);
  if (!match || match[0] !== v || (match[1] && !sshLogin.test(match[1]))) return false;
  const host = match[2];
  return host.startsWith("[") ? isIP(host.slice(1, -1)) === 6 :
    host.replace(/\.$/, "").split(".").every((part) => /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/i.test(part));
}

const refType = scalar(ref, "a full refs/heads/... ref");
const oidType = scalar(oid, "a full Git commit OID");
const pathType = scalar((p) => plain(p) && path.isAbsolute(p), "an absolute path");
const fileIdType = scalar((v) => typeof v === "string" && /^\d+:[1-9]\d*:[1-9]\d*$/.test(v), "a filesystem identity");
const slotType = scalar((v) => typeof v === "string" && slotName.test(v), "a worktree ID");
const reviewedPath = scalar((v) => typeof v === "string" && !v.includes("\0") && (!windows || !/[:\\]/.test(v)) &&
  v.split("/").every((part) => part && ![".", "..", ".git"].includes(part.toLowerCase())), "a literal repository-relative file path");
const evidence = array(object({
  criterion: text, revision: nullable(oidType), content: nullable(text), environment: nullable(text),
  procedure: text, result: text, provenance: nullable(text),
}));
const outcomes = array(oneOf("Planned", "In progress", "Implemented", "Passed", "Gaps", "Incomplete", "Blocked"));
const assessment = nullable(object({ head: oidType, baseTip: nullable(oidType), outcomes, evidence }));
const scopeFields = {
  scope: text, exclusions: array(text), dependencies: array(object({ description: text, gates: array(text) })),
  decisions: array(object({ description: text, gates: array(text), resolution: nullable(text) })),
  criteria: array(text), evidence, nextAction: text,
};
const target = object({
  repository: scalar((v) => plain(v) && !v.includes("://") && endpoint(`https://${v}`, ["https:"]),
    "a credential-free host/repository"),
  ref: refType,
});
const pushTarget = object({
  endpoint: scalar((v) => endpoint(v, ["https:", "http:", "ssh:", "git:", "file:"]) || scpEndpoint(v),
    "a credential-free push URL or SCP-style SSH destination"),
  target,
});
const operation = {
  branch: object({ kind: oneOf("branch"), from: refType, to: refType, head: oidType }),
  commit: object({
    kind: oneOf("commit"), task: text, branch: refType, head: oidType, index: oneOf("clean"),
    paths: array(object({ path: reviewedPath, mode: nullable(text), content: nullable(text) })),
  }),
  push: object({ kind: oneOf("push"), commit: oidType, destination: pushTarget, priorTip: nullable(oidType) }),
  pr: object({ kind: oneOf("pr"), head: target, base: target, headOid: oidType, baseOid: oidType }),
};
const phase = oneOf("planning", "task", "assessment");
const dataType = object({
  goal: text, ...scopeFields, branch: refType, currentHead: oidType, outcomes, assessment,
  milestones: array(object({
    id: text, ...scopeFields, outcomes, assessment,
    tasks: array(object({
      id: text, scope: text, criteria: array(text), evidence, acceptance: oneOf("pending", "accepted", "not-ready"),
      changedPaths: array(reviewedPath), review: nullable(text), nextAction: text,
    })),
  })),
  steering: object({
    pause: oneOf("none", "paused", "after-task", "immediate"), instructions: array(text),
    restrictions: array(object({
      effect: text, restriction: text, restartBasis: nullable(text),
      affected: array(object({ target: text, stop: oneOf("unconfirmed", "confirmed"), evidence: nullable(text) })),
    })),
  }),
  activePhase: nullable(object({
    kind: phase, id: text, child: nullable(text),
    before: object({ head: oidType, branch: refType, status: string, index: nullable(text) }),
  })),
  retries: array(object({ kind: phase, id: text, count: oneOf(0, 1), evidence: nullable(text), retryAfter: nullable(text) })),
  delivery: object({
    mode: oneOf("pending", "local", "trunk", "pr"),
    source: nullable(oneOf("explicit", "project", "preference", "default")), reason: text,
    basis: array(object({
      action: oneOf("commit", "branch", "push", "pr"), source: oneOf("user", "confirmation", "personal-grant"), scope: text,
    })),
    push: nullable(pushTarget), prBase: nullable(target),
    commits: array(object({ task: text, oid: oidType })),
    // null object = unknown; null tip inside the object = verified absence.
    livePush: nullable(object({ tip: nullable(oidType), evidence: text })),
    prUrl: nullable(scalar((v) => endpoint(v, ["https:", "http:"]), "a credential-free PR URL")),
  }),
  pendingOperation: nullable((v, at) => {
    if (!v || typeof v.kind !== "string" || !Object.hasOwn(operation, v.kind)) bad(at, "a branch, commit, push or PR intent");
    operation[v.kind](v, at);
  }),
});

const identityType = object({
  root: pathType, gitDir: pathType, commonDir: pathType, rootId: fileIdType, gitDirId: fileIdType, commonDirId: fileIdType,
});
const stateFields = object({
  schemaVersion: oneOf(1), revision: scalar(revision, "a positive safe integer"), status: oneOf("active", "closed"),
  worktreeId: slotType, identity: identityType, startingRevision: oidType, data: dataType,
});

function stateType(state, at) {
  stateFields(state, at);
  if (state.status === "closed" && unfinishedReason(state)) bad(at, "a completed goal when status is closed");
}

function parse(buffer, at, check) {
  let json, value;
  try {
    json = new TextDecoder("utf-8", { fatal: true }).decode(buffer);
    value = JSON.parse(json);
  } catch { bad(at, "valid UTF-8 JSON"); }
  // JSON.parse accepts repeated keys with last-value-wins semantics. An
  // ambiguous intent or lifecycle field must instead stop the write/read.
  const keys = [];
  for (const [token, keySuffix] of json.matchAll(/"(?:[^"\\]|\\.)*"(\s*:)?|[{}]/gs)) {
    if (token === "{") keys.push(new Set());
    else if (token === "}") keys.pop();
    else if (keySuffix) {
      const key = JSON.parse(token.slice(0, -keySuffix.length));
      if (keys.at(-1).has(key)) bad(at, "JSON without duplicate object keys");
      keys.at(-1).add(key);
    }
  }
  check(value, at);
  return value;
}

function readLimited(fd, at) {
  // Bound allocation even if a file grows after stat or stdin is a pipe.
  const buf = Buffer.allocUnsafe(limit + 1);
  let size = 0;
  while (size < buf.length) {
    const n = fs.readSync(fd, buf, size, buf.length - size, null);
    if (!n) break;
    size += n;
  }
  if (size > limit) bad(at, "at most 1 MiB of JSON");
  return buf.subarray(0, size);
}

function sameFile(a, b) {
  return a === b || (a && b && stamp(a) === stamp(b) && a.nlink === b.nlink &&
    a.size === b.size && a.mtimeNs === b.mtimeNs && a.ctimeNs === b.ctimeNs);
}

function readSlot(dir) {
  if (!ensureDir(dir, false)) return null;
  const file = path.join(dir, "state.json");
  const s = storageObject(file, "file");
  if (!s) return null;
  try {
    const fd = fs.openSync(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0) | (fs.constants.O_NONBLOCK ?? 0));
    try {
      const fileStat = fs.fstatSync(fd, { bigint: true });
      if (!fileStat.isFile() || !sameFile(fileStat, s)) unsafe(file, "The state file changed during read.");
      const bytes = readLimited(fd, "state");
      if (!sameFile(fileStat, fs.fstatSync(fd, { bigint: true }))) unsafe(file, "The state file changed during read.");
      const state = parse(bytes, "state", stateType);
      if (state.worktreeId !== path.basename(dir) || state.worktreeId !== idFor(state.identity.root, state.identity.gitDir)) {
        bad("state.worktreeId", "the slot derived from the saved paths");
      }
      // Keep the revision and file identity from the same open handle.
      return { state, fileStat };
    } finally { fs.closeSync(fd); }
  } catch (error) {
    if (error instanceof StateError) error.location ??= file;
    throw error;
  }
}

function equalIdentity(a, b) {
  return ["root", "gitDir", "commonDir"].every((key) => pathKey(a[key]) === pathKey(b[key]) && a[`${key}Id`] === b[`${key}Id`]);
}

function recover(location, message) {
  fail("recovery", message, "Preserve the state. Reopen the original checkout, or reconcile its identity, starting commit, pending work and delivery before manually moving the state to a private recovery archive.", location);
}

function inspect(repo, store) {
  if (!storageParents(store)) return null;
  const record = readSlot(path.dirname(store.location));
  if (record) {
    const { state } = record;
    if (!equalIdentity(state.identity, repo.identity)) recover(store.location, "The checkout or Git directory was replaced or its identity is ambiguous.");
    // Existence/type only; a changed HEAD is evidence for the dispatcher to
    // reconcile, not a reason to hide a pending operation or saved steering.
    try {
      if (state.startingRevision.length !== repo.head.length ||
          git(repo.identity.root, "cat-file", "-t", state.startingRevision).trim() !== "commit") {
        recover(store.location, "The recorded starting revision is not a commit in this checkout.");
      }
    } catch (error) {
      if (error.code === "checkout") recover(store.location, "The recorded starting revision cannot be verified.");
      throw error;
    }
    return record;
  }
  // Look for a rename first. Linked worktrees share a common Git directory,
  // but have different per-worktree Git dirs.
  const missing = [];
  for (const id of fs.readdirSync(store.base).filter((n) => slotName.test(n) && n !== repo.id)) {
    const oldDir = path.join(store.base, id);
    const prior = readSlot(oldDir)?.state;
    if (!prior) continue;
    if (["root", "gitDir"].some((key) => prior.identity[`${key}Id`] === repo.identity[`${key}Id`] ||
        pathKey(prior.identity[key]) === pathKey(repo.identity[key]))) {
      recover(path.join(oldDir, "state.json"), "This checkout may have moved or replaced a checkout with existing state.");
    }
    // A cross-volume move can change both paths and both file IDs. If neither
    // recorded directory survives, shared starting history is ambiguous; it
    // is a reason to stop, never proof that this checkout owns the old goal.
    if (prior.identity.commonDirId !== repo.identity.commonDirId && prior.startingRevision.length === repo.head.length &&
        ["root", "gitDir"].every((key) => stamp(stat(prior.identity[key])) !== prior.identity[`${key}Id`])) {
      missing.push([prior.startingRevision, path.join(oldDir, "state.json")]);
    }
  }
  if (missing.length) {
    const input = `${missing.map(([start]) => start).join("\n")}\n`;
    const lines = gitWithInput(repo.identity.root, ["cat-file", "--batch-check"], input).trimEnd().split("\n");
    if (lines.length !== missing.length) checkoutError("Git returned an ambiguous result checking old starting revisions.");
    for (const [i, [start, oldLocation]] of missing.entries()) {
      if (lines[i].startsWith(`${start} commit `)) recover(oldLocation, "An unavailable checkout with existing state shares this history; a move cannot be ruled out.");
      if (lines[i] !== `${start} missing`) checkoutError("Git returned an unexpected result checking an old starting revision.");
    }
  }
  return null;
}

function unfinishedReason(state, head = state.data.currentHead) {
  const { activePhase, pendingOperation, steering, outcomes, assessment, currentHead, criteria } = state.data;
  if (activePhase || pendingOperation || steering.restrictions.some((r) => r.affected.some((a) => a.stop === "unconfirmed"))) {
    return "Cannot close a goal with an active phase, pending operation or unconfirmed stop.";
  }
  const passed = (values) => values.length === 1 && values[0] === "Passed";
  if (!passed(outcomes) || !assessment || !passed(assessment.outcomes) || assessment.head !== currentHead ||
      currentHead !== head) {
    return "Cannot close a goal without a passing assessment and completion record for its current revision.";
  }
  // Check structural coverage only. The dispatcher judges whether the
  // recorded evidence actually satisfies each criterion.
  const covered = new Set(assessment.evidence.filter((e) => e.revision === assessment.head).map((e) => e.criterion));
  if (!criteria.length || !criteria.every((criterion) => covered.has(criterion))) {
    return "Cannot close a goal without at least one agreed criterion and assessment evidence for every agreed criterion at the assessed revision.";
  }
  return null;
}

function installState(store, state, verify) {
  const dir = path.dirname(store.location);
  const tmp = path.join(dir, `.state-${randomUUID()}.tmp`);
  const bytes = Buffer.from(`${JSON.stringify(state, null, 2)}\n`);
  if (bytes.length > limit) bad("state", "at most 1 MiB of JSON");
  const fd = fs.openSync(tmp, "wx", 0o600);
  try {
    try {
      if (!storageObject(tmp, "file")) unsafe(tmp, "The temporary state file disappeared.");
      fs.writeFileSync(fd, bytes);
      fs.fsyncSync(fd);
    } finally { fs.closeSync(fd); }
    verify();
    fs.renameSync(tmp, store.location);
  } catch (error) {
    try { fs.unlinkSync(tmp); } catch { /* Leave an orphan; never touch state.json. */ }
    throw error;
  }
}

const help = `Usage: node autonomous-state.mjs status
       node autonomous-state.mjs start <absent|revision>  (goal data JSON on stdin)
       node autonomous-state.mjs update <revision>        (replacement data JSON on stdin)
       node autonomous-state.mjs close <revision>

Run inside a registered Git worktree. Status never creates storage.
Writes compare the supplied revision under a lock; start requires absent/closed,
update/close require active. Planning may start without criteria. Updates may
add agreed goal criteria but cannot remove or replace them. Record user
steering separately. Close requires reconciliation, at least one agreed goal
criterion, and a saved passing assessment for the current HEAD with evidence
for each agreed goal criterion at that revision.
Successful stdout is JSON: {location, checkout: {worktreeId, identity, head,
branch}, state}. State is null when absent; pass state.data back on update.
The helper owns identity, startingRevision, status and monotonically increasing
revision. Goal text is immutable until the next start. JSON is capped at 1 MiB.
Errors are JSON on stderr with code, location and recovery. On nonzero exit,
stop and reconcile.
Do not include credentials, raw preference grants or unredacted secret output.
Saved authorization basis is evidence only; independently revalidate writes.`;

function run(args, setLocation) {
  const [action, expected] = args;
  if ((action === "status" && args.length !== 1) ||
      (["start", "update", "close"].includes(action) && (args.length !== 2 ||
      (!(action === "start" && expected === "absent") && (!/^[1-9]\d*$/.test(expected) || !revision(Number(expected)))))) ||
      !["status", "start", "update", "close"].includes(action)) {
    fail("usage", "Invalid command or expected revision.", "Run with --help.");
  }
  const repo = discover();
  const store = storage(repo);
  setLocation(store.location);
  const output = (state) => ({
    location: store.location, checkout: { worktreeId: repo.id, identity: repo.identity, head: repo.head, branch: repo.branch }, state,
  });
  if (action === "status") return output(inspect(repo, store)?.state ?? null);
  const data = action === "close" ? null : parse(readLimited(0, "data"), "data", dataType);
  if (action === "start" && (!repo.branch || data.branch !== repo.branch || data.currentHead !== repo.head)) {
    checkoutError("Start requires the named branch and exact HEAD just observed in this checkout.");
  }

  // Serialize all writes in this home, including first starts and lookups for
  // moved checkouts. A crashed writer is never evicted automatically.
  storageParents(store, true);
  const lock = path.join(store.base, ".write-lock");
  let fd;
  try { fd = fs.openSync(lock, "wx", 0o600); }
  catch (error) {
    if (error.code === "EEXIST") fail("busy", "The Autonomous state write lock is already held.",
      "Wait for the writer, then reread status. If the lock is abandoned, confirm all helper processes for this home have stopped before removing only this lock.", lock);
    throw error;
  }
  const lockStamp = stamp(fs.fstatSync(fd, { bigint: true }));
  let result;
  let failure;
  try {
    const record = inspect(repo, store);
    const old = record?.state;
    const oldFile = record?.fileStat ?? null;
    if (expected !== (old ? String(old.revision) : "absent")) {
      fail("stale", "The expected state revision does not match.", "Reread status and reconcile the change; do not replay the stale write.");
    }
    if (action === "start" ? old?.status === "active" : old?.status !== "active") {
      fail("lifecycle", "Start requires no active goal; update and close require an active goal.",
        "Resume the active goal, or close it explicitly after reconciliation before starting another.");
    }
    if (action === "update") {
      if (data.goal !== old.data.goal) fail("lifecycle", "Cannot replace an active goal.",
        "Keep the goal text unchanged; record steering or changes to its scope separately.");
      const criteria = new Set(data.criteria);
      if (!old.data.criteria.every((criterion) => criteria.has(criterion))) {
        fail("lifecycle", "Cannot remove or replace agreed criteria for an active goal.",
          "Preserve the exact agreed criteria and record user-directed scope changes separately in steering for assessment.");
      }
    }
    if (action === "close") {
      const reason = unfinishedReason(old, repo.head);
      if (reason) fail("unfinished", reason, "Reconcile the unfinished work and record the evidence before closing.", store.location);
    }
    const state = {
      schemaVersion: 1, revision: (old?.revision ?? 0) + 1, status: action === "close" ? "closed" : "active",
      worktreeId: repo.id, identity: repo.identity, startingRevision: action === "start" ? repo.head : old.startingRevision,
      data: data ?? old.data,
    };
    stateType(state, "state");
    ensureDir(path.dirname(store.location), true);
    installState(store, state, () => {
      const actual = discover();
      if (!equalIdentity(actual.identity, repo.identity) || actual.head !== repo.head || actual.branch !== repo.branch) {
        checkoutError("Checkout identity, branch or HEAD changed during the state write.");
      }
      if (!storageParents(store) || !ensureDir(path.dirname(store.location), false) || stamp(stat(lock)) !== lockStamp) {
        unsafe(lock, "The storage path or write lock changed during the state write.");
      }
      const currentFile = storageObject(store.location, "file");
      if (!sameFile(currentFile, oldFile)) {
        unsafe(store.location, "The state file changed outside the lock during the write.");
      }
    });
    result = output(state);
  } catch (error) {
    failure = error;
    throw error;
  } finally {
    // Close before deleting (required on Windows). If cleanup fails after the
    // rename, the write DID commit; don't invite a replay of that operation.
    try {
      fs.closeSync(fd);
      if (!storageParents(store) || stamp(stat(lock)) !== lockStamp) throw new Error("Lock lost");
      fs.unlinkSync(lock);
    } catch {
      const warning = { location: lock, recovery: "Confirm no helper is running, then inspect and remove only the abandoned lock." };
      if (result) result.warning = warning;
      else if (failure) failure.warning = warning;
    }
  }
  return result;
}

if (process.argv.length === 3 && process.argv[2] === "--help") {
  process.stdout.write(`${help}\n`);
} else {
  let location = null;
  try {
    process.stdout.write(`${JSON.stringify(run(process.argv.slice(2), (p) => { location = p; }))}\n`);
  } catch (error) {
    process.stderr.write(`${JSON.stringify({
      code: error instanceof StateError ? error.code : "io",
      message: error instanceof StateError ? error.message : `State/checkout I/O failed (${error.code ?? "unknown error"}).`,
      location: error.location ?? location,
      recovery: error.recovery ?? "Check the checkout, storage permissions and free space, then reread status before attempting another write.",
      warning: error.warning,
    })}\n`);
    process.exitCode = 1;
  }
}
