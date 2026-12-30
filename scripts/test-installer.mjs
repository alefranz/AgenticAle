// Tests the two skills-first installers (install.mjs and install-standalone.mjs)
// against a throwaway target directory. They install the GENERATED build output,
// so these tests exercise the real install/update/migrate/collide/uninstall
// behaviours end to end and assert on both the on-disk tree and the state file.
import { spawnSync } from "node:child_process";
import { mkdtemp, rm, readFile, writeFile, mkdir, symlink, access, readdir, cp, link, lstat, readlink, stat, realpath } from "node:fs/promises";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { delimiter, join, resolve, dirname } from "node:path";
import { pathToFileURL } from "node:url";

const repo = resolve(import.meta.dirname, "..");
const scriptsDir = join(repo, "scripts");
const STATE = ".agenticale-install.json";
const STANDALONE_STATE = ".agenticale-standalone-install.json";
const STATE_VERSION = 7;
const PACKAGE = "opencode-agenticale";
const AUTONOMOUS_PROFILE = "agents/agenticale/autonomous.md";
const AUTONOMOUS_HELPER = "agenticale-autonomous/autonomous-state.mjs";

// The six base worker profiles the current (schema 7) build always emits.
const PROFILES = ["consult", "explore", "implement", "implement-hard", "review", "review-deep"];
// consult-hard and the coordinator render only when configured.
const OPTIONAL_PROFILES = ["consult-hard", "coordinator", "autonomous"];

const scratch = await mkdtemp(join(tmpdir(), "installer-test-"));
let assertions = 0;
function check(cond, label) {
  if (!cond) throw new Error(`Assertion failed: ${label}`);
  assertions += 1;
}
const digest = (b) => createHash("sha256").update(b).digest("hex");
const run = (script, args, { cwd = scratch, env } = {}) => {
  const r = spawnSync(process.execPath, [join(scriptsDir, script), ...args], {
    encoding: "utf8",
    cwd,
    env: env ? { ...process.env, ...env } : process.env,
  });
  return { exit: r.status, out: (r.stdout || "").trim(), err: (r.stderr || "").trim() };
};
async function listFiles(dir) {
  const out = [];
  const stack = [dir];
  while (stack.length) {
    const d = stack.pop();
    let entries;
    try {
      entries = await readdir(d, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const e of entries) {
      const p = join(d, e.name);
      if (e.isDirectory()) stack.push(p);
      else out.push(p);
    }
  }
  return out.sort();
}
async function relFiles(dir) {
  const files = await listFiles(dir);
  return files.map((f) => f.slice(dir.length + 1).split(/[\\/]/).join("/")).sort();
}
async function exists(p) {
  return access(p).then(() => true, () => false);
}

async function readState(target) {
  return JSON.parse(await readFile(join(target, STATE), "utf8"));
}
async function readStandaloneState(target) {
  return JSON.parse(await readFile(join(target, STANDALONE_STATE), "utf8"));
}

try {
  // ---------------------------------------------------------------------
  // A. install.mjs — generated copy install, arg validation, and state.
  // ---------------------------------------------------------------------
  {
    // Flagless install: with no --models and no --no-model, the packaged
    // default model config (adapters/opencode/models.json) applies — all seven
    // worker roles plus the coordinator render their baked model lines.
    const t = join(scratch, "a-default");
    const r = run("install.mjs", ["install", "--target", t]);
    check(r.exit === 0, "install flagless: exits 0");
    check(r.out.includes("Installation complete."), "install flagless: Installation complete");
    const state = await readState(t);
    check(state.schema === STATE_VERSION, "install flagless: state schema 7");
    check(state.mode === "copy", "install flagless: state mode copy");
    check(state.package === PACKAGE, "install flagless: state package");
    check(state.entries.length === 44, "install flagless: 44 entries (9 profiles + 3 commands + 31 skill files + state helper)");
    const profiles = state.entries.filter((e) => e.path.startsWith("agents/agenticale/")).map((e) => e.path.split("/").pop().replace(/\.md$/, ""));
    check(JSON.stringify(profiles.sort()) === JSON.stringify([...PROFILES, ...OPTIONAL_PROFILES].sort()), "install flagless: seven worker profiles plus two primary agents");
    const packaged = JSON.parse(await readFile(join(repo, "adapters", "opencode", "models.json"), "utf8"));
    const chat = await readFile(join(t, "agents/agenticale/autonomous.md"), "utf8");
    check(chat.includes("mode: primary") && chat.includes("model: " + packaged.autonomous), "Autonomous uses its independently configured model");
    check(chat.includes("agenticale/coordinator") && chat.includes("~/.agenticale/state/autonomous/<worktree-id>/state.json"),
      "native delegation with private worktree state");
    const helperEntry = state.entries.find((entry) => entry.path === AUTONOMOUS_HELPER);
    check(helperEntry?.kind === "file" && helperEntry.digest === digest(await readFile(join(t, AUTONOMOUS_HELPER))),
      "the install manifest owns the helper with its exact digest");
    check(r.out.includes("experimental.subagent_depth"), "installer explains nested dispatch");
    check(r.out.includes("below 2") && r.out.includes("2` or higher") && r.out.includes("leaves your config unchanged"), "installer warning is actionable and promises no config edits");
    check(r.out.trimEnd().endsWith("Set `experimental.subagent_depth` to `2` or higher in your OpenCode config. This installer leaves your config unchanged."), "Autonomous depth warning is the final install output");
    const repeated = run("install.mjs", ["install", "--target", t]);
    check(repeated.exit === 0 && repeated.out.includes("Already up to date."), "Autonomous up-to-date install succeeds");
    check(repeated.out.trimEnd().endsWith("Set `experimental.subagent_depth` to `2` or higher in your OpenCode config. This installer leaves your config unchanged."), "Autonomous depth warning is final on up-to-date install");
    const dry = run("install.mjs", ["install", "--target", join(scratch, "a-default-dry"), "--dry-run"]);
    check(dry.exit === 0 && dry.out.trimEnd().endsWith("Set `experimental.subagent_depth` to `2` or higher in your OpenCode config. This installer leaves your config unchanged."), "Autonomous depth warning is final on dry-run install");
    for (const [role, value] of Object.entries(packaged)) {
      const text = await readFile(join(t, "agents", "agenticale", `${role}.md`), "utf8");
      // Compare the complete frontmatter line, not a substring: a wrong
      // suffix or a duplicated field must not pass.
      const escapedValue = value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      check(new RegExp(`^model: ${escapedValue}$`, "m").test(text), `install flagless: ${role} renders the packaged model line ${value}`);
      check(!/^reasoningEffort:/m.test(text), `install flagless: ${role} has no separate reasoningEffort line`);
    }
    check((await readFile(join(t, "agents", "agenticale", "coordinator.md"), "utf8")).includes("mode: all"), "install flagless: the coordinator is a primary agent");
    const files = (await relFiles(t)).filter((f) => f !== STATE);
    check(files.length === 44, "install flagless: 44 files on disk");
  }
  {
    // Exercise the path and JSON seed advertised by the installed dispatcher,
    // not the source helper or a temporary build path.
    const base = await realpath(scratch);
    const home = join(base, "autonomous smoke home");
    const checkout = join(base, "autonomous smoke checkout");
    await mkdir(home, { mode: 0o700 });
    await mkdir(checkout);
    const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^GIT_/i.test(key)));
    Object.assign(env, { HOME: home, USERPROFILE: home, XDG_CONFIG_HOME: "" });
    const git = (...args) => {
      const r = spawnSync("git", ["-c", "user.name=Fixture", "-c", "user.email=fixture@example.test", ...args], {
        cwd: checkout, env: { ...env, GIT_CONFIG_NOSYSTEM: "1" }, encoding: "utf8", timeout: 30000,
      });
      check(r.status === 0, `disposable Git fixture: ${args[0]} (${r.stderr || r.error?.message || "ok"})`);
      return r.stdout.trim();
    };
    git("init", "-q", "-b", "main");
    git("commit", "--no-gpg-sign", "--allow-empty", "-qm", "initial");
    const refs = git("show-ref");
    const gitFiles = await relFiles(join(checkout, ".git"));

    // Pass the sanitized env without merging it back into the test harness's.
    const installIn = (installEnv, ...args) => spawnSync(process.execPath, [join(scriptsDir, "install.mjs"), ...args],
      { cwd: checkout, env: installEnv, encoding: "utf8", timeout: 60000 });
    const install = (...args) => installIn(env, ...args);
    const defaultTarget = join(home, ".config", "opencode");
    const xdgConfig = join(base, "separate XDG config");
    const customTarget = join(base, "custom target $& with spaces");
    check(install("install").status === 0, "default home target: installs the Autonomous binding");
    check(installIn({ ...env, XDG_CONFIG_HOME: xdgConfig }, "install").status === 0,
      "default XDG target: installs the Autonomous binding");
    check(install("install", "--target", customTarget, "--models", "example").status === 0,
      "spaced custom target: installs the Autonomous binding");

    const installed = async (target) => {
      const chat = await readFile(join(target, AUTONOMOUS_PROFILE), "utf8");
      const script = JSON.parse(chat.match(/```json\n([^\n]+)\n```/)?.[1] ?? "null");
      check(script === join(await realpath(target), AUTONOMOUS_HELPER), "profile embeds the exact installed script as one literal path");
      return { chat, script };
    };
    const defaultBinding = await installed(defaultTarget);
    const xdgBinding = await installed(join(xdgConfig, "opencode"));
    const customBinding = await installed(customTarget);
    const invoke = (binding, args, data, runEnv = env) => spawnSync(process.execPath, [binding.script, ...args], {
      cwd: checkout, env: runEnv, encoding: "utf8", input: data === undefined ? undefined : JSON.stringify(data), timeout: 60000,
    });
    const call = (binding, args, data, runEnv) => {
      const r = invoke(binding, args, data, runEnv);
      check(r.status === 0, `installed CLI ${args.join(" ")} (${r.stderr || r.error?.message || "ok"})`);
      return JSON.parse(r.stdout);
    };
    const absent = call(defaultBinding, ["status"]);
    check(absent.state === null && !(await exists(join(home, ".agenticale"))), "absent status creates no state or lock");
    check(absent.location === join(home, ".agenticale", "state", "autonomous", absent.checkout.worktreeId, "state.json"),
      "the resolved state location is in the fixture home, not either install target or Git");
    {
      // R4-02: an invalid executable must not shadow Git via an absolute or
      // relative PATH entry, or via libuv's implicit cwd search on Windows.
      const windows = process.platform === "win32";
      const decoy = join(checkout, windows ? "git.exe" : "git");
      const pathKey = windows ? "Path" : "PATH";
      const safePath = env[windows ? Object.keys(env).find((key) => /^path$/i.test(key)) : pathKey];
      const probeEnv = Object.fromEntries(Object.entries(env)
        .filter(([key]) => windows ? !/^(path|NoDefaultCurrentDirectoryInExePath)$/i.test(key) : key !== pathKey));
      await writeFile(decoy, "not an executable", { mode: 0o700 });
      try {
        for (const value of [safePath, [".", checkout, safePath].join(delimiter)]) {
          const result = call(defaultBinding, ["status"], undefined, { ...probeEnv, [pathKey]: value });
          check(result.location === absent.location && result.state === null,
            "installed CLI ignores checkout-local Git executables");
        }
        const missing = invoke(defaultBinding, ["status"], undefined,
          { ...probeEnv, [pathKey]: [".", checkout].join(delimiter) });
        const error = missing.status === 1 && JSON.parse(missing.stderr);
        check(error.code === "checkout" && error.location === null &&
          error.message.includes("No trusted Git executable") && missing.stdout === "",
          "installed CLI fails before state access without a trusted Git on PATH");
        check(!(await exists(join(home, ".agenticale"))), "untrusted Git candidates do not create private state");
      } finally {
        await rm(decoy);
      }
    }
    const data = JSON.parse(customBinding.chat.match(/```json\n(\{[\s\S]*?\n\})\n```/)[1]);
    Object.assign(data, { branch: absent.checkout.branch, currentHead: absent.checkout.head });
    const started = call(customBinding, ["start", "absent"], data);
    const loaded = call(defaultBinding, ["status"]);
    check(loaded.location === started.location && loaded.state.data.goal === data.goal,
      "both installed copies resolve the same worktree's active goal");
    check(call(xdgBinding, ["status"]).location === started.location,
      "the XDG-installed helper uses the same private state location");
    const earlyClose = invoke(customBinding, ["close", String(started.state.revision)]);
    check(earlyClose.status === 1 && JSON.parse(earlyClose.stderr).code === "unfinished",
      "the advertised planning seed starts correctly but cannot close without assessment");
    const criterion = "Verify the fixture";
    data.criteria.push(criterion);
    data.outcomes = ["Passed"];
    data.assessment = {
      head: data.currentHead, baseTip: null, outcomes: ["Passed"], evidence: [
        { criterion, revision: data.currentHead, content: null, environment: null, procedure: "Fixture check", result: "Pass", provenance: null },
      ],
    };
    const endpoint = "ssh://git@example.test:2222/owner/repo.git";
    data.delivery.mode = "local";
    data.delivery.push = { endpoint, remote: "origin", target: { repository: "example.test:2222/owner/repo", ref: data.branch } };
    const updated = call(customBinding, ["update", String(started.state.revision)], data);
    check(call(defaultBinding, ["status"]).state.data.delivery.push.endpoint === endpoint,
      "the installed CLI preserves a credential-free SSH login and explicit port");
    const closed = call(defaultBinding, ["close", String(updated.state.revision)]);
    check(closed.state.status === "closed", "a current passing assessment closes the installed CLI goal");
    const before = await readFile(closed.location);
    const removal = install("uninstall", "--target", customTarget);
    check(removal.status === 0 && !(await exists(customBinding.script)), "uninstall removes the owned, unchanged helper");
    check((await readFile(closed.location)).equals(before), "uninstall does not touch private worktree state");
    const restarted = call(defaultBinding, ["start", String(closed.state.revision)], { ...data, goal: "A new goal", outcomes: [], assessment: null });
    check(restarted.state.status === "active" && restarted.state.data.goal === "A new goal",
      "a closed slot can start a different goal");
    check(git("show-ref") === refs && git("--no-optional-locks", "status", "--porcelain") === ""
      && JSON.stringify(await relFiles(join(checkout, ".git"))) === JSON.stringify(gitFiles), "installed state-only commands leave Git refs, files and worktree unchanged");

    // Execute delivery through the installed, inventoried path. This also
    // runs on Windows: use spaced paths, UTF-8 JSON stdin, and CRLF bytes.
    const bare = join(base, "autonomous smoke bare.git");
    const fileEndpoint = pathToFileURL(bare).href;
    const branch = restarted.checkout.branch;
    const head = restarted.checkout.head;
    git("init", "-q", "--bare", bare);
    git("push", fileEndpoint, `${head}:${branch}`);
    git("remote", "add", "origin", fileEndpoint);
    for (const [key, value] of Object.entries({
      "user.name": "Fixture", "user.email": "fixture@example.test",
      "core.autocrlf": "true", "commit.gpgSign": "false",
    })) git("config", key, value);
    const destination = { endpoint: fileEndpoint, remote: "origin", target: { repository: "fixture.test/installed", ref: branch } };
    const preflight = call(defaultBinding, ["update", String(restarted.state.revision)], { ...restarted.state.data, delivery: {
      ...restarted.state.data.delivery, mode: "trunk", push: destination,
      livePush: { tip: head, evidence: "Fixture exact live tip" },
    } });
    const file = "reviewed $file.txt";
    await writeFile(join(checkout, file), "one\r\ntwo\r\n");
    const { paths } = call(defaultBinding, ["review"]);
    check(paths.length === 1 && paths[0].path === file && paths[0].content !== paths[0].stagedContent &&
      git("diff", "--cached", "--name-only") === "", "installed review fingerprints exact unstaged bytes and Git-normalized content");
    const task = { id: "installed-task",
      scope: "Fixture file", criteria: [], evidence: [], acceptance: "accepted",
      changedPaths: [file], review: "Fixture read-only review", nextAction: "Deliver",
    };
    const prepared = call(defaultBinding, ["update", String(preflight.state.revision)], { ...preflight.state.data,
      milestones: [{ id: "installed-milestone", scope: "Fixture", exclusions: [], dependencies: [], decisions: [],
        criteria: [], evidence: [], nextAction: "Deliver", outcomes: [], assessment: null, tasks: [task] }],
      pendingOperation: { kind: "commit", task: task.id, branch, head, index: "clean", paths, attempted: false },
    });
    const committed = call(defaultBinding, ["commit", String(prepared.state.revision)], "Deliver fixture from installed helper");
    const accepted = committed.deliveryEvidence.oid;
    const live = () => git(`--git-dir=${bare}`, "rev-parse", branch);
    check(accepted === git("rev-parse", "HEAD") && live() === head &&
      committed.state.data.pendingOperation === null, "installed commit persists its verified outcome without publishing");
    const pending = call(defaultBinding, ["update", String(committed.state.revision)], { ...committed.state.data,
      pendingOperation: { kind: "push", commit: accepted, destination, priorTip: head, base: null, outgoing: [accepted], attempted: false },
    });
    const pushed = call(defaultBinding, ["push", String(pending.state.revision)]);
    check(pushed.deliveryEvidence.observed === "confirmed" && pushed.state.data.delivery.livePush.tip === accepted &&
      live() === accepted && pushed.state.data.pendingOperation === null, "installed push confirms the exact live ref and persists its outcome");
  }
  {
    // The retired --routing option is now an unknown argument.
    const t = join(scratch, "a-routing-arg");
    const r = run("install.mjs", ["install", "--target", t, "--routing", join(scratch, "r.json")]);
    check(r.exit === 1 && r.err.includes("Unknown argument '--routing'."), "install: --routing is an unknown argument");
  }
  {
    const t = join(scratch, "a-fresh");
    const r = run("install.mjs", ["install", "--target", t, "--no-model"]);
    check(r.exit === 0, "install fresh --no-model exits 0");
    check(r.out.includes("Installation complete."), "install fresh: Installation complete");
    check(r.out.includes("Verify your model configuration after install (and after any reinstall with a different model configuration) by pasting this prompt into an OpenCode session: Verify my AgenticAle model configuration for the opencode runtime"), "install fresh: the completion line carries the ready-to-paste verification prompt (same line, not a second print)");
    check(r.out.includes(`'${t}/agents/agenticale'`), "install fresh: the verification prompt names the single-quoted agent profiles directory");
    const state = await readState(t);
    check(state.schema === STATE_VERSION, "install fresh: state schema 7");
    check(state.mode === "copy", "install fresh: state mode copy");
    check(state.package === PACKAGE, "install fresh: state package");
    check(state.entries.length === 40, "install fresh: 40 entries (6 profiles + 3 commands + 31 skill files)");
    const profiles = state.entries.filter((e) => e.path.startsWith("agents/agenticale/"));
    check(profiles.length === 6, "install fresh: 6 generated profiles");
    check(state.entries.some((e) => e.path === "agents/agenticale/implement-hard.md"), "install fresh: implements implement-hard.md profile");
    check(state.entries.some((e) => e.path === "agents/agenticale/review-deep.md"), "install fresh: implements the renamed review-deep.md profile");
    check(!state.entries.some((e) => e.path === "agents/agenticale/deep-review.md"), "install fresh: no retired deep-review.md profile");
    check(!state.entries.some((e) => OPTIONAL_PROFILES.some((name) => e.path === `agents/agenticale/${name}.md`)), "install fresh: no optional profiles under --no-model");
    check(!state.entries.some((e) => e.path === AUTONOMOUS_HELPER), "install fresh: no state helper under --no-model");
    check(state.entries.some((e) => e.path === "commands/work.md") && state.entries.some((e) => e.path === "commands/review.md") && state.entries.some((e) => e.path === "commands/configure.md"), "install fresh: three command entries in state");
    const files = (await relFiles(t)).filter((f) => f !== STATE);
    check(files.length === 40, "install fresh: 40 files on disk");
    const workCommand = await readFile(join(t, "commands", "work.md"), "utf8");
    check(workCommand.includes("`work`") && workCommand.includes("$ARGUMENTS"), "install fresh: work command loads the skill by exact ID");
    const reviewCommand = await readFile(join(t, "commands", "review.md"), "utf8");
    check(reviewCommand.includes("`review`") && reviewCommand.includes("$ARGUMENTS"), "install fresh: review command loads the skill by exact ID");
    const configureCommand = await readFile(join(t, "commands", "configure.md"), "utf8");
    check(configureCommand.includes("`configure`") && configureCommand.includes("$ARGUMENTS"), "install fresh: configure command loads the skill by exact ID");
    const srcLookup = await readFile(join(t, "skills", "source-code-lookup", "SKILL.md"), "utf8");
    check(srcLookup.includes('Source root: "~/dev"'), "install fresh: source root default marker");
    const configureSkill = await readFile(join(t, "skills", "configure", "SKILL.md"), "utf8");
    check(configureSkill.includes("[preferences.example.md](references/preferences.example.md)"), "install fresh: configure skill links the packaged starter install-relative");
    check((await readFile(join(t, "skills", "configure", "references", "preferences.example.md"), "utf8")) === (await readFile(join(repo, "examples", "preferences.example.md"), "utf8")), "install fresh: packaged starter is verbatim the authored root starter");
    check(!(await exists(join(t, "skills", "work", "references", "routing.json"))), "install fresh: materializes no work/references/routing.json");
    check(!(await exists(join(t, "skills", "work", "references", "preferences.example.md"))), "install fresh: materializes no work/references/preferences.example.md");
    check(!(await exists(join(t, "skills", "work", "scripts", "routing.mjs"))), "install fresh: materializes no work/scripts/routing.mjs");
    check(await exists(join(t, "skills", "work", "scripts", "session-stats.mjs")), "install fresh: materializes work/scripts/session-stats.mjs");
  }
  {
    // The verification prompt's dynamic path stays copy-pasteable when the
    // target contains spaces: it is single-quoted.
    const t = join(scratch, "a-verify spaced target");
    const r = run("install.mjs", ["install", "--target", t, "--no-model"]);
    check(r.exit === 0, "install spaced target: exits 0");
    check(r.out.includes(`'${t}/agents/agenticale'`), "install spaced target: the agent profiles directory is single-quoted");
    check(r.out.includes("worker roles (explore, implement, implement-hard, review, review-deep, consult)"), "install spaced target: the verification prompt names the six base worker roles");
    check(r.out.includes("any installed optional profiles (consult-hard, coordinator, autonomous)"), "install spaced target: the verification prompt names the optional profiles");
    check(r.out.includes("report its model line in provider/model#variant form"), "install spaced target: the verification prompt asks for the combined provider/model#variant model line");
    check(!r.out.includes("reasoningEffort"), "install spaced target: the verification prompt does not ask for a separate reasoningEffort");
    check(r.out.includes("role lines in a preference file (.agenticale/preferences.md, project or personal) do not apply to this OpenCode installation"), "install spaced target: the verification prompt states that role lines do not apply to this OpenCode installation");
    check(r.out.includes("a top-level ## Work section in the preference file does apply"), "install spaced target: the verification prompt states that the ## Work section applies");
  }
  {
    // Idempotent re-install: no rewrites, same state.
    const t = join(scratch, "a-fresh");
    const before = await readFile(join(t, STATE), "utf8");
    const r = run("install.mjs", ["install", "--target", t, "--no-model"]);
    check(r.exit === 0, "install idempotent exits 0");
    check(r.out.includes("Already up to date."), "install idempotent: Already up to date");
    const after = await readFile(join(t, STATE), "utf8");
    check(before === after, "install idempotent: state unchanged");
  }
  {
    // --source-root renders into source-code-lookup; then a real change needs --replace.
    const t = join(scratch, "a-sourcroot");
    const src = join(scratch, "a-sourcroot-src");
    await mkdir(src, { recursive: true });
    const first = run("install.mjs", ["install", "--target", t, "--no-model", "--source-root", src]);
    check(first.exit === 0, "source-root install exits 0");
    let sk = await readFile(join(t, "skills", "source-code-lookup", "SKILL.md"), "utf8");
    check(sk.includes(`Source root: ${JSON.stringify(src)}`), "source-root install: rendered JSON-encoded path");
    const dest = join(t, "skills", "source-code-lookup", "SKILL.md");
    await writeFile(dest, "HACKED\n");
    const blocked = run("install.mjs", ["install", "--target", t, "--no-model", "--source-root", src]);
    check(blocked.exit === 1, "source-root re-install w/o --replace exits 1");
    check(blocked.err.includes("Differing content already exists at:"), "source-root collision message");
    check(blocked.err.includes("--replace"), "source-root collision mentions --replace");
    check((await readFile(dest, "utf8")) === "HACKED\n", "source-root: file untouched on blocked re-install");
    const replaced = run("install.mjs", ["install", "--target", t, "--no-model", "--source-root", src, "--replace"]);
    check(replaced.exit === 0, "source-root --replace exits 0");
    check(replaced.out.includes("backup created:"), "source-root --replace: backup created");
    sk = await readFile(dest, "utf8");
    check(sk.includes(`Source root: ${JSON.stringify(src)}`), "source-root --replace: file restored");
  }
  {
    // --models subset renders model lines only for the roles present.
    const t = join(scratch, "a-models");
    const map = join(scratch, "a-models.json");
    await writeFile(map, JSON.stringify({ review: "acme/rev#high" }));
    const r = run("install.mjs", ["install", "--target", t, "--models", map]);
    check(r.exit === 0, "models install exits 0");
    const review = await readFile(join(t, "agents", "agenticale", "review.md"), "utf8");
    check(review.includes("model: acme/rev#high"), "models: review.md has the combined provider/model#variant model line");
    check(!/^reasoningEffort:/m.test(review), "models: review.md has no separate reasoningEffort line");
    const consult = await readFile(join(t, "agents", "agenticale", "consult.md"), "utf8");
    check(!consult.includes("model: "), "models: consult.md has no model line");
  }
  {
    // A coordinator-only custom map does not imply an Autonomous assignment.
    const t = join(scratch, "a-coordinator-only");
    const map = join(scratch, "a-coordinator-only.json");
    await writeFile(map, JSON.stringify({ coordinator: "acme/glimmer" }));
    const r = run("install.mjs", ["install", "--target", t, "--models", map]);
    check(r.exit === 0, "coordinator-only custom map installs");
    check(await exists(join(t, "agents", "agenticale", "coordinator.md")), "coordinator-only custom map installs coordinator");
    check(!(await exists(join(t, "agents", "agenticale", "autonomous.md"))), "coordinator-only custom map does not install Autonomous");
    check(!(await exists(join(t, AUTONOMOUS_HELPER))), "coordinator-only custom map does not install the state helper");
    check(!r.out.includes("experimental.subagent_depth"), "coordinator-only custom map does not print Autonomous depth warning");
  }
  {
    // Invalid model mappings are rejected before anything is written.
    const notJson = join(scratch, "bad1.json");
    await writeFile(notJson, "{nope");
    let r = run("install.mjs", ["install", "--target", join(scratch, "bad1"), "--models", notJson]);
    check(r.exit === 1 && r.err.includes("Model config is not valid JSON"), "models: not-valid-JSON rejected");
    check(!(await exists(join(scratch, "bad1"))), "models: bad JSON writes nothing");

    const arr = join(scratch, "bad2.json");
    await writeFile(arr, "[]");
    r = run("install.mjs", ["install", "--target", join(scratch, "bad2"), "--models", arr]);
    check(r.exit === 1 && r.err.includes('Model config must be a JSON object mapping roles to "provider/model[#effort]" values'), "models: array rejected");

    const unknown = join(scratch, "bad3.json");
    await writeFile(unknown, JSON.stringify({ bogus: "x/y#low" }));
    r = run("install.mjs", ["install", "--target", join(scratch, "bad3"), "--models", unknown]);
    check(r.exit === 1 && r.err.includes("Unknown role in model config") && r.err.includes("'bogus'"), "models: unknown role rejected and named");

    const badEffort = join(scratch, "bad4.json");
    await writeFile(badEffort, JSON.stringify({ review: "x/y#extreme" }));
    r = run("install.mjs", ["install", "--target", join(scratch, "bad4"), "--models", badEffort]);
    check(r.exit === 1 && r.err.includes("Model for role 'review' has an invalid reasoning effort 'extreme'"), "models: invalid effort suffix rejected and names role and value");
  }
  {
    // Arg-shape errors.
    const missing = run("install.mjs", ["install", "--target", join(scratch, "x1"), "--models"]);
    check(missing.exit === 1 && missing.err.includes("--models requires a value that is not another option."), "models: missing value");
    const both = run("install.mjs", ["install", "--target", join(scratch, "x2"), "--models", join(scratch, "m.json"), "--no-model"]);
    check(both.exit === 1 && both.err.includes("--models and --no-model cannot be used together."), "models+no-model rejected");
    const routing = run("install.mjs", ["install", "--target", join(scratch, "x3"), "--models", join(scratch, "m.json"), "--routing", join(scratch, "r.json")]);
    check(routing.exit === 1 && routing.err.includes("Unknown argument '--routing'."), "models+routing rejected: --routing is an unknown argument");
  }
  {
    // Collision on an already-installed tree: blocked, then --replace.
    const t = join(scratch, "a-collide");
    const fresh = run("install.mjs", ["install", "--target", t, "--no-model"]);
    check(fresh.exit === 0, "collision setup fresh exits 0");
    const dest = join(t, "skills", "work", "SKILL.md");
    await writeFile(dest, "HACKED\n");
    const blocked = run("install.mjs", ["install", "--target", t, "--no-model"]);
    check(blocked.exit === 1 && blocked.err.includes("Differing content already exists at:"), "collision: blocked");
    const replaced = run("install.mjs", ["install", "--target", t, "--no-model", "--replace"]);
    check(replaced.exit === 0 && replaced.out.includes("backup created:"), "collision: --replace restores");
    check((await readFile(dest, "utf8")) !== "HACKED\n", "collision: file restored");
  }
  {
    // Dry-run writes nothing.
    const t = join(scratch, "a-dry");
    const r = run("install.mjs", ["install", "--target", t, "--no-model", "--dry-run"]);
    check(r.exit === 0 && r.out.includes("Dry run complete; no files were changed."), "dry-run: no files changed message");
    check(!(await exists(join(t, STATE))), "dry-run: no state file");
    check(!(await exists(join(t, "skills"))), "dry-run: no files created");
  }
  {
    // Uninstall preserves a modified destination and removes owned files + state.
    const t = join(scratch, "a-uninstall");
    const fresh = run("install.mjs", ["install", "--target", t, "--no-model"]);
    check(fresh.exit === 0, "uninstall setup fresh exits 0");
    const dest = join(t, "skills", "work", "SKILL.md");
    await writeFile(dest, "USER-EDITED\n");
    const r = run("install.mjs", ["uninstall", "--target", t]);
    check(r.exit === 0 && r.out.includes("Uninstall complete. Preserved 1 modified destination(s)."), "uninstall: preserved modified");
    check((await readFile(dest, "utf8")) === "USER-EDITED\n", "uninstall: modified file preserved");
    check(!(await exists(join(t, STATE))), "uninstall: state removed");
    check(!(await exists(join(t, "skills", "source-code-lookup", "SKILL.md"))), "uninstall: owned file removed");
    check(!(await exists(join(t, "skills", "configure"))), "uninstall: the configure skill directory is removed (references, discovery, agents)");
  }
  {
    // Non-overlap: target == repo and target inside repo are both rejected pre-write.
    const r1 = run("install.mjs", ["install", "--target", repo, "--no-model"]);
    check(r1.exit === 1 && r1.err.includes("The target and this checkout must not overlap:"), "non-overlap: target==repo");
    const r2 = run("install.mjs", ["install", "--target", join(repo, "nested-profile"), "--no-model"]);
    check(r2.exit === 1 && r2.err.includes("The target and this checkout must not overlap:"), "non-overlap: target inside repo");
    check(!(await exists(join(repo, "nested-profile"))), "non-overlap: nothing written for inside-repo target");
  }
  {
    // State-rejection matrix: mutate a valid schema-7 state, expect exit 1 + message.
    const valid = join(scratch, "a-state-valid");
    const fresh = run("install.mjs", ["install", "--target", valid, "--no-model"]);
    check(fresh.exit === 0, "state matrix: valid base install exits 0");
    const base = await readState(valid);
    const statePath = join(valid, STATE);
    const cases = [
      ["wrong top-level keys", (s) => { s.extra = 1; }, "Install state is invalid:"],
      ["wrong package", (s) => { s.package = "nope"; }, "is owned by another AgenticAle package ('nope')"],
      ["link mode", (s) => { s.mode = "link"; }, "Install state is invalid:"],
      ["old schema", (s) => { s.schema--; }, "Install state is invalid:"],
      ["missing command", (s) => { s.entries = s.entries.filter((e) => e.path !== "commands/work.md"); }, "Install state does not contain all expected commands:"],
      ["path outside bundle", (s) => { s.entries.push({ path: "commands/extra.md", kind: "file", digest: digest(Buffer.from("x")) }); }, "Install state has a generated path outside the bundle:"],
      ["unexpected profile", (s) => { s.entries = s.entries.filter((e) => e.path !== "agents/agenticale/consult.md"); s.entries.push({ path: "agents/agenticale/implhard.md", kind: "file", digest: digest(Buffer.from("x")) }); s.entries.push({ path: "agents/agenticale/consult.md", kind: "file", digest: digest(Buffer.from("y")) }); }, "Install state has an unexpected generated profile:"],
      ["partial skill mix", (s) => { s.entries = s.entries.filter((e) => !e.path.startsWith("skills/configure/")); }, "Install state does not contain a complete generated skill set (exactly the five current skills):"],
    ];
    for (const [label, mutate, expect] of cases) {
      const s = JSON.parse(JSON.stringify(base));
      mutate(s);
      await writeFile(statePath, JSON.stringify(s, null, 2));
      const r = run("install.mjs", ["install", "--target", valid, "--no-model"]);
      check(r.exit === 1 && r.err.includes(expect), `state matrix: ${label} rejected`);
    }
  }

  // ---------------------------------------------------------------------
  // B2. Same-schema (R12) retirement: an owned file no longer in the inventory
  //     is removed on a same-schema update.
  // ---------------------------------------------------------------------
  {
    const t = join(scratch, "b2-retire");
    const fresh = run("install.mjs", ["install", "--target", t, "--no-model"]);
    check(fresh.exit === 0, "R12 retirement setup exits 0");
    // Add an owned, unmodified extra file under skills/work/ that the new
    // inventory does not carry, plus its matching state entry.
    const extraRel = "skills/work/references/legacy-note.md";
    const extra = join(t, extraRel);
    const content = "legacy note\n";
    await writeFile(extra, content, "utf8");
    const state = await readState(t);
    state.entries.push({ path: extraRel, kind: "file", digest: digest(Buffer.from(content)) });
    state.entries.sort((a, b) => a.path.localeCompare(b.path));
    await writeFile(join(t, STATE), JSON.stringify(state, null, 2));
    const r = run("install.mjs", ["install", "--target", t, "--no-model"]);
    check(r.exit === 0, "R12 retirement: exits 0");
    check(r.out.includes(`  migrate-remove: ${extraRel}`), "R12 retirement: extra owned file migrated away");
    check(!(await exists(extra)), "R12 retirement: extra owned file removed");
    const state2 = await readState(t);
    check(!state2.entries.some((e) => e.path === extraRel), "R12 retirement: extra file no longer in state");
  }

  // ---------------------------------------------------------------------
  {
    // R6 sweep: a user-owned symlink to a regular FILE at a retired sweep path
    // (skills/work-mode). The deeper sweep candidate skills/work-mode/
    // references cannot be stat'd through a symlink-to-file (lstat throws
    // ENOTDIR), so the sweep must treat it as absent and skip it — the same
    // treatment pathStatus() documents — instead of failing an otherwise
    // successful install. Pre-fix this re-run exited 1 with the unhandled
    // ENOTDIR.
    const t = join(scratch, "b3a-link-to-file");
    const fresh = run("install.mjs", ["install", "--target", t, "--no-model"]);
    check(fresh.exit === 0, "link-to-file sweep: the fresh install exits 0");
    const fileDir = join(scratch, "b3a-link-to-file-src");
    await mkdir(fileDir, { recursive: true });
    const file = join(fileDir, "user-file.txt");
    await writeFile(file, "user file\n");
    const link = join(t, "skills", "work-mode");
    await symlink(file, link, "file");
    const r = run("install.mjs", ["install", "--target", t, "--no-model"]);
    check(r.exit === 0, "link-to-file sweep: the re-run exits 0 (no unhandled ENOTDIR)");
    check(r.out.includes("Already up to date."), "link-to-file sweep: reports already up to date");
    check((await lstat(link)).isSymbolicLink(), "link-to-file sweep: the user symlink survives");
    check((await readlink(link)) === file, "link-to-file sweep: the user symlink still points at the same file");
    check(await exists(join(t, "agents", "agenticale", "consult.md")), "link-to-file sweep: the current install is intact");
  }
  {
    // R6 sweep: a user-owned junction/symlink at a retired sweep path
    // (skills/work-mode) pointing OUTSIDE the target, where the linked
    // directory holds an empty references/ subdirectory. The sweep must skip
    // the candidate instead of rmdir'ing THROUGH the link — pre-fix the
    // external empty directory was deleted (user state outside the package's
    // ownership).
    const t = join(scratch, "b3a-linked-ancestor");
    const fresh = run("install.mjs", ["install", "--target", t, "--no-model"]);
    check(fresh.exit === 0, "linked-ancestor sweep: the fresh install exits 0");
    const external = join(scratch, "b3a-linked-ancestor-external");
    await mkdir(join(external, "references"), { recursive: true });
    const link = join(t, "skills", "work-mode");
    await symlink(external, link, "junction");
    const before = await readlink(link);
    const r = run("install.mjs", ["install", "--target", t, "--no-model"]);
    check(r.exit === 0, "linked-ancestor sweep: the re-run exits 0");
    check(r.out.includes("Already up to date."), "linked-ancestor sweep: reports already up to date");
    check((await lstat(link)).isSymbolicLink(), "linked-ancestor sweep: the user junction/symlink survives");
    check((await readlink(link)) === before, "linked-ancestor sweep: the link still points at the external directory");
    check(await exists(join(external, "references")), "linked-ancestor sweep: the external empty directory was NOT deleted through the link");
    check(await exists(join(t, "agents", "agenticale", "consult.md")), "linked-ancestor sweep: the current install is intact");
  }
  {
    // R6 sweep: a user-owned self-referencing (looping) symlink at a retired
    // sweep path (skills/work-mode -> itself). The deeper candidate
    // skills/work-mode/references cannot be probed at all: lstat follows the
    // intermediate components of the path, so the loop throws ELOOP. The
    // ancestor guard must skip the candidate BEFORE the probe, so the sweep
    // never traverses the user-owned link; pre-fix the probe rethrew the
    // ELOOP and the re-run exited 1 on a target whose fresh install exited 0.
    const t = join(scratch, "b3a-loop-link");
    const fresh = run("install.mjs", ["install", "--target", t, "--no-model"]);
    check(fresh.exit === 0, "loop-link sweep: the fresh install exits 0");
    const link = join(t, "skills", "work-mode");
    await symlink(link, link);
    const r = run("install.mjs", ["install", "--target", t, "--no-model"]);
    check(r.exit === 0, "loop-link sweep: the re-run exits 0 (no unhandled ELOOP)");
    check(r.out.includes("Already up to date."), "loop-link sweep: reports already up to date");
    check((await lstat(link)).isSymbolicLink(), "loop-link sweep: the user loop symlink survives");
    check((await readlink(link)) === link, "loop-link sweep: the user loop symlink is still self-referencing");
    check(await exists(join(t, "agents", "agenticale", "consult.md")), "loop-link sweep: the current install is intact");
  }

  // ---------------------------------------------------------------------
  // B3. R11 duplicate-source detection: a fresh install into a target that also
  //     carries a standalone marker surfaces a non-blocking notice.
  // ---------------------------------------------------------------------
  {
    const t = join(scratch, "b3-dup");
    await mkdir(t, { recursive: true });
    await writeFile(join(t, STANDALONE_STATE), JSON.stringify({ schema: 1, entries: [] }, null, 2));
    const r = run("install.mjs", ["install", "--target", t, "--no-model"]);
    check(r.exit === 0, "R11 duplicate: exits 0 (non-blocking)");
    check(r.out.includes("notice: another AgenticAle install appears present"), "R11 duplicate: notice printed");
    // Re-running against an OWNED install must not re-emit the duplicate notice.
    const r2 = run("install.mjs", ["install", "--target", t, "--no-model"]);
    check(r2.exit === 0, "R11 duplicate: re-run exits 0");
    check(!r2.out.includes("notice: another AgenticAle install appears present"), "R11 duplicate: no notice on owned re-run");
  }

  // ---------------------------------------------------------------------
  // C. install-standalone.mjs
  // ---------------------------------------------------------------------
  {
    const t = join(scratch, "c-model-choice");
    const r = run("install-standalone.mjs", ["install", "--target", t]);
    check(r.exit === 1 && r.err.includes("Install requires --models PATH|PRESET or --no-model."), "standalone: no model choice exits 1");
  }
  {
    const t = join(scratch, "c-fresh");
    const r = run("install-standalone.mjs", ["install", "--target", t, "--no-model"]);
    check(r.exit === 0 && r.out.includes("Installation complete."), "standalone fresh: exits 0 + complete");
    const state = await readStandaloneState(t);
    check(state.schema === 1, "standalone fresh: schema 1");
    check(state.scope === "project", "standalone fresh: scope project");
    check(state.sourceLayout === "configure,pull-request-description,review,source-code-lookup,work", "standalone fresh: sourceLayout string");
    check(state.entries.length === 31, "standalone fresh: 31 entries (31 skill files)");
    const files = (await relFiles(t)).filter((f) => f !== STANDALONE_STATE);
    check(files.length === 31, "standalone fresh: 31 files on disk");
    check(!files.some((f) => f.startsWith("agents/")), "standalone fresh: no agents/");
    check(!files.some((f) => f.startsWith("commands/")), "standalone fresh: no commands/");
    check(!(await exists(join(t, "work", "references", "routing.json"))), "standalone fresh: materializes no work/references/routing.json");
    check(!(await exists(join(t, "work", "references", "preferences.example.md"))), "standalone fresh: materializes no work/references/preferences.example.md");
    check(!(await exists(join(t, "work", "scripts", "routing.mjs"))), "standalone fresh: materializes no work/scripts/routing.mjs");
    // Idempotent.
    const before = await readFile(join(t, STANDALONE_STATE), "utf8");
    const r2 = run("install-standalone.mjs", ["install", "--target", t, "--no-model"]);
    check(r2.exit === 0 && r2.out.includes("Already up to date."), "standalone idempotent: Already up to date");
    check(before === await readFile(join(t, STANDALONE_STATE), "utf8"), "standalone idempotent: state unchanged");
  }
  {
    // Reject a partial skill inventory
    // before anything is written.
    const t = join(scratch, "c-partial-mix");
    const fresh = run("install-standalone.mjs", ["install", "--target", t, "--no-model"]);
    check(fresh.exit === 0, "standalone partial mix: setup fresh exits 0");
    const state = JSON.parse(await readFile(join(t, STANDALONE_STATE), "utf8"));
    const partial = { ...state, entries: state.entries.filter((e) => !e.path.startsWith("configure/")) };
    await writeFile(join(t, STANDALONE_STATE), JSON.stringify(partial, null, 2));
    const r = run("install-standalone.mjs", ["install", "--target", t, "--no-model"]);
    check(r.exit === 1 && r.err.includes("Install state does not contain a complete generated skill set (exactly the five current skills):"), "standalone partial skill mix rejected");
  }
  {
    // Collision ± --replace.
    const t = join(scratch, "c-collide");
    const fresh = run("install-standalone.mjs", ["install", "--target", t, "--no-model"]);
    check(fresh.exit === 0, "standalone collision setup exits 0");
    const dest = join(t, "work", "SKILL.md");
    await writeFile(dest, "HACKED\n");
    const blocked = run("install-standalone.mjs", ["install", "--target", t, "--no-model"]);
    check(blocked.exit === 1 && blocked.err.includes("Differing content already exists at:"), "standalone collision: blocked");
    const replaced = run("install-standalone.mjs", ["install", "--target", t, "--no-model", "--replace"]);
    check(replaced.exit === 0 && replaced.out.includes("backup created:"), "standalone collision: --replace restores + backup");
    check((await readFile(dest, "utf8")) !== "HACKED\n", "standalone collision: file restored");
  }
  {
    // Dry-run writes nothing.
    const t = join(scratch, "c-dry");
    const r = run("install-standalone.mjs", ["install", "--target", t, "--no-model", "--dry-run"]);
    check(r.exit === 0 && r.out.includes("Dry run complete; no files were changed."), "standalone dry-run: no files changed");
    check(!(await exists(join(t, STANDALONE_STATE))), "standalone dry-run: no state");
    check(!(await exists(join(t, "work", "SKILL.md"))), "standalone dry-run: no files");
  }
  {
    // Uninstall removes owned files + state, preserves a modified one.
    const t = join(scratch, "c-uninstall");
    const fresh = run("install-standalone.mjs", ["install", "--target", t, "--no-model"]);
    check(fresh.exit === 0, "standalone uninstall setup exits 0");
    const dest = join(t, "work", "SKILL.md");
    await writeFile(dest, "USER-EDITED\n");
    const r = run("install-standalone.mjs", ["uninstall", "--target", t]);
    check(r.exit === 0 && r.out.includes("Uninstall complete. Preserved 1 modified destination(s)."), "standalone uninstall: preserved modified");
    check((await readFile(dest, "utf8")) === "USER-EDITED\n", "standalone uninstall: modified preserved");
    check(!(await exists(join(t, STANDALONE_STATE))), "standalone uninstall: state removed");
    check(!(await exists(join(t, "source-code-lookup", "SKILL.md"))), "standalone uninstall: owned removed");
    check(!(await exists(join(t, "configure"))), "standalone uninstall: the configure skill directory is removed (references, discovery, agents)");
  }
  {
    // Non-overlap: target == repo rejected pre-write.
    const r = run("install-standalone.mjs", ["install", "--target", repo, "--no-model"]);
    check(r.exit === 1 && r.err.includes("The target and this checkout must not overlap:") && r.err.includes("standalone skills folder"), "standalone non-overlap: target==repo");
    check(!(await exists(join(repo, STANDALONE_STATE))), "standalone non-overlap: nothing written");
  }
  {
    // F2: a failed missing-file repair (junction over a reference directory) must
    // not delete the ownership state file on rollback.
    const t = join(scratch, "a-f2");
    const fresh = run("install.mjs", ["install", "--target", t, "--no-model"]);
    check(fresh.exit === 0, "F2 opencode setup fresh exits 0");
    const before = await readFile(join(t, STATE), "utf8");
    const refDir = join(t, "skills", "work", "references", "runtimes");
    const empty = join(scratch, "a-f2-empty");
    await mkdir(empty, { recursive: true });
    await rm(refDir, { recursive: true });
    await symlink(empty, refDir, "junction");
    const failed = run("install.mjs", ["install", "--target", t, "--no-model"]);
    check(failed.exit === 1 && /linked ancestor/.test(failed.err), "F2 opencode failed repair is refused");
    const after = await readFile(join(t, STATE), "utf8");
    check(after === before, "F2 opencode state file preserved after failed repair (ownership intact)");
  }
  {
    // F2 (standalone): same missing-file-repair rollback must preserve state.
    const t = join(scratch, "c-f2");
    const fresh = run("install-standalone.mjs", ["install", "--target", t, "--no-model"]);
    check(fresh.exit === 0, "F2 standalone setup fresh exits 0");
    const before = await readFile(join(t, STANDALONE_STATE), "utf8");
    const refDir = join(t, "work", "references", "runtimes");
    const empty = join(scratch, "c-f2-empty");
    await mkdir(empty, { recursive: true });
    await rm(refDir, { recursive: true });
    await symlink(empty, refDir, "junction");
    const failed = run("install-standalone.mjs", ["install", "--target", t, "--no-model"]);
    check(failed.exit === 1 && /linked ancestor/.test(failed.err), "F2 standalone failed repair is refused");
    const after = await readFile(join(t, STANDALONE_STATE), "utf8");
    check(after === before, "F2 standalone state file preserved after failed repair (ownership intact)");
  }
  {
    // F10: a stale owned entry whose file is already absent must be reconciled
    // out of state on rerun, not reported "Already up to date".
    const t = join(scratch, "a-f10");
    const fresh = run("install.mjs", ["install", "--target", t, "--no-model"]);
    check(fresh.exit === 0, "F10 setup fresh exits 0");
    const state = JSON.parse(await readFile(join(t, STATE), "utf8"));
    state.entries.push({ path: "skills/work/references/runtimes/claude.md", kind: "file", digest: digest(Buffer.from("stale\n")) });
    await writeFile(join(t, STATE), JSON.stringify(state, null, 2));
    const rerun = run("install.mjs", ["install", "--target", t, "--no-model"]);
    check(rerun.exit === 0, "F10 rerun exits 0");
    check(!rerun.out.includes("Already up to date"), "F10 rerun reconciles instead of reporting up-to-date");
    const reconciled = JSON.parse(await readFile(join(t, STATE), "utf8"));
    check(!reconciled.entries.some((e) => e.path === "skills/work/references/runtimes/claude.md"), "F10 stale entry reconciled out of state");
  }

  // F11: a POPULATED external junction over a reference directory. Unlike the
  // empty F2 fixture, the external directory holds a real codex.md that is also
  // hard-linked outside the install. A refused update must not delete/recreate
  // that external file: its content, identity (ino), and link count must all be
  // preserved, and the ownership state bytes must be unchanged.
  async function f11Fixture(script, refRel, stateName, label) {
    const t = join(scratch, label);
    const fresh = run(script, ["install", "--target", t, "--no-model"]);
    check(fresh.exit === 0, `F11 ${label}: fresh install exits 0`);
    const beforeState = await readFile(join(t, stateName), "utf8");
    const refDir = join(t, refRel);
    const external = join(scratch, `${label}-ext`);
    await cp(refDir, external, { recursive: true });
    const codex = join(external, "codex.md");
    await writeFile(codex, "external-custom-content\n", "utf8");
    // Second hard link to the external file, outside the install, so a
    // delete/recreate would drop the link count from 2 to 1 and be observable.
    const secondLink = join(scratch, `${label}-second-link`);
    await link(codex, secondLink);
    await rm(refDir, { recursive: true });
    await symlink(external, refDir, "junction");
    const failed = run(script, ["install", "--target", t, "--no-model", "--replace"]);
    check(failed.exit === 1 && /linked ancestor/.test(failed.err), `F11 ${label}: populated-junction update is refused`);
    const before = await stat(codex);
    const afterStat = await stat(codex);
    check(afterStat.nlink === 2, `F11 ${label}: external codex.md link count stays 2 (not deleted/recreated)`);
    check((await readFile(codex, "utf8")) === "external-custom-content\n", `F11 ${label}: external codex.md content unchanged`);
    check(afterStat.ino === before.ino, `F11 ${label}: external codex.md identity (ino) unchanged`);
    check(await readFile(join(t, stateName), "utf8") === beforeState, `F11 ${label}: ownership state bytes unchanged`);
  }
  await f11Fixture("install.mjs", "skills/work/references/runtimes", STATE, "a-f11");
  await f11Fixture("install-standalone.mjs", "work/references/runtimes", STANDALONE_STATE, "c-f11");

  // F13: a replacement write that fails (ENOSPC) after the destination has been
  // removed must still be rolled back. The installer registers a replacement in
  // the rollback set before the write, so a failing write leaves the pre-existing
  // content restored and the ownership state untouched, never a missing/partial
  // destination. A one-shot write failure is injected via a --require hook that
  // wraps both write primitives for a single destination path:
  // fs.promises.writeFile (the standalone installer) and the exclusive-open
  // path (install.mjs opens with O_EXCL and then writes through the handle).
  const f13Hook = join(scratch, "f13-fail-write.cjs");
  await writeFile(f13Hook,
    'const fs = require("fs");\n' +
    'const target = process.env.F13_FAIL_WRITE;\n' +
    'const matches = (path) => Boolean(target) && String(path).replace(/\\\\/g, "/").endsWith("/" + target);\n' +
    'const enospc = (path) => {\n' +
    '  const err = new Error("ENOSPC: no space left on device, open \'" + path + "\'");\n' +
    '  err.code = "ENOSPC";\n' +
    '  return err;\n' +
    '};\n' +
    'const origWriteFile = fs.promises.writeFile;\n' +
    'fs.promises.writeFile = async function (path, ...args) {\n' +
    '  if (matches(path)) throw enospc(path);\n' +
    '  return origWriteFile(path, ...args);\n' +
    '};\n' +
    'const origOpen = fs.promises.open;\n' +
    'fs.promises.open = async function (path, ...args) {\n' +
    '  const handle = await origOpen(path, ...args);\n' +
    '  if (matches(path)) handle.writeFile = async () => { throw enospc(path); };\n' +
    '  return handle;\n' +
    '};\n');
  async function f13Fixture(script, skillRel, stateName, label) {
    const t = join(scratch, label);
    const fresh = run(script, ["install", "--target", t, "--no-model"]);
    check(fresh.exit === 0, `F13 ${label}: fresh install exits 0`);
    const beforeState = await readFile(join(t, stateName), "utf8");
    const skill = join(t, skillRel);
    const custom = "F13 custom work content\n";
    await writeFile(skill, custom, "utf8");
    const failed = run(script, ["install", "--target", t, "--no-model", "--replace"], {
      // Match the managed path suffix because installers canonicalize target
      // roots; temp-directory symlinks differ between Linux, macOS, and Windows.
      env: { NODE_OPTIONS: `--require ${f13Hook}`, F13_FAIL_WRITE: `${label}/${skillRel}` },
    });
    check(failed.exit === 1 && /ENOSPC/.test(failed.err), `F13 ${label}: injected replacement-write failure exits 1`);
    check(/rolled back/.test(failed.err), `F13 ${label}: reports a rollback`);
    check((await readFile(skill, "utf8")) === custom, `F13 ${label}: destination restored to pre-existing content (not missing/partial)`);
    check(await readFile(join(t, stateName), "utf8") === beforeState, `F13 ${label}: ownership state bytes unchanged`);
  }
  await f13Fixture("install.mjs", "skills/work/SKILL.md", STATE, "a-f13");
  await f13Fixture("install-standalone.mjs", "work/SKILL.md", STANDALONE_STATE, "c-f13");

  // F7: duplicate-source detection must span the scopes Codex actually
  //     discovers. A fresh install into the user scope leaves a marker that an
  //     unrelated project-scope install elsewhere should notice, and vice
  //     versa. Run both under an isolated fake home so the real user home and
  //     repo are untouched, with the two scopes pointing at separate trees.
  {
    const fakeHome = await mkdtemp(join(scratch, "f7-home-"));
    const fakeEnv = { USERPROFILE: fakeHome, HOME: fakeHome, APPDATA: join(fakeHome, "AppData", "Roaming"), LOCALAPPDATA: join(fakeHome, "AppData", "Local") };
    const projectDir = await mkdtemp(join(scratch, "f7-project-"));
    const userTarget = join(fakeHome, ".agents", "skills");
    const projectTarget = join(projectDir, ".agents", "skills");

    // Install into the user scope (fake home) — no competing install exists yet.
    const rUser = run("install-standalone.mjs", ["install", "--no-model", "--target", userTarget], { cwd: scratch, env: fakeEnv });
    check(rUser.exit === 0, "F7 standalone: user-scope install exits 0");
    check(!rUser.out.includes("notice: another AgenticAle install appears present"), "F7 standalone: no duplicate notice on first install");

    // A project-scope install elsewhere (different cwd, different target) should
    // still notice the user-scope install in the discoverable home root.
    const rProject = run("install-standalone.mjs", ["install", "--no-model", "--target", projectTarget], { cwd: projectDir, env: fakeEnv });
    check(rProject.exit === 0, "F7 standalone: project-scope install exits 0 (non-blocking)");
    check(rProject.out.includes("notice: another AgenticAle install appears present"), "F7 standalone: duplicate notice spans scopes");
    check(rProject.out.includes("Pick one source of truth"), "F7 standalone: notice documents the explicit choice");

    // The already-owned project re-run must not re-emit the notice.
    const rProjectAgain = run("install-standalone.mjs", ["install", "--no-model", "--target", projectTarget], { cwd: projectDir, env: fakeEnv });
    check(rProjectAgain.exit === 0, "F7 standalone: owned project re-run exits 0");
    check(!rProjectAgain.out.includes("notice: another AgenticAle install appears present"), "F7 standalone: no duplicate notice on owned re-run");
  }

  // ---------------------------------------------------------------------
  // E. User-owned preference files: a user's .agenticale/routing.md in the
  //    project and home roots must never be created, overwritten, or removed
  //    by install/update/uninstall, for both installers.
  // ---------------------------------------------------------------------
  {
    const home = await mkdtemp(join(scratch, "e-routing-home-"));
    const env = { HOME: home, USERPROFILE: home };
    const project = await mkdtemp(join(scratch, "e-routing-project-"));
    const projectPrefs = "# Project routing\nExplore with USER-PROJECT-PREFERENCES-1 at high effort.\n";
    const homePrefs = "# Personal routing\nReview with USER-HOME-PREFERENCES-2 at high effort.\n";
    await mkdir(join(project, ".agenticale"), { recursive: true });
    await mkdir(join(home, ".agenticale"), { recursive: true });
    await writeFile(join(project, ".agenticale", "routing.md"), projectPrefs, "utf8");
    await writeFile(join(home, ".agenticale", "routing.md"), homePrefs, "utf8");
    const assertPrefs = async (label) => {
      check((await readFile(join(project, ".agenticale", "routing.md"), "utf8")) === projectPrefs, `user routing.md: project file untouched after ${label}`);
      check((await readFile(join(home, ".agenticale", "routing.md"), "utf8")) === homePrefs, `user routing.md: home file untouched after ${label}`);
    };
    const target = join(project, ".agents", "skills");
    check((await run("install-standalone.mjs", ["install", "--target", target, "--no-model"], { cwd: project, env })).exit === 0, "user routing.md: standalone install exits 0");
    await assertPrefs("standalone install");
    check((await run("install-standalone.mjs", ["install", "--target", target, "--no-model"], { cwd: project, env })).exit === 0, "user routing.md: standalone update exits 0");
    await assertPrefs("standalone update");
    check((await run("install-standalone.mjs", ["uninstall", "--target", target], { cwd: project, env })).exit === 0, "user routing.md: standalone uninstall exits 0");
    await assertPrefs("standalone uninstall");
  }
  {
    // The installer never CREATES such files either: a root without
    // .agenticale/routing.md stays absent across install and uninstall.
    const home = await mkdtemp(join(scratch, "e-routing-bare-home-"));
    const env = { HOME: home, USERPROFILE: home };
    const project = await mkdtemp(join(scratch, "e-routing-bare-project-"));
    const target = join(project, ".agents", "skills");
    check((await run("install-standalone.mjs", ["install", "--target", target, "--no-model"], { cwd: project, env })).exit === 0, "user routing.md: bare standalone install exits 0");
    check(!(await exists(join(project, ".agenticale", "routing.md"))), "user routing.md: never created in the project root");
    check(!(await exists(join(home, ".agenticale", "routing.md"))), "user routing.md: never created in the home root");
    check((await run("install-standalone.mjs", ["uninstall", "--target", target], { cwd: project, env })).exit === 0, "user routing.md: bare standalone uninstall exits 0");
    check(!(await exists(join(project, ".agenticale", "routing.md"))), "user routing.md: still absent from the project root after uninstall");
  }
  {
    // Same contract for the OpenCode (profile) installer: the target root and
    // the isolated home keep their user-owned preference files intact.
    const home = await mkdtemp(join(scratch, "e-routing-oc-home-"));
    const env = { HOME: home, USERPROFILE: home };
    const target = join(scratch, "e-routing-oc");
    const prefs = "# OpenCode routing\nFix with USER-OC-PREFERENCES-3 at high effort.\n";
    await mkdir(join(target, ".agenticale"), { recursive: true });
    await mkdir(join(home, ".agenticale"), { recursive: true });
    await writeFile(join(target, ".agenticale", "routing.md"), prefs, "utf8");
    await writeFile(join(home, ".agenticale", "routing.md"), prefs, "utf8");
    const assertPrefs = async (label) => {
      check((await readFile(join(target, ".agenticale", "routing.md"), "utf8")) === prefs, `user routing.md: opencode target file untouched after ${label}`);
      check((await readFile(join(home, ".agenticale", "routing.md"), "utf8")) === prefs, `user routing.md: opencode home file untouched after ${label}`);
    };
    check((await run("install.mjs", ["install", "--target", target, "--no-model"], { cwd: target, env })).exit === 0, "user routing.md: opencode install exits 0");
    await assertPrefs("opencode install");
    check((await run("install.mjs", ["install", "--target", target, "--no-model"], { cwd: target, env })).exit === 0, "user routing.md: opencode update exits 0");
    await assertPrefs("opencode update");
    check((await run("install.mjs", ["uninstall", "--target", target], { cwd: target, env })).exit === 0, "user routing.md: opencode uninstall exits 0");
    await assertPrefs("opencode uninstall");
  }

  // ---------------------------------------------------------------------
  // E (preferences.md mirror): the same user-owned file contract applies to
  //    the default personal preferences name — install/update/uninstall for
  //    both installers never create, overwrite, or remove it.
  // ---------------------------------------------------------------------
  {
    const home = await mkdtemp(join(scratch, "e-prefs-home-"));
    const env = { HOME: home, USERPROFILE: home };
    const project = await mkdtemp(join(scratch, "e-prefs-project-"));
    const projectPrefs = "# Project preferences\nExplore with USER-PROJECT-PREFERENCES-1 at high effort.\n";
    const homePrefs = "# Personal preferences\nReview with USER-HOME-PREFERENCES-2 at high effort.\n";
    await mkdir(join(project, ".agenticale"), { recursive: true });
    await mkdir(join(home, ".agenticale"), { recursive: true });
    await writeFile(join(project, ".agenticale", "preferences.md"), projectPrefs, "utf8");
    await writeFile(join(home, ".agenticale", "preferences.md"), homePrefs, "utf8");
    const assertPrefs = async (label) => {
      check((await readFile(join(project, ".agenticale", "preferences.md"), "utf8")) === projectPrefs, `user preferences.md: project file untouched after ${label}`);
      check((await readFile(join(home, ".agenticale", "preferences.md"), "utf8")) === homePrefs, `user preferences.md: home file untouched after ${label}`);
    };
    const target = join(project, ".agents", "skills");
    check((await run("install-standalone.mjs", ["install", "--target", target, "--no-model"], { cwd: project, env })).exit === 0, "user preferences.md: standalone install exits 0");
    await assertPrefs("standalone install");
    check((await run("install-standalone.mjs", ["install", "--target", target, "--no-model"], { cwd: project, env })).exit === 0, "user preferences.md: standalone update exits 0");
    await assertPrefs("standalone update");
    check((await run("install-standalone.mjs", ["uninstall", "--target", target], { cwd: project, env })).exit === 0, "user preferences.md: standalone uninstall exits 0");
    await assertPrefs("standalone uninstall");
  }
  {
    // The installer never CREATES such files either: a root without
    // .agenticale/preferences.md stays absent across install and uninstall.
    const home = await mkdtemp(join(scratch, "e-prefs-bare-home-"));
    const env = { HOME: home, USERPROFILE: home };
    const project = await mkdtemp(join(scratch, "e-prefs-bare-project-"));
    const target = join(project, ".agents", "skills");
    check((await run("install-standalone.mjs", ["install", "--target", target, "--no-model"], { cwd: project, env })).exit === 0, "user preferences.md: bare standalone install exits 0");
    check(!(await exists(join(project, ".agenticale", "preferences.md"))), "user preferences.md: never created in the project root");
    check(!(await exists(join(home, ".agenticale", "preferences.md"))), "user preferences.md: never created in the home root");
    check((await run("install-standalone.mjs", ["uninstall", "--target", target], { cwd: project, env })).exit === 0, "user preferences.md: bare standalone uninstall exits 0");
    check(!(await exists(join(project, ".agenticale", "preferences.md"))), "user preferences.md: still absent from the project root after uninstall");
  }
  {
    // Same contract for the OpenCode (profile) installer: the target root and
    // the isolated home keep their user-owned preferences files intact.
    const home = await mkdtemp(join(scratch, "e-prefs-oc-home-"));
    const env = { HOME: home, USERPROFILE: home };
    const target = join(scratch, "e-prefs-oc");
    const prefs = "# OpenCode preferences\nFix with USER-OC-PREFERENCES-3 at high effort.\n";
    await mkdir(join(target, ".agenticale"), { recursive: true });
    await mkdir(join(home, ".agenticale"), { recursive: true });
    await writeFile(join(target, ".agenticale", "preferences.md"), prefs, "utf8");
    await writeFile(join(home, ".agenticale", "preferences.md"), prefs, "utf8");
    const assertPrefs = async (label) => {
      check((await readFile(join(target, ".agenticale", "preferences.md"), "utf8")) === prefs, `user preferences.md: opencode target file untouched after ${label}`);
      check((await readFile(join(home, ".agenticale", "preferences.md"), "utf8")) === prefs, `user preferences.md: opencode home file untouched after ${label}`);
    };
    check((await run("install.mjs", ["install", "--target", target, "--no-model"], { cwd: target, env })).exit === 0, "user preferences.md: opencode install exits 0");
    await assertPrefs("opencode install");
    check((await run("install.mjs", ["install", "--target", target, "--no-model"], { cwd: target, env })).exit === 0, "user preferences.md: opencode update exits 0");
    await assertPrefs("opencode update");
    check((await run("install.mjs", ["uninstall", "--target", target], { cwd: target, env })).exit === 0, "user preferences.md: opencode uninstall exits 0");
    await assertPrefs("opencode uninstall");
  }

  // ---------------------------------------------------------------------
  // E2. setup subcommand: the consented install-time setup creates the
  //     personal preferences file as a minimal scaffold (no active entries;
  //     states that role lines do not apply to an OpenCode installation
  //     while the ## Work section does; a ## Work section with a
  //     commented-out worker-rounds line) if and only if it is absent. It
  //     never overwrites an existing file, dry-run writes nothing, and the
  //     printed guidance carries the customization prompt and the one-time
  //     verification prompt.
  // ---------------------------------------------------------------------
  {
    // The default target (and therefore the verification prompt's profiles
    // directory) is pinned to an isolated XDG_CONFIG_HOME so it is
    // deterministic and distinct from the custom targets.
    const fakeXDG = join(scratch, "e2-xdg");
    const env = { XDG_CONFIG_HOME: fakeXDG, HOME: fakeXDG, USERPROFILE: fakeXDG };
    const assertScaffoldContent = (label, content) => {
      check(content.startsWith("# AgenticAle preferences (personal)"), `setup: ${label} is the personal preferences scaffold`);
      check(content.includes("## Work"), `setup: ${label} carries the ## Work section`);
      check(content.includes("<!-- - worker rounds: 12 -->"), `setup: ${label} carries the commented-out worker-rounds line`);
      check(content.includes("do NOT apply to an OpenCode installation"), `setup: ${label} states that role lines do not apply to an OpenCode installation`);
      check(content.includes("## Work` section DOES apply"), `setup: ${label} states that the ## Work section applies`);
      check(content.includes("--models PATH|PRESET") && content.includes("--no-model"), `setup: ${label} points at the installer options for changing models`);
      check(!content.includes("<!-- - review: provider/model, high -->"), `setup: ${label} carries no commented-out example role line`);
      const active = content.replace(/<!--[\s\S]*?-->/g, "");
      for (const role of ["explore", "implement", "implement-hard", "review", "review-deep", "consult", "consult-hard", "coordinator"]) {
        check(!new RegExp(`^- ${role}:`, "m").test(active), `setup: ${label} carries no active role override for ${role}`);
      }
    };
    const assertVerifyPrompt = (label, out, profilesDir) => {
      check(out.includes("Verify your model configuration by pasting this prompt into an OpenCode session: Verify my AgenticAle model configuration for the opencode runtime"), `setup: ${label} guidance carries the one-time verification prompt (same line, not a second print)`);
      check(out.includes(`'${profilesDir}/agents/agenticale'`), `setup: ${label} verification prompt names the single-quoted agent profiles directory`);
      check(out.includes("worker roles (explore, implement, implement-hard, review, review-deep, consult)"), `setup: ${label} verification prompt names the six base worker roles`);
      check(out.includes("any installed optional profiles (consult-hard, coordinator, autonomous)"), `setup: ${label} verification prompt names the optional profiles`);
      check(out.includes("report its model line in provider/model#variant form"), `setup: ${label} verification prompt asks for the combined provider/model#variant model line`);
      check(!out.includes("reasoningEffort"), `setup: ${label} verification prompt does not ask for a separate reasoningEffort`);
      check(out.includes("role lines in a preference file (.agenticale/preferences.md, project or personal) do not apply to this OpenCode installation"), `setup: ${label} verification prompt states that role lines do not apply to this installation`);
      check(out.includes("a top-level ## Work section in the preference file does apply"), `setup: ${label} verification prompt states that the ## Work section applies`);
    };

    // Scaffold created at a custom personal path.
    const personal = join(scratch, "e2-created", "preferences.md");
    const r = run("install.mjs", ["setup", "--personal-path", personal], { env });
    check(r.exit === 0, "setup: creates the scaffold and exits 0");
    check(r.out.includes("create: minimal scaffold"), "setup: reports the minimal-scaffold create");
    check(r.out.includes(personal), "setup: prints the file path");
    const content = await readFile(personal, "utf8");
    assertScaffoldContent("created scaffold", content);
    check(r.out.includes("Role lines in this file do NOT apply to this OpenCode installation: models are fixed in the generated agent profiles at install time"), "setup: guidance states that role lines do not apply to this OpenCode installation");
    check(r.out.includes("a project file <repo>/.agenticale/preferences.md takes precedence over this personal file."), "setup: guidance names the project-scope file");
    check(r.out.includes("Paste this prompt into an OpenCode session to continue customizing:"), "setup: prints a ready-to-paste prompt");
    check(r.out.includes(`Help me customize my AgenticAle personal preferences file at ${personal}`), "setup: the paste prompt names the created file");
    check(r.out.includes("Remember that role lines in this file do not apply to this OpenCode installation"), "setup: the paste prompt states that role lines do not apply");
    assertVerifyPrompt("setup", r.out, join(fakeXDG, "opencode"));

    // Setup repeats the depth requirement only when its selected OpenCode
    // target has the Autonomous profile, and leaves the warning last.
    const autonomousTarget = join(scratch, "e2-setup-autonomous-target");
    const autonomousInstall = run("install.mjs", ["install", "--target", autonomousTarget]);
    check(autonomousInstall.exit === 0, "setup warning fixture installs Autonomous");
    const setupAutonomous = run("install.mjs", ["setup", "--target", autonomousTarget, "--personal-path", join(scratch, "e2-setup-autonomous", "preferences.md")], { env });
    check(setupAutonomous.exit === 0, "setup with Autonomous target exits 0");
    check(setupAutonomous.out.includes("experimental.subagent_depth") && setupAutonomous.out.trimEnd().endsWith("Set `experimental.subagent_depth` to `2` or higher in your OpenCode config. This installer leaves your config unchanged."), "setup warning is actionable and final when Autonomous is installed");

    // Idempotent: a second run leaves the scaffold byte-identical.
    const again = run("install.mjs", ["setup", "--personal-path", personal], { env });
    check(again.exit === 0, "setup re-run: exits 0");
    check((await readFile(personal, "utf8")) === content, "setup re-run: scaffold byte-identical");
    check(again.out.includes("left untouched"), "setup re-run: reports left untouched");

    // A pre-existing file (different content) is left byte-identical, exit 0.
    const existing = join(scratch, "e2-existing", "preferences.md");
    await mkdir(dirname(existing), { recursive: true });
    const owned = "# USER-OWNED preferences\n- review: USER/CHOSEN, high\n";
    await writeFile(existing, owned, "utf8");
    const r2 = run("install.mjs", ["setup", "--personal-path", existing], { env });
    check(r2.exit === 0, "setup existing: exits 0");
    check((await readFile(existing, "utf8")) === owned, "setup existing: file left byte-identical");
    check(r2.out.includes("left untouched"), "setup existing: left-untouched line");
    check(r2.out.includes(existing), "setup existing: prints the file path");
    check(r2.out.includes("Paste this prompt into an OpenCode session to continue customizing:"), "setup existing: prompt still printed");
    assertVerifyPrompt("setup existing", r2.out, join(fakeXDG, "opencode"));

    // --dry-run writes nothing (absent and present cases).
    const dryAbsent = join(scratch, "e2-dry-absent", "preferences.md");
    const r3 = run("install.mjs", ["setup", "--personal-path", dryAbsent, "--dry-run"], { env });
    check(r3.exit === 0 && r3.out.includes("Dry run complete; no files were changed."), "setup dry-run: no files changed message");
    check(r3.out.includes("would create"), "setup dry-run: plans the create");
    check(!(await exists(dryAbsent)), "setup dry-run: absent file not created");
    check(!(await exists(dirname(dryAbsent))), "setup dry-run: parent directory not created");
    const dryPresent = join(scratch, "e2-dry-present", "preferences.md");
    await mkdir(dirname(dryPresent), { recursive: true });
    const owned2 = "USER-DRY-CONTENT\n";
    await writeFile(dryPresent, owned2, "utf8");
    const r4 = run("install.mjs", ["setup", "--personal-path", dryPresent, "--dry-run"], { env });
    check(r4.exit === 0 && (await readFile(dryPresent, "utf8")) === owned2, "setup dry-run: present file untouched");
    check(r4.out.includes("would leave untouched"), "setup dry-run: present file reported untouched");

    // Default personal path under an isolated home.
    const r5 = run("install.mjs", ["setup"], { env });
    const def = join(fakeXDG, ".agenticale", "preferences.md");
    check(r5.exit === 0, "setup default: exits 0");
    check(await exists(def), "setup default: creates ~/.agenticale/preferences.md");
    const defaultContent = await readFile(def, "utf8");
    assertScaffoldContent("default scaffold", defaultContent);
    const r5b = run("install.mjs", ["setup"], { env });
    check(r5b.exit === 0, "setup default re-run: exits 0");
    check((await readFile(def, "utf8")) === defaultContent, "setup default re-run: existing scaffold left untouched");
    check(r5b.out.includes("left untouched"), "setup default re-run: reports left untouched");

    // A spaced --target keeps the verification prompt's profiles directory
    // copy-pasteable (single-quoted).
    const verifyTarget = join(scratch, "e2-verify spaced target");
    const rv = run("install.mjs", ["setup", "--target", verifyTarget, "--personal-path", join(scratch, "e2-verify-personal", "preferences.md"), "--dry-run"], { env });
    check(rv.exit === 0, "setup verify prompt: dry-run exits 0");
    assertVerifyPrompt("setup spaced target", rv.out, verifyTarget);

    // Arg shape: --personal-path is setup-only; install-only options are
    // rejected by setup; the --= form works.
    const bad1 = run("install.mjs", ["setup", "--no-model"], { env });
    check(bad1.exit === 1 && bad1.err.includes("apply only to install/uninstall, not setup."), "setup: install-only options rejected");
    const bad2 = run("install.mjs", ["install", "--target", join(scratch, "e2-x"), "--no-model", "--personal-path", join(scratch, "e2-x", "preferences.md")], { env });
    check(bad2.exit === 1 && bad2.err.includes("--personal-path applies only to setup"), "install: --personal-path rejected");
    const bad3 = run("install.mjs", ["setup", "--personal-path"], { env });
    check(bad3.exit === 1 && bad3.err.includes("--personal-path requires a value"), "setup: --personal-path missing value");
    const eqPath = join(scratch, "e2-eq", "preferences.md");
    const r6 = run("install.mjs", [`setup`, `--personal-path=${eqPath}`], { env });
    check(r6.exit === 0 && await exists(eqPath), "setup: --personal-path= form creates the scaffold");
  }

  // ---------------------------------------------------------------------
  // F. OpenCode preparation refresh: rerun the existing installer with a
  //    different flat model config (the explicit profile-update path). The
  //    update is all-or-nothing (a user-modified destination blocks the
  //    whole update before any mutation), and a profile the user has modified
  //    is never overwritten without an explicit --replace (its edit is
  //    backed up first).
  // ---------------------------------------------------------------------
  const prepModels = (suffix) => Object.fromEntries(
    ["explore", "implement", "implement-hard", "review", "review-deep", "consult"].map((name) => [name, name === "review"
      ? `acme/review-${suffix}#high`
      : `acme/${name}-${suffix}#high`]),
  );
  const pathA = join(scratch, "f-prep-a.json");
  const pathB = join(scratch, "f-prep-b.json");
  await writeFile(pathA, JSON.stringify(prepModels("a")), "utf8");
  await writeFile(pathB, JSON.stringify(prepModels("b")), "utf8");
  {
    const t = join(scratch, "f-prep");
    const fresh = run("install.mjs", ["install", "--target", t, "--models", pathA]);
    check(fresh.exit === 0, "prep refresh: fresh install with --models exits 0");
    let review = await readFile(join(t, "agents", "agenticale", "review.md"), "utf8");
    check(review.includes("model: acme/review-a#high"), "prep refresh: the review profile renders the requested combined model#variant line");
    check(!/^reasoningEffort:/m.test(review), "prep refresh: the review profile has no separate reasoningEffort line");
    const consult = await readFile(join(t, "agents", "agenticale", "consult.md"), "utf8");
    check(consult.includes("model: acme/consult-a#high"), "prep refresh: the consult profile renders its requested combined model line");

    // Idempotent re-run with the same requested config: a no-op.
    const same = run("install.mjs", ["install", "--target", t, "--models", pathA]);
    check(same.exit === 0 && same.out.includes("Already up to date."), "prep refresh: the same requested config is a no-op");

    // The documented refresh command updates the existing installation: the
    // owned, unmodified profiles are retired and recreated under the normal
    // ownership, backup, and rollback safeguards (no --replace is needed for
    // owned content).
    const updated = run("install.mjs", ["install", "--target", t, "--models", pathB]);
    check(updated.exit === 0 && updated.out.includes("Installation complete."), "prep refresh: the installer update applies the new flat model config");
    check(updated.out.includes("migrate-remove: agents/agenticale/review.md") && updated.out.includes("backup created:"), "prep refresh: the update retires the old profiles under a backup");
    review = await readFile(join(t, "agents", "agenticale", "review.md"), "utf8");
    check(review.includes("model: acme/review-b#high"), "prep refresh: the review profile now renders the requested combined model line");
    check(await exists(join(t, "agents", "agenticale", "implement-hard.md")), "prep refresh: seven profiles retained with a distinct implement-hard");
    check(await exists(join(t, "agents", "agenticale", "review-deep.md")), "prep refresh: the renamed review-deep profile is retained");
  }
  {
    // A profile the user has modified blocks the whole requested-config update
    // (all-or-nothing, no partial application), and --replace preserves the
    // modified profile while applying the rest of the new config.
    const t = join(scratch, "f-prep-modified");
    const fresh = run("install.mjs", ["install", "--target", t, "--models", pathA]);
    check(fresh.exit === 0, "prep modified: setup install exits 0");
    const implementation = join(t, "agents", "agenticale", "implement-hard.md");
    await writeFile(implementation, "USER-EDITED-HARD\n", "utf8");
    const blockedMod = run("install.mjs", ["install", "--target", t, "--models", pathB]);
    check(blockedMod.exit === 1 && blockedMod.err.includes("Differing content already exists at:"), "prep modified: a user-modified profile collides without --replace");
    check(blockedMod.err.includes("No changes were made."), "prep modified: the collision is reported before any mutation");
    let review = await readFile(join(t, "agents", "agenticale", "review.md"), "utf8");
    check(review.includes("model: acme/review-a#high"), "prep modified: the blocked update left the other profiles untouched");
    check((await readFile(implementation, "utf8")) === "USER-EDITED-HARD\n", "prep modified: the user-modified profile is left in place");
    const replacedMod = run("install.mjs", ["install", "--target", t, "--models", pathB, "--replace"]);
    check(replacedMod.exit === 0 && replacedMod.out.includes("preserve-modified: agents/agenticale/implement-hard.md"), "prep modified: the user edit is reported as preserved");
    check(replacedMod.out.includes("backup created:"), "prep modified: --replace backs up the user edit before replacing");
    review = await readFile(join(t, "agents", "agenticale", "review.md"), "utf8");
    check(review.includes("model: acme/review-b#high"), "prep modified: --replace applies the new config to the unmodified profiles");
    check((await readFile(implementation, "utf8")) !== "USER-EDITED-HARD\n" && (await readFile(implementation, "utf8")).includes("model: acme/implement-hard-b#high"), "prep modified: --replace backs up and replaces the modified profile with the new config");
  }

  // ---------------------------------------------------------------------
  // G. Coordinator and optional worker profiles: the example preset installs
  //    one visible primary coordinator plus seven workers and binds the three
  //    workflow commands to it in the current session (the configure command
  //    stays a caller-session launcher); a --no-model reinstall retires
  //    the owned coordinator/optional profiles and restores the caller-session
  //    commands; an omitted optional worker stays absent while the ordinary
  //    routes remain.
  // ---------------------------------------------------------------------
  {
    const t = join(scratch, "g-example");
    const r = run("install.mjs", ["install", "--target", t, "--models", "example"]);
    check(r.exit === 0, "example install: exits 0");
    check(r.out.includes("Installation complete."), "example install: Installation complete");
    const state = await readState(t);
    check(state.schema === STATE_VERSION, "example install: state schema 7");
    check(state.entries.length === 44, "example install: 44 entries (9 profiles + 3 commands + 31 skill files + state helper)");
    const profiles = state.entries.filter((e) => e.path.startsWith("agents/agenticale/")).map((e) => e.path.split("/").pop().replace(/\.md$/, ""));
    check(JSON.stringify(profiles.sort()) === JSON.stringify([...PROFILES, ...OPTIONAL_PROFILES].sort()), "example install: two primary agents plus seven worker profiles");
    const files = (await relFiles(t)).filter((f) => f !== STATE && !f.startsWith(".agenticale-backups/"));
    check(files.length === 44, "example install: 44 files on disk");

    // Every configured role renders its exact provider/model#variant line.
    const example = JSON.parse(await readFile(join(repo, "examples", "example.json"), "utf8"));
    for (const [role, value] of Object.entries(example)) {
      const text = await readFile(join(t, "agents", "agenticale", `${role}.md`), "utf8");
      check(text.includes(`model: ${value}`), `example install: ${role} renders the exact model line ${value}`);
      check(!/^reasoningEffort:/m.test(text), `example install: ${role} has no separate reasoningEffort line`);
    }
    const coordinator = await readFile(join(t, "agents", "agenticale", "coordinator.md"), "utf8");
    check(coordinator.includes("mode: all"), "example install: the coordinator is a primary agent");
    check(!/^hidden:/m.test(coordinator), "example install: the coordinator is visible (not hidden)");
    check(!/^steps:/m.test(coordinator), "example install: the coordinator carries no step ceiling");
    check(!/- action: subagent/.test(coordinator), "example install: the coordinator keeps the normal ability to dispatch children");
    for (const name of PROFILES) {
      const text = await readFile(join(t, "agents", "agenticale", `${name}.md`), "utf8");
      check(text.includes("mode: subagent"), `example install: ${name} is a child subagent`);
    }

    // The two workflow commands bind the coordinator in the current session
    // while keeping the exact skill load and forwarding all $ARGUMENTS; the
    // configure command stays a caller-session launcher.
    for (const name of ["work", "review"]) {
      const text = await readFile(join(t, "commands", `${name}.md`), "utf8");
      check(/^agent: agenticale\/coordinator$/m.test(text), `example install: ${name} command binds agent: agenticale/coordinator`);
      check(/^subagent: false$/m.test(text), `example install: ${name} command forces the current session (subagent: false)`);
      check(text.includes(`\`${name}\``) && text.includes("$ARGUMENTS"), `example install: ${name} command keeps the exact skill load and $ARGUMENTS`);
    }
    const exampleConfigure = await readFile(join(t, "commands", "configure.md"), "utf8");
    check(!/^agent:/m.test(exampleConfigure) && !/^subagent:/m.test(exampleConfigure), "example install: the configure command stays a caller-session launcher despite the configured coordinator");
    check(exampleConfigure.includes("`configure`") && exampleConfigure.includes("$ARGUMENTS"), "example install: configure command keeps the exact skill load and $ARGUMENTS");

    // Reinstall with --no-model: the owned coordinator and optional worker
    // profiles are retired under a backup, and the commands are restored to
    // plain caller-session launchers.
    const neutral = run("install.mjs", ["install", "--target", t, "--no-model"]);
    check(neutral.exit === 0, "example --no-model reinstall: exits 0 without --replace");
    check(neutral.out.includes("migrate-remove: agents/agenticale/coordinator.md"), "example --no-model reinstall: the owned coordinator is retired");
    check(neutral.out.includes("migrate-remove: agents/agenticale/consult-hard.md"), "example --no-model reinstall: the owned consult-hard profile is retired");
    check(neutral.out.includes(`migrate-remove: ${AUTONOMOUS_HELPER}`) && !(await exists(join(t, AUTONOMOUS_HELPER))),
      "example --no-model reinstall: the unchanged helper is retired");
    check(neutral.out.includes("backup created:"), "example --no-model reinstall: the retirement is backed up");
    for (const name of OPTIONAL_PROFILES) {
      check(!(await exists(join(t, "agents", "agenticale", `${name}.md`))), `example --no-model reinstall: ${name} is gone from disk`);
    }
    const backups = join(t, ".agenticale-backups");
    const backedUpCoordinator = (await relFiles(backups)).filter((p) => p.endsWith("agents/agenticale/coordinator.md"));
    check(backedUpCoordinator.length === 1, "example --no-model reinstall: the backup carries the retired coordinator");
    const state2 = await readState(t);
    check(state2.schema === STATE_VERSION && state2.entries.length === 40, "example --no-model reinstall: schema 7 with 40 entries (6 profiles + 3 commands + 31 skill files)");
    check(!state2.entries.some((e) => OPTIONAL_PROFILES.some((name) => e.path === `agents/agenticale/${name}.md`)), "example --no-model reinstall: no optional profiles remain in state");
    for (const name of PROFILES) {
      const text = await readFile(join(t, "agents", "agenticale", `${name}.md`), "utf8");
      check(!/^model:/m.test(text) && !/^reasoningEffort:/m.test(text), `example --no-model reinstall: ${name} inherits (no model line)`);
    }
    for (const name of ["work", "review", "configure"]) {
      const text = await readFile(join(t, "commands", `${name}.md`), "utf8");
      check(!/^agent:/m.test(text) && !/^subagent:/m.test(text), `example --no-model reinstall: ${name} command is restored to a caller-session launcher`);
      check(text.includes(`\`${name}\``) && text.includes("$ARGUMENTS"), `example --no-model reinstall: ${name} command keeps the exact skill load and $ARGUMENTS`);
    }
  }
  {
    // A config that omits the optional worker roles renders no optional
    // worker profiles while every ordinary route remains; the coordinator
    // still renders and binds the commands when it is configured.
    const t = join(scratch, "g-omitted-optional");
    const map = join(scratch, "g-omitted-optional.json");
    await writeFile(map, JSON.stringify({ coordinator: "acme/session#medium", review: "acme/rev#high" }), "utf8");
    const r = run("install.mjs", ["install", "--target", t, "--models", map]);
    check(r.exit === 0, "omitted optional: install exits 0");
    check(!(await exists(join(t, "agents", "agenticale", "consult-hard.md"))), "omitted optional: consult-hard profile is absent");
    for (const name of PROFILES) {
      check(await exists(join(t, "agents", "agenticale", `${name}.md`)), `omitted optional: the ordinary ${name} route remains`);
    }
    const review = await readFile(join(t, "agents", "agenticale", "review.md"), "utf8");
    check(review.includes("model: acme/rev#high"), "omitted optional: the listed review role renders its combined model line");
    const consult = await readFile(join(t, "agents", "agenticale", "consult.md"), "utf8");
    check(!/^model:/m.test(consult), "omitted optional: an unlisted ordinary role inherits (no model line)");
    const coordinator = await readFile(join(t, "agents", "agenticale", "coordinator.md"), "utf8");
    check(coordinator.includes("model: acme/session#medium") && coordinator.includes("mode: all"), "omitted optional: the configured coordinator renders as a primary agent");
    for (const name of ["work", "review"]) {
      const text = await readFile(join(t, "commands", `${name}.md`), "utf8");
      check(/^agent: agenticale\/coordinator$/m.test(text) && /^subagent: false$/m.test(text), `omitted optional: ${name} command binds the coordinator in the current session`);
    }
    const omittedConfigure = await readFile(join(t, "commands", "configure.md"), "utf8");
    check(!/^agent:/m.test(omittedConfigure) && !/^subagent:/m.test(omittedConfigure), "omitted optional: the configure command stays a caller-session launcher");
    const state = await readState(t);
    check(state.schema === STATE_VERSION && state.entries.length === 41, "omitted optional: 41 entries (7 profiles + 3 commands + 31 skill files)");

    // Listing one optional worker on a later update adds exactly that
    // profile; the other omitted optional stays absent.
    const map2 = join(scratch, "g-omitted-optional-update.json");
    await writeFile(map2, JSON.stringify({ coordinator: "acme/session#medium", review: "acme/rev#high", "consult-hard": "acme/easy#low" }), "utf8");
    const updated = run("install.mjs", ["install", "--target", t, "--models", map2]);
    check(updated.exit === 0, "omitted optional update: exits 0 without --replace");
    check(updated.out.includes("create: agents/agenticale/consult-hard.md"), "omitted optional update: the newly listed consult-hard profile is created");
    const easy = await readFile(join(t, "agents", "agenticale", "consult-hard.md"), "utf8");
    check(easy.includes("model: acme/easy#low"), "omitted optional update: consult-hard renders its combined model line");
    const state2 = await readState(t);
    check(state2.entries.length === 42, "omitted optional update: 42 entries (8 profiles + 3 commands + 31 skill files)");
  }

  // ---------------------------------------------------------------------
  // H. Configured-route intent evidence: the ownership manifest distinguishes
  //    an omitted optional route from a configured route whose installed
  //    profile was deleted — the available-profile catalog alone cannot (the
  //    two installs present identical profiles). It also classifies a
  //    successful omitting reinstall that preserved a modified leftover file:
  //    the entry is dropped, so the leftover is current omission, never a
  //    stale dispatch. The installed binding carries the lookup procedure, so
  //    the evidence is usable from installed resources without a source
  //    checkout.
  // ---------------------------------------------------------------------
  {
    const consultHardEntry = "agents/agenticale/consult-hard.md";
    const catalog = async (target) => (await relFiles(join(target, "agents", "agenticale"))).sort();

    // Omitted install: the manifest lists no optional worker entries and no
    // optional profiles exist on disk — omission is established by evidence.
    const omitted = join(scratch, "h-omitted");
    const omittedMap = join(scratch, "h-omitted.json");
    await writeFile(omittedMap, JSON.stringify({ review: "acme/rev#high" }), "utf8");
    const r1 = run("install.mjs", ["install", "--target", omitted, "--models", omittedMap]);
    check(r1.exit === 0, "intent evidence: omitted install exits 0");
    const omittedState = await readState(omitted);
    check(!omittedState.entries.some((e) => e.path === consultHardEntry), "intent evidence: omitted install manifest does not list consult-hard (omission established)");
    check(!(await exists(join(omitted, consultHardEntry))), "intent evidence: omitted install has no consult-hard profile on disk");

    // Configured install, then delete the optional profiles: the on-disk
    // catalog becomes identical to the omitted install, but the manifest
    // still lists the route — configured-but-missing, not omitted. The
    // config lists consult-hard (no coordinator), so the two targets differ
    // only in that optional route.
    const configured = join(scratch, "h-configured-deleted");
    const configuredMap = join(scratch, "h-configured.json");
    await writeFile(configuredMap, JSON.stringify({ review: "acme/rev#high", "consult-hard": "acme/ch#xhigh" }), "utf8");
    const r2 = run("install.mjs", ["install", "--target", configured, "--models", configuredMap]);
    check(r2.exit === 0, "intent evidence: configured install exits 0");
    const before = await readState(configured);
    check(before.entries.some((e) => e.path === consultHardEntry), "intent evidence: configured install manifest lists consult-hard");
    await rm(join(configured, consultHardEntry));
    check(JSON.stringify(await catalog(omitted)) === JSON.stringify(await catalog(configured)), "intent evidence: after deletion the available-profile catalogs are identical (the isolated repro)");
    const after = await readState(configured);
    check(after.entries.some((e) => e.path === consultHardEntry), "intent evidence: deleted consult-hard keeps its manifest entry (configured-but-missing, not omitted)");
    check(JSON.stringify(after.entries) === JSON.stringify(before.entries), "intent evidence: deleting profile files does not rewrite the manifest inventory");

    // The installed binding carries the lookup procedure: the evidence is
    // usable from installed resources, with no source checkout.
    const binding = await readFile(join(configured, "skills", "work", "references", "runtimes", "opencode.md"), "utf8");
    check(binding.includes(".agenticale-install.json"), "intent evidence: the installed binding names the ownership manifest");
    check(binding.includes("configured-route intent"), "intent evidence: the installed binding documents the intent lookup");
    check(binding.includes("skills/work/references/runtimes/opencode.md"), "intent evidence: the installed binding anchors the install root at its own installed path");

    // A reinstall that still lists the route but collides with a user-modified
    // profile ABORTS before any change: the manifest is untouched, so the
    // entry remains. That is the aborted case only — a SUCCESSFUL reinstall
    // that omits the route drops the entry even though it preserves the file
    // (the leftover regression below). Intent is entry presence, not digest
    // match or file content.
    const modified = join(scratch, "h-modified-optional");
    const r3 = run("install.mjs", ["install", "--target", modified, "--models", "example"]);
    check(r3.exit === 0, "intent evidence: modified-optional install exits 0");
    const consultHardPath = join(modified, "agents", "agenticale", "consult-hard.md");
    await writeFile(consultHardPath, "USER-EDITED-CONSULT-HARD\n", "utf8");
    const blocked = run("install.mjs", ["install", "--target", modified, "--models", "example"]);
    check(blocked.exit === 1 && blocked.err.includes("Differing content already exists at:"), "intent evidence: re-install over the modified optional profile is blocked without --replace");
    const modState = await readState(modified);
    check(modState.entries.some((e) => e.path === "agents/agenticale/consult-hard.md"), "intent evidence: the aborted re-install leaves the manifest entry in place (route still configured)");
    check((await readFile(consultHardPath, "utf8")) === "USER-EDITED-CONSULT-HARD\n", "intent evidence: the modified optional profile is left in place");

    // The successful same-config path (no abort): --replace backs the
    // modification up first and regenerates the profile; the route stays
    // configured with its entry intact.
    const replacedMod = run("install.mjs", ["install", "--target", modified, "--models", "example", "--replace"]);
    check(replacedMod.exit === 0 && replacedMod.out.includes("Installation complete."), "intent evidence: the same-config --replace reinstall succeeds (no abort)");
    check(replacedMod.out.includes("preserve-modified: agents/agenticale/consult-hard.md"), "intent evidence: the same-config reinstall reports the modification as preserved");
    check(replacedMod.out.includes("backup created:"), "intent evidence: the same-config reinstall backs up the modification first");
    const replacedState = await readState(modified);
    check(replacedState.entries.some((e) => e.path === "agents/agenticale/consult-hard.md"), "intent evidence: the successful same-config reinstall keeps the manifest entry (still configured)");
    const consultHardReplaced = await readFile(consultHardPath, "utf8");
    check(consultHardReplaced !== "USER-EDITED-CONSULT-HARD\n" && consultHardReplaced.includes("model: openai/gpt-6.2-sol#high"), "intent evidence: the same-config reinstall regenerates the configured consult-hard profile");
    const modBackups = (await relFiles(join(modified, ".agenticale-backups"))).filter((p) => p.endsWith(consultHardEntry));
    check(modBackups.length === 1 && (await readFile(join(modified, ".agenticale-backups", modBackups[0]), "utf8")) === "USER-EDITED-CONSULT-HARD\n", "intent evidence: the backup carries the user modification");

    // An update that omits a previously configured optional retires the owned
    // profile AND removes its entry: the evidence then establishes omission,
    // not a missing configured role.
    const retired = join(scratch, "h-retired-optional");
    const r4 = run("install.mjs", ["install", "--target", retired, "--models", "example"]);
    check(r4.exit === 0, "intent evidence: pre-retirement install exits 0");
    const r5 = run("install.mjs", ["install", "--target", retired, "--models", omittedMap]);
    check(r5.exit === 0, "intent evidence: omitting update exits 0 without --replace");
    check(r5.out.includes(`migrate-remove: ${consultHardEntry}`), "intent evidence: the omitting update retires consult-hard");
    check(!(await exists(join(retired, consultHardEntry))), "intent evidence: consult-hard is gone from disk after the omitting update");
    const retiredState = await readState(retired);
    check(!retiredState.entries.some((e) => e.path === consultHardEntry), "intent evidence: after the omitting update the manifest no longer lists consult-hard (omission established)");

    // B1 regression — the reviewer repro: a SUCCESSFUL reinstall that omits
    // previously configured optional route preserves its user-modified file
    // (preserve-modified) but rewrites the manifest as exactly the new
    // inventory: the route entry is dropped. Retained modified file + absent
    // entry is CURRENT omission: the binding's base-route fallback applies
    // and the unowned leftovers must never dispatch.
    const leftover = join(scratch, "h-omitted-leftover");
    const r6 = run("install.mjs", ["install", "--target", leftover, "--models", "example"]);
    check(r6.exit === 0, "intent evidence: pre-omission example install exits 0");
    const leftoverFiles = {
      [consultHardEntry]: "USER-EDITED-CONSULT-HARD\n",
      [AUTONOMOUS_PROFILE]: (await readFile(join(leftover, AUTONOMOUS_PROFILE), "utf8")) + "\nUser edit\n",
      [AUTONOMOUS_HELPER]: "// User-edited helper. The omitted profile must not invoke it.\n",
    };
    for (const [entry, content] of Object.entries(leftoverFiles)) {
      await writeFile(join(leftover, entry), content, "utf8");
    }
    const r7 = run("install.mjs", ["install", "--target", leftover, "--models", omittedMap]);
    check(r7.exit === 0 && r7.out.includes("Installation complete."), "intent evidence: the omitting reinstall SUCCEEDS without --replace (the reviewer repro)");
    const leftoverState = await readState(leftover);
    check(leftoverState.schema === STATE_VERSION, "intent evidence: the omitting reinstall leaves a valid current (schema 7) state");
    for (const [entry, content] of Object.entries(leftoverFiles)) {
      check(r7.out.includes(`preserve-modified: ${entry}`), `intent evidence: the successful omitting reinstall reports ${entry} as preserve-modified`);
      check((await readFile(join(leftover, entry), "utf8")) === content, `intent evidence: the modified ${entry} file is retained`);
      check(!leftoverState.entries.some((e) => e.path === entry), `intent evidence: the successful omitting reinstall drops ${entry} from the manifest (current omission, not preservation)`);
    }

    // The installed binding carries the corrected classification: the lookup
    // covers present files, and omitted + preserved leftover means base-route
    // fallback, never a stale dispatch.
    const leftoverBinding = (await readFile(join(leftover, "skills", "work", "references", "runtimes", "opencode.md"), "utf8")).replace(/\s+/g, " ");
    check(leftoverBinding.includes("whether its profile is missing, unreadable, or present"), "intent evidence: the installed binding triggers the intent lookup for present optional profiles too");
    check(leftoverBinding.includes("even when a preserved leftover profile file still exists"), "intent evidence: the installed binding classifies omitted + preserved leftover as omission");
    check(leftoverBinding.includes("the leftover is never dispatched and never automatically assigned"), "intent evidence: the installed binding forbids dispatching the stale leftover");

    // The leftover is unowned: the next install does not reconcile it
    // (modified retired files stay outside ownership; --replace is not a
    // broad cleanup).
    const r8 = run("install.mjs", ["install", "--target", leftover, "--models", omittedMap]);
    check(r8.exit === 0, "intent evidence: the second omitting reinstall exits 0");
    for (const [entry, content] of Object.entries(leftoverFiles)) {
      check(!r8.out.includes(`preserve-modified: ${entry}`), `intent evidence: the unowned ${entry} leftover is outside reconciliation (no preserve-modified report)`);
      check((await readFile(join(leftover, entry), "utf8")) === content, `intent evidence: the unowned ${entry} leftover is untouched by the next install`);
    }

    // Deleting the leftover keeps consult-hard omitted: no entry returns,
    // and the catalog now matches the plain omitted install.
    for (const entry of Object.keys(leftoverFiles)) await rm(join(leftover, entry));
    const afterDelete = await readState(leftover);
    for (const entry of Object.keys(leftoverFiles)) {
      check(!afterDelete.entries.some((e) => e.path === entry), `intent evidence: deleting the leftover keeps ${entry} omitted (no entry returns)`);
    }
    check(JSON.stringify(await catalog(leftover)) === JSON.stringify(await catalog(omitted)), "intent evidence: after deleting the leftovers the catalog matches the plain omitted install");
  }

  // ------------------------------------------------------------------
  // Qwen Code installs (qwen-install / qwen-uninstall): the flat generated
  // output, its own package identifier and state schema, and the same
  // ownership, backup, and rollback contract as the OpenCode install.
  {
    const QWEN_PACKAGE = "qwen-code-agenticale";
    const readQwenState = async (target) => JSON.parse(await readFile(join(target, STATE), "utf8"));
    const qwenAgents = (state) => state.entries.filter((e) => e.path.startsWith("agents/")).map((e) => e.path.split("/")[1]);

    // Fresh install: the packaged Qwen Code install default
    // (adapters/qwen-code/models.json) — seven worker roles plus the
    // Qwen-direct coordinator, plus the walked five-skill inventory (31 files).
    const t = join(scratch, "q-default");
    const r = run("install.mjs", ["qwen-install", "--target", t]);
    check(r.exit === 0, "qwen fresh install: exits 0");
    check(r.out.includes("Installation complete."), "qwen fresh install: Installation complete");
    const state = await readQwenState(t);
    check(state.schema === 1, "qwen fresh install: state schema 1");
    check(state.package === QWEN_PACKAGE, "qwen fresh install: the qwen package identifier");
    check(state.mode === "copy", "qwen fresh install: copy mode");
    check(state.entries.length === 39, "qwen fresh install: 39 entries (8 profiles + 31 skill files)");
    const agents = qwenAgents(state);
    check(agents.length === 8, "qwen fresh install: eight flat profiles");
    check(agents.every((a) => a.startsWith("agenticale-") && a.endsWith(".md")), "qwen fresh install: flat agenticale-<name>.md names");
    check(agents.includes("agenticale-coordinator.md"), "qwen fresh install: the Qwen-direct coordinator renders");
    for (const role of PROFILES) check(agents.includes(`agenticale-${role}.md`), `qwen fresh install: base profile ${role}`);
    const files = (await relFiles(t)).filter((f) => f !== STATE && !f.startsWith(".agenticale-backups/"));
    check(files.length === 39, "qwen fresh install: 39 files on disk");
    check(files.every((f) => f.startsWith("agents/") || f.startsWith("skills/")), "qwen fresh install: only the agents and skills roots");

    // Profile shapes: the direct role carries the bare model id and the
    // direct-form keys; the codex-routed role carries the pinned executor
    // and none of the rejected keys.
    const explore = await readFile(join(t, "agents", "agenticale-explore.md"), "utf8");
    check(explore.includes("model: qwen3.8-27b"), "qwen fresh install: explore renders the bare model id");
    check(!/executor:/.test(explore), "qwen fresh install: the direct profile has no executor block");
    const review = await readFile(join(t, "agents", "agenticale-review.md"), "utf8");
    check(/^model: qwen4-max$/m.test(review), "qwen fresh install: the alibaba-token-plan review role renders the bare model id");
    check(!/executor:/.test(review), "qwen fresh install: the direct review profile has no executor block");
    check(/maxTurns:/.test(review) && review.includes("disallowedTools:"), "qwen fresh install: the direct review profile keeps the direct-form shape");
    const reviewDeep = await readFile(join(t, "agents", "agenticale-review-deep.md"), "utf8");
    check(/executor:/.test(reviewDeep), "qwen fresh install: review-deep renders the codex executor");
    check(reviewDeep.includes('model=\\"gpt-6.2-sol\\"'), "qwen fresh install: review-deep pins the bare codex model");
    check(reviewDeep.includes('model_reasoning_effort=\\"high\\"'), "qwen fresh install: review-deep pins the codex effort");
    check(!/^model: /m.test(reviewDeep), "qwen fresh install: the codex profile carries no model line");
    check(!/maxTurns:/.test(reviewDeep), "qwen fresh install: the codex profile carries no maxTurns");
    check(!/disallowedTools:/.test(reviewDeep), "qwen fresh install: the codex profile carries no disallowedTools");

    // Idempotent rerun: up to date.
    const r2 = run("install.mjs", ["qwen-install", "--target", t]);
    check(r2.exit === 0, "qwen up-to-date: exits 0");
    check(r2.out.includes("Already up to date."), "qwen up-to-date: reports up to date");

    // A codex-routed coordinator value is refused outright (a silent skip
    // would misreport the coordinator as omitted) and writes nothing to the
    // target.
    const codexCoordinatorMap = join(scratch, "q-codex-coordinator.json");
    await writeFile(codexCoordinatorMap, JSON.stringify({ coordinator: "openai/gpt-6.2-sol#high", explore: "local-llama/qwen3.8-27b#medium" }), "utf8");
    const tcodex = join(scratch, "q-codex-coordinator");
    const rcodex = run("install.mjs", ["qwen-install", "--target", tcodex, "--models", codexCoordinatorMap]);
    check(rcodex.exit !== 0, "qwen codex-coordinator install: a codex-routed coordinator is refused");
    check(rcodex.err.includes("Qwen Code install rejected"), "qwen codex-coordinator install: names the rejection");
    check(rcodex.err.includes("coordinator"), "qwen codex-coordinator install: the message names the coordinator");
    check(!await exists(join(tcodex, STATE)), "qwen codex-coordinator install: no state is written");
    check((await relFiles(tcodex)).length === 0, "qwen codex-coordinator install: nothing is written to the target");

    // The example preset assigns a Qwen-direct coordinator: the install
    // renders it alongside the seven worker roles.
    const tex = join(scratch, "q-example");
    const rex = run("install.mjs", ["qwen-install", "--target", tex, "--models", "example"]);
    check(rex.exit === 0, "qwen example install: exits 0");
    const stateEx = await readQwenState(tex);
    check(stateEx.entries.length === 39, "qwen example install: 39 entries (8 profiles + 31 skill files)");
    const agentsEx = qwenAgents(stateEx);
    check(agentsEx.length === 8 && agentsEx.includes("agenticale-coordinator.md"), "qwen example install: the Qwen-direct coordinator renders");
    const exampleCoordinator = await readFile(join(tex, "agents", "agenticale-coordinator.md"), "utf8");
    check(/^model: qwen4-max$/m.test(exampleCoordinator) && !exampleCoordinator.includes("executor:"), "qwen example install: the coordinator renders the bare model id without an executor");

    // Reinstall with the local preset (no coordinator, no optional routes):
    // the owned coordinator and optional files retire and their entries drop.
    const r3 = run("install.mjs", ["qwen-install", "--target", t, "--models", "local"]);
    check(r3.exit === 0, "qwen local reinstall: exits 0");
    check(r3.out.includes("migrate-remove: agents/agenticale-coordinator.md"), "qwen local reinstall: the coordinator file retires");
    check(r3.out.includes("migrate-remove: agents/agenticale-consult-hard.md"), "qwen local reinstall: the optional consult-hard retires");
    const state3 = await readQwenState(t);
    check(state3.entries.length === 37, "qwen local reinstall: 37 entries (6 profiles + 31 skill files)");
    check(!qwenAgents(state3).includes("agenticale-coordinator.md"), "qwen local reinstall: no coordinator entry in the state");
    check(!(await exists(join(t, "agents", "agenticale-coordinator.md"))), "qwen local reinstall: the coordinator file is gone");

    // --no-model: every role inherits; the configured optional routes retire.
    const r4 = run("install.mjs", ["qwen-install", "--target", t, "--no-model"]);
    check(r4.exit === 0, "qwen no-model install: exits 0");
    const state4 = await readQwenState(t);
    check(state4.entries.length === 37, "qwen no-model install: 37 entries (6 profiles + 31 skill files)");
    const agents4 = qwenAgents(state4);
    check(agents4.length === 6 && agents4.every((a) => PROFILES.includes(a.slice("agenticale-".length, -3))), "qwen no-model install: the six base profiles only");
    const explore4 = await readFile(join(t, "agents", "agenticale-explore.md"), "utf8");
    check(!/^model: /m.test(explore4) && !/executor:/.test(explore4), "qwen no-model install: every profile inherits (no model line, no executor)");

    // A modified owned file refuses the install without --replace and is
    // left in place; --replace backs it up and replaces it.
    const modified = join(t, "agents", "agenticale-implement-hard.md");
    await writeFile(modified, "user-modified\n", "utf8");
    const r5 = run("install.mjs", ["qwen-install", "--target", t]);
    check(r5.exit !== 0, "qwen collision: a modified file refuses the install without --replace");
    check(r5.err.includes("Differing content already exists at:"), "qwen collision: names the collision");
    check((await readFile(modified, "utf8")) === "user-modified\n", "qwen collision: the modified file is left in place");
    const r6 = run("install.mjs", ["qwen-install", "--target", t, "--replace"]);
    check(r6.exit === 0, "qwen replace: --replace exits 0");
    check(r6.out.includes("backup created"), "qwen replace: backs up before replacing");
    check((await readFile(modified, "utf8")) !== "user-modified\n", "qwen replace: the modified file is replaced");

    // Uninstall removes owned, unmodified files and the state; a modified
    // owned file and user files survive.
    await writeFile(modified, "user-modified again\n", "utf8");
    const userAgent = join(t, "agents", "my-own-agent.md");
    await writeFile(userAgent, "mine\n", "utf8");
    const r7 = run("install.mjs", ["qwen-uninstall", "--target", t, "--dry-run"]);
    check(r7.exit === 0, "qwen uninstall dry-run: exits 0");
    check(r7.out.includes("preserve-modified: agents/agenticale-implement-hard.md"), "qwen uninstall dry-run: reports the modified file");
    check(await exists(join(t, STATE)), "qwen uninstall dry-run: changes nothing");
    const r8 = run("install.mjs", ["qwen-uninstall", "--target", t]);
    check(r8.exit === 0, "qwen uninstall: exits 0");
    check(!await exists(join(t, STATE)), "qwen uninstall: removes the state");
    check(!await exists(join(t, "agents", "agenticale-explore.md")), "qwen uninstall: removes owned agent files");
    check((await readFile(modified, "utf8")) === "user-modified again\n", "qwen uninstall: preserves the modified file");
    check((await readFile(userAgent, "utf8")) === "mine\n", "qwen uninstall: leaves user agents untouched");
    check(!await exists(join(t, "skills", "work", "SKILL.md")), "qwen uninstall: removes owned skill files");

    // Uninstall with no (or foreign, or malformed) state refuses.
    const r9 = run("install.mjs", ["qwen-uninstall", "--target", t]);
    check(r9.exit !== 0, "qwen uninstall without state: refuses");
    const foreign = join(scratch, "q-foreign");
    await mkdir(join(foreign, "agents"), { recursive: true });
    await writeFile(join(foreign, STATE), JSON.stringify({ schema: 7, package: PACKAGE, mode: "copy", installedAt: new Date().toISOString(), entries: [] }, null, 2));
    const rf1 = run("install.mjs", ["qwen-install", "--target", foreign]);
    check(rf1.exit !== 0, "qwen foreign state: install refuses another package's state");
    const rf2 = run("install.mjs", ["qwen-uninstall", "--target", foreign]);
    check(rf2.exit !== 0, "qwen foreign state: uninstall refuses another package's state");
    const malformed = join(scratch, "q-malformed");
    await mkdir(malformed, { recursive: true });
    await writeFile(join(malformed, STATE), "{ not json", "utf8");
    const rm1 = run("install.mjs", ["qwen-uninstall", "--target", malformed]);
    check(rm1.exit !== 0, "qwen malformed state: uninstall refuses");

    // A qwen state carrying an unexpected agent entry is refused.
    const bad = join(scratch, "q-bad-entry");
    const rb0 = run("install.mjs", ["qwen-install", "--target", bad, "--no-model"]);
    check(rb0.exit === 0, "qwen bad-entry fixture: the fresh install exits 0");
    const badState = await readQwenState(bad);
    badState.entries.push({ path: "agents/agenticale-rogue.md", kind: "file", digest: digest(Buffer.from("x")) });
    await writeFile(join(bad, STATE), JSON.stringify(badState, null, 2), "utf8");
    const rb1 = run("install.mjs", ["qwen-install", "--target", bad]);
    check(rb1.exit !== 0, "qwen state with an unexpected profile: refused");

    // State hardening: a duplicate path and a missing skill SKILL.md entry
    // are both refused.
    const tdup = join(scratch, "q-dup");
    const rd0 = run("install.mjs", ["qwen-install", "--target", tdup, "--no-model"]);
    check(rd0.exit === 0, "qwen duplicate fixture: the fresh install exits 0");
    const dupState = await readQwenState(tdup);
    dupState.entries.push({ path: "skills/work/SKILL.md", kind: "file", digest: digest(Buffer.from("x")) });
    await writeFile(join(tdup, STATE), JSON.stringify(dupState, null, 2), "utf8");
    const rd1 = run("install.mjs", ["qwen-uninstall", "--target", tdup]);
    check(rd1.exit !== 0, "qwen state with a duplicate path: uninstall refuses");
    const tsk = join(scratch, "q-noskill");
    const rs0 = run("install.mjs", ["qwen-install", "--target", tsk, "--no-model"]);
    check(rs0.exit === 0, "qwen SKILL.md fixture: the fresh install exits 0");
    const skillState = await readQwenState(tsk);
    skillState.entries = skillState.entries.filter((e) => e.path !== "skills/work/SKILL.md");
    await writeFile(join(tsk, STATE), JSON.stringify(skillState, null, 2), "utf8");
    const rs1 = run("install.mjs", ["qwen-uninstall", "--target", tsk]);
    check(rs1.exit !== 0, "qwen state missing a skill SKILL.md: uninstall refuses");

    // A symlinked agents root is refused even by a dry run: a kept or
    // planned file under a linked ancestor would be recorded as owned.
    const tlink = join(scratch, "q-link");
    const linkTarget = join(scratch, "q-link-ext");
    await mkdir(linkTarget, { recursive: true });
    await mkdir(tlink, { recursive: true });
    await symlink(linkTarget, join(tlink, "agents"), "dir");
    const rl1 = run("install.mjs", ["qwen-install", "--target", tlink, "--dry-run", "--no-model"]);
    check(rl1.exit !== 0, "qwen symlinked agents root: the dry run refuses");
    check(rl1.err.includes("linked ancestor"), "qwen symlinked agents root: names the linked ancestor");

    // A target inside this checkout is refused (no files are created).
    const rIn = run("install.mjs", ["qwen-install", "--target", join(repo, ".qwen")]);
    check(rIn.exit !== 0, "qwen target inside the checkout: refused");
  }

  console.log(`Installer tests passed: ${assertions} assertions.`);
} finally {
  await rm(scratch, { recursive: true, force: true });
}
