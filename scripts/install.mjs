#!/usr/bin/env node

import {
  constants,
  copyFile,
  cp,
  lstat,
  mkdir,
  mkdtemp,
  open,
  readFile,
  readdir,
  readlink,
  realpath,
  rename,
  rm,
  rmdir,
  stat,
  symlink,
  unlink,
  writeFile,
} from "node:fs/promises";
import { createHash } from "node:crypto";
import { homedir, tmpdir } from "node:os";
import { basename, dirname, isAbsolute, join, posix, relative, resolve, win32 } from "node:path";
import { fileURLToPath } from "node:url";
import { buildBundles } from "./build.mjs";
import { DEFAULT_MODEL_CONFIG } from "./model-config.mjs";

const scriptDirectory = dirname(fileURLToPath(import.meta.url));
const repositoryRoot = resolve(scriptDirectory, "..");
const stateName = ".autonomous-mode-install.json";
const backupDirectoryName = ".autonomous-mode-backups";
const packageName = "opencode-autonomous-mode";
const stateVersion = 7;
// The Qwen Code install is a separate package (flat generated output, no
// command entries) with its own state schema: schema 1 is the first — and so
// far only — Qwen Code inventory shape. Both packages share the state file
// NAME at their install root; the package identifier keeps the two apart.
const qwenPackageName = "qwen-code-autonomous-mode";
const qwenStateVersion = 1;
// The Qwen Code install default model config: carried as a config file in the
// adapter (NOT the build default, which stays adapters/opencode/models.json).
const qwenDefaultModelsConfig = join("adapters", "qwen-code", "models.json");
const qwenGeneratedRoots = ["agents", "skills"];
// Schema 5 was the first generated-copy schema, but it carried only the six
// pre-`implement-hard` profiles. Schema 6 added the seventh `implement-hard`
// profile. Schema 7 renames `deep-review` to `review-deep` and adds the
// optional `implement-easy`/`consult-hard` worker profiles and the optional
// `coordinator` profile. Schema 7 installations also included the now-retired
// `fix` and `implement-easy` profiles. Current-schema reconciliation accepts
// those tracked entries so unchanged files retire and user-edited files are
// preserved under the existing ownership rules.
// Schema-5 and schema-6 generated states are
// migrated like the older schemas: reconciliation retires the owned
// `deep-review` profile (a modified one is preserved and reported). The
// configure skill and its command entry joined the walked inventory within
// schema 7; a pre-configure schema-7 state legally carries the five-skill
// set, and reconciliation adds the configure files on the next install.
const legacyGeneratedSchemas = new Map([
  [5, new Set(["consult", "deep-review", "explore", "fix", "implement", "review"])],
  [6, new Set(["consult", "deep-review", "explore", "fix", "implement", "implement-hard", "review"])],
]);

// The current (schema 7) copy inventory installs the GENERATED OpenCode output,
// not the authored repo source. The destination layout is fixed; the exact set
// of files is discovered by walking the build output so it always matches what
// the build produced.
const generatedRoots = ["agents", "commands", "skills"];

// The six current base worker profiles, plus optional consult-hard and coordinator.
const profileNames = new Set(["consult", "explore", "implement", "implement-hard", "review", "review-deep"]);
const optionalProfileNames = new Set(["consult-hard", "coordinator"]);
const retiredProfileNames = new Set(["fix", "implement-easy"]);
// The three command entries the workflow skills use, plus the configure
// support skill's entry (thin launchers for the explicit-only skills;
// OpenCode does not interpret the skills' `slash` field).
const commandNames = new Set(["autonomous", "configure", "review", "work"]);
// The six public skills the current build installs. Two historical complete
// sets stay legal so older states validate and migrate: the pre-configure
// five (schema-7 states written before the configure skill joined the walked
// inventory) and the pre-review four. Migration adds the missing skills'
// files; a partial mix is rejected.
const skillNames = new Set(["work", "review", "autonomous", "pull-request-description", "source-code-lookup", "configure"]);
const preConfigureSkillNames = new Set(["work", "review", "autonomous", "pull-request-description", "source-code-lookup"]);
const legacySkillNames = new Set(["work", "autonomous", "pull-request-description", "source-code-lookup"]);

// Retired (old install) path inventories, kept so older states (schema 1-4) can
// be validated and migrated. These are relative to the OpenCode target.
const copyPaths = [
  "agents/autonomous/consult.md",
  "agents/autonomous/deep-review.md",
  "agents/autonomous/explore.md",
  "agents/autonomous/fix.md",
  "agents/autonomous/implement-hard.md",
  "agents/autonomous/implement.md",
  "agents/autonomous/review.md",
  "commands/autonomous.md",
  "commands/work.md",
  "skills/autonomous-mode/SKILL.md",
  "skills/work-mode/SKILL.md",
  "skills/work-mode/references/rounds.md",
  "skills/pull-request-description/SKILL.md",
  "skills/source-code-lookup/SKILL.md",
];
const versionThreeCopyPaths = copyPaths.filter((path) => path !== "commands/work.md" && !path.startsWith("skills/work-mode/"));
const versionTwoCopyPaths = versionThreeCopyPaths.filter((path) => path !== "skills/pull-request-description/SKILL.md");
const legacyCopyPaths = versionTwoCopyPaths.filter((path) => path !== "skills/source-code-lookup/SKILL.md");

const linkPaths = [
  "agents/autonomous",
  "commands/autonomous.md",
  "commands/work.md",
  "skills/autonomous-mode",
  "skills/work-mode",
  "skills/pull-request-description",
  "skills/source-code-lookup",
];
const versionThreeLinkPaths = linkPaths.filter((path) => !["commands/work.md", "skills/work-mode"].includes(path));
const versionTwoLinkPaths = versionThreeLinkPaths.filter((path) => path !== "skills/pull-request-description");
const legacyLinkPaths = versionTwoLinkPaths.filter((path) => path !== "skills/source-code-lookup");

function usage() {
  return `Usage:
  node scripts/install.mjs [install] [--target PATH] [--source-root PATH]
                           [--models PATH|PRESET | --no-model] [--replace] [--dry-run]
  node scripts/install.mjs uninstall [--target PATH] [--dry-run]
  node scripts/install.mjs setup [--target PATH] [--personal-path PATH] [--dry-run]
  node scripts/install.mjs qwen-install [--target PATH] [--source-root PATH]
                           [--models PATH|PRESET | --no-model] [--replace] [--dry-run]
  node scripts/install.mjs qwen-uninstall [--target PATH] [--dry-run]

Installs the GENERATED OpenCode bundle (built to a temp root, then copied) into
the OpenCode configuration directory. It does not link or point at the authored
repository source. Older copy installs (schema 1-4) and link installs are
migrated to the generated copy layout on install. When neither --models nor
--no-model is given, the packaged default model config (adapters/opencode/
models.json) is used.

qwen-install copies the GENERATED Qwen Code bundle (flat agents/agenticale-<role>.md
worker profiles plus the six skills) into a Qwen Code configuration directory
(default: ~/.qwen; a project .qwen directory is a valid --target). It owns only
the agenticale-* agent files and the AgenticAle skill files: other agents,
skills, or settings in the directory are never touched. When neither --models
nor --no-model is given, the packaged Qwen Code install default (adapters/
qwen-code/models.json) is used. qwen-uninstall removes only owned, unmodified
files and the install state.

The setup subcommand creates the personal preferences file (default
~/.agenticale/preferences.md) as a minimal scaffold with no active entries
(a ## Work section with a commented-out worker-rounds line), if and only if
it is absent. For an OpenCode installation the scaffold states that role
lines in the file do not apply (models are fixed in the generated agent
profiles; rerun the installer with a different --models PATH|PRESET or
--no-model config to change them) while the ## Work section does apply. It
never overwrites, migrates, or removes a preference file, never creates the
project-scope file, and never prompts: explicit consent is the caller's
job. For setup, --target PATH (the same flag and default resolution as
install) selects the target whose generated agent profiles the printed
verification prompt points at; the target itself is never validated or
modified.

Options:
  --target PATH  OpenCode configuration directory (default: XDG_CONFIG_HOME/opencode
                 when set, otherwise ~/.config/opencode); for qwen-install and
                 qwen-uninstall, the Qwen Code configuration directory
                 (default: ~/.qwen; a project .qwen directory is a valid target)
  --source-root PATH
                 Local source checkout root for the source-code-lookup skill
                 (default in the skill: ~/dev)
  --models PATH|PRESET
                 Flat per-role model config: a JSON object mapping roles to
                 "provider/model[#effort]" (presets: example, local, openai,
                 gpt, zen); a missing role inherits the session model
  --no-model      Explicitly make every role inherit the session model
  --replace      Back up and replace differing destinations during install/update
  --personal-path PATH
                  (setup) personal preferences file to create if absent
                  (default: ~/.agenticale/preferences.md)
  --dry-run      Print the planned operation without changing the filesystem
  --help         Show this help`;
}

function parseArguments(argv) {
  let command = "install";
  let target;
  let sourceRoot;
  let models;
  let noModel = false;
  let replace = false;
  let dryRun = false;
  let personalPath;
  let commandSeen = false;

  const requireValue = (index, option) => {
    if (index + 1 >= argv.length || !argv[index + 1] || argv[index + 1].startsWith("-")) {
      throw new Error(`${option} requires a value that is not another option.`);
    }
    return argv[index + 1];
  };

  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === "install" || argument === "uninstall" || argument === "setup"
        || argument === "qwen-install" || argument === "qwen-uninstall") {
      if (commandSeen) throw new Error(`Only one command may be supplied (found '${argument}').`);
      command = argument;
      commandSeen = true;
    } else if (argument === "--personal-path") {
      if (personalPath !== undefined) throw new Error("--personal-path may be supplied only once.");
      personalPath = requireValue(index, "--personal-path");
      index += 1;
    } else if (argument.startsWith("--personal-path=")) {
      if (personalPath !== undefined) throw new Error("--personal-path may be supplied only once.");
      personalPath = argument.slice("--personal-path=".length);
      if (!personalPath || personalPath.startsWith("-")) throw new Error("--personal-path requires a path, not another option.");
    } else if (argument === "--target") {
      target = requireValue(index, "--target");
      index += 1;
    } else if (argument.startsWith("--target=")) {
      target = argument.slice("--target=".length);
      if (!target || target.startsWith("-")) throw new Error("--target requires a path, not another option.");
    } else if (argument === "--source-root") {
      if (sourceRoot !== undefined) throw new Error("--source-root may be supplied only once.");
      sourceRoot = requireValue(index, "--source-root");
      index += 1;
    } else if (argument.startsWith("--source-root=")) {
      if (sourceRoot !== undefined) throw new Error("--source-root may be supplied only once.");
      sourceRoot = argument.slice("--source-root=".length);
      if (!sourceRoot || sourceRoot.startsWith("-")) throw new Error("--source-root requires a path, not another option.");
    } else if (argument === "--models") {
      if (models !== undefined) throw new Error("--models may be supplied only once.");
      models = requireValue(index, "--models");
      index += 1;
    } else if (argument.startsWith("--models=")) {
      if (models !== undefined) throw new Error("--models may be supplied only once.");
      models = argument.slice("--models=".length);
    } else if (argument === "--no-model") {
      noModel = true;
    } else if (argument === "--replace") {
      replace = true;
    } else if (argument === "--dry-run") {
      dryRun = true;
    } else if (argument === "--help" || argument === "-h") {
      return { help: true };
    } else {
      throw new Error(`Unknown argument '${argument}'.`);
    }
  }

  const uninstallLike = command === "uninstall" || command === "qwen-uninstall";
  if (uninstallLike && (replace || models !== undefined || noModel || sourceRoot !== undefined)) {
    throw new Error("--replace, --models, --no-model, and --source-root apply only to install/update, not uninstall.");
  }
  if (command !== "setup" && personalPath !== undefined) {
    throw new Error("--personal-path applies only to setup, not install or uninstall.");
  }
  if (command === "setup" && (sourceRoot !== undefined || replace || models !== undefined || noModel)) {
    throw new Error("--source-root, --replace, --models, and --no-model apply only to install/uninstall, not setup.");
  }
  if (models !== undefined && noModel) {
    throw new Error("--models and --no-model cannot be used together.");
  }

  const defaultTarget = command === "qwen-install" || command === "qwen-uninstall"
    ? join(homedir(), ".qwen")
    : join(
        process.env.XDG_CONFIG_HOME ? resolve(process.env.XDG_CONFIG_HOME) : join(homedir(), ".config"),
        "opencode",
      );

  return {
    command,
    target: resolve(target ?? defaultTarget),
    personalPath: personalPath === undefined ? null : resolveSourceRoot(personalPath),
    models,
    sourceRoot: sourceRoot === undefined ? null : resolveSourceRoot(sourceRoot),
    noModel,
    replace,
    dryRun,
    help: false,
  };
}

function resolveSourceRoot(value) {
  if (value === "~") return homedir();
  if (value.startsWith("~/") || value.startsWith("~\\")) return resolve(homedir(), value.slice(2));
  return resolve(value);
}

// Build the OpenCode bundle into a TEMP root and return the copy entries for
// every generated file. This installs generated output, never authored source:
// the build renders the worker profiles (plus the coordinator when configured)
// and copies the six public skills, and we walk the produced tree so the
// inventory always matches what the build made. File contents are read into
// memory before the temp root is removed.
async function buildOpenCodeEntries(options) {
  const tempRoot = await mkdtemp(join(tmpdir(), "agenticale-opencode-"));
  try {
    await buildBundles({
      output: tempRoot,
      // The OpenCode install default model config: the packaged flat config
      // (adapters/opencode/models.json), the same file the build defaults to;
      // the Qwen Code install carries its own separate default.
      models: options.models ?? join(repositoryRoot, DEFAULT_MODEL_CONFIG),
      noModel: options.noModel,
      sourceRoot: options.sourceRoot,
    });
    return await readGeneratedEntries(join(tempRoot, "opencode"));
  } finally {
    await rm(tempRoot, { recursive: true, force: true });
  }
}

async function readGeneratedEntries(openCodeRoot) {
  const rootStatus = await pathStatus(openCodeRoot);
  if (!rootStatus?.isDirectory()) throw new Error(`Generated OpenCode output is missing: ${openCodeRoot}.`);
  const entries = [];
  const walk = async (directory) => {
    for (const item of await readdir(directory, { withFileTypes: true })) {
      const absolute = join(directory, item.name);
      if (item.isDirectory()) await walk(absolute);
      else if (item.isFile()) {
        const relativePosix = relative(openCodeRoot, absolute).split(/[\\/]/).join("/");
        const root = relativePosix.split("/")[0];
        if (!generatedRoots.includes(root)) throw new Error(`Unexpected generated path outside bundle roots: ${relativePosix}.`);
        const content = await readFile(absolute);
        entries.push({
          path: relativePosix,
          kind: "file",
          content,
          digest: digest(content),
        });
      }
    }
  };
  await walk(openCodeRoot);
  if (entries.length === 0) throw new Error("Generated OpenCode output contains no files.");
  entries.sort((a, b) => a.path.localeCompare(b.path));
  return entries;
}

// Build the Qwen Code bundle into a TEMP root and return the copy entries for
// every generated file (same generated-output, never-authored-source contract
// as the OpenCode install; the walked inventory is the qwen-code output root).
async function buildQwenEntries(options) {
  const tempRoot = await mkdtemp(join(tmpdir(), "agenticale-qwen-code-"));
  try {
    const result = await buildBundles({
      output: tempRoot,
      models: options.models ?? join(repositoryRoot, qwenDefaultModelsConfig),
      noModel: options.noModel,
      sourceRoot: options.sourceRoot,
    });
    return {
      entries: await readWalkedEntries(join(tempRoot, "qwen-code"), qwenGeneratedRoots, "Qwen Code"),
      coordinatorSkipped: result.qwenCoordinatorSkipped ?? null,
    };
  } finally {
    await rm(tempRoot, { recursive: true, force: true });
  }
}

async function readWalkedEntries(root, roots, runtimeLabel) {
  const rootStatus = await pathStatus(root);
  if (!rootStatus?.isDirectory()) throw new Error(`Generated ${runtimeLabel} output is missing: ${root}.`);
  const entries = [];
  const walk = async (directory) => {
    for (const item of await readdir(directory, { withFileTypes: true })) {
      const absolute = join(directory, item.name);
      if (item.isDirectory()) await walk(absolute);
      else if (item.isFile()) {
        const relativePosix = relative(root, absolute).split(/[\\/]/).join("/");
        const bundleRoot = relativePosix.split("/")[0];
        if (!roots.includes(bundleRoot)) throw new Error(`Unexpected generated path outside bundle roots: ${relativePosix}.`);
        const content = await readFile(absolute);
        entries.push({
          path: relativePosix,
          kind: "file",
          content,
          digest: digest(content),
        });
      }
    }
  };
  await walk(root);
  if (entries.length === 0) throw new Error(`Generated ${runtimeLabel} output contains no files.`);
  entries.sort((a, b) => a.path.localeCompare(b.path));
  return entries;
}

function digest(buffer) {
  return createHash("sha256").update(buffer).digest("hex");
}

async function pathStatus(path) {
  try {
    return await lstat(path);
  } catch (error) {
    // ENOENT means the entry is absent. ENOTDIR means an ancestor is a file or
    // a symlink-to-file, so the deeper path also does not exist as an entry
    // (lstat resolves the name path through each parent; it cannot descend into
    // one). On POSIX both mean "not present here", so treat ENOTDIR as absent
    // too. Windows does not surface ENOTDIR for these name paths.
    if (error.code === "ENOENT" || error.code === "ENOTDIR") return null;
    throw error;
  }
}

function normalizedPath(path) {
  const normalized = resolve(path);
  return process.platform === "win32" ? normalized.toLowerCase() : normalized;
}

function pathIsWithin(root, candidate) {
  const difference = relative(normalizedPath(root), normalizedPath(candidate));
  return difference === "" || (!difference.startsWith(`..${process.platform === "win32" ? "\\" : "/"}`)
    && difference !== ".." && !isAbsolute(difference));
}

async function physicalPath(path) {
  const requested = resolve(path);
  let existing = requested;
  const missing = [];
  while (!await pathStatus(existing)) {
    const parent = dirname(existing);
    if (parent === existing) throw new Error(`Cannot resolve an existing ancestor for ${requested}.`);
    missing.unshift(basename(existing));
    existing = parent;
  }
  const physicalAncestor = await realpath(existing);
  return resolve(physicalAncestor, ...missing);
}

async function selectPhysicalTarget(target, legacySources = [...copyPaths, ...linkPaths]) {
  const physicalTarget = await physicalPath(target);
  const physicalRepository = await realpath(repositoryRoot);
  if (pathIsWithin(physicalRepository, physicalTarget) || pathIsWithin(physicalTarget, physicalRepository)) {
    throw new Error(`The target and this checkout must not overlap: ${target}. Choose a separate configuration directory.`);
  }
  for (const sourcePath of new Set(legacySources)) {
    const source = join(repositoryRoot, sourcePath);
    const status = await pathStatus(source);
    if (!status) continue;
    const physicalSource = await realpath(source);
    if (pathIsWithin(physicalSource, physicalTarget) || pathIsWithin(physicalTarget, physicalSource)) {
      throw new Error(`The target and resolved bundle sources must not overlap: ${target}. Choose a separate configuration directory.`);
    }
  }
  const status = await pathStatus(physicalTarget);
  if (status && !status.isDirectory()) {
    throw new Error(`The selected profile is not a directory: ${physicalTarget}.`);
  }
  return physicalTarget;
}

async function assertManagedParentSafe(target, path, allowedLinkedAncestors = null) {
  if (!pathIsWithin(target, path)) {
    throw new Error(`Managed path escapes the selected profile: ${path}.`);
  }
  const parent = dirname(path);
  const difference = relative(target, parent);
  let current = target;
  const components = difference ? difference.split(/[\\/]/) : [];
  for (const component of components) {
    current = join(current, component);
    const status = await pathStatus(current);
    if (!status) break;
    if (status.isSymbolicLink()) {
      // F11: an owned link that this run's migration/retirement removes is
      // exempt. It will be replaced by a real directory inside the profile, so
      // it is not an external confinement hazard the way a foreign junction is.
      if (allowedLinkedAncestors && allowedLinkedAncestors.has(normalizedPath(current))) {
        continue;
      }
      throw new Error(`Managed path has a linked ancestor outside the physical profile boundary: ${current}.`);
    }
    if (!status.isDirectory()) {
      throw new Error(`Managed path ancestor is not a directory: ${current}.`);
    }
    const physical = await realpath(current);
    if (!pathIsWithin(target, physical)) {
      throw new Error(`Managed path resolves outside the selected profile: ${current}.`);
    }
  }
}

// Collect the normalized path of `path` and every ancestor down to (and
// including) `target`. Used to exempt the retirement of an owned link: once
// the link is removed, a real directory replaces it, so a plan writing
// THROUGH it is safe as long as the run removes that link first.
async function linkedAncestorExemptions(target, path) {
  const exemptions = new Set();
  let current = target;
  const difference = relative(target, path);
  for (const component of difference.split(/[\\/]/)) {
    current = join(current, component);
    exemptions.add(normalizedPath(current));
  }
  return exemptions;
}

async function assertPhysicalTargetStable(target) {
  const status = await pathStatus(target);
  if (!status?.isDirectory() || status.isSymbolicLink() || normalizedPath(await realpath(target)) !== normalizedPath(target)) {
    throw new Error(`The selected profile no longer resolves to its verified physical directory: ${target}.`);
  }
}

function normalizedLinkTarget(path) {
  const withoutExtendedPrefix = process.platform === "win32" && path.startsWith("\\\\?\\")
    ? path.slice(4)
    : path;
  const normalized = resolve(withoutExtendedPrefix);
  return process.platform === "win32" ? normalized.toLowerCase() : normalized;
}

async function currentLinkTarget(destination) {
  const value = await readlink(destination);
  return normalizedLinkTarget(resolve(dirname(destination), value));
}

async function entryMatches(entry) {
  const destinationStatus = await pathStatus(entry.destination);
  if (!destinationStatus) return false;
  if (entry.kind === "file") {
    if (!destinationStatus.isFile() || destinationStatus.isSymbolicLink()) return false;
    return digest(await readFile(entry.destination)) === entry.digest;
  }
  if (!destinationStatus.isSymbolicLink()) return false;
  return await currentLinkTarget(entry.destination) === normalizedLinkTarget(entry.linkTarget);
}

function storedEntry(entry) {
  return entry.kind === "file"
    ? { path: entry.path, kind: entry.kind, digest: entry.digest }
    : { path: entry.path, kind: entry.kind, linkTarget: entry.linkTarget };
}

// Write a generated file exclusively (O_EXCL). A destination that reappears
// between the plan and the write fails WITHOUT being registered as mutated,
// so a concurrent writer's file can never be deleted by a rollback; a
// partially written file created by this run is removed before rethrowing.
async function writeEntryFile(target, destination, content) {
  let handle;
  try {
    handle = await open(destination, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL, 0o644);
  } catch (error) {
    if (error.code === "EEXIST") {
      throw new Error(`A file appeared at ${destination} after this install planned it (concurrent install or manual edit?). It was left untouched; re-run the install.`);
    }
    throw error;
  }
  try {
    await handle.writeFile(content);
  } catch (error) {
    try { await unlink(destination); } catch { /* best-effort partial-file cleanup */ }
    throw error;
  } finally {
    await handle.close();
  }
}

function safeStatePath(path) {
  return typeof path === "string" && path.length > 0
    && !path.includes("\\") && !posix.isAbsolute(path) && !win32.isAbsolute(path)
    && posix.normalize(path) === path
    && !path.split("/").some((part) => part === "." || part === "..");
}

// The generated-output installs (schemas 5-7) have a dynamic file set because
// the skill files are walked from the build. They are still fully constrained:
// only the rendered profiles plus only the six public skill directories, all
// as regular files with a digest. Schema 7 requires the six current base worker
// profiles, accepts current optional profiles, and reads old fix/easy entries
// for retirement; the legacy
// schemas require their exact historical profile sets. The skill set must be
// exactly one of the complete historical sets — the current six skills, the
// pre-configure five, or the pre-review four: migration adds the missing
// skills' files, and a partial mix is rejected. Entries under commands/ must
// be one of the four known command entries, but a pre-command state (older
// release installs) legally lacks them: migration adds the entries, so
// validation only checks shape, not presence.
function validateGeneratedEntries(entries, statePath, requiredProfiles, optionalProfiles = new Set(), acceptedRetiredProfiles = new Set()) {
  if (!Array.isArray(entries) || entries.length === 0) {
    throw new Error(`Install state does not contain the generated entry set: ${statePath}. Move it aside and retry.`);
  }
  const profiles = new Set();
  const skills = new Set();
  const commands = new Set();
  for (const entry of entries) {
    const validPayload = entry?.kind === "file"
      && typeof entry?.digest === "string" && /^[0-9a-f]{64}$/.test(entry.digest);
    if (!entry || typeof entry !== "object" || Array.isArray(entry)
        || JSON.stringify(Object.keys(entry).sort()) !== JSON.stringify(["digest", "kind", "path"])
        || !safeStatePath(entry.path) || !validPayload) {
      throw new Error(`Install state contains an invalid entry: ${statePath}. Move it aside and retry, or restore a valid package state file.`);
    }
    const parts = entry.path.split("/");
    if (parts[0] === "agents") {
      // The generated profile namespace was renamed; states written before the
      // rename still carry the old namespace directory. Accept both so those
      // states validate and refresh retires the old profile paths, installing
      // the new ones under the current namespace.
      const profileName = parts[2]?.replace(/\.md$/, "");
      if (parts.length !== 3 || !["agenticale", "autonomous"].includes(parts[1]) || !parts[2].endsWith(".md")
          || (!requiredProfiles.has(profileName) && !optionalProfiles.has(profileName)
            && !acceptedRetiredProfiles.has(profileName))) {
        throw new Error(`Install state has an unexpected generated profile: ${statePath}. Move it aside and retry.`);
      }
      if (profiles.has(profileName)) throw new Error(`Install state duplicates generated profile: ${statePath}.`);
      profiles.add(profileName);
    } else if (parts[0] === "commands") {
      if (parts.length !== 2 || !parts[1].endsWith(".md") || !commandNames.has(parts[1].replace(/\.md$/, ""))) {
        throw new Error(`Install state has a generated path outside the bundle: ${statePath}.`);
      }
      if (commands.has(parts[1])) throw new Error(`Install state duplicates a generated command entry: ${statePath}.`);
      commands.add(parts[1]);
    } else if (parts[0] === "skills") {
      if (!skillNames.has(parts[1])) {
        throw new Error(`Install state has an unexpected generated skill: ${statePath}. Move it aside and retry.`);
      }
      skills.add(parts[1]);
    } else {
      throw new Error(`Install state has a generated path outside the bundle: ${statePath}.`);
    }
  }
  for (const name of requiredProfiles) {
    if (!profiles.has(name)) {
      throw new Error(`Install state does not contain all expected generated profiles: ${statePath}. Move it aside and retry.`);
    }
  }
  const sortedSkillSet = [...skills].sort().join(",");
  const completeSkillSets = [skillNames, preConfigureSkillNames, legacySkillNames].map((set) => [...set].sort().join(","));
  if (!completeSkillSets.includes(sortedSkillSet)) {
    throw new Error(`Install state does not contain a complete generated skill set (exactly the current six, the pre-configure five, or the pre-review four skills): ${statePath}. Move it aside and retry.`);
  }
}

function validateState(value, statePath) {
  const topLevelKeys = ["entries", "installedAt", "mode", "package", "schema"];
  if (!value || typeof value !== "object" || Array.isArray(value)
      || JSON.stringify(Object.keys(value).sort()) !== JSON.stringify(topLevelKeys)
      || ![1, 2, 3, 4, ...legacyGeneratedSchemas.keys(), stateVersion].includes(value.schema) || value.package !== packageName
      || !["copy", "link"].includes(value.mode) || !Array.isArray(value.entries)
      || typeof value.installedAt !== "string" || !Number.isFinite(Date.parse(value.installedAt))) {
    throw new Error(`Install state is invalid: ${statePath}. Move it aside and retry, or restore a valid package state file.`);
  }
  if (value.schema === stateVersion) {
    if (value.mode !== "copy") {
      throw new Error(`Schema ${stateVersion} install state must be a copy install: ${statePath}. Move it aside and retry.`);
    }
    validateGeneratedEntries(value.entries, statePath, profileNames, optionalProfileNames, retiredProfileNames);
    return value;
  }
  const legacyProfiles = legacyGeneratedSchemas.get(value.schema);
  if (legacyProfiles) {
    if (value.mode !== "copy") {
      throw new Error(`Schema ${value.schema} install state must be a copy install: ${statePath}. Move it aside and retry.`);
    }
    validateGeneratedEntries(value.entries, statePath, legacyProfiles);
    return value;
  }

  const expectedPaths = value.mode === "copy"
    ? value.schema === 1 ? legacyCopyPaths : value.schema === 2 ? versionTwoCopyPaths : value.schema === 3 ? versionThreeCopyPaths : copyPaths
    : value.schema === 1 ? legacyLinkPaths : value.schema === 2 ? versionTwoLinkPaths : value.schema === 3 ? versionThreeLinkPaths : linkPaths;
  const expectedKind = value.mode === "copy" ? "file" : "link";
  if (value.entries.length !== expectedPaths.length) {
    throw new Error(`Install state does not contain the exact ${value.mode} entry set: ${statePath}. Move it aside and retry.`);
  }
  const seen = new Set();
  for (const entry of value.entries) {
    const expectedKeys = expectedKind === "file" ? ["digest", "kind", "path"] : ["kind", "linkTarget", "path"];
    const validPayload = expectedKind === "file"
      ? typeof entry?.digest === "string" && /^[0-9a-f]{64}$/.test(entry.digest)
      : typeof entry?.linkTarget === "string" && isAbsolute(entry.linkTarget)
        && resolve(entry.linkTarget) === entry.linkTarget;
    if (!entry || typeof entry !== "object" || Array.isArray(entry)
        || JSON.stringify(Object.keys(entry).sort()) !== JSON.stringify(expectedKeys)
        || !safeStatePath(entry.path) || entry.kind !== expectedKind || !expectedPaths.includes(entry.path)
        || seen.has(entry.path) || !validPayload) {
      throw new Error(`Install state contains an invalid entry: ${statePath}. Move it aside and retry, or restore a valid package state file.`);
    }
    seen.add(entry.path);
  }
  if (expectedPaths.some((path) => !seen.has(path))) {
    throw new Error(`Install state does not contain the exact ${value.mode} entry set: ${statePath}. Move it aside and retry.`);
  }
  return value;
}

// The Qwen Code state (schema 1, package qwen-code-autonomous-mode, copy mode)
// carries the walked flat inventory: agents/agenticale-<name>.md worker and
// coordinator profiles (two path components under agents/, never nested) plus
// files under the six public skill directories.
function validateQwenState(value, statePath) {
  const topLevelKeys = ["entries", "installedAt", "mode", "package", "schema"];
  if (!value || typeof value !== "object" || Array.isArray(value)
      || JSON.stringify(Object.keys(value).sort()) !== JSON.stringify(topLevelKeys)
      || value.schema !== qwenStateVersion || value.package !== qwenPackageName
      || value.mode !== "copy" || !Array.isArray(value.entries) || value.entries.length === 0
      || typeof value.installedAt !== "string" || !Number.isFinite(Date.parse(value.installedAt))) {
    throw new Error(`Install state is invalid: ${statePath}. Move it aside and retry, or restore a valid package state file.`);
  }
  const profiles = new Set();
  const skills = new Set();
  const skillFiles = new Map();
  const seen = new Set();
  for (const entry of value.entries) {
    const validPayload = entry?.kind === "file"
      && typeof entry?.digest === "string" && /^[0-9a-f]{64}$/.test(entry.digest);
    if (!entry || typeof entry !== "object" || Array.isArray(entry)
        || JSON.stringify(Object.keys(entry).sort()) !== JSON.stringify(["digest", "kind", "path"])
        || !safeStatePath(entry.path) || !validPayload) {
      throw new Error(`Install state contains an invalid entry: ${statePath}. Move it aside and retry, or restore a valid package state file.`);
    }
    if (seen.has(entry.path)) {
      throw new Error(`Install state duplicates a generated path: ${statePath}. Move it aside and retry, or restore a valid package state file.`);
    }
    seen.add(entry.path);
    const parts = entry.path.split("/");
    if (parts[0] === "agents") {
      const profileName = parts[1]?.replace(/\.md$/, "");
      if (parts.length !== 2 || !parts[1].startsWith("agenticale-") || !parts[1].endsWith(".md")
          || !(profileNames.has(profileName.slice("agenticale-".length))
            || optionalProfileNames.has(profileName.slice("agenticale-".length))
            || retiredProfileNames.has(profileName.slice("agenticale-".length)))) {
        throw new Error(`Install state has an unexpected generated profile: ${statePath}. Move it aside and retry.`);
      }
      if (profiles.has(profileName)) throw new Error(`Install state duplicates generated profile: ${statePath}.`);
      profiles.add(profileName);
    } else if (parts[0] === "skills") {
      if (!skillNames.has(parts[1])) {
        throw new Error(`Install state has an unexpected generated skill: ${statePath}. Move it aside and retry.`);
      }
      skills.add(parts[1]);
      if (!parts[2]) {
        throw new Error(`Install state has a skill entry with no file under the skill directory: ${statePath}. Move it aside and retry.`);
      }
      const files = skillFiles.get(parts[1]) ?? new Set();
      files.add(entry.path);
      skillFiles.set(parts[1], files);
    } else {
      throw new Error(`Install state has a generated path outside the bundle: ${statePath}.`);
    }
  }
  for (const name of profileNames) {
    if (!profiles.has(`agenticale-${name}`)) {
      throw new Error(`Install state does not contain all expected generated profiles: ${statePath}. Move it aside and retry.`);
    }
  }
  if (skills.size !== skillNames.size) {
    throw new Error(`Install state does not contain the complete generated skill set (the current six skills): ${statePath}. Move it aside and retry.`);
  }
  for (const name of skillNames) {
    if (!skillFiles.get(name)?.has(`skills/${name}/SKILL.md`)) {
      throw new Error(`Install state is missing the ${name} skill's SKILL.md entry: ${statePath}. Move it aside and retry.`);
    }
  }
  return value;
}

async function probeStatePackage(target) {
  const statePath = join(target, stateName);
  const status = await pathStatus(statePath);
  if (!status || !status.isFile() || status.isSymbolicLink()) return null;
  try {
    const parsed = JSON.parse(await readFile(statePath, "utf8"));
    return typeof parsed?.package === "string" ? parsed.package : null;
  } catch {
    return null;
  }
}

async function readState(target, required = false, { packageLabel = "OpenCode", expectedPackage = packageName, validate = validateState } = {}) {
  const statePath = join(target, stateName);
  const status = await pathStatus(statePath);
  if (!status) {
    if (required) {
      throw new Error(`No install state found at ${statePath}. Nothing can be safely uninstalled from this target.`);
    }
    return null;
  }
  if (!status.isFile() || status.isSymbolicLink()) {
    throw new Error(`Install state is not a regular file: ${statePath}. Move it aside and retry.`);
  }
  // A state owned by the OTHER package is a clear, actionable mismatch (the
  // two runtimes share the state file NAME but never the target directory).
  const foreign = await probeStatePackage(target);
  if (foreign !== null && foreign !== expectedPackage) {
    throw new Error(`Install state at ${statePath} is owned by another AgenticAle package ('${foreign}'), not the ${packageLabel} one. Choose the target directory of the matching runtime.`);
  }
  try {
    return validate(JSON.parse(await readFile(statePath, "utf8")), statePath);
  } catch (error) {
    if (error instanceof SyntaxError) {
      throw new Error(`Install state is not valid JSON: ${statePath}. Move it aside and retry.`);
    }
    throw error;
  }
}

async function createUniqueBackupDirectory(target) {
  const root = join(target, backupDirectoryName);
  await assertManagedParentSafe(target, join(root, "entry"));
  await mkdir(root, { recursive: true });
  await assertManagedParentSafe(target, join(root, "entry"));
  const base = new Date().toISOString().replace(/[:.]/g, "-");
  for (let suffix = 0; suffix < 1000; suffix += 1) {
    const candidate = join(root, suffix === 0 ? base : `${base}-${suffix}`);
    try {
      await mkdir(candidate, { recursive: false });
      return candidate;
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
    }
  }
  throw new Error(`Could not allocate a backup directory under ${root}.`);
}

async function copyForBackup(source, destination) {
  const sourceStatus = await lstat(source);
  await mkdir(dirname(destination), { recursive: true });
  if (sourceStatus.isSymbolicLink()) {
    const target = await readlink(source);
    let type;
    if (process.platform === "win32") {
      try {
        type = (await stat(source)).isDirectory() ? "junction" : "file";
      } catch {
        type = "file";
      }
    }
    await symlink(target, destination, type);
  } else if (sourceStatus.isDirectory()) {
    await cp(source, destination, { recursive: true, errorOnExist: true, force: false, verbatimSymlinks: true });
  } else {
    await copyFile(source, destination, constants.COPYFILE_EXCL);
  }
}

async function removeDestination(path) {
  const status = await lstat(path);
  if (status.isDirectory() && !status.isSymbolicLink()) {
    await rm(path, { recursive: true, force: false });
  } else {
    await unlink(path);
  }
}

async function writeState(target, state) {
  const statePath = join(target, stateName);
  const temporary = `${statePath}.tmp-${process.pid}`;
  await writeFile(temporary, `${JSON.stringify(state, null, 2)}\n`, { encoding: "utf8", flag: "wx" });
  try {
    await rename(temporary, statePath);
  } catch (error) {
    await rm(temporary, { force: true });
    throw error;
  }
}

function equivalentState(existing, mode, entries) {
  if (!existing || existing.mode !== mode || existing.entries.length !== entries.length) return false;
  return JSON.stringify(existing.entries) === JSON.stringify(entries.map(storedEntry));
}

// True when `candidate` is (or lives under) one of the removed paths, i.e. it
// sits inside a retired file/directory or a removed link that migration clears.
function isCoveredBy(removedPaths, candidate) {
  return removedPaths.some((path) => candidate === path || candidate.startsWith(`${path}/`));
}

// R11: Best-effort duplicate-source detection. If this OpenCode target already
// holds a state file owned by the standalone installer (or a plugin package),
// the same skills may be installed twice under different ownership. Surface the
// documented choice; do not block.
async function detectDuplicateSource(target) {
  const probeRoots = [target, dirname(target)];
  for (const root of probeRoots) {
    const candidates = [".agenticale-standalone-install.json", "plugin.json"];
    for (const marker of candidates) {
      const markerPath = join(root, marker);
      if (marker === "plugin.json") {
        const status = await pathStatus(markerPath);
        if (!status?.isFile()) continue;
        try {
          const manifest = JSON.parse(await readFile(markerPath, "utf8"));
          if (manifest?.name === "agenticale") return markerPath;
        } catch {
          // unreadable manifest; not our package
        }
      } else if (await pathStatus(markerPath)) {
        return markerPath;
      }
    }
  }
  return null;
}

// Reconcile an existing (owned) install with the new inventory. This runs for
// BOTH schema migrations and same-schema updates: an owned, UNMODIFIED entry
// that is no longer present in the new inventory is retired (removed), and an
// owned entry whose content or link target changed is preserved and reported.
// For links, ownership is verified by comparing the live link target to the
// stored one before anything is removed. The `inNew` flag is retained for
// reporting; removals are safe to perform for every retired entry because the
// new inventory is written over them.
async function planMigration(options, existingState, entries) {
  const newInventoryPaths = new Set(entries.map((entry) => entry.path));
  const newDigests = new Map(entries.map((entry) => [entry.path, entry.digest]));
  const newLinkTargets = new Map(entries.map((entry) => [entry.path, entry.linkTarget]).filter(([, value]) => value !== undefined));
  const removes = [];
  const preserved = [];
  for (const stored of existingState.entries) {
    const destination = join(options.target, stored.path);
    const inNew = newInventoryPaths.has(stored.path);
    const status = await pathStatus(destination);
    if (!status) continue; // already gone

    if (existingState.mode === "link") {
      const ownedLink = status.isSymbolicLink()
        && (await currentLinkTarget(destination)) === normalizedLinkTarget(stored.linkTarget);
      if (!ownedLink) {
        preserved.push({ path: stored.path, destination, inNew });
        continue;
      }
      if (!inNew || (newLinkTargets.get(stored.path) !== undefined && normalizedLinkTarget(newLinkTargets.get(stored.path)) !== normalizedLinkTarget(stored.linkTarget))) {
        removes.push({ path: stored.path, destination, inNew, link: true });
      }
      continue;
    }

    if (!status.isFile() || status.isSymbolicLink()) {
      // A link or directory where an owned file was tracked: we cannot prove
      // ownership of the current bytes, so preserve and report it.
      preserved.push({ path: stored.path, destination, inNew });
      continue;
    }
    const unmodified = digest(await readFile(destination)) === stored.digest;
    if (!unmodified) {
      preserved.push({ path: stored.path, destination, inNew });
      continue;
    }
    if (!inNew || newDigests.get(stored.path) !== stored.digest) {
      removes.push({ path: stored.path, destination, inNew });
    }
  }
  return { removes, preserved, linkConverted: existingState.mode === "link" };
}

async function installBundle(options) {
  options.target = await selectPhysicalTarget(options.target);
  const existingState = await readState(options.target);
  const migrated = existingState !== null && existingState.schema !== stateVersion;
  const entries = await buildOpenCodeEntries(options);
  for (const entry of entries) entry.destination = join(options.target, entry.path);

  // Reconcile the existing install with the new inventory for BOTH schema
  // migrations and same-schema updates (R12): unmodified owned files no longer
  // present are retired, modified ones are preserved.
  const migration = existingState !== null
    ? await planMigration(options, existingState, entries)
    : { removes: [], preserved: [], linkConverted: false };
  const duplicate = existingState === null ? await detectDuplicateSource(options.target) : null;
  const removedSet = migration.removes.map(({ path }) => path);

  await assertManagedParentSafe(options.target, join(options.target, backupDirectoryName, "entry"));
  const plans = [];
  for (const entry of entries) {
    if (isCoveredBy(removedSet, entry.path)) {
      plans.push({ action: "create", entry });
      continue;
    }
    const destinationStatus = await pathStatus(entry.destination);
    if (!destinationStatus) plans.push({ action: "create", entry });
    else if (await entryMatches(entry)) plans.push({ action: "keep", entry });
    else plans.push({ action: "replace", entry });
  }

  const collisions = plans.filter((plan) => plan.action === "replace");
  if (collisions.length > 0 && !options.replace) {
    const paths = collisions.map(({ entry }) => `  - ${entry.destination}`).join("\n");
    throw new Error(`Differing content already exists at:\n${paths}\nNo changes were made. Re-run with --replace to back it up and replace it.`);
  }

  // F11: validate every planned destination's existing ancestors BEFORE any
  // output-side decision, so a foreign linked ancestor refuses the whole run
  // before the first mutation (and before a dry run reports success). Keep
  // entries are included: a kept file under a linked ancestor would be
  // recorded into the ownership manifest as owned. An owned link the
  // migration removes is exempt: it is replaced by a real directory in the
  // profile, so a plan writing through it is safe (it is removed first).
  const allowedLinkedAncestors = new Set();
  for (const { destination, link } of migration.removes) {
    // An owned LINK this run retires: the link itself and every ancestor up
    // to the target are exempt, because the removal loop replaces the link
    // with a real directory before any plan writes through it. A retired
    // file exempts nothing (it is not an ancestor of anything).
    if (link) {
      for (const exemption of await linkedAncestorExemptions(options.target, destination)) {
        allowedLinkedAncestors.add(exemption);
      }
    }
    await assertManagedParentSafe(options.target, destination);
  }
  for (const { entry } of plans) {
    await assertManagedParentSafe(options.target, entry.destination, allowedLinkedAncestors);
  }

  console.log(`${options.dryRun ? "Dry-run " : ""}Install (copy, generated) -> ${options.target}`);
  if (migrated) console.log(`  migrating from schema ${existingState.schema} ${existingState.mode} install`);
  if (migration.linkConverted) {
    console.log("  converted: the previous link install was converted to a copy install of the generated bundle.");
  }
  if (duplicate) {
    console.log(`  notice: another AgenticAle install appears present (${duplicate}).`);
    console.log("    This installer owns the generated OpenCode bundle; the plugin/standalone installers own their own copies.");
    console.log("    Installing both can duplicate the six skills. Pick one source of truth and uninstall the other if that is not intended.");
  }
  for (const { path } of migration.removes) console.log(`  migrate-remove: ${path}`);
  for (const { path, inNew } of migration.preserved) {
    console.log(`  preserve-modified: ${path} (modified; left in place${inNew ? "; collides with the new file, re-run with --replace" : ""})`);
  }
  for (const plan of plans) console.log(`  ${plan.action}: ${plan.entry.path}`);
  if (options.dryRun) {
    if (collisions.length > 0 || migration.removes.length > 0) {
      console.log(`  backup: ${collisions.length + migration.removes.length} path(s) under ${backupDirectoryName}/`);
    }
    console.log("Dry run complete; no files were changed.");
    return;
  }

  // F10: "up to date" also requires the stored inventory to equal the new one.
  // A stale owned entry whose file is already absent schedules no removal, so the
  // file checks alone would falsely report up-to-date and skip reconciliation.
  const upToDate = !migrated
    && migration.removes.length === 0
    && plans.every(({ action }) => action === "keep")
    && equivalentState(existingState, "copy", entries);
  if (upToDate) {
    // Sweep here too: an already-migrated upgrader re-runs the installer and
    // takes this early return, but a pre-rename empty agents/autonomous left
    // behind by an earlier release is not in the state and no plan touches
    // it — only this pass can retire the now-empty directory.
    await removeEmptyPackageDirectories(options.target);
    console.log("Already up to date.");
    console.log("Next: use the /work, /review, and /autonomous commands in OpenCode; a running server reloads the installed profiles automatically (/reload forces a full reload), so no app restart is needed. This installer leaves opencode.jsonc unchanged.");
    console.log("See docs/setup.md for child-session permissions and docs/autonomous.md for unattended /autonomous runs.");
    return;
  }

  await mkdir(options.target, { recursive: true });
  await assertPhysicalTargetStable(options.target);

  const touchedPaths = new Set([
    ...migration.removes.map(({ path }) => path),
    ...plans.filter(({ action }) => action !== "keep").map(({ entry }) => entry.path),
  ]);
  const preExisting = new Set();
  for (const path of touchedPaths) {
    if (await pathStatus(join(options.target, path))) preExisting.add(path);
  }
  const statePath = join(options.target, stateName);
  const statePreExisted = (await pathStatus(statePath)) !== null;

  // F2: capture the pre-update state bytes in memory so rollback can restore
  // them independently of whether a content backup directory exists (a missing-
  // file repair backs up no content, yet still rewrites the state on success).
  // The mutation itself is still gated by the per-write assertManagedParentSafe
  // calls in the loop below; on failure we roll back and restore this state.
  const originalStateBytes = statePreExisted ? await readFile(statePath) : null;

  let backupDirectory = null;
  if (preExisting.size > 0) {
    backupDirectory = await createUniqueBackupDirectory(options.target);
    for (const path of preExisting) await copyForBackup(join(options.target, path), join(backupDirectory, path));
    if (statePreExisted) await copyForBackup(statePath, join(backupDirectory, stateName));
    await writeFile(join(backupDirectory, "backup.json"), `${JSON.stringify({
      package: packageName,
      createdAt: new Date().toISOString(),
      target: options.target,
      removed: migration.removes.map(({ path }) => path),
      replaced: collisions.map(({ entry }) => entry.path),
    }, null, 2)}\n`, "utf8");
    console.log(`  backup created: ${backupDirectory}`);
  }

  // F11: only paths actually mutated by this run are rolled back; a planned
  // path whose parent check refused the operation is never added, so rollback
  // can never delete or rewrite a file the run itself refused to touch.
  const mutatedPaths = new Set();
  // Replace removes are staged aside by a same-filesystem rename (never a
  // recursive delete before commit): a failed run can put the intact
  // pre-replacement content back, and the aside copy is deleted only after the
  // install (including the state write) has committed. The aside subdirectory
  // sits inside the backup directory so a staged copy is always recoverable
  // there; it never collides with the per-entry backup copies.
  const asidePaths = new Set();
  const stagedRoot = backupDirectory ? join(backupDirectory, "aside") : null;
  let stateWritten = false;
  try {
    for (const { path, destination } of migration.removes) {
      await assertManagedParentSafe(options.target, destination);
      // Only a regular file or the owned link being retired is removed, by
      // unlink — never a recursive delete. A directory where a tracked entry
      // was cannot be proven owned (the reconciliation preserves those).
      const retiredStatus = await pathStatus(destination);
      if (!retiredStatus || (!retiredStatus.isFile() && !retiredStatus.isSymbolicLink())) {
        throw new Error(`Refusing to retire ${destination}: it is not the file or owned link the install state records.`);
      }
      await unlink(destination);
      mutatedPaths.add(path);
    }
    for (const { action, entry } of plans) {
      if (action === "keep") continue;
      await assertManagedParentSafe(options.target, entry.destination);
      await mkdir(dirname(entry.destination), { recursive: true });
      await assertManagedParentSafe(options.target, entry.destination);
      if (action === "replace") {
        // Stage the pre-replacement content aside BEFORE the new write: the
        // rename is atomic, so a failure at any later point can restore the
        // intact original instead of leaving a partially deleted one.
        await mkdir(dirname(join(stagedRoot, entry.path)), { recursive: true });
        await rename(entry.destination, join(stagedRoot, entry.path));
        asidePaths.add(entry.path);
      }
      // F13: register the path before the write. A replace has already staged
      // the destination aside, and a create write can leave a partial file
      // before failing; either way the path must be rolled back.
      mutatedPaths.add(entry.path);
      await writeEntryFile(options.target, entry.destination, entry.content);
    }

    if (!equivalentState(existingState, "copy", entries)) {
      await mkdir(options.target, { recursive: true });
      if ((await pathStatus(statePath)) !== null) {
        if (!statePreExisted) {
          // A state file no install of ours planned for appeared after the
          // pre-existing scan (a concurrent installer): refuse instead of
          // overwriting or removing it.
          throw new Error(`Refusing to write ${statePath}: the state file appeared after this install started (concurrent install?). Re-run the install.`);
        }
        if (stagedRoot) {
          // Stage the pre-update state aside with the other replaced content;
          // without a backup directory the in-memory copy (restored by
          // rollback on failure) is the recovery source instead.
          await mkdir(stagedRoot, { recursive: true });
          await rename(statePath, join(stagedRoot, stateName));
          asidePaths.add(stateName);
        }
      }
      await writeState(options.target, {
        schema: stateVersion,
        package: packageName,
        mode: "copy",
        installedAt: new Date().toISOString(),
        entries: entries.map(storedEntry),
      });
      stateWritten = true;
    }
  } catch (error) {
    let rollbackError = null;
    try {
      // F11: confine restoration to the paths this run actually mutated, and
      // re-check each parent so a restoration cannot follow a link either.
      for (const path of mutatedPaths) {
        const destination = join(options.target, path);
        await assertManagedParentSafe(options.target, destination);
        if (asidePaths.has(path)) {
          // Pre-existing content was staged aside: put the intact original
          // back, deleting the staged copy only once the rename has landed.
          if (await pathStatus(destination)) await removeDestination(destination);
          const staged = join(stagedRoot, path);
          await assertManagedParentSafe(options.target, destination);
          await rename(staged, destination);
          asidePaths.delete(path);
          continue;
        }
        if (!preExisting.has(path)) {
          // Created or removed by this run: undo by deleting it again.
          if (await pathStatus(destination)) await removeDestination(destination);
          continue;
        }
        // Pre-existing and the run deleted it (retired file) without staging:
        // restore the backed-up copy when the destination is gone.
        if (!await pathStatus(destination)) {
          if (backupDirectory) {
            const backup = join(backupDirectory, path);
            if (await pathStatus(backup)) {
              await assertManagedParentSafe(options.target, destination);
              await copyForBackup(backup, destination);
            }
          }
        }
      }
      // F2: restore the pre-update state from memory (not the backup
      // directory), and only when it changed, so a missing-file repair still
      // keeps ownership. A state this run never wrote is never touched: if
      // one appeared after the start it belongs to a concurrent installer.
      if (stateWritten) {
        if (await pathStatus(statePath)) {
          const currentStateBytes = await readFile(statePath);
          if (originalStateBytes === null) {
            await removeDestination(statePath);
          } else if (currentStateBytes.compare(originalStateBytes) !== 0) {
            await writeFile(statePath, originalStateBytes, { encoding: "utf8" });
          }
        } else if (originalStateBytes !== null) {
          await writeFile(statePath, originalStateBytes, { encoding: "utf8" });
        }
      }
    } catch (rollbackFailure) {
      rollbackError = rollbackFailure;
    }
    const recovery = backupDirectory
      ? ` Backup retained at ${backupDirectory}.`
      : " No existing differing content was replaced.";
    const rollback = rollbackError
      ? ` Automatic rollback also failed: ${rollbackError.message}.`
      : " Partial install changes were rolled back.";
    throw new Error(`Installation did not complete: ${error.message}.${rollback}${recovery}`);
  }

  // Commit succeeded: delete the staged-aside pre-replacement content. A
  // leftover aside copy here is a cleanup failure, not an install failure —
  // the destination already carries the new content and the backup directory
  // retains a copy either way.
  for (const path of [...asidePaths]) {
    try {
      await rm(join(stagedRoot, path), { recursive: true, force: true });
    } catch {
      // retained for manual recovery
    }
  }

  // Sweep empty retired package directories after a successful install, not
  // only on uninstall: a 0.7.x -> 0.8.x rename leaves an empty
  // agents/autonomous on disk that no plan schedules for removal, and users
  // should not have to uninstall just to clean it up. Runs after the
  // try/catch so a rolled-back install is never swept.
  await removeEmptyPackageDirectories(options.target);
  console.log("Installation complete.");
  console.log("Next: use the /work, /review, and /autonomous commands in OpenCode; a running server reloads the installed profiles automatically (/reload forces a full reload), so no app restart is needed. This installer leaves opencode.jsonc unchanged.");
  console.log(`Verify your model configuration after install (and after any reinstall with a different model configuration) by pasting this prompt into an OpenCode session: ${verifyPromptFor(options.target)}`);
  console.log("See docs/setup.md for child-session permissions and docs/autonomous.md for unattended /autonomous runs.");
}

// Qwen Code install: same generated-copy, ownership, backup, and rollback
// contract as the OpenCode install, over the flat qwen-code build output.
// There are no Qwen legacy layouts to migrate; an invalid or foreign state
// is refused, not reconciled.
async function installQwenCode(options) {
  options.target = await selectPhysicalTarget(options.target, []);
  const existingState = await readState(options.target, false, {
    packageLabel: "Qwen Code",
    expectedPackage: qwenPackageName,
    validate: validateQwenState,
  });
  const { entries, coordinatorSkipped } = await buildQwenEntries(options);
  if (coordinatorSkipped) {
    // The shared build skips a codex-routed coordinator value; the install
    // refuses it outright: a silent skip would drop the coordinator profile
    // from the ownership manifest and present it as an omission.
    throw new Error(`Qwen Code install rejected: ${coordinatorSkipped}. Use a Qwen-direct coordinator value (a model from a provider registered in your settings.json) or omit the coordinator key; openai/ values route through the Codex executor and can never be a Qwen Code session model.`);
  }
  for (const entry of entries) entry.destination = join(options.target, entry.path);

  // Same-schema reconciliation: an owned, UNMODIFIED file no longer present
  // in the new inventory is retired (e.g. an optional route dropped from the
  // config, or a coordinator file after a coordinatorless reinstall); a
  // modified one is preserved and reported.
  const migration = existingState !== null
    ? await planMigration(options, existingState, entries)
    : { removes: [], preserved: [], linkConverted: false };
  const removedSet = migration.removes.map(({ path }) => path);

  await assertManagedParentSafe(options.target, join(options.target, backupDirectoryName, "entry"));
  const plans = [];
  for (const entry of entries) {
    if (isCoveredBy(removedSet, entry.path)) {
      plans.push({ action: "create", entry });
      continue;
    }
    const destinationStatus = await pathStatus(entry.destination);
    if (!destinationStatus) plans.push({ action: "create", entry });
    else if (await entryMatches(entry)) plans.push({ action: "keep", entry });
    else plans.push({ action: "replace", entry });
  }

  const collisions = plans.filter((plan) => plan.action === "replace");
  if (collisions.length > 0 && !options.replace) {
    const paths = collisions.map(({ entry }) => `  - ${entry.destination}`).join("\n");
    throw new Error(`Differing content already exists at:\n${paths}\nNo changes were made. Re-run with --replace to back it up and replace it.`);
  }

  // Validate every planned destination's existing ancestors BEFORE any
  // output-side decision, so a foreign linked ancestor refuses the whole run
  // before the first mutation (and before a dry run reports success). Keep
  // entries are included: a kept file under a linked ancestor would be
  // recorded into the ownership manifest as owned. An owned link this run's
  // reconciliation removes is exempt: it is replaced by a real directory, so
  // a plan writing through it is safe (it is removed first).
  const allowedLinkedAncestors = new Set();
  for (const { destination, link } of migration.removes) {
    // An owned LINK this run retires: the link itself and every ancestor up
    // to the target are exempt, because the removal loop replaces the link
    // with a real directory before any plan writes through it. A retired
    // file exempts nothing (it is not an ancestor of anything).
    if (link) {
      for (const exemption of await linkedAncestorExemptions(options.target, destination)) {
        allowedLinkedAncestors.add(exemption);
      }
    }
    await assertManagedParentSafe(options.target, destination);
  }
  for (const { entry } of plans) {
    await assertManagedParentSafe(options.target, entry.destination, allowedLinkedAncestors);
  }

  console.log(`${options.dryRun ? "Dry-run " : ""}Install (copy, generated, Qwen Code) -> ${options.target}`);
  for (const { path } of migration.removes) console.log(`  migrate-remove: ${path}`);
  for (const { path, inNew } of migration.preserved) {
    console.log(`  preserve-modified: ${path} (modified; left in place${inNew ? "; collides with the new file, re-run with --replace" : ""})`);
  }
  for (const plan of plans) console.log(`  ${plan.action}: ${plan.entry.path}`);
  if (options.dryRun) {
    if (collisions.length > 0 || migration.removes.length > 0) {
      console.log(`  backup: ${collisions.length + migration.removes.length} path(s) under ${backupDirectoryName}/`);
    }
    console.log("Dry run complete; no files were changed.");
    return;
  }

  // "Up to date" also requires the stored inventory to equal the new one, so
  // a stale owned entry whose file is already absent cannot skip reconciliation.
  const upToDate = migration.removes.length === 0
    && plans.every(({ action }) => action === "keep")
    && equivalentState(existingState, "copy", entries);
  if (upToDate) {
    await removeEmptyPackageDirectories(options.target, qwenPackageDirectories);
    console.log("Already up to date.");
    console.log(qwenNextSteps(options.target));
    return;
  }

  await mkdir(options.target, { recursive: true });
  await assertPhysicalTargetStable(options.target);

  const touchedPaths = new Set([
    ...migration.removes.map(({ path }) => path),
    ...plans.filter(({ action }) => action !== "keep").map(({ entry }) => entry.path),
  ]);
  const preExisting = new Set();
  for (const path of touchedPaths) {
    if (await pathStatus(join(options.target, path))) preExisting.add(path);
  }
  const statePath = join(options.target, stateName);
  const statePreExisted = (await pathStatus(statePath)) !== null;
  const originalStateBytes = statePreExisted ? await readFile(statePath) : null;

  let backupDirectory = null;
  if (preExisting.size > 0) {
    backupDirectory = await createUniqueBackupDirectory(options.target);
    for (const path of preExisting) await copyForBackup(join(options.target, path), join(backupDirectory, path));
    if (statePreExisted) await copyForBackup(statePath, join(backupDirectory, stateName));
    await writeFile(join(backupDirectory, "backup.json"), `${JSON.stringify({
      package: qwenPackageName,
      createdAt: new Date().toISOString(),
      target: options.target,
      removed: migration.removes.map(({ path }) => path),
      replaced: collisions.map(({ entry }) => entry.path),
    }, null, 2)}\n`, "utf8");
    console.log(`  backup created: ${backupDirectory}`);
  }

  // Only paths actually mutated by this run are rolled back; a planned path
  // whose parent check refused the operation is never added, so rollback can
  // never delete or rewrite a file the run itself refused to touch. Replace
  // removes are staged aside by a same-filesystem rename (never a recursive
  // delete before commit) so a failed run can put the intact pre-replacement
  // content back; the aside copy lives in the backup directory's aside/
  // subdirectory and is deleted only after the state write commits.
  const mutatedPaths = new Set();
  const asidePaths = new Set();
  const stagedRoot = backupDirectory ? join(backupDirectory, "aside") : null;
  let stateWritten = false;
  try {
    for (const { path, destination } of migration.removes) {
      await assertManagedParentSafe(options.target, destination);
      // A directory or link where a retired file was tracked cannot be proven
      // owned (the reconciliation preserves those); only a regular file is
      // retired, by unlink, never recursive delete.
      const retiredStatus = await pathStatus(destination);
      if (!retiredStatus?.isFile() || retiredStatus.isSymbolicLink()) {
        throw new Error(`Refusing to retire ${destination}: it is not the regular file the install state records.`);
      }
      await unlink(destination);
      mutatedPaths.add(path);
    }
    for (const { action, entry } of plans) {
      if (action === "keep") continue;
      await assertManagedParentSafe(options.target, entry.destination);
      await mkdir(dirname(entry.destination), { recursive: true });
      await assertManagedParentSafe(options.target, entry.destination);
      if (action === "replace") {
        await mkdir(dirname(join(stagedRoot, entry.path)), { recursive: true });
        await rename(entry.destination, join(stagedRoot, entry.path));
        asidePaths.add(entry.path);
      }
      // Register the path before the write. A replace has already staged the
      // destination aside, and a create write can leave a partial file before
      // failing; either way the path must be rolled back.
      mutatedPaths.add(entry.path);
      await writeEntryFile(options.target, entry.destination, entry.content);
    }

    if (!equivalentState(existingState, "copy", entries)) {
      await mkdir(options.target, { recursive: true });
      if ((await pathStatus(statePath)) !== null) {
        if (!statePreExisted) {
          // A state file no install of ours planned for appeared after the
          // pre-existing scan (a concurrent installer): refuse instead of
          // overwriting or removing it.
          throw new Error(`Refusing to write ${statePath}: the state file appeared after this install started (concurrent install?). Re-run the install.`);
        }
        if (stagedRoot) {
          // Stage the pre-update state aside with the other replaced content;
          // without a backup directory the in-memory copy (restored by
          // rollback on failure) is the recovery source instead.
          await mkdir(stagedRoot, { recursive: true });
          await rename(statePath, join(stagedRoot, stateName));
          asidePaths.add(stateName);
        }
      }
      await writeState(options.target, {
        schema: qwenStateVersion,
        package: qwenPackageName,
        mode: "copy",
        installedAt: new Date().toISOString(),
        entries: entries.map(storedEntry),
      });
      stateWritten = true;
    }
  } catch (error) {
    let rollbackError = null;
    try {
      for (const path of mutatedPaths) {
        const destination = join(options.target, path);
        await assertManagedParentSafe(options.target, destination);
        if (asidePaths.has(path)) {
          // Pre-existing content was staged aside: put the intact original
          // back, deleting the staged copy only once the rename has landed.
          if (await pathStatus(destination)) await removeDestination(destination);
          const staged = join(stagedRoot, path);
          await assertManagedParentSafe(options.target, destination);
          await rename(staged, destination);
          asidePaths.delete(path);
          continue;
        }
        if (!preExisting.has(path)) {
          // Created or removed by this run: undo by deleting it again.
          if (await pathStatus(destination)) await removeDestination(destination);
          continue;
        }
        // Pre-existing and the run deleted it (retired file) without staging:
        // restore the backed-up copy when the destination is gone.
        if (!await pathStatus(destination)) {
          if (backupDirectory) {
            const backup = join(backupDirectory, path);
            if (await pathStatus(backup)) {
              await assertManagedParentSafe(options.target, destination);
              await copyForBackup(backup, destination);
            }
          }
        }
      }
      // A state this run never wrote is never touched: if one appeared after
      // the start it belongs to a concurrent installer.
      if (stateWritten) {
        if (await pathStatus(statePath)) {
          const currentStateBytes = await readFile(statePath);
          if (originalStateBytes === null) {
            await removeDestination(statePath);
          } else if (currentStateBytes.compare(originalStateBytes) !== 0) {
            await writeFile(statePath, originalStateBytes, { encoding: "utf8" });
          }
        } else if (originalStateBytes !== null) {
          await writeFile(statePath, originalStateBytes, { encoding: "utf8" });
        }
      }
    } catch (rollbackFailure) {
      rollbackError = rollbackFailure;
    }
    const recovery = backupDirectory
      ? ` Backup retained at ${backupDirectory}.`
      : " No existing differing content was replaced.";
    const rollback = rollbackError
      ? ` Automatic rollback also failed: ${rollbackError.message}.`
      : " Partial install changes were rolled back.";
    throw new Error(`Installation did not complete: ${error.message}.${rollback}${recovery}`);
  }

  // Commit succeeded: delete the staged-aside pre-replacement content. A
  // leftover aside copy here is a cleanup failure, not an install failure —
  // the destination already carries the new content and the backup directory
  // retains a copy either way.
  for (const path of [...asidePaths]) {
    try {
      await rm(join(stagedRoot, path), { recursive: true, force: true });
    } catch {
      // retained for manual recovery
    }
  }

  await removeEmptyPackageDirectories(options.target, qwenPackageDirectories);
  console.log("Installation complete.");
  console.log(qwenNextSteps(options.target));
}

function qwenNextSteps(target) {
  return `Next: start a fresh Qwen Code session (a running session does not hot-reload agent files) and use the /work, /review, /autonomous, and /configure skill commands. This installer leaves settings.json unchanged.
Verify your model configuration after install (and after any reinstall with a different model configuration) by pasting this prompt into a Qwen Code session: ${qwenVerifyPromptFor(target)}`;
}

// One-time post-install verification prompt for the Qwen Code install: read
// the flat generated agent files and report, per role, the requested model
// (a direct profile's model line or a codex profile's pinned executor
// model), naming the host's silent-fallback caveat. The dynamic path is
// single-quoted so a target with spaces stays copy-pasteable.
const qwenVerifyPromptFor = (target) => `Verify my AgenticAle model configuration for the qwen-code runtime: for each of the worker roles (explore, implement, implement-hard, review, review-deep, consult) and any installed optional or coordinator profiles (consult-hard, coordinator), read the flat generated agent file for that role in '${join(target, "agents")}' and report its requested model — a direct profile's model line (the bare model id), or, for a codex-routed profile, the model and reasoning effort pinned in its executor args; a profile with no model line and no executor inherits the session model. Remember that an unresolvable direct model id silently falls back to the session model on this host, so report the requested value as requested, not as verified.`;

async function hasLinkedAncestor(target, candidate) {
  const difference = relative(target, dirname(candidate));
  let current = target;
  for (const component of (difference ? difference.split(/[\\/]/) : [])) {
    current = join(current, component);
    const status = await pathStatus(current);
    if (!status) return false; // absent: rmdir will no-op with ENOENT
    if (status.isSymbolicLink()) return true;
  }
  return false;
}

const openCodePackageDirectories = [
  // Generated (schema 5) layout, leaf-first.
  "agents/agenticale",
  "skills/work/references/runtimes",
  "skills/work/references/tasks",
  "skills/work/references",
  "skills/work/agents",
  "skills/work/scripts",
  "skills/work",
  "skills/review/agents",
  "skills/review",
  "skills/autonomous/agents",
  "skills/autonomous/scripts",
  "skills/autonomous",
  "skills/pull-request-description",
  "skills/source-code-lookup",
  "skills/configure/references/discovery",
  "skills/configure/references",
  "skills/configure/agents",
  "skills/configure",
  // Retired (schema 1-4 and pre-rename generated) layout, leaf-first.
  "skills/work-mode/references",
  "skills/work-mode",
  "skills/autonomous-mode",
  "commands",
  "agents/autonomous",
];

// The Qwen Code layout is flat: the agents/ directory holds the
// agenticale-<role>.md files directly (and may hold USER agents too, so it
// is swept only when empty), plus the skill directories, leaf-first.
const qwenPackageDirectories = [
  "skills/work/references/runtimes",
  "skills/work/references/tasks",
  "skills/work/references",
  "skills/work/agents",
  "skills/work/scripts",
  "skills/work",
  "skills/review/agents",
  "skills/review",
  "skills/autonomous/agents",
  "skills/autonomous/scripts",
  "skills/autonomous",
  "skills/pull-request-description",
  "skills/source-code-lookup",
  "skills/configure/references/discovery",
  "skills/configure/references",
  "skills/configure/agents",
  "skills/configure",
  "skills",
  "agents",
];

async function removeEmptyPackageDirectories(target, directories = openCodePackageDirectories) {
  // Runs both on uninstall and after a successful install. Only empty
  // directories under the physical target are removed. A candidate that is
  // itself a symlink, or that sits beneath a symlinked/junctioned ancestor,
  // is skipped, not deleted: an owned link is already handled by the removal
  // plan, so any remaining link is user-owned and must survive (the R6
  // invariant), and rmdir would otherwise follow the link into user state
  // outside the target. On Windows rmdir on a junction REMOVES the junction,
  // so the lstat check is required, not just an optimization.
  for (const path of directories) {
    const candidate = join(target, path);
    // Ancestor guard BEFORE the probe: it must run first so no path
    // resolution traverses a user-owned link at all — otherwise probing the
    // deeper candidate through a looping symlink throws ELOOP (and would
    // reach external descendants through a non-looping link). The walk
    // itself only lstat's each ancestor COMPONENT and never follows the
    // final link, so a loop at an ancestor position cannot ELOOP it.
    if (await hasLinkedAncestor(target, candidate)) continue;
    try {
      const status = await lstat(candidate);
      if (status.isSymbolicLink()) continue;
    } catch (error) {
      // ENOENT means the candidate is absent. ENOTDIR means an ancestor is a
      // file or a symlink-to-file, so the deeper name path cannot exist as an
      // entry here either — pathStatus documents the same treatment, so skip
      // the candidate instead of failing the (already successful) install.
      // ELOOP is belt-and-suspenders for the TOCTOU window between the
      // ancestor check above and this lstat — a looping link could appear in
      // between; the link is left alone, mirroring the ENOTDIR handling in
      // the rmdir catch below.
      if (!["ENOENT", "ENOTDIR", "ELOOP"].includes(error.code)) throw error;
      continue;
    }
    try {
      await rmdir(candidate);
    } catch (error) {
      // ENOTDIR: belt-and-suspenders against the TOCTOU window between the
      // lstat above and this rmdir — if a directory was replaced by a
      // symlink in between, rmdir on the link throws ENOTDIR (Linux) and
      // the link is left alone.
      if (!["ENOENT", "ENOTEMPTY", "EEXIST", "ENOTDIR"].includes(error.code)) throw error;
    }
  }
}

async function uninstallBundle(options) {
  options.target = await selectPhysicalTarget(options.target);
  const state = await readState(options.target, true);
  const plans = [];
  for (const stored of state.entries) {
    const entry = { ...stored, destination: join(options.target, stored.path) };
    await assertManagedParentSafe(options.target, entry.destination);
    const destinationStatus = await pathStatus(entry.destination);
    if (!destinationStatus) plans.push({ action: "missing", entry });
    else if (await entryMatches(entry)) plans.push({ action: "remove", entry });
    else plans.push({ action: "preserve-modified", entry });
  }

  console.log(`${options.dryRun ? "Dry-run uninstall" : "Uninstall"} -> ${options.target}`);
  for (const plan of plans) console.log(`  ${plan.action}: ${plan.entry.path}`);
  if (options.dryRun) {
    console.log("Dry run complete; no files were changed.");
    return;
  }

  await assertPhysicalTargetStable(options.target);
  for (const { entry } of plans) await assertManagedParentSafe(options.target, entry.destination);

  for (const { action, entry } of plans) {
    if (action === "remove") await removeDestination(entry.destination);
  }
  await unlink(join(options.target, stateName));
  await removeEmptyPackageDirectories(options.target);

  const preserved = plans.filter(({ action }) => action === "preserve-modified").length;
  console.log(`Uninstall complete.${preserved ? ` Preserved ${preserved} modified destination(s).` : ""}`);
}

// Qwen Code uninstall: removes only owned, unmodified files and the Qwen
// state; modified owned files and everything the state does not own (user
// agents, skills, settings) survive.
async function uninstallQwenCode(options) {
  options.target = await selectPhysicalTarget(options.target, []);
  const state = await readState(options.target, true, {
    packageLabel: "Qwen Code",
    expectedPackage: qwenPackageName,
    validate: validateQwenState,
  });
  const plans = [];
  for (const stored of state.entries) {
    const entry = { ...stored, destination: join(options.target, stored.path) };
    await assertManagedParentSafe(options.target, entry.destination);
    const destinationStatus = await pathStatus(entry.destination);
    if (!destinationStatus) plans.push({ action: "missing", entry });
    else if (await entryMatches(entry)) plans.push({ action: "remove", entry });
    else plans.push({ action: "preserve-modified", entry });
  }

  console.log(`${options.dryRun ? "Dry-run uninstall" : "Uninstall"} (Qwen Code) -> ${options.target}`);
  for (const plan of plans) console.log(`  ${plan.action}: ${plan.entry.path}`);
  if (options.dryRun) {
    console.log("Dry run complete; no files were changed.");
    return;
  }

  await assertPhysicalTargetStable(options.target);
  for (const { entry } of plans) await assertManagedParentSafe(options.target, entry.destination);

  for (const { action, entry } of plans) {
    if (action === "remove") await removeDestination(entry.destination);
  }
  await unlink(join(options.target, stateName));
  await removeEmptyPackageDirectories(options.target, qwenPackageDirectories);

  const preserved = plans.filter(({ action }) => action === "preserve-modified").length;
  console.log(`Uninstall complete.${preserved ? ` Preserved ${preserved} modified destination(s).` : ""}`);
}

// Minimal personal preferences scaffold for an OpenCode installation: it
// states the contract (role lines do NOT apply here — models are fixed in
// the generated agent profiles at install time — and the ## Work section
// DOES apply) with no active entries, so the models configured at install
// time apply by default; the user uncomments or adds a ## Work line to
// customize. It carries no illustrative model identifiers.
const preferencesScaffold = `# AgenticAle preferences (personal)

Personal preferences, created by the AgenticAle installer. Role lines in
this file do NOT apply to an OpenCode installation: models are fixed in
the generated agent profiles at install time; to change them, rerun the
installer with a different \`--models PATH|PRESET\` (or \`--no-model\`)
config. The top-level \`## Work\` section DOES apply (worker-round
allowance).

## Work
<!-- - worker rounds: 12 -->
`;

// The one-time post-install verification, printed by the install and setup
// output: a prompt to paste into an OpenCode session. It tells the pasting
// session to read the generated agent profiles and report each role's
// installed model (provider/model#variant), and to state that preference-file
// role lines do not apply to this installation while the preference file's
// ## Work section does. The dynamic path is single-quoted so a target with
// spaces stays copy-pasteable.
const verifyPromptFor = (target) => {
  const profiles = join(target, "agents", "agenticale");
  return `Verify my AgenticAle model configuration for the opencode runtime: for each of the worker roles (explore, implement, implement-hard, review, review-deep, consult) and any installed optional profiles (consult-hard, coordinator), read the generated agent profile in '${profiles}' and report its model line in provider/model#variant form (a profile with no model line inherits the session model); note that role lines in a preference file (.agenticale/preferences.md, project or personal) do not apply to this OpenCode installation because its models are fixed in the generated profiles, while a top-level ## Work section in the preference file does apply (worker-round allowance).`;
};

// Consent-gated personal preferences setup. Creates the personal preference
// file (default ~/.agenticale/preferences.md, overridable for tests and
// non-default layouts with --personal-path) if and only if it is absent.
// Anything already present at the path — file, directory, or link — is left
// untouched: preference files are never overwritten, migrated, or removed,
// and the project-scope file is never created. It never prompts and needs no
// TTY: explicit consent is the caller's job.
async function setupPersonalRouting(options) {
  const personalPath = options.personalPath ?? join(homedir(), ".agenticale", "preferences.md");
  // options.target is the effective target: the caller's --target PATH, or
  // the same default resolution install and uninstall use
  // (XDG_CONFIG_HOME/opencode when set, otherwise ~/.config/opencode), so the
  // verification prompt cannot drift from where an install with that
  // --target placed the generated agent profiles.
  const promptFor = (effectivePath) => `Help me customize my AgenticAle personal preferences file at ${effectivePath}. Remember that role lines in this file do not apply to this OpenCode installation (models are fixed in the generated agent profiles; rerunning the installer with a different --models PATH|PRESET or --no-model config changes them). Read the file, tell me what the top-level ## Work section currently sets, and walk me through the ## Work changes I want to make.`;
  const printGuidance = (effectivePath) => {
    console.log(`Role lines in this file do NOT apply to this OpenCode installation: models are fixed in the generated agent profiles at install time; to change them, rerun the installer with a different \`--models PATH|PRESET\` (or \`--no-model\`) config. The top-level \`## Work\` section DOES apply (worker-round allowance); a project file <repo>/.agenticale/preferences.md takes precedence over this personal file.`);
    console.log("");
    console.log("Paste this prompt into an OpenCode session to continue customizing:");
    console.log("");
    console.log(promptFor(effectivePath));
    console.log("");
    console.log(`Verify your model configuration by pasting this prompt into an OpenCode session: ${verifyPromptFor(options.target)}`);
  };

  const present = (await pathStatus(personalPath)) !== null;
  console.log(`${options.dryRun ? "Dry-run " : ""}Preferences setup -> ${personalPath}`);
  if (present) {
    console.log(`  ${options.dryRun ? "would leave" : "left"} untouched: ${personalPath} already exists; preference files are never overwritten, migrated, or removed`);
  } else {
    console.log(`  ${options.dryRun ? "would create" : "create"}: minimal scaffold (no active entries; the models configured at install time apply)`);
  }
  if (options.dryRun) {
    printGuidance(personalPath);
    console.log("Dry run complete; no files were changed.");
    return;
  }
  if (!present) {
    await mkdir(dirname(personalPath), { recursive: true });
    try {
      // wx (create exclusively) is the second line of defense behind the
      // lstat probe: if the file appears in between, refuse instead of
      // overwriting, and report it as left untouched.
      await writeFile(personalPath, preferencesScaffold, { encoding: "utf8", flag: "wx" });
    } catch (error) {
      if (error.code === "EEXIST") {
        console.log(`  left untouched: ${personalPath} already exists; preference files are never overwritten, migrated, or removed`);
        printGuidance(personalPath);
        return;
      }
      throw error;
    }
  }
  printGuidance(personalPath);
}

async function main() {
  let options;
  try {
    options = parseArguments(process.argv.slice(2));
    if (options.help) {
      console.log(usage());
      return;
    }
    if (options.command === "install") await installBundle(options);
    else if (options.command === "setup") await setupPersonalRouting(options);
    else if (options.command === "qwen-install") await installQwenCode(options);
    else if (options.command === "qwen-uninstall") await uninstallQwenCode(options);
    else await uninstallBundle(options);
  } catch (error) {
    console.error(`Error: ${error.message}`);
    console.error("Run with --help for usage.");
    process.exitCode = 1;
  }
}

await main();
