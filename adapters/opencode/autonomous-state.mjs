#!/usr/bin/env node
// OpenCode Autonomous's private state store and task delivery gates.
// Never read preferences or authorize delivery. Treat saved text as data.
// Run with --help for the protocol; the schema and test fixture define `data`.

import { execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs";
import { isIP } from "node:net";
import os from "node:os";
import path from "node:path";
import { isDeepStrictEqual as equal } from "node:util";

const windows = process.platform === "win32";
const limit = 1024 * 1024;
const schemaVersion = 2; // Only this schema's commit ledger is helper-verified.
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
const gitEnv = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^GIT_(?:TRACE|ALLOW_PROTOCOL$)/i.test(key)));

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
  const result = invokeGit(cwd, args, { input });
  if (allowDetached && result.status === 1 && result.stdout === "" && result.stderr === "") return null;
  if (result.status !== 0) checkoutError(`Read-only git ${args[0]} failed.`);
  return result.stdout;
}

function invokeGit(cwd, args, { input = "", transport = false } = {}) {
  const executable = gitExecutable ??= findGitExecutable();
  try {
    const stdout = execFileSync(executable, ["--no-optional-locks", "-C", cwd, "-c", "core.fsmonitor=false", ...args], {
      cwd: path.dirname(executable), encoding: "utf8", timeout: transport ? 60000 : 10000, maxBuffer: 4 * limit,
      env: { ...gitEnv, GIT_TERMINAL_PROMPT: "0", GCM_INTERACTIVE: "Never", ...(transport ? { LC_ALL: "C" } : {}),
        GIT_TRACE2: "0", GIT_TRACE2_EVENT: "0", GIT_TRACE2_PERF: "0",
        GIT_NO_LAZY_FETCH: "1", GIT_ALLOW_PROTOCOL: transport ? "file" : "",
        GIT_NO_REPLACE_OBJECTS: "1" },
      input, stdio: ["pipe", "pipe", "pipe"], windowsHide: true,
    });
    return { status: 0, stdout };
  } catch (error) {
    // A timeout, output overflow or signal is not a normal Git rejection,
    // even if the child also supplied an exit status during termination.
    return { status: error.code || error.signal ? null : (error.status ?? null), stdout: error.stdout, stderr: error.stderr };
  }
}

function absorbedSuperproject(root, gitDir) {
  const reported = git(root, "rev-parse", "--show-superproject-working-tree").replace(/\r?\n$/, "");
  if (!path.isAbsolute(reported) || /[\r\n\uFFFD]/.test(reported)) {
    checkoutError("The gitfile is neither a registered linked worktree nor a tracked absorbed submodule.");
  }
  const parent = canonical(reported);
  if (pathKey(parent) === pathKey(root) || !inside(parent, root)) checkoutError("Invalid submodule superproject.");
  const rel = path.relative(parent, root).split(path.sep).join("/");
  const gitlinks = git(parent, "--literal-pathspecs", "ls-files", "--stage", "-z", "--", rel);
  if (!/^160000 [0-9a-f]+ 0\t/.test(gitlinks) || gitlinks.slice(gitlinks.indexOf("\t") + 1) !== `${rel}\0`) {
    checkoutError("The superproject does not track this submodule at a unique stage-zero gitlink.");
  }
  const names = git(parent, "config", "--null", "--blob", ":.gitmodules", "--get-regexp", "^submodule\\..*\\.path$")
    .split("\0").filter((entry) => entry.slice(entry.indexOf("\n") + 1) === rel)
    .map((entry) => entry.slice("submodule.".length, entry.indexOf("\n") - ".path".length));
  // Git absorbs modules into the superproject worktree's own admin
  // directory, not the common dir shared with its other worktrees.
  const admin = git(parent, "rev-parse", "--absolute-git-dir").replace(/\r?\n$/, "");
  if (!path.isAbsolute(admin) || /[\r\n\uFFFD]/.test(admin)) checkoutError("The superproject's Git directory is ambiguous.");
  const modules = path.join(canonical(admin), "modules");
  if (names.length !== 1 || !names[0] || /[\\:\r\n\uFFFD]/.test(names[0]) ||
      names[0].split("/").some((part) => !part || part === "." || part === "..") ||
      pathKey(path.join(modules, names[0])) !== pathKey(gitDir)) {
    checkoutError("The submodule's tracked name and Git directory disagree.");
  }
  const worktree = git(gitDir, "config", "--get", "core.worktree").replace(/\r?\n$/, "");
  if (!worktree || /[\r\n\uFFFD]/.test(worktree) || pathKey(canonical(path.resolve(gitDir, worktree))) !== pathKey(root)) {
    checkoutError("The absorbed submodule's Git directory does not point back to its worktree.");
  }
  return parent;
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
  const linked = pathKey(gitDir) !== pathKey(commonDir) || gitDirId !== commonDirId;
  let superproject = null;
  if (!inside(root, cwd) || !(dotGit?.isDirectory() || (dotGit?.isFile() && dotGit.nlink === 1n))) {
    checkoutError("The current directory does not belong to an unredirected Git worktree.");
  }
  if (dotGit.isDirectory()) {
    if (stamp(dotGit) !== gitDirId || pathKey(gitDir) !== pathKey(commonDir) || gitDirId !== commonDirId) {
      checkoutError("The main worktree's .git directory disagrees with Git.");
    }
  } else if (linked) {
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
  } else {
    superproject = absorbedSuperproject(root, gitDir);
  }
  if (dotGit.isFile()) {
    const from = git(root, "rev-parse", "--resolve-git-dir", dotGitPath).replace(/\r?\n$/, "");
    const resolved = path.isAbsolute(from) && canonical(from);
    if (!resolved || pathKey(resolved) !== pathKey(gitDir) || directoryStamp(resolved) !== gitDirId) {
      checkoutError("The worktree's .git file disagrees with Git.");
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
  // Git's main-worktree listing can use the absorbed Git directory as the
  // root, even though core.worktree points back to the tracked product root.
  const matches = registered.filter((entry, i) => pathKey(entry.p) === pathKey(root) ||
    (superproject && i === 0 && pathKey(entry.p) === pathKey(gitDir)));
  if (matches.length !== 1 || !matches[0].real || directoryStamp(matches[0].real) !==
      (superproject && pathKey(matches[0].real) === pathKey(gitDir) ? gitDirId : rootId) ||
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
  return { identity, id: idFor(root, gitDir), head, branch,
    projects: [root, ...registered.map((e) => e.p), gitDir, commonDir, ...(superproject ? [superproject] : [])] };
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
    // Allow encoded spaces in HTTPS and local file paths, not in the authority or
    // escapes that could hide URL syntax. Store the original spelling.
    if (v.includes("%") && (!["https:", "file:"].includes(u.protocol) || authority.includes("%") || /%(?!20)/.test(v))) return false;
    return protocols.includes(u.protocol) && v.startsWith(prefix) && u.pathname.length > 1 &&
      (u.protocol === "file:" ? !authority : !!authority) &&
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
const routeFields = {
  endpoint: scalar((v) => endpoint(v, ["https:", "http:", "ssh:", "git:", "file:"]) || scpEndpoint(v),
    "a credential-free push URL or SCP-style SSH destination"),
  target,
};
const pushTarget = object({
  ...routeFields,
  remote: scalar((v) => typeof v === "string" && /^[a-zA-Z0-9_][a-zA-Z0-9_./-]*$/.test(v), "a literal configured remote name"),
});
const liveExpectation = object({ tip: nullable(oidType), evidence: text });
const reviewedEntries = array(object({
  path: reviewedPath, mode: nullable(oneOf("100644", "100755", "120000")),
  content: nullable(oidType), stagedContent: nullable(oidType),
}));
// "failed" is a helper-owned receipt for a definitive failure, not success.
const attempted = oneOf(false, true, "failed");
const operation = {
  branch: object({ kind: oneOf("branch"), from: refType, to: refType, head: oidType }),
  commit: object({
    kind: oneOf("commit"), task: text, branch: refType, head: oidType, index: oneOf("clean"),
    paths: reviewedEntries, attempted,
  }),
  push: object({
    kind: oneOf("push"), commit: oidType, destination: pushTarget, priorTip: nullable(oidType),
    base: nullable(object({ ...routeFields, tip: oidType })), outgoing: array(oidType), attempted,
  }),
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
    livePush: nullable(liveExpectation),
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
  schemaVersion: oneOf(schemaVersion), revision: scalar(revision, "a positive safe integer"), status: oneOf("active", "closed"),
  worktreeId: slotType, identity: identityType, startingRevision: oidType, data: dataType,
  pushExpectations: array(object({ ...routeFields, livePush: liveExpectation })),
});

function stateType(state, at) {
  if (Number.isSafeInteger(state?.schemaVersion) && state.schemaVersion !== schemaVersion) {
    fail("recovery", "This saved state uses a different schema; its delivery ledger cannot be reused.",
      "Keep the file unchanged. Use the matching installation to finish or hand off the old goal; only archive it outside project control after reconciling its pending work.");
  }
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

function readSlot(dir, identityOnlyForOlderSchema = false) {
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
      const state = parse(bytes, "state", (value, at) => {
        if (identityOnlyForOlderSchema && value?.schemaVersion === 1) {
          // Recognize only the old locator fields for move detection. Never
          // interpret old goal data or allow that schema in the selected slot.
          slotType(value.worktreeId, `${at}.worktreeId`);
          identityType(value.identity, `${at}.identity`);
          oidType(value.startingRevision, `${at}.startingRevision`);
        } else stateType(value, at);
      });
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
    const prior = readSlot(oldDir, true)?.state;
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

function unfinishedReason(state, checkout) {
  const { activePhase, pendingOperation, steering, outcomes, assessment, currentHead, criteria, branch } = state.data;
  if (activePhase || pendingOperation || steering.restrictions.some((r) => r.affected.some((a) => a.stop === "unconfirmed"))) {
    return "Cannot close a goal with an active phase, pending operation or unconfirmed stop.";
  }
  const passed = (values) => values.length === 1 && values[0] === "Passed";
  if (!passed(outcomes) || !assessment || !passed(assessment.outcomes) || assessment.head !== currentHead ||
      (checkout && (currentHead !== checkout.head || branch !== checkout.branch))) {
    return "Cannot close a goal without a passing assessment on the actual recorded branch and revision.";
  }
  // Check structural coverage only. The dispatcher judges whether the
  // recorded evidence actually satisfies each criterion.
  const covered = new Set(assessment.evidence.filter((e) => e.revision === assessment.head).map((e) => e.criterion));
  if (!criteria.length || !criteria.every((criterion) => covered.has(criterion))) {
    return "Cannot close a goal without at least one agreed criterion and assessment evidence for every agreed criterion at the assessed revision.";
  }
  return null;
}

function completedDelivery(repo, state) {
  const { delivery, milestones, assessment, branch } = state.data;
  const incomplete = (message) => fail("unfinished", message, "Verify and record the required delivery before closing.");
  const changed = new Map();
  for (const task of milestones.flatMap((m) => m.tasks)) {
    if (task.acceptance !== "accepted" || !task.changedPaths.length) continue;
    if (changed.has(task.id)) incomplete("An accepted changed task has a duplicate ID.");
    changed.set(task.id, task.changedPaths);
  }
  if (delivery.mode === "pending") incomplete("The goal's delivery mode is not settled.");
  if (!sameSet([...changed.keys()], delivery.commits.map((c) => c.task))) {
    incomplete("An accepted changed task is missing its verified commit, or the delivery ledger does not match accepted work.");
  }
  if (!changed.size) return; // No change means no commit, push or PR.
  if ([repo.identity.gitDir, repo.identity.commonDir].some((dir) => stat(path.join(dir, "info", "grafts")))) {
    incomplete("Cannot verify actual commit ancestry in a grafted checkout.");
  }
  for (const { task, oid: commit } of delivery.commits) {
    if (commit.length !== repo.head.length ||
        deliveryGit(repo, ["merge-base", "--is-ancestor", commit, repo.head], {}, [0, 1]).status !== 0) {
      incomplete("A verified commit is not in the history of the assessed branch head.");
    }
    const paths = rawDiff(repo, ["diff-tree", "--no-commit-id", "-r", `${commit}^`, commit]).map((entry) => entry.path);
    if (!sameSet(paths, changed.get(task))) incomplete("An accepted task's paths do not match its verified commit.");
  }
  if (delivery.mode === "local") return;
  if (delivery.push?.target.ref !== branch || delivery.livePush?.tip !== repo.head) {
    incomplete("The assessed head has no recorded delivery to the selected branch.");
  }
  configuredEndpoint(repo, delivery.push);
  if (liveTip(localRemote(repo, delivery.push), branch) !== repo.head) {
    incomplete("The actual delivery branch does not point to the assessed head.");
  }
  if (delivery.mode === "pr") {
    if (!delivery.prBase || equal(delivery.prBase, delivery.push.target) || assessment.baseTip?.length !== repo.head.length) {
      incomplete("PR delivery requires a distinct base and an assessed base revision.");
    }
    // A recorded PR is dispatcher-verified (host identity/authorization is
    // not this helper's job). Without one, prove there is no net PR diff.
    if (!delivery.prUrl) {
      const mergeBase = deliveryGit(repo, ["merge-base", "--all", assessment.baseTip, repo.head], {}, [0, 1]).stdout.trim();
      if (!oid(mergeBase) || mergeBase.length !== repo.head.length ||
          deliveryGit(repo, ["diff", "--quiet", "--no-ext-diff", "--no-textconv", "--ignore-submodules=none",
            mergeBase, repo.head, "--"], {}, [0, 1]).status !== 0) {
        incomplete("The assessed changes require the verified PR result.");
      }
    }
  }
}

const deliveryIntent = (op) => op?.kind === "commit" || op?.kind === "push";
const deliveryError = (code, message) => fail(code, message,
  "Preserve the checkout, index, local commits and lease. Reread status; reconcile an uncertain attempt without repeating it, or abandon a helper-recorded definitive failure once terminal.");
const pathSet = (items) => [...new Set(items)].sort();
const sameSet = (a, b) => a.length === b.length && pathSet(a).length === a.length && equal(pathSet(a), pathSet(b));
const byPath = (a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0;
const sameEntries = (a, b) => equal([...a].sort(byPath), [...b].sort(byPath));
const stagedEntries = (entries) => entries.map(({ path, mode, stagedContent }) => ({ path, mode, content: stagedContent }));

function rememberPush(entries, { push, livePush }, verified) {
  if (!push) return entries;
  const { endpoint, target } = push;
  const sameEndpointRef = (entry) => entry.endpoint === endpoint && entry.target.ref === target.ref;
  const applies = (entry) => equal(entry.target, target) || sameEndpointRef(entry);
  // Keep expectations even when the dispatcher cancels an unattempted intent
  // or temporarily drops or changes the selected route.
  if (!verified && entries.some((entry) => applies(entry) && !equal(entry.livePush, livePush))) {
    deliveryError("intent", "Do not replace the saved live expectation for this destination.");
  }
  if (!livePush) return entries;
  const next = verified ? entries.map((entry) => applies(entry) ? { ...entry, livePush } : entry) : entries;
  return next.some((entry) => entry.endpoint === endpoint && equal(entry.target, target))
    ? next : [...next, { endpoint, target, livePush }];
}

function checkTransition(old, data) {
  const before = old?.pendingOperation;
  const next = data.pendingOperation;
  const a = old?.delivery;
  const b = data.delivery;
  if (!equal(a?.commits ?? [], b.commits)) deliveryError("intent", "Only verified delivery commands can change the commit ledger.");
  if (b.commits.length) {
    const previousTasks = old.milestones.flatMap((m) => m.tasks);
    const nextTasks = data.milestones.flatMap((m) => m.tasks);
    for (const { task } of b.commits) {
      const previous = previousTasks.find((t) => t.id === task);
      const matches = nextTasks.filter((t) => t.id === task);
      if (!previous || matches.length !== 1 || matches[0].acceptance !== "accepted" ||
          !sameSet(previous.changedPaths, matches[0].changedPaths)) {
        deliveryError("intent", "A delivered task must retain its unique acceptance and committed path set; record new work as a separate task.");
      }
    }
  }
  if (deliveryIntent(before) && (before.attempted || next !== null) &&
      (!equal(before, next) || old.branch !== data.branch || old.currentHead !== data.currentHead ||
        ["mode", "push", "prBase", "livePush"].some((k) => !equal(a[k], b[k])))) {
    deliveryError("intent", "The saved delivery intent and its inputs cannot be edited or replaced; reconcile it first.");
  }
  if (deliveryIntent(next) && !equal(before, next)) {
    if (!old || before || next.attempted) deliveryError("intent", "Save a new, unattempted intent in a separate update.");
    // A push must use the live expectation and verified local outcome from a
    // prior revision, never ones supplied in the update that records intent.
    if (next.kind === "push" && (!equal(a.push, b.push) || !equal(a.livePush, b.livePush) ||
        a.mode !== b.mode || !equal(a.prBase, b.prBase) || old.currentHead !== data.currentHead ||
        old.branch !== data.branch)) {
      deliveryError("intent", "Persist the push route, live expectation and local outcome before preparing the push intent.");
    }
  }
}

function deliveryGit(repo, args, options, accepted = [0]) {
  const r = invokeGit(repo.identity.root, [
    "--literal-pathspecs", "-c", "core.untrackedCache=false",
    "-c", "credential.interactive=false", "-c", "http.followRedirects=false", ...args,
  ], options);
  if (!accepted.includes(r.status)) {
    // Git and hooks can emit private content or credentials. Do not return
    // their stdout/stderr on error, including a timeout or truncated result.
    let i = 0;
    while (args[i] === "-c") i += 2;
    const command = args[i];
    deliveryError("git-delivery", `Git ${command} did not report success${r.status === null ? "" : ` (exit ${r.status})`}.`);
  }
  return r;
}

function assertCheckout(expected, actual, head = expected.head) {
  if (!equalIdentity(actual.identity, expected.identity) || actual.branch !== expected.branch || actual.head !== head) {
    deliveryError("checkout-changed", "Checkout identity, branch or HEAD differs from the expected state.");
  }
}

function assertIdle(repo) {
  const index = stat(path.join(repo.identity.gitDir, "index"));
  if (index && (!index.isFile() || index.nlink !== 1n)) deliveryError("index", "The index is redirected or not a regular single-link file.");
  for (const name of ["index.lock", "MERGE_HEAD", "CHERRY_PICK_HEAD", "REVERT_HEAD", "rebase-merge", "rebase-apply", "sequencer", "BISECT_START"]) {
    if (stat(path.join(repo.identity.gitDir, name))) deliveryError("index", "Git has an in-progress operation or index lock.");
  }
}

function records(output) {
  if (!output) return [];
  if (!output.endsWith("\0") || output.includes("\uFFFD")) deliveryError("git-delivery", "Git returned ambiguous path data.");
  return output.slice(0, -1).split("\0");
}

function indexEntries(repo) {
  assertIdle(repo);
  return new Map(records(deliveryGit(repo, ["ls-files", "-v", "--stage", "-z"]).stdout).map((line) => {
    const m = /^H (100644|100755|120000|160000) ([0-9a-f]+) 0\t([\s\S]+)$/.exec(line);
    if (!m || m[2].length !== repo.head.length) {
      deliveryError("index", "The index has unsupported entries (e.g. unresolved, sparse or hidden entries).");
    }
    return [m[3], m[1]];
  }));
}

function changes(repo) {
  return records(deliveryGit(repo, ["status", "--porcelain=v1", "-z", "--untracked-files=all",
    "--ignore-submodules=none", "--no-renames"]).stdout).map((line) => {
    const file = line.slice(3);
    reviewedPath(file, "Git path");
    if (line[2] !== " ") deliveryError("git-delivery", "Git returned an invalid status record.");
    return { status: line.slice(0, 2), file };
  });
}

function fingerprint(repo, file, previous, filemode) {
  const root = repo.identity.root;
  const name = path.join(root, file);
  // A literal Git path must also address the literal filesystem entry,
  // not a path through a symlink, a junction or a Windows alias.
  const parent = path.dirname(name);
  if (stat(parent) && pathKey(canonical(parent)) !== pathKey(parent)) {
    deliveryError("scope", "A reviewed path has a redirected parent.");
  }
  const before = stat(name);
  if (!before) return { path: file, mode: null, content: null, stagedContent: null };
  let mode, content, stagedContent;
  if (before.isSymbolicLink()) {
    mode = "120000";
    content = stagedContent = deliveryGit(repo, ["hash-object", "--no-filters", "--stdin"],
      { input: fs.readlinkSync(name, { encoding: "buffer" }) }).stdout.trim();
  } else if (before.isFile() && pathKey(canonical(name)) === pathKey(name) && previous !== "120000") {
    mode = filemode ? (before.mode & 0o100n ? "100755" : "100644") : previous ?? "100644";
    const attr = records(deliveryGit(repo, ["check-attr", "-z", "filter", "--", file]).stdout);
    if (attr.length !== 3 || attr[0] !== file || attr[1] !== "filter" || !["unspecified", "unset"].includes(attr[2]) ||
        deliveryGit(repo, ["config", "--get-regexp", `^filter\\.${attr[2]}\\.`], {}, [0, 1]).status !== 1) {
      deliveryError("scope", "Cannot fingerprint a file with an external or ambiguous Git filter.");
    }
    content = deliveryGit(repo, ["hash-object", "--no-filters", "--", file]).stdout.trim();
    // Git's built-in conversion (e.g. CRLF to LF on Windows) can yield
    // a different staged blob. Bind both the reviewed bytes and that blob.
    stagedContent = deliveryGit(repo, ["hash-object", `--path=${file}`, "--", file]).stdout.trim();
  } else {
    deliveryError("scope", "A reviewed file has an unsupported type, alias or symlink representation.");
  }
  if (!sameFile(before, stat(name)) || [content, stagedContent].some((v) => !oid(v) || v.length !== repo.head.length)) {
    deliveryError("scope", "A reviewed file changed or could not be fingerprinted.");
  }
  return { path: file, mode, content, stagedContent };
}

function review(repo) {
  if (!repo.branch) deliveryError("checkout-changed", "Review requires a named branch.");
  const indexed = indexEntries(repo);
  if (rawDiff(repo, ["diff-index", "--cached", repo.head]).length) {
    deliveryError("index", "Review requires the entire index to match HEAD.");
  }
  const filemode = deliveryGit(repo, ["config", "--type=bool", "--get", "core.filemode"], {}, [0, 1]);
  const modes = filemode.status === 1 ? true : filemode.stdout.trim() === "true";
  const paths = changes(repo).map(({ status, file }) => {
    if (indexed.get(file) === "160000") deliveryError("scope", "Delivery cannot include a changed, dirty or removed submodule.");
    if (!["??", " M", " D", " T"].includes(status)) deliveryError("index", "Review requires a clean index with no staged or unresolved entries.");
    const entry = fingerprint(repo, file, indexed.get(file), modes);
    if ((entry.mode === null) !== (status === " D")) deliveryError("scope", "The working path no longer matches its Git status.");
    return entry;
  });
  assertCheckout(repo, discover());
  return paths;
}

function rawDiff(repo, args) {
  const entries = records(deliveryGit(repo, [...args, "--raw", "--no-abbrev", "--no-renames",
    "--ignore-submodules=none", "-z"]).stdout);
  if (entries.length % 2) deliveryError("git-delivery", "Git returned an invalid raw diff.");
  const paths = [];
  for (let i = 0; i < entries.length; i += 2) {
    const m = /^:([0-7]{6}) ([0-7]{6}) [0-9a-f]+ ([0-9a-f]+) ([ADMT])$/.exec(entries[i]);
    if (!m || m[3].length !== repo.head.length) deliveryError("git-delivery", "Git returned an invalid raw diff entry.");
    if (m[1] === "160000" || m[2] === "160000") deliveryError("scope", "Delivery cannot add, remove or update a gitlink.");
    paths.push({ path: entries[i + 1], mode: m[4] === "D" ? null : m[2], content: m[4] === "D" ? null : m[3] });
  }
  return paths;
}

function clean(repo) {
  indexEntries(repo);
  if (changes(repo).length) deliveryError("index", "The checkout, including the index and untracked paths, must be clean.");
}

function commitInputs(state, op) {
  const { data } = state;
  if (!["local", "trunk", "pr"].includes(data.delivery.mode) || data.branch !== op.branch || data.currentHead !== op.head) {
    deliveryError("intent", "The commit intent does not match the saved branch, HEAD or selected delivery.");
  }
  const tasks = data.milestones.flatMap((m) => m.tasks).filter((t) => t.id === op.task);
  if (tasks.length !== 1 || tasks[0].acceptance !== "accepted" || !op.paths.length ||
      !sameSet(tasks[0].changedPaths, op.paths.map((e) => e.path)) ||
      op.paths.some(({ mode, content, stagedContent }) => mode === null ? content !== null || stagedContent !== null :
        [content, stagedContent].some((v) => v?.length !== op.head.length)) ||
      data.delivery.commits.some((e) => e.task === op.task)) {
    deliveryError("intent", "Commit requires one accepted, not-yet-delivered task and fingerprints for exactly its changed paths.");
  }
}

function verifyCommit(repo, state, op) {
  const actual = discover();
  if (actual.head === op.head) deliveryError("unconfirmed", "No new commit is confirmed; an interrupted attempt must not be replayed.");
  assertCheckout(repo, actual, actual.head);
  if (actual.branch !== op.branch) deliveryError("checkout-changed", "The commit is not on the recorded branch.");
  const header = deliveryGit(actual, ["cat-file", "commit", actual.head]).stdout.split("\n\n", 1)[0];
  if (!equal(header.split("\n").filter((line) => line.startsWith("parent ")), [`parent ${op.head}`]) ||
      !sameEntries(stagedEntries(op.paths), rawDiff(actual, ["diff-tree", "--no-commit-id", "-r", op.head, actual.head]))) {
    deliveryError("scope", "The resulting commit does not have the sole expected parent and reviewed tree changes.");
  }
  clean(actual);
  assertCheckout(actual, discover());
  const data = { ...state.data, currentHead: actual.head, pendingOperation: null,
    delivery: { ...state.data.delivery, commits: [...state.data.delivery.commits, { task: op.task, oid: actual.head }] } };
  return { data, actual, evidence: { kind: "commit", oid: actual.head, parent: op.head, paths: op.paths.length } };
}

function pushInputs(repo, state, op) {
  const { data, startingRevision } = state;
  const { delivery } = data;
  const { destination, base, priorTip, commit, outgoing } = op;
  if (!["trunk", "pr"].includes(delivery.mode) || !equal(delivery.push, destination) ||
      delivery.livePush?.tip !== priorTip || repo.branch !== data.branch || repo.branch !== destination.target.ref ||
      repo.head !== data.currentHead || repo.head !== commit ||
      !delivery.commits.some((c) => c.oid === commit) ||
      !outgoing.includes(commit) || outgoing.some((o) => !delivery.commits.some((c) => c.oid === o))) {
    deliveryError("intent", "Push requires the persisted remote route, prior live state, verified HEAD and explicitly selected verified outgoing commits.");
  }
  if (priorTip === null ? !base || equal(base.target, destination.target) ||
      (delivery.mode === "pr" ? !equal(base.target, delivery.prBase) :
        base.target.repository !== destination.target.repository || base.endpoint !== destination.endpoint) : base !== null) {
    deliveryError("intent", "A new ref needs a distinct live base (the intended PR base in PR mode); an existing ref uses only its prior tip.");
  }
  if (deliveryGit(repo, ["rev-parse", "--is-shallow-repository"]).stdout.trim() !== "false" ||
      [repo.identity.gitDir, repo.identity.commonDir].some((dir) => stat(path.join(dir, "info", "grafts")))) {
    deliveryError("range", "Cannot verify complete ancestry in a shallow or grafted repository.");
  }
  const ancestor = (a, b) => deliveryGit(repo, ["merge-base", "--is-ancestor", a, b], {}, [0, 1]).status === 0;
  const from = priorTip ?? base.tip;
  for (const id of new Set([from, commit, startingRevision])) {
    if (id.length !== commit.length || deliveryGit(repo, ["cat-file", "-t", id]).stdout.trim() !== "commit") {
      deliveryError("range", "An exact local commit object required for ancestry is unavailable.");
    }
  }
  if (priorTip ? !ancestor(priorTip, commit) : !ancestor(startingRevision, from) || !ancestor(startingRevision, commit)) {
    deliveryError("range", "The update is not a fast-forward or the new ref and live base do not share the recorded starting commit.");
  }
  const range = deliveryGit(repo, ["rev-list", commit, "--not", from]).stdout.trim().split(/\r?\n/).filter(Boolean);
  if (!sameSet(range, outgoing)) deliveryError("range", "The complete outgoing range differs from the explicitly selected verified commits.");
  clean(repo);
}

function pushSource(repo, commit) {
  const refs = [`refs/${commit}`, `refs/heads/${commit}`, `refs/tags/${commit}`,
    `refs/remotes/${commit}`, `refs/remotes/${commit}/HEAD`];
  const local = deliveryGit(repo, ["for-each-ref", "--format=%(refname)", "--", ...refs]).stdout.split(/\r?\n/);
  if (local.some((ref) => refs.includes(ref))) {
    deliveryError("source", "A local ref shadows the accepted push OID; no remote check or push was started.");
  }
  // A raw OID can be matched against ref names by git push. This revision
  // expression is not a valid ref name, even if a ref appears after the check.
  return `${commit}^{object}`;
}

function configuredEndpoint(repo, destination) {
  const resolved = deliveryGit(repo, ["remote", "get-url", "--push", "--all", destination.remote]).stdout;
  if (resolved.replace(/\r?\n$/, "") !== destination.endpoint) {
    deliveryError("endpoint", "The configured remote does not resolve to the one recorded push endpoint.");
  }
}

function pinnedRemote(repo, route) {
  const allow = process.env.GIT_ALLOW_PROTOCOL;
  const policy = ["protocol.file.allow", "protocol.allow"].map((key) =>
    deliveryGit(repo, ["config", "--get", key], {}, [0, 1]));
  const allowed = policy.find((r) => r.status === 0)?.stdout.trim() ?? "user";
  if ((allow !== undefined && !allow.split(":").includes("file")) ||
      !(allowed === "always" || (allowed === "user" && [undefined, "1", "true"].includes(process.env.GIT_PROTOCOL_FROM_USER)))) {
    deliveryError("endpoint", "The caller's Git transport policy does not permit local file delivery.");
  }
  // Do not send via the configured alias (mirror, push refspecs, etc.), or
  // pass a raw URL that Git can rewrite again via pushInsteadOf. Pin the
  // endpoint in a command-local remote and check both effective URLs.
  const name = `agenticale-${randomUUID()}`;
  const config = ["-c", `remote.${name}.url=${route.endpoint}`, "-c", `remote.${name}.pushurl=${route.endpoint}`];
  // remote get-url requires a repo-configured remote on some Git versions.
  // ls-remote --get-url sees the command-local remote without contacting it.
  // Both URLs are identical, so this checks the ordinary insteadOf rewrite;
  // an explicit pushurl also suppresses pushInsteadOf for this remote.
  if (deliveryGit(repo, [...config, "ls-remote", "--get-url", name]).stdout.replace(/\r?\n$/, "") !== route.endpoint) {
    deliveryError("endpoint", "Git would rewrite the pinned endpoint; no transport was used.");
  }
  return (args, accepted) => deliveryGit(repo, [...config, ...args(name)], { transport: true }, accepted);
}

function localRemote(repo, route) {
  // Upload-pack can omit symref information (including dangling symrefs);
  // receive-pack does not support an atomic "must not dereference" lease.
  // Do not infer directness from any network advertisement or an equal OID.
  if (!route.endpoint.startsWith("file:///")) {
    deliveryError("remote-proof", "This transport cannot prove and enforce an exact, non-symbolic receive target.");
  }
  const ambiguous = () => deliveryError("remote-proof", "The file endpoint is not an unambiguous, unredirected local Git directory.");
  // Inspect the literal URL path before any path or WHATWG normalization can
  // erase a component (e.g. symlink/..). The schema permits only %20 escapes.
  const gitPath = route.endpoint.slice("file://".length).replaceAll("%20", " ");
  if (windows && !/^\/[a-z]:\//i.test(gitPath)) ambiguous();
  if (gitPath.slice(windows ? 4 : 1).split("/").some((part) =>
    !part || part === "." || part === ".." || (windows && (/[:<>"|?*]/.test(part) || /[. ]$/.test(part))))) ambiguous();
  const root = windows ? gitPath.slice(1).replaceAll("/", "\\") : gitPath;
  if (!stat(root)?.isDirectory() || pathKey(canonical(root)) !== pathKey(root) || stat(path.join(root, ".git"))) ambiguous();
  const remote = { identity: { root, rootId: directoryStamp(root) }, head: repo.head, gitPath };
  const facts = deliveryGit(remote, ["rev-parse", "--path-format=absolute", "--absolute-git-dir", "--git-common-dir",
    "--is-bare-repository", "--show-ref-format"]).stdout.trimEnd().split(/\r?\n/);
  if (facts.length !== 4 || facts.slice(0, 2).some((p) => !path.isAbsolute(p) || pathKey(p) !== pathKey(root)) ||
      facts[2] !== "true" || facts[3] !== "files") {
    deliveryError("remote-proof", "Direct ref verification requires an exact bare file endpoint using Git's files ref backend.");
  }
  return remote;
}

function directRef(remote, name) {
  const { root, rootId } = remote.identity;
  if (directoryStamp(root) !== rootId) deliveryError("remote-proof", "The local receiver directory was replaced.");
  const file = path.join(root, name);
  // Reject filesystem redirects as well as Git symrefs. A missing leaf or
  // directory is allowed for branch creation, but not an unsafe ancestor.
  for (let at = path.dirname(file); at !== root; at = path.dirname(at)) {
    const entry = stat(at);
    if (entry && (!entry.isDirectory() || pathKey(canonical(at)) !== pathKey(at))) {
      deliveryError("remote-proof", "The remote ref has a redirected or obstructed parent.");
    }
  }
  const redirectedFile = (p) => {
    const entry = stat(p);
    return entry && (!entry.isFile() || entry.nlink !== 1n || pathKey(canonical(p)) !== pathKey(p));
  };
  if (redirectedFile(file) || redirectedFile(path.join(root, "packed-refs")) ||
      deliveryGit(remote, ["symbolic-ref", "--quiet", "--no-recurse", name], {}, [0, 1]).status !== 1) {
    deliveryError("remote-proof", "The remote ref is symbolic or indirect.");
  }
}

function liveTip(remote, name) {
  directRef(remote, name);
  const exists = deliveryGit(remote, ["show-ref", "--exists", name], {}, [0, 2]);
  if (exists.status === 2) {
    directRef(remote, name);
    return null;
  }
  const rows = deliveryGit(remote, ["for-each-ref", "--format=%(refname)%00%(objectname)%00%(symref)", "--", name])
    .stdout.split(/\r?\n/).map((line) => line.split("\0")).filter(([refname]) => refname === name);
  directRef(remote, name);
  const [, tip, symbolic] = rows[0] ?? [];
  if (rows.length !== 1 || rows[0].length !== 3 || symbolic !== "" || !oid(tip) || tip.length !== remote.head.length) {
    deliveryError("remote-proof", "The exact concrete remote ref could not be verified.");
  }
  return tip;
}

const shQuote = (value) => `'${value.replaceAll("'", "'\\''")}'`;
const shellPath = (p) => shQuote(windows ? p.replaceAll("\\", "/") : p);

function withLocalReceiver(remote, slot, op, push) {
  // A prepared transaction locks the concrete branch and any indirection
  // that Git resolved. Refuse to override any existing server-side hooks or
  // proc-receive policy: bare remotes needing those are unsupported here.
  const config = deliveryGit(remote, ["config", "--get-all", "receive.procReceiveRefs"], {}, [0, 1]);
  const hooks = deliveryGit(remote, ["rev-parse", "--path-format=absolute", "--git-path", "hooks"]).stdout.replace(/\r?\n$/, "");
  if (config.status !== 1 || !path.isAbsolute(hooks) || /[\r\n\uFFFD]/.test(hooks) ||
      (stat(hooks) && (!stat(hooks).isDirectory() || pathKey(canonical(hooks)) !== pathKey(hooks))) ||
      ["pre-receive", "update", "post-receive", "post-update", "reference-transaction", "proc-receive",
        "push-to-checkout"].some((name) => stat(path.join(hooks, name)))) {
    deliveryError("remote-proof", "The local receiver has existing hook policy; the helper cannot safely install its command-local guard.");
  }
  const dir = fs.mkdtempSync(path.join(slot, ".receive-"));
  let inFlight = false;
  try {
    const executable = shellPath(gitExecutable);
    const root = remote.identity.root;
    const guard = [shellPath(process.execPath), shellPath(process.argv[1]), "_check-receive", shellPath(root),
      shQuote(remote.identity.rootId), shQuote(op.destination.target.ref), shQuote(op.priorTip ?? "0".repeat(op.commit.length)),
      shQuote(op.commit)].join(" ");
    fs.writeFileSync(path.join(dir, "reference-transaction"), `#!/bin/sh\nexec ${guard} "$1"\n`, { mode: 0o700 });
    deliveryGit(remote, ["-c", `core.hooksPath=${dir}`, "hook", "run", "reference-transaction", "--", "probe"]);
    const receiver = `${executable} -c core.hooksPath=${shellPath(dir)} -c receive.autogc=false -c receive.denyCurrentBranch=refuse receive-pack`;
    // Git appends its actual decoded endpoint path. Check that argument
    // against the path we proved, then launch from the identified directory.
    // A late URL rewrite must not redirect OR be silently ignored.
    const receive = path.join(dir, "receive");
    fs.writeFileSync(receive, `#!/bin/sh\n[ "$#" -eq 1 ] && [ "$1" = ${shQuote(remote.gitPath)} ] || exit 1\n` +
      `cd -- ${shellPath(root)} || exit 1\n${guard} probe || exit 1\nexec ${receiver} .\n`, { mode: 0o700 });
    return push(shellPath(receive),
      (pending) => { inFlight = pending; });
  } finally {
    // A lost or timed-out client may leave a receiver running. Removing its
    // guard now could let an overlapping receive write with no guard at all.
    if (!inFlight) fs.rmSync(dir, { recursive: true, force: true });
  }
}

function checkReceive([root, rootId, name, before, after, phase]) {
  if (!ref(name) || !oid(after) || !oid(before) || before.length !== after.length ||
      pathKey(canonical(process.cwd())) !== pathKey(root) || directoryStamp(root) !== rootId) process.exit(1);
  if (phase !== "probe" && phase !== "prepared") return;
  const remote = { identity: { root, rootId }, head: after };
  // receive-pack prefers a nested .git directory or gitfile to the
  // directory itself. Neither is a supported bare endpoint.
  if (stat(path.join(root, ".git"))) process.exit(1);
  directRef(remote, name);
  if (phase === "probe") return;
  const updates = readLimited(0, "ref transaction").toString("utf8").trimEnd().split(/\r?\n/);
  // The files backend can include an implicit HEAD reflog entry for a
  // direct branch. Never accept another concrete update in the transaction.
  const expected = `${before} ${after} `;
  const branch = `${expected}${name}`;
  const head = `${expected}HEAD`;
  if (!sameSet(updates, [branch])) {
    if (!sameSet(updates, [branch, head]) ||
        deliveryGit(remote, ["symbolic-ref", "--quiet", "--no-recurse", "HEAD"]).stdout.trimEnd() !== name) process.exit(1);
  }
}

function pushOutcome(repo, state, op, observed) {
  assertCheckout(repo, discover());
  clean(repo);
  const data = { ...state.data, pendingOperation: null,
    delivery: { ...state.data.delivery, livePush: { tip: op.commit, evidence: "Exact live destination ref verified by the helper" } } };
  return { data, actual: repo, evidence: { kind: "push", tip: op.commit, ref: op.destination.target.ref, observed, outgoing: op.outgoing } };
}

function deliver(action, repo, state, message, slot, markAttempt, markFailed) {
  const op = state.data.pendingOperation;
  const reconciling = action === "reconcile";
  if (!deliveryIntent(op) || (!reconciling && op.kind !== action) || op.attempted !== reconciling) {
    deliveryError("intent", "A write requires a matching unattempted intent; reconciliation requires an attempted intent.");
  }
  const { steering, activePhase } = state.data;
  if (steering.restrictions.some((r) => r.affected.some((a) => a.stop === "unconfirmed")) ||
      (!reconciling && (activePhase || ["paused", "immediate"].includes(steering.pause)))) {
    deliveryError("intent", "The recorded phase, pause or unconfirmed stop does not permit this delivery operation.");
  }
  if (op.kind === "commit") {
    commitInputs(state, op);
    if (reconciling) return verifyCommit(repo, state, op);
    if (repo.branch !== op.branch || repo.head !== op.head) deliveryError("checkout-changed", "Commit requires the recorded branch and pre-commit HEAD.");
    if (!sameEntries(op.paths, review(repo))) deliveryError("scope", "Working paths, fingerprints or modes differ from the reviewed intent.");
    markAttempt();
    const recordCommitFailure = () => {
      assertCheckout(repo, discover());
      assertIdle(repo);
      markFailed();
    };
    const failedCommit = (verb) => {
      recordCommitFailure();
      deliveryError("git-delivery", `Git ${verb} reported failure and the recorded branch and HEAD are unchanged.`);
    };
    const checkBeforeCommit = (check) => {
      try { check(); } catch (error) {
        // No commit was launched, and no add is still uncertain here.
        // Keep the staged work for inspection and a fresh review.
        recordCommitFailure();
        throw error;
      }
    };
    checkBeforeCommit(() => {
      assertCheckout(repo, discover());
      if (!sameEntries(op.paths, review(repo))) deliveryError("scope", "Reviewed working paths changed before staging.");
    });
    const staged = deliveryGit(repo, ["add", "--pathspec-from-file=-", "--pathspec-file-nul"],
      { input: `${op.paths.map((e) => e.path).join("\0")}\0` }, [0, 1, 128]);
    if (staged.status !== 0) failedCommit("add");
    checkBeforeCommit(() => {
      indexEntries(repo);
      if (!sameEntries(stagedEntries(op.paths), rawDiff(repo, ["diff-index", "--cached", op.head])) ||
          changes(repo).some(({ status }) => !["A ", "D ", "M ", "T "].includes(status))) {
        deliveryError("scope", "The entire staged diff or remaining working changes differ from the reviewed intent.");
      }
      assertCheckout(repo, discover());
    });
    const result = deliveryGit(repo, ["commit", "-m", message], {}, [0, 1, 128]);
    if (result.status !== 0) {
      // This was our synchronous Git child with a normal rejection exit.
      // A timeout/lost response, an unexpected HEAD, or an unfinished Git
      // operation does not earn a failure receipt.
      failedCommit("commit");
    }
    return verifyCommit(repo, state, op);
  }
  pushInputs(repo, state, op);
  const source = reconciling ? null : pushSource(repo, op.commit);
  configuredEndpoint(repo, op.destination);
  const actualRemote = localRemote(repo, op.destination);
  const destRef = op.destination.target.ref;
  const remote = pinnedRemote(repo, op.destination);
  const tip = liveTip(actualRemote, destRef);
  if (tip === op.commit) return pushOutcome(repo, state, op, reconciling ? "reconciled" : "already-live");
  if (tip !== op.priorTip) deliveryError("remote-changed", "The live destination differs from its recorded prior tip or absence.");
  if (reconciling) deliveryError("unconfirmed", "The prior live state is not proof that an interrupted push cannot still take effect.");
  if (op.base && liveTip(localRemote(repo, op.base), op.base.target.ref) !== op.base.tip) {
    deliveryError("remote-changed", "The recorded live base changed or is absent.");
  }
  withLocalReceiver(actualRemote, slot, op, (receive, running) => {
    markAttempt();
    assertCheckout(repo, discover());
    clean(repo);
    configuredEndpoint(repo, op.destination);
    running(true);
    const result = remote((name) => ["-c", "push.pushOption=", "push", "--porcelain", "--no-follow-tags", "--recurse-submodules=no",
      `--receive-pack=${receive}`, `--force-with-lease=${destRef}:${op.priorTip ?? ""}`, name, `${source}:${destRef}`], [0, 1]);
    if (result.status === 1) {
      // Only an exact, terminal, explicitly rejected single-ref update is
      // definitive. Generic transport errors or lost responses are not.
      const rows = result.stdout.trimEnd().split(/\r?\n/);
      const rejected = `!\t${source}:${destRef}\t[rejected] (stale info)`;
      const guardRejected = `!\t${source}:${destRef}\t[remote rejected] (failed to update ref)`;
      if (rows.length === 3 && rows[0].startsWith("To ") && rows[2] === "Done" &&
          [rejected, guardRejected].includes(rows[1])) {
        running(false);
        markFailed();
      }
      deliveryError("git-delivery", "Git push did not report success (exit 1).");
    }
    running(false);
  });
  configuredEndpoint(repo, op.destination);
  if (liveTip(actualRemote, destRef) !== op.commit) {
    deliveryError("unconfirmed", "Push success was not confirmed at the exact concrete destination.");
  }
  return pushOutcome(repo, state, op, "confirmed");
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
       node autonomous-state.mjs review
       node autonomous-state.mjs start <absent|revision>  (goal data JSON on stdin)
       node autonomous-state.mjs update <revision>        (replacement data JSON on stdin)
       node autonomous-state.mjs close <revision>
       node autonomous-state.mjs commit <revision>        (JSON commit message string on stdin)
       node autonomous-state.mjs push <revision>
       node autonomous-state.mjs reconcile <revision>
       node autonomous-state.mjs abandon <revision>      (definitively failed intent only)

Run inside a registered Git worktree. Status never creates storage.
Writes compare the supplied revision under a lock; start requires absent/closed,
update/close require active. Planning may start without criteria. Updates may
add agreed goal criteria but cannot remove or replace them. Record user
steering separately. Close requires reconciliation, at least one agreed goal
criterion, a saved passing assessment for the actual branch and HEAD with
evidence for each criterion, and completed required delivery.
Successful stdout is JSON: {location, checkout: {worktreeId, identity, head,
branch}, state}. State is null when absent; pass state.data back on update.
Review returns paths instead of state, with Git modes, raw Git blob OIDs and
expected staged blob OIDs (after Git's built-in normalization); it does not stage.
Save a matching unattempted intent with update before commit or push. The
helper records an attempt before writing Git and atomically persists verified
success with deliveryEvidence. Push fails closed without verifiable concrete
ref semantics; only guarded local bare file endpoints are currently supported.
Delivered tasks retain their accepted path set; record new work separately.
After failure, reread status. Reconcile only
after the operation is terminal; it can record success but never writes Git
or replays a write. Abandon clears only a helper-recorded definitive failure
after verifying the checkout; it leaves Git and the saved lease untouched.
Never manually edit state to clear an uncertain attempt.
The helper owns identity, startingRevision, status, pushExpectations and the
monotonically increasing revision. Goal text is immutable until the next start.
JSON is capped at 1 MiB.
Errors are JSON on stderr with code, location and recovery. On nonzero exit,
stop and reconcile.
Do not include credentials, raw preference grants or unredacted secret output.
Saved authorization basis is evidence only; independently revalidate writes.`;

function run(args, setLocation) {
  const [action, expected] = args;
  const readOnly = ["status", "review"].includes(action);
  const delivering = ["commit", "push", "reconcile"].includes(action);
  if (readOnly ? args.length !== 1 : (!(delivering || ["start", "update", "close", "abandon"].includes(action)) || args.length !== 2 ||
      (!(action === "start" && expected === "absent") && (!/^[1-9]\d*$/.test(expected) || !revision(Number(expected)))))) {
    fail("usage", "Invalid command or expected revision.", "Run with --help.");
  }
  const repo = discover();
  const store = storage(repo);
  setLocation(store.location);
  const snapshot = (actual = repo) => ({
    location: store.location, checkout: { worktreeId: actual.id, identity: actual.identity, head: actual.head, branch: actual.branch },
  });
  const output = (state, actual) => ({ ...snapshot(actual), state });
  if (action === "status") return output(inspect(repo, store)?.state ?? null);
  if (action === "review") return { ...snapshot(), paths: review(repo) };
  let data = ["start", "update"].includes(action) ? parse(readLimited(0, "data"), "data", dataType) : null;
  const message = action === "commit" ? parse(readLimited(0, "message"), "message",
    scalar((v) => plain(v) && Buffer.byteLength(v) <= 4096, "a non-empty JSON message string up to 4096 UTF-8 bytes")) : null;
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
    let old = record?.state;
    let oldFile = record?.fileStat ?? null;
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
    if (data) checkTransition(action === "start" ? null : old.data, data);
    if (action === "close") {
      const reason = unfinishedReason(old, repo);
      if (reason) fail("unfinished", reason, "Reconcile the unfinished work and record the evidence before closing.", store.location);
      completedDelivery(repo, old);
    }
    if (action === "abandon") {
      const { pendingOperation: op, activePhase, steering, currentHead, branch } = old.data;
      if (!deliveryIntent(op) || op.attempted !== "failed" || activePhase ||
          steering.restrictions.some((r) => r.affected.some((a) => a.stop === "unconfirmed"))) {
        deliveryError("intent", "Abandon requires a helper-recorded definitive failure, no active phase and no unconfirmed stop.");
      }
      if (repo.branch !== branch || repo.head !== currentHead) {
        deliveryError("checkout-changed", "Abandon requires the original recorded branch and HEAD.");
      }
      assertIdle(repo);
      data = { ...old.data, pendingOperation: null };
    }
    ensureDir(path.dirname(store.location), true);
    const save = (next, expectedCheckout = repo, verifiedPush = false) => {
      const state = {
        schemaVersion, revision: (old?.revision ?? 0) + 1, status: action === "close" ? "closed" : "active",
        worktreeId: repo.id, identity: repo.identity, startingRevision: action === "start" ? repo.head : old.startingRevision,
        pushExpectations: rememberPush(action === "start" ? [] : old.pushExpectations, next.delivery, verifiedPush),
        data: next,
      };
      stateType(state, "state");
      installState(store, state, () => {
        const actual = discover();
        if (!equalIdentity(actual.identity, repo.identity) || actual.head !== expectedCheckout.head || actual.branch !== repo.branch) {
          checkoutError("Checkout identity, branch or HEAD changed during the state write.");
        }
        if (!storageParents(store) || !ensureDir(path.dirname(store.location), false) || stamp(stat(lock)) !== lockStamp) {
          unsafe(lock, "The storage path or write lock changed during the state write.");
        }
        if (!sameFile(storageObject(store.location, "file"), oldFile)) {
          unsafe(store.location, "The state file changed outside the lock during the write.");
        }
      });
      return state;
    };
    if (delivering) {
      const mark = (attempted) => {
        const state = save({ ...old.data, pendingOperation: { ...old.data.pendingOperation, attempted } });
        const marked = inspect(repo, store);
        if (!equal(marked?.state, state)) unsafe(store.location, "The saved attempt changed before the Git write.");
        old = marked.state;
        oldFile = marked.fileStat;
      };
      const delivered = deliver(action, repo, old, message, path.dirname(store.location), () => mark(true), () => mark("failed"));
      result = { ...output(save(delivered.data, delivered.actual, delivered.evidence.kind === "push"), delivered.actual),
        deliveryEvidence: delivered.evidence };
    } else {
      result = output(save(data ?? old.data));
    }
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

if (process.argv.length === 9 && process.argv[2] === "_check-receive") {
  // Internal receive-pack hook: no private state or data is read here.
  try { checkReceive(process.argv.slice(3)); } catch { process.exitCode = 1; }
} else if (process.argv.length === 3 && process.argv[2] === "--help") {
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
