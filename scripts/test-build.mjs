#!/usr/bin/env node

import { createHash } from "node:crypto";
import { mkdtemp, mkdir, readFile, readdir, rm, symlink, writeFile, cp, realpath } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, relative, resolve, sep } from "node:path";
import { spawnSync } from "node:child_process";
import assert from "node:assert/strict";

const repository = resolve(import.meta.dirname, "..");
const build = join(repository, "scripts", "build.mjs");
const autonomousHelper = "agenticale-autonomous/autonomous-state.mjs";
const scratch = await mkdtemp(join(tmpdir(), "agenticale-build-test-"));
let assertions = 0;

function check(condition, label) {
  assert.ok(condition, label);
  assertions += 1;
}

function markdownSection(body, heading) {
  const lines = body.split("\n");
  const start = lines.indexOf(heading);
  if (start === -1) return "";
  const nextHeading = new RegExp(`^#{1,${heading.indexOf(" ")}} `);
  const content = lines.slice(start + 1);
  const end = content.findIndex((line) => nextHeading.test(line));
  return (end === -1 ? content : content.slice(0, end)).join("\n");
}

const promptText = (text) => text.trim().replace(/\s+/g, " ");

function portable(path) {
  return path.split(sep).join("/");
}

// Returns sorted absolute file paths under a directory.
async function listFiles(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  const nested = await Promise.all(entries.filter((entry) => entry.isDirectory()).map((entry) => listFiles(join(directory, entry.name))));
  return [...entries.filter((entry) => entry.isFile()).map((entry) => join(directory, entry.name)), ...nested.flat()].sort();
}

// Sorted portable paths relative to `base`.
async function listRelative(base) {
  return (await listFiles(base)).map((path) => portable(relative(base, path))).sort();
}

function hash(content) {
  return createHash("sha256").update(content).digest("hex");
}

async function readText(path) {
  return readFile(path, "utf8");
}

async function buildFixture(name, args = [], { env, cwd } = {}) {
  const root = join(scratch, name);
  // Run from the repository root by default: the packaged flat model config
  // resolves relative to the build's working directory.
  const result = spawnSync(process.execPath, [build, "--output", root, ...args], {
    encoding: "utf8",
    env: env ? { ...process.env, ...env } : process.env,
    cwd: cwd ?? repository,
  });
  check(result.status === 0, `${name} build exits 0${result.status === 0 ? "" : ` (stderr: ${result.stderr.trim()})`}`);
  if (result.status !== 0) console.error(result.stdout, result.stderr);
  return {
    root,
    pluginRoot: join(root, "plugin", "agenticale"),
    standaloneRoot: join(root, "standalone", ".agents", "skills"),
    openCodeRoot: join(root, "opencode"),
    qwenCodeRoot: join(root, "qwen-code"),
    buildState: join(root, ".agenticale-build.json"),
  };
}

const BASE_ROLES = ["consult", "explore", "implement", "implement-hard", "review", "review-deep"];
const ALL_ROLES = ["consult", "consult-hard", "explore", "implement", "implement-hard", "review", "review-deep"];

// The exact example preset acceptance: one primary coordinator plus seven
// workers, each with its exact provider/model#variant value.
const EXAMPLE_ASSIGNMENTS = {
  coordinator: "alibaba-token-plan/qwen4-max#high",
  autonomous: "local-llama/qwen3.8-27b#medium",
  explore: "local-llama/qwen3.8-27b#low",
  implement: "local-llama/qwen3.8-27b#medium",
  "implement-hard": "alibaba-token-plan/qwen3.8-flash#medium",
  review: "alibaba-token-plan/qwen4-max#high",
  "review-deep": "openai/gpt-6.2-sol#high",
  "consult-hard": "openai/gpt-6.2-sol#high",
  consult: "alibaba-token-plan/qwen4-max#high",
};

try {
  // Default build: three output roots, correct shapes and file counts.
  const fixture = await buildFixture("default");
  const pluginRel = await listRelative(fixture.pluginRoot);
  const standaloneRel = await listRelative(fixture.standaloneRoot);
  const openCodeRel = await listRelative(fixture.openCodeRoot);

  check(pluginRel.length === 32, "plugin bundle has 32 files (manifest + 31 skill files)");
  check(standaloneRel.length === 31, "standalone bundle has 31 skill files");
  check(openCodeRel.length === 44, "OpenCode bundle has 44 files (9 profiles + 3 commands + 31 skill files + state helper)");
  const qwenRel = await listRelative(fixture.qwenCodeRoot);
  check(![pluginRel, standaloneRel, qwenRel].some((paths) => paths.some((path) => path.endsWith("autonomous-state.mjs"))),
    "the Autonomous helper is not distributed in the plugin, standalone or Qwen Code bundles");
  check(openCodeRel.includes(autonomousHelper)
    && (await readFile(join(fixture.openCodeRoot, autonomousHelper))).equals(await readFile(join(repository, "adapters/opencode/autonomous-state.mjs"))),
    "the default OpenCode build ships the exact authored helper");
  check(qwenRel.length === 38, "Qwen Code bundle has 38 files (7 flat profiles + 31 skill files)");
  check(JSON.stringify(await listRelative(join(fixture.qwenCodeRoot, "skills"))) === JSON.stringify(standaloneRel), "Qwen Code bundle ships the exact five-skill inventory (file set identical to the standalone bundle)");

  // No routing artifact ships in any output root (the flat model config is a
  // build-time input only; nothing routing-shaped is materialized). The
  // retired starter location stays banned; the current preferences starter
  // ships only under configure/references/ (asserted positively below).
  for (const [label, rel, prefix] of [["plugin", pluginRel, "skills/"], ["standalone", standaloneRel, ""], ["opencode", openCodeRel, "skills/"], ["qwen-code", qwenRel, "skills/"]]) {
    check(!rel.some((path) => path.endsWith("routing.json")), `${label} bundle ships no routing.json`);
    check(!rel.includes(`${prefix}work/references/preferences.example.md`), `${label} bundle ships no retired work/references/preferences.example.md`);
    check(!rel.some((path) => path.endsWith("scripts/routing.mjs")), `${label} bundle ships no routing.mjs`);
  }

  // The preferences starter is authored once at the repository root and
  // packaged verbatim into every output install-relative; the packaged
  // configure SKILL.md link is repointed at that copy while the authored
  // skill keeps the source-checkout link.
  const authoredStarter = await readText(join(repository, "examples", "preferences.example.md"));
  const authoredConfigure = await readText(join(repository, "skills", "configure", "SKILL.md"));
  check(authoredConfigure.includes("[examples/preferences.example.md](../../examples/preferences.example.md)"), "authored configure skill keeps the source-checkout starter link");
  const autonomousStarter = authoredStarter.split("\n## Autonomous\n")[1] ?? "";
  check(/<!-- - Default delivery: auto -->/.test(autonomousStarter)
    && /<!-- - Allow Autonomous local commits: \/absolute\/path\/to\/checkout -->/.test(autonomousStarter)
    && /<!-- - Allow Autonomous direct pushes: github\.com\/OWNER\/REPO#refs\/heads\/main -->/.test(autonomousStarter)
    && /<!-- - Allow Autonomous PR delivery: .*#refs\/heads\/feat\/csv-export -> .*#refs\/heads\/main -->/.test(autonomousStarter)
    && !/^- (?:Default delivery:|Allow Autonomous )/m.test(autonomousStarter),
    "the starter ships commented checkout and exact-ref examples, with no active Autonomous defaults or grants");
  check(authoredConfigure.includes("Leave any `## Autonomous` section untouched."),
    "Configure does not propose or save Autonomous preferences");
  for (const [label, root, prefix] of [["plugin", fixture.pluginRoot, "skills/"], ["standalone", fixture.standaloneRoot, ""], ["opencode", fixture.openCodeRoot, "skills/"]]) {
    const starterPath = `${prefix}configure/references/preferences.example.md`;
    check((await listRelative(root)).includes(starterPath), `${label} bundle ships the packaged preferences starter`);
    check((await readText(join(root, starterPath))) === authoredStarter, `${label} packaged starter is verbatim the authored root starter`);
    const configureSkill = await readText(join(root, `${prefix}configure`, "SKILL.md"));
    check(configureSkill.includes("[preferences.example.md](references/preferences.example.md)"), `${label} configure skill links the starter install-relative`);
    check(!configureSkill.includes("](../../examples/preferences.example.md)"), `${label} configure skill carries no source-checkout starter link`);
  }

  // Plugin root: manifest + five skills.
  check(pluginRel.includes("plugin.json"), "plugin bundle has plugin.json");
  for (const name of ["work", "review", "pull-request-description", "source-code-lookup", "configure"]) {
    check(pluginRel.includes(`skills/${name}/SKILL.md`), `plugin bundle ships ${name}/SKILL.md`);
  }
  check(pluginRel.includes("skills/work/scripts/session-stats.mjs"), "plugin bundle ships skills/work/scripts/session-stats.mjs");
  const manifest = JSON.parse(await readText(join(fixture.pluginRoot, "plugin.json")));
  check(manifest.name === "agenticale", "plugin manifest name is agenticale");
  check(typeof manifest.$schema === "string" && manifest.$schema.length > 0, "plugin manifest declares a schema");
  check(!pluginRel.some((path) => path.includes("/skills/work-mode/")), "plugin bundle ships no retired skills");

  // Standalone root: the five skill folders only, no agents/ or commands/.
  const standaloneTop = new Set(standaloneRel.map((path) => path.split("/")[0]));
  check(JSON.stringify([...standaloneTop].sort()) === JSON.stringify(["configure", "pull-request-description", "review", "source-code-lookup", "work"]), "standalone bundle has exactly the five skill folders");
  check(!standaloneRel.some((path) => ["agents", "commands"].includes(path.split("/")[0])), "standalone bundle has no top-level agents/ or commands/");
  check(standaloneRel.includes("work/scripts/session-stats.mjs"), "standalone bundle ships work/scripts/session-stats.mjs");

  // OpenCode root: all seven worker profiles plus the coordinator — the
  // packaged default config lists every role and assigns the coordinator.
  const profileNames = openCodeRel.filter((path) => path.startsWith("agents/agenticale/")).map((path) => path.split("/").pop().replace(".md", ""));
  check(JSON.stringify([...profileNames].sort()) === JSON.stringify([...ALL_ROLES, "coordinator", "autonomous"].sort()), "OpenCode bundle has exactly nine profiles (seven workers plus two primary agents)");
  check(openCodeRel.includes("agents/agenticale/coordinator.md"), "default OpenCode bundle renders the coordinator profile");
  check(openCodeRel.includes("agents/agenticale/consult-hard.md") && !openCodeRel.includes("agents/agenticale/implement-easy.md"), "default OpenCode bundle renders the optional worker profiles the packaged config lists");

  // OpenCode command entries: thin launchers for the explicit-only skills.
  check(openCodeRel.includes("commands/work.md") && openCodeRel.includes("commands/review.md") && openCodeRel.includes("commands/configure.md"), "OpenCode bundle has the three command entries");
  check(openCodeRel.includes("skills/work/scripts/session-stats.mjs"), "OpenCode bundle ships skills/work/scripts/session-stats.mjs");
  const workCommand = await readText(join(fixture.openCodeRoot, "commands", "work.md"));
  check(workCommand.includes("`work`") && workCommand.includes("$ARGUMENTS"), "work command loads the work skill by exact ID and passes $ARGUMENTS");
  const reviewCommand = await readText(join(fixture.openCodeRoot, "commands", "review.md"));
  check(reviewCommand.includes("`review`") && reviewCommand.includes("$ARGUMENTS"), "review command loads the review skill by exact ID and passes $ARGUMENTS");
  const configureCommand = await readText(join(fixture.openCodeRoot, "commands", "configure.md"));
  check(configureCommand.includes("`configure`") && configureCommand.includes("$ARGUMENTS"), "configure command loads the configure skill by exact ID and passes $ARGUMENTS");
  // The packaged default config assigns the coordinator: the two workflow
  // commands bind it in the current session; the configure command stays a
  // caller-session launcher.
  for (const [name, text] of [["work", workCommand], ["review", reviewCommand]]) {
    check(/^agent: agenticale\/coordinator$/m.test(text) && /^subagent: false$/m.test(text), `default ${name} command binds agenticale/coordinator with subagent: false`);
  }
  check(!/^agent:/m.test(configureCommand) && !/^subagent:/m.test(configureCommand), "default configure command stays a caller-session launcher despite the packaged coordinator");

  // Default models render per role from the packaged flat model config as
  // one provider/model#variant model line (no separate reasoningEffort).
  const defaultModels = JSON.parse(await readText(join(repository, "adapters", "opencode", "models.json")));
  for (const role of ALL_ROLES) {
    const text = await readText(join(fixture.openCodeRoot, "agents", "agenticale", `${role}.md`));
    check(text.includes(`model: ${defaultModels[role]}`), `${role} profile renders the flat config model line ${defaultModels[role]}`);
    check(!/^reasoningEffort:/m.test(text), `${role} profile has no separate reasoningEffort line`);
  }
  const packagedCoordinator = await readText(join(fixture.openCodeRoot, "agents", "agenticale", "coordinator.md"));
  check(packagedCoordinator.includes(`model: ${defaultModels.coordinator}`) && packagedCoordinator.includes("mode: all"), "default coordinator profile renders the packaged model line in primary mode");
  const packagedAutonomous = await readText(join(fixture.openCodeRoot, "agents", "agenticale", "autonomous.md"));
  check(packagedAutonomous.includes(`model: ${defaultModels.autonomous}`), "default autonomous profile renders its independent packaged model line");
  check(!packagedAutonomous.includes(`model: ${defaultModels.coordinator}`), "default autonomous profile does not reuse the coordinator model");
  const stripFrontmatter = (text) => text.replace(/^---\n[\s\S]*?\n---\n/, "");
  const autonomousBody = stripFrontmatter(packagedAutonomous).trim();
  const authoredAutonomous = (await readText(join(repository, "adapters", "opencode", "autonomous.md"))).replace(/\r\n?/g, "\n").trim();
  check(autonomousBody === authoredAutonomous.replace("@@AUTONOMOUS_STATE_HELPER@@", "null"),
    "staging output renders the complete parent instructions without claiming an installed helper path");

  // Pin key instructions in the rendered prompts, not live agent behavior.
  const autonomousContract = promptText(autonomousBody);
  const autonomousSection = (heading) => promptText(markdownSection(autonomousBody, heading));
  const memory = autonomousSection("## Project memory");
  check(memory.includes("Never search the worktree, PATH, other profiles")
    && memory.includes("`.agenticale-install.json`")
    && memory.includes("digests match those entries")
    && memory.includes("Do not run a preserved leftover file after omission"),
    "the dispatcher requires the exact installed and inventoried helper rather than searching for executable code");
  check(memory.includes("Keep the exact goal text and every agreed goal criterion")
    && memory.includes("Record explicit user steering separately")
    && memory.includes("For a stale revision, reread and reconcile rather than replaying the update"),
    "the dispatcher preserves goal criteria and fails closed on stale replacement data");
  const userControl = autonomousSection("## User control");
  check(userControl.includes("no storage creation even when absent, and no dispatch")
    && userControl.includes("in human-readable form, not a raw JSON dump"),
    "status is read-only even for an absent goal and remains human-readable");
  const intervention = autonomousSection("### Respond to disruptive side effects");
  const outcomes = autonomousSection("## Milestone outcomes");
  const assessmentEvidence = autonomousSection("## Assessment evidence");
  const execution = autonomousSection("## Execution loop");
  const reconciliation = autonomousSection("## Interruption and reconciliation");
  const retry = autonomousSection("## Quota retry boundary");
  const coordinatorBody = stripFrontmatter(packagedCoordinator);
  const coordinatorReports = promptText(markdownSection(coordinatorBody, "## Milestone reports under Autonomous"));
  const coordinatorIntervention = promptText(markdownSection(coordinatorBody, "## Disruptive side effects under Autonomous"));
  const [specialistStop, coordinatorStop = ""] = coordinatorIntervention.split("When you receive a new restriction");
  check(/\*\*Pause:\*\* Stop new dispatches and Git\/hosting writes.*An active child or operation may still finish/.test(userControl)
    && /\*\*Pause after this task:\*\* Finish just that task's acceptance and authorized delivery/.test(userControl)
    && /\*\*Immediate intervention:\*\* .*at once\. Do not wait for a task boundary/.test(userControl),
    "Autonomous distinguishes pause, pause after task, and immediate intervention");
  check(/1\. Immediately suspend the affected activity and equivalent commands or tools across the run.*restriction in terms of the observed effect.*Record the restriction as steering in the existing plan immediately after suspension\. In the same update, identify affected children and operations that may still be running and mark their termination unconfirmed\. Do this before relaying the restriction, requesting a stop or waiting for termination evidence\..*2\. Relay the restriction to active descendants where supported/.test(intervention),
    "Autonomous suspends run-wide and records the restriction and unconfirmed stops in one plan update before relay, stop requests or awaiting evidence");
  check(/2\. Relay the restriction.*Request a stop for affected children and operations where the runtime supports it.*Terminate only processes verified to belong to this run.*A stop request is not confirmed termination: check available evidence that the affected work, including descendant operations, has stopped.*Update each stop status in the plan only when termination is confirmed/.test(intervention)
    && intervention.includes("retain the steering restriction even after termination is confirmed")
    && intervention.includes("Report any unsupported relay or stop control and what remains unconfirmed")
    && intervention.includes("Do not start overlapping work while termination is uncertain"),
    "Autonomous limits termination to run-owned processes and accounts for unavailable controls and uncertain stops");
  check(intervention.includes("Continue safe unaffected work within the existing scope and gates")
    && intervention.includes("Mark blocked checks as unchecked")
    && intervention.includes("require evidence that the proposed setup isolates the observed effect or explicit user agreement")
    && intervention.includes("Report observations separately from suspected causes")
    && intervention.includes("Do not assert a specific defect or promise that a different host fixes the issue without evidence"),
    "Autonomous continues safely without waiving evidence, guessing a cause, or assuming a setup change fixes it");
  check(execution.includes("including planning, execution, assessment, retries and dispatches after resume")
    && /^On resume, reread the plan first\. Restore recorded effect-based restrictions and reconcile any unconfirmed stops.*Before continuing, check for running children/.test(reconciliation)
    && reconciliation.includes("Keep overlapping work on hold until termination is confirmed and recorded")
    && retry.includes("the latest restrictions in the packet")
    && specialistStop.includes("your own actions, including direct checks in planning and assessment")
    && specialistStop.includes("every specialist packet, including review, remediation and retries"),
    "Restrictions reach every coordinator and specialist packet, including resumed and retried work and assessments");
  check(specialistStop.includes("Give specialists the following instructions in every packet, even when there are no known restrictions or unconfirmed stops")
    && /Whether you first observe a disruptive effect or are notified of the effect or its restriction, immediately suspend the affected activity and equivalent ways of doing it, including indirect commands\. Do not wait for a stop order/.test(specialistStop)
    && /Request a stop for your own affected operations where supported\. Terminate only processes verified to belong to this run\. Check available evidence that each affected operation actually stopped/.test(specialistStop)
    && /Report the effect-based restriction and stop status, including unavailable controls and what remains unconfirmed, to the coordinator at the first supported opportunity, without waiting for confirmation/.test(specialistStop),
    "Every specialist packet requires immediate first-observer suspension, stop requests, confirmation checks and prompt reporting");
  check(/Do not start overlapping work until termination is confirmed\. Keep the restriction in force after confirmation and do not restart the affected activity until the coordinator relays clearance from Autonomous/.test(specialistStop),
    "Specialists retain restrictions after termination and require Autonomous restart clearance via the coordinator");
  check(coordinatorStop.includes("stop your affected checks and equivalent activity immediately")
    && coordinatorStop.includes("Relay the effect-based restriction to active specialists where supported")
    && coordinatorStop.includes("request a stop for affected work where supported")
    && coordinatorStop.includes("Check whether affected work actually stopped; a stop request is not confirmation")
    && coordinatorStop.includes("Terminate only processes verified to belong to this run")
    && coordinatorStop.includes("Do not start overlapping work while termination is uncertain")
    && /Report the effect-based restriction to the parent at the first supported opportunity, without waiting for confirmation\. Separate observations from suspected causes, identify unavailable controls, unconfirmed stops and unchecked criteria, and report later confirmation/.test(coordinatorStop)
    && coordinatorStop.includes("the parent must confirm evidence of isolation or explicit user agreement first"),
    "Coordinators take the same precautions for active specialists and leave restart decisions to the parent");
  check(intervention.includes("if a headless browser captures the cursor, preserve “the cursor must remain available” and suspend browser work, including tests that launch a browser indirectly")
    && intervention.includes("Headless mode is not evidence of isolation. If stopping is unsupported, report that and keep potentially overlapping work on hold.")
    && coordinatorStop.includes("inspect an existing screenshot without launching a browser if reading it is safe"),
    "The cursor example suspends headless browser work despite unsupported stop and allows safe existing screenshot inspection");

  const milestoneRows = markdownSection(autonomousBody, "## Milestone outcomes").split("\n").filter((line) => /^\| [A-Z]/.test(line)).slice(1);
  assert.deepEqual(milestoneRows.map((line) => line.split("|")[1].trim()),
    ["Planned", "In progress", "Implemented", "Passed", "Gaps", "Incomplete", "Blocked"]);
  check(/Planned \| Scope agreed.*In progress \| Work started\. Reconcile.*Implemented \| Tasks accepted\. Obtain an independent assessment.*Passed \| Evidence satisfies the agreed criteria at the assessed revision.*Gaps \| Evidence identifies a defect.*Incomplete \| Required evidence is missing.*Blocked \| Record the dependency/.test(outcomes)
    && outcomes.includes("in the plan, phase packets, task reports, assessment, progress summaries and recovery"),
    "Autonomous uses seven distinct milestone outcomes from planning to recovery");
  check(/For each milestone keep the agreed scope, exclusions, hard dependencies, outstanding human decisions .*ordered tasks, acceptance criteria, evidence, outcomes and next safe action/.test(memory)
    && /milestone scope and exclusions, hard dependencies, outstanding decisions, acceptance criteria, current outcomes, and relevant evidence to each child/.test(execution)
    && /Feedback that would be useful but does not gate a task need not stop it.*independent, authorized work within the agreed scope only when safe.*existing pause, checkout, review, acceptance and delivery gates/.test(outcomes)
    && /hard dependencies and decisions that gate work from useful non-gating feedback/.test(coordinatorReports),
    "Autonomous and the coordinator track the boundary and continue only with safe, independent, authorized work under existing gates");
  check(/report the milestone outcome, task readiness for acceptance.*provenance, review verdict, unchecked criteria and blockers/.test(execution)
    && /Report \*\*In progress\*\* work.*ready for parent acceptance.*Do not claim \*\*Implemented\*\* before the parent accepts the milestone tasks/.test(coordinatorReports)
    && /status and progress summaries.*Implemented; task commits pushed to the feature branch; independent assessment pending" is not \*\*Passed\*\*/.test(outcomes)
    && /Do not replay accepted work or infer \*\*Passed\*\* from a verified push.*accepted and pushed but not assessed, resume at independent assessment/.test(reconciliation),
    "task readiness, milestone acceptance and verified delivery remain distinct in reports and recovery, including a pushed but unassessed milestone");
  check(/\*\*Gaps\*\* and \*\*Incomplete\*\* can coexist.*interrupted export check revealed a broken column order and left encoding unchecked.*Do not turn an unchecked criterion into a defect or a pass/.test(outcomes)
    && /Return \*\*Passed\*\* only if evidence satisfies all agreed criteria at the assessed revision.*\*\*Gaps\*\* for defects and \*\*Incomplete\*\* for missing verification; report both if both apply/.test(coordinatorReports)
    && /Address \*\*Gaps\*\* with targeted remediation and \*\*Incomplete\*\* with outstanding verification, preserving both when they coexist.*do not open a PR on a non-passing assessment/.test(execution)
    && /Keep known defects \(\*\*Gaps\*\*\) and missing verification \(\*\*Incomplete\*\*\) visible until addressed/.test(reconciliation),
    "a confirmed defect and interrupted verification get separate actions, persist through resume, and cannot yield a passing assessment");
  check(/criterion it supports: the tested revision or exact reviewed working-tree content before commit, relevant environment .*command or procedure, result, and artifact provenance/.test(assessmentEvidence)
    && /criterion, tested revision or exact working-tree content, relevant environment, command or procedure, result and artifact provenance \(producer, run and location\)/.test(coordinatorReports)
    && /independently inspect whether prior evidence applies.*Label evidence reused after independent inspection separately from results you reproduced.*Reproduce uncertain or high-risk claims only where allowed and safe/.test(coordinatorReports),
    "evidence records its provenance and a fresh assessor distinguishes independent reuse from reproduction");
  check(/inspect a screenshot whose generating run and environment are known and whose content matches the assessed revision, if reading it is safe/.test(assessmentEvidence)
    && /A stale screenshot from a different result or an unattributed screenshot needs fresh evidence; if restrictions forbid the needed check and no safe evidence is available, report \*\*Incomplete\*\*, not \*\*Passed\*\*/.test(assessmentEvidence)
    && /A screenshot with a known source that matches the assessed revision can support a finding; a stale or unattributed screenshot cannot establish it/.test(coordinatorReports),
    "an applicable screenshot may support a finding, but stale, unattributed or missing evidence cannot justify a pass");
  check(/Run mandatory project checks as required\. Reuse never replaces those checks, fresh specialist review for product changes, or independent whole-goal assessment/.test(assessmentEvidence)
    && /Require fresh specialist review for product changes and run mandatory project checks as required/.test(coordinatorReports)
    && /Reuse never substitutes for mandatory checks, fresh specialist review or the independent whole-goal assessment/.test(coordinatorReports),
    "evidence reuse preserves mandatory project checks, fresh specialist review and independent whole-goal assessment");

  check(/Start local.*Start trunk.*Start PR.*Start auto.*longer natural-language/.test(autonomousContract)
    && /`ask`.*`auto`.*are selection strategies, never delivery modes or authorization/.test(autonomousContract),
    "Autonomous recognizes short starts and longer steering; ask and auto are not delivery modes");
  check(/1\. An explicit user choice.*2\. An advisory line in applicable project `AGENTS.md`.*3\. The user's home-scoped.*`- Default delivery: auto`.*4\. `local` if no choice or default is set/.test(autonomousContract),
    "Autonomous new-goal precedence is explicit choice, project advice, personal default, then local");
  check(/restrictions always take precedence over preferences and grants/.test(autonomousContract)
    && /A project can recommend a mode and target, never grant permission/.test(autonomousContract)
    && /Require clear authorization for local task commits in every mode.*`Start` or `Start <mode or strategy>`, or a default, is not permission to write/.test(autonomousContract),
    "Autonomous separates choice from local and remote write authority and honors restrictions");
  check(/Read grants only from active lines under `## Autonomous` in the real `~\/\.agenticale\/preferences\.md` outside project control\. Reject a symlinked/.test(autonomousContract)
    && /local grant is independent of the default and remote grants/.test(autonomousContract)
    && /Allow Autonomous local commits: \/absolute\/path\/to\/checkout/.test(autonomousContract)
    && /Match the literal grant value to the verified canonical absolute Git worktree root.*current registered worktree.*identity cannot be verified/.test(autonomousContract)
    && /No relative paths, aliases, globs, prefix matches or inherited scope for other checkouts or linked worktrees/.test(autonomousContract)
    && /authorizes only local commits of accepted tasks.*not branch creation, pushes or PRs/.test(autonomousContract),
    "only a verified exact checkout grant from the trusted personal file can pre-authorize local task commits");
  check(/Allow Autonomous direct pushes: .*#refs\/heads\/main/.test(autonomousContract)
    && /Allow Autonomous PR delivery: .*#refs\/heads\/feat\/csv-export -> .*#refs\/heads\/main/.test(autonomousContract)
    && /Match the action and exact credential-free host\/repository and full refs/.test(autonomousContract)
    && /Do not accept wildcards, remote aliases, unscoped or unverifiable grants, or use a remote grant to authorize local task commits/.test(autonomousContract),
    "remote grants are separate and scoped to exact actions, repositories and refs in the personal file");
  check(/new PR goal without an explicitly specified head ref.*matching the independently resolved push repository and PR base before generating a branch name/.test(autonomousContract)
    && /If the winning PR choice supplies no base ref, use the verified live default branch of the intended base repository/.test(autonomousContract)
    && /exactly one matching head is verified available.*If more than one head could qualify or availability is uncertain, ask/.test(autonomousContract)
    && /Never substitute a granted branch for an explicitly requested one or broaden a grant to cover a generated name/.test(autonomousContract),
    "a single available exact PR head grant can supply a new goal's head, never an ambiguous or substituted head");
  check(/Use `auto` only when the user or personal default opts in/.test(autonomousContract)
    && /no configured remote, resolve to `local` if local commits are authorized; otherwise ask/.test(autonomousContract)
    && /live default branch as a full ref from authoritative host metadata or the remote's advertised symbolic HEAD, not from a local tracking ref, the current branch or a conventional name/.test(autonomousContract)
    && /requires a PR, resolve to `pr` only with a valid route targeting that exact default branch as base and authorization for all required actions; otherwise ask, not `trunk`/.test(autonomousContract)
    && /direct pushes are verified to be allowed there, resolve to `trunk` only if the current branch matches the verified default ref, the push destination is that exact repository and ref, and all required actions are authorized/.test(autonomousContract)
    && /If the current branch differs, ask; never switch to the default branch/.test(autonomousContract)
    && /destination, default branch or protection is unknown or conflicting, a required permission is missing.*use `ask`/.test(autonomousContract)
    && /Explicitly requested current-branch pushes still use the named current-branch target and its rules/.test(autonomousContract),
    "auto follows the verified remote default or asks; explicit current-branch pushes keep their own target");
  const autonomousFrontmatter = packagedAutonomous.split("\n---\n", 1)[0];
  check(/^mode: primary$/m.test(autonomousFrontmatter) && !/action: question/.test(autonomousFrontmatter)
    && /parent uses OpenCode's native `question` picker.*Offer only relevant, available named modes \(Local, Trunk, PR\).*Recommend one of those options based on the actual checkout.*explicitly authorizes just those actions and targets for this goal/.test(autonomousContract)
    && /When not using `ask`, skip the picker if the selected route is verified and every required action and target is already authorized/.test(autonomousContract)
    && /announce the concrete choice, why it was selected and the exact targets/.test(autonomousContract),
    "Autonomous can ask with the native picker, confirm concrete actions for the goal, and announce the decision");
  check(/Reuse the recorded choice and destination on resume.*new explicit authorization for a change in delivery/.test(autonomousContract),
    "Autonomous persists project delivery and does not infer a new target on resume");
  check(/Record which grants were relied on and their verified scope\. Before writing, revalidate the scope and continued validity of relied-on grants/.test(autonomousContract),
    "Autonomous records and revalidates relied-on grants before writes");
  check(/reconcile any pending operation read-only against its original destination.*don't apply changed defaults.*if permission is lost, stop without silently changing the mode.*Do not silently publish earlier local commits/i.test(autonomousContract),
    "changed defaults, lost permission and pending delivery do not silently retarget or publish prior work");
  check(/Status and plan are read-only with respect to Git and hosting.*no branch creation, commits, pushes or PRs/.test(autonomousContract)
    && /Never create a worktree automatically/.test(autonomousContract),
    "Autonomous plan/status cannot mutate Git or host; execution uses the existing checkout");
  check(/no child may stage, commit, change branches, make any other Git or hosting writes/.test(autonomousContract)
    && /Only the parent performs authorized Git and hosting writes/.test(autonomousContract),
    "Autonomous delegates work but not delivery writes");
  check(/Push each accepted changed task directly to the current branch.*Direct pushes require explicit authorization for that exact repository and branch/.test(autonomousContract)
    && /Create a new feature branch from the current HEAD in this checkout/.test(autonomousContract)
    && /Require a clean index and working tree for a no-change result.*confirm that task's push before starting another task or assessment.*Tasks without changes only record their outcome; do not commit or push/.test(autonomousContract),
    "Autonomous supports direct and new-feature-branch pushes one accepted change at a time, never for no-ops");
  const commitGate = autonomousSection("## Task commit gate");
  const pushGate = autonomousSection("### Task push");
  const prGate = autonomousSection("### PR creation");
  check(/Use the task commit gate for every accepted change, including documentation-only tasks/.test(execution)
    && /Before staging, persist a commit intent.*expected worktree, full branch ref, pre-commit HEAD, clean index, and the exact reviewed paths and content evidence.*Revalidate local authorization\. Verify the expected worktree, branch and HEAD.*index matches HEAD with no staged or unresolved entries.*match the explicit reviewed paths and content\. Stage only those literal repository-relative file paths/.test(commitGate),
    "Autonomous records intent and checks authorization, branch, HEAD, index and reviewed changes before explicit-path staging, including for docs");
  check(/3\. Inspect the entire staged diff against the expected HEAD, not a diff filtered to the task paths.*staged path set, content or modes differ from the reviewed result, stop before committing\. Confirm the branch and HEAD are still as expected and there are no leftover changes\. Commit the verified index as-is/.test(commitGate),
    "after staging, Autonomous checks the whole staged diff, branch, HEAD and leftover changes before committing");
  check(/Never chain unconditional Git writes.*On any failed command \(including a failed commit hook\).*stop delivery.*Do not bypass hooks, clean up automatically, or proceed to a push/.test(commitGate),
    "a failed commit hook or other failed delivery step stops the Git writes before push");
  check(/Verify the new commit is HEAD on the expected branch, its sole parent is the recorded pre-commit HEAD, its changed paths and content match the reviewed staged result, and the index and working tree are clean.*Persist verified commit success and the full commit OID.*before recording any separate push intent.*In `local` mode.*do not prepare a push/.test(commitGate)
    && /In `trunk` or `pr` only, after verified commit success is persisted, record a separate push intent with the accepted commit OID, credential-free actual endpoint, full destination ref and expected prior live tip \(or absence\)/.test(pushGate),
    "Autonomous records verified parent, reviewed commit and clean checkout before any separate remote intent, never in local mode");
  check(/Carry forward the tip or absence recorded at preflight or after the last verified push; do not replace it with a newly observed tip/.test(pushGate)
    && /2\. Before pushing, recheck the expected worktree, clean index and tree, branch and accepted HEAD\. Resolve the single actual push endpoint again \(including push URLs and rewrites\), match it and the full ref to the recorded target, and revalidate current authorization and repository rules.*Read the actual destination's live tip \(or confirmed absence\), not a tracking ref.*require the expected prior tip or confirmed absence and verify the full outgoing range to the accepted OID: every outgoing commit must be authorized and reviewed.*Separately require a fast-forward for an existing ref: verify the recorded prior OID is an ancestor of the accepted OID.*live remote base that already contains the project starting commit.*also check the range against the intended PR base.*Stop and preserve the local commit without publishing on unrelated outgoing commits, an unexpected remote tip, divergence or unverifiable state/.test(pushGate),
    "before pushing, Autonomous rechecks checkout, exact live destination and whole outgoing range, and separately verifies fast-forward");
  check(/Read the actual destination's live tip.*If the live tip already equals the accepted OID, record the verified result without pushing\. Otherwise require the expected prior tip or confirmed absence/.test(pushGate),
    "the task push records an already-pushed OID without a duplicate write");
  check(/3\. Make the actual push conditional on the recorded prior state\. Push one explicit `<accepted-oid>:<full-destination-ref>` refspec to the verified endpoint with `--force-with-lease=<full-ref>:<recorded-prior-oid>` for the same full destination ref, or `--force-with-lease=<full-ref>:` \(empty expected value\) for recorded absence/.test(pushGate)
    && pushGate.includes("guards the ref update even if a concurrent change would still permit a fast-forward")
    && pushGate.includes("only after the separate fast-forward or new-ref check, never to replace history")
    && pushGate.includes("Do not use `--force`, a `+` refspec, or an implicit or tracking-ref lease")
    && /If the exact conditional push is unavailable or forbidden, stop and preserve the local commit; never fall back to an unguarded push or refresh the expectation/.test(pushGate),
    "the actual update binds the exact destination ref to the recorded prior OID or absence, and fails closed without replacing history");
  check(/cannot add other refs or tags.*Confirm the exact live destination ref points to the accepted OID and persist the verified push outcome before continuing\. On rejection or unexpected remote state, stop and preserve the local commit/.test(pushGate),
    "Autonomous records live confirmation before continuing and preserves the accepted local commit on rejection");
  check(/4\. Once the milestone tasks are accepted, record \*\*Implemented\*\* pending assessment\. After satisfying the per-task delivery gates, delegate a fresh, independent read-only assessment against the original goal and changes since the starting commit.*Before declaring the whole goal \*\*Passed\*\* or doing final delivery, require and record a passing independent whole-goal assessment against the exact assessed HEAD \(and the assessed PR base tip in PR mode\)/.test(execution),
    "Autonomous records the passing independent assessment at the assessed revisions before final delivery");
  check(execution.includes("cover the exact text of every agreed goal criterion at `assessment.head`")
    && execution.includes("The helper checks coverage only; judge sufficiency")
    && /After any verified final delivery.*then call `close` with the saved revision/.test(execution),
    "Autonomous closes after independently verified coverage and required delivery");
  check(/create the PR only with a passing whole-goal assessment, a non-empty reviewed PR diff, and the exact assessed commit confirmed at the pushed head/.test(prGate)
    && /recheck the head and base before creation and reassess if the evidence is stale/.test(prGate)
    && /Load `pull-request-description` by exact ID.*Confirm no PR exists for the exact head\/base repositories and refs/.test(prGate)
    && openCodeRel.includes("skills/pull-request-description/SKILL.md"),
    "Autonomous gates a single PR on the assessed pushed diff, PR body guidance and exact-identity lookup");
  check(/record the pending operation with its expected before\/after state/.test(autonomousContract)
    && /If a PR response is uncertain, look up the exact head\/base pair.*rather than repeating the write/.test(reconciliation),
    "Autonomous records pending branch and PR writes and reconciles an uncertain PR before retrying");
  check(/On an uncertain response, reconcile read-only instead of retrying/.test(pushGate)
    && /If a push response is uncertain, check the exact live ref at the original endpoint against the recorded accepted OID and prior tip.*If the tip equals the accepted OID, persist the verified push outcome without pushing again.*A prior tip or continued absence is not proof that an in-flight push cannot still take effect.*Stop on an unexpected tip or unverifiable result.*Any later push attempt must pass the same push gates/.test(reconciliation),
    "a lost push response is reconciled read-only against the original live ref, without a duplicate write");
  check(/Verify any interrupted branch creation or commit against its recorded intent before continuing\. Apply the same commit verification gate and persist a verified commit before preparing a push\. Do not rerun the child or recommit a verified task/.test(reconciliation),
    "resume verifies an interrupted commit against its intent and persists verification before push without recommitting");

  // Each profile keeps its adapter metadata (subagent mode + exact deny set).
  const readOnly = ["explore", "consult", "consult-hard"];
  for (const name of ALL_ROLES) {
    const text = await readText(join(fixture.openCodeRoot, "agents", "agenticale", `${name}.md`));
    check(text.includes("mode: subagent"), `${name} profile is a subagent`);
    if (readOnly.includes(name)) {
      check(text.includes("- action: edit"), `${name} (read-only) profile denies edit`);
    } else {
      check(!/- action: edit/.test(text), `${name} (standard) profile does not deny edit`);
    }
    check(text.includes("- action: subagent"), `${name} profile denies subagent`);
    check(text.includes("- action: question"), `${name} profile denies question`);
  }

  // Body is copied verbatim from the capability-neutral task contract.
  const reviewContract = (await readText(join(repository, "skills", "work", "references", "tasks", "review.md"))).replace(/\r\n?/g, "\n");
  const reviewProfile = await readText(join(fixture.openCodeRoot, "agents", "agenticale", "review.md"));
  check(stripFrontmatter(reviewProfile).trim() === reviewContract.trim(), "review profile body is verbatim the review task contract");

  // The shared build uses the OpenCode map. Qwen cannot use an OpenAI
  // coordinator. Its dedicated installer config is covered separately below.
  const qwenProfileNames = qwenRel.filter((path) => path.startsWith("agents/agenticale-")).map((path) => path.slice("agents/agenticale-".length).replace(".md", ""));
  check(JSON.stringify(qwenProfileNames.sort()) === JSON.stringify([...ALL_ROLES].sort()), "shared build includes seven Qwen workers");
  check(!qwenRel.includes("agents/agenticale-coordinator.md"), "shared build skips the OpenAI coordinator for Qwen");
  check(qwenRel.includes("agents/agenticale-consult-hard.md") && !qwenRel.includes("agents/agenticale-implement-easy.md"), "default Qwen Code bundle renders the optional worker profiles the packaged config lists");
  const qwenReviewProfile = await readText(join(fixture.qwenCodeRoot, "agents", "agenticale-review.md"));
  check(stripFrontmatter(qwenReviewProfile).trim() === reviewContract.trim(), "Qwen Code review profile body is verbatim the review task contract");

  // Qwen Code model routing from the packaged flat config: local-llama and
  // alibaba-token-plan values render the direct form (maxTurns,
  // disallowedTools, one bare-model-id model line — the provider component is
  // routing info, never rendered), openai/ values render ONLY the codex
  // executor block with the model and effort pinned as -c TOML overrides (the
  // host rejects model/maxTurns/tools on external agents).
  const qwenDirect = ["explore", "implement"];
  const qwenCodex = ["implement-hard", "review", "consult", "review-deep", "consult-hard"];
  for (const role of qwenDirect) {
    const text = await readText(join(fixture.qwenCodeRoot, "agents", `agenticale-${role}.md`));
    check(text.includes("background: false"), `${role} Qwen profile declares background: false`);
    const bare = defaultModels[role].split("#")[0].split("/").slice(1).join("/");
    check(new RegExp(`^model: ${bare}$`, "m").test(text), `${role} Qwen profile renders exactly one bare model line (provider and effort stripped) for ${defaultModels[role]}`);
    check(!text.includes('    - "-c"'), `${role} Qwen profile has no codex -c override lines for a direct value`);
    check(!text.includes("executor:"), `${role} Qwen profile has no executor block for a direct value`);
  }
  const qwenExplore = await readText(join(fixture.qwenCodeRoot, "agents", "agenticale-explore.md"));
  check(qwenExplore.includes("maxTurns: 24"), "explore Qwen profile carries its maxTurns ceiling in the direct form");
  check(qwenExplore.includes("disallowedTools:") && qwenExplore.includes("  - agent") && qwenExplore.includes("  - write_file") && qwenExplore.includes("  - edit") && qwenExplore.includes("  - notebook_edit"), "explore Qwen profile (read-only) denies the subagent and edit tools");
  const qwenImplement = await readText(join(fixture.qwenCodeRoot, "agents", "agenticale-implement.md"));
  check(qwenImplement.includes("disallowedTools:") && qwenImplement.includes("  - agent") && !qwenImplement.includes("write_file"), "implement Qwen profile (standard) denies only the subagent tool");
  for (const role of qwenCodex) {
    const text = await readText(join(fixture.qwenCodeRoot, "agents", `agenticale-${role}.md`));
    check(text.includes("background: false"), `${role} Qwen profile declares background: false`);
    check(text.includes("executor:") && text.includes("  kind: codex") && text.includes("  command: codex"), `${role} Qwen profile renders the codex executor for an openai/ value`);
    check(text.includes('    - "app-server"') && text.includes('    - "--stdio"'), `${role} Qwen profile keeps the pinned app-server stdio base args`);
    check(text.includes('    - "-c"'), `${role} Qwen profile pins the model through -c TOML override lines`);
    check(!/^maxTurns:/m.test(text) && !text.includes("disallowedTools:") && !/^model:/m.test(text), `${role} Qwen profile renders ONLY the executor for a codex-routed value (no maxTurns/tools/model line)`);
    check(!/^tools:/m.test(text) && !/^mcpServers:/m.test(text) && !/^hooks:/m.test(text), `${role} Qwen profile carries no other host-rejected external-agent keys`);
  }
  const qwenReviewDeep = await readText(join(fixture.qwenCodeRoot, "agents", "agenticale-review-deep.md"));
  check(qwenReviewDeep.includes('    - "model=\\"gpt-6.3-astra\\""'), "review-deep Qwen executor pins the bare model as a -c TOML override");
  check(qwenReviewDeep.includes('    - "model_reasoning_effort=\\"high\\""'), "review-deep Qwen executor passes the effort through verbatim");
  // Effort forwarding is value-driven, not hard-coded: a scratch worker
  // assignment with an xhigh effort must render the xhigh effort in the
  // codex executor args.
  {
    const xhighModels = join(scratch, "xhigh-models.json");
    await writeFile(xhighModels, JSON.stringify({ review: "openai/gpt-6.2-sol#xhigh" }), "utf8");
    const xhighFixture = await buildFixture("xhigh-effort", ["--models", xhighModels]);
    const xhighReview = await readText(join(xhighFixture.qwenCodeRoot, "agents", "agenticale-review.md"));
    check(xhighReview.includes('    - "model_reasoning_effort=\\"xhigh\\""'), "xhigh scratch worker passes its xhigh effort through verbatim in the codex executor args");
  }

  // Build state records the bundle shape and the flat model config source.
  const state = JSON.parse(await readText(fixture.buildState));
  check(state.schemaVersion === 3, "build state schemaVersion is 3");
  check(state.modelsSource === "adapters/opencode/models.json", "build state modelsSource is the packaged flat model config");
  check(state.noModel === false, "build state noModel is false for the default build");
  check(JSON.stringify(state.profiles.map((p) => p.name).sort()) === JSON.stringify([...ALL_ROLES].sort()), "build state records the seven worker profiles");
  check(state.profiles.every((p) => p.mode === "explicit" && typeof p.model === "string" && p.model === defaultModels[p.name] && p.reasoningEffort === undefined), "build state profiles all carry one exact configured model value for the packaged defaults");
  check(state.coordinator !== null && state.coordinator.name === "coordinator" && state.coordinator.model === defaultModels.coordinator, "default build state records the packaged coordinator assignment");
  check(state.autonomous !== null && state.autonomous.name === "autonomous" && state.autonomous.model === defaultModels.autonomous, "default build state records the independent autonomous assignment");
  check(state.outputs.includes("qwen-code"), "build state outputs include the qwen-code root");
  const qwenStateModes = Object.fromEntries(state.qwenCode.profiles.map((p) => [p.name, p.mode]));
  check(JSON.stringify(state.qwenCode.profiles.map((p) => p.name).sort()) === JSON.stringify([...ALL_ROLES].sort()), "build state qwenCode profiles record the seven worker roles");
  check(state.qwenCode.profiles.every((p) => typeof p.maxTurns === "number" && p.mode !== "inherit"), "build state qwenCode profiles carry maxTurns and an explicit or codex mode");
  check(qwenDirect.every((role) => qwenStateModes[role] === "explicit"), "build state qwenCode direct roles are explicit");
  check(qwenCodex.every((role) => qwenStateModes[role] === "codex"), "build state qwenCode openai/-routed roles are codex");
  check(state.qwenCode.coordinator === null && state.qwenCode.coordinatorSkipped, "shared build records why Qwen skips the OpenAI coordinator");

  // --no-model renders profiles without model/effort lines and records the
  // model-neutral source in the build state.
  const noModel = await buildFixture("no-model", ["--no-model"]);
  for (const name of BASE_ROLES) {
    const text = await readText(join(noModel.openCodeRoot, "agents", "agenticale", `${name}.md`));
    check(!/^model:/m.test(text) && !/^reasoningEffort:/m.test(text), `${name} profile has no model/effort lines under --no-model`);
  }
  const noModelState = JSON.parse(await readText(noModel.buildState));
  check(noModelState.modelsSource === "none (--no-model)", "--no-model build state modelsSource is 'none (--no-model)'");
  check(noModelState.noModel === true, "--no-model build state noModel is true");
  check(noModelState.profiles.every((p) => p.mode === "inherit" && p.model === undefined), "--no-model build state profiles all inherit");
  check(noModelState.coordinator === null, "--no-model build state records no coordinator");
  const noModelRel = await listRelative(noModel.openCodeRoot);
  check(!noModelRel.some((path) => path.endsWith("coordinator.md")), "--no-model bundle generates no coordinator profile");
  check(!noModelRel.includes(autonomousHelper) && !noModelRel.includes("agents/agenticale/autonomous.md"),
    "--no-model omits both Autonomous and its state helper");
  for (const name of BASE_ROLES) {
    const text = await readText(join(noModel.qwenCodeRoot, "agents", `agenticale-${name}.md`));
    check(!/^model:/m.test(text) && !text.includes("executor:"), `${name} Qwen profile inherits (no model line, no executor) under --no-model`);
    check(text.includes("maxTurns:") && text.includes("disallowedTools:"), `${name} Qwen profile keeps the direct-form shape under --no-model`);
  }
  const noModelQwenRel = await listRelative(noModel.qwenCodeRoot);
  check(noModelQwenRel.length === 37, "--no-model Qwen Code bundle has 37 files (6 base workers + 31 skill files; optional routes and coordinator do not render without a model config)");
  check(!noModelQwenRel.some((path) => path.endsWith("agenticale-coordinator.md")), "--no-model Qwen Code bundle generates no coordinator profile");
  check(noModelState.qwenCode.profiles.every((p) => p.mode === "inherit" && p.model === undefined), "--no-model build state qwenCode profiles all inherit");
  for (const name of ["work", "review", "configure"]) {
    const text = await readText(join(noModel.openCodeRoot, "commands", `${name}.md`));
    check(!/^agent:/m.test(text) && !/^subagent:/m.test(text), `--no-model ${name} command stays a caller-session launcher`);
  }
  const pluginHashes = async (root) => {
    const list = await listFiles(root);
    return Promise.all(list.map(async (path) => [portable(relative(root, path)), hash(await readFile(path))]));
  };
  check(JSON.stringify(await listRelative(fixture.standaloneRoot)) === JSON.stringify(await listRelative(noModel.standaloneRoot)), "standalone bundle file set is identical with and without --no-model");

  // --source-root renders the exact JSON-encoded path into the lookup skill.
  const customRoot = join(scratch, "custom-source");
  const sourceRootFixture = await buildFixture("source-root", ["--source-root", customRoot]);
  const lookup = await readText(join(sourceRootFixture.openCodeRoot, "skills", "source-code-lookup", "SKILL.md"));
  check(lookup.includes(`Source root: ${JSON.stringify(customRoot)}`), "source-code-lookup skill renders the exact --source-root path");

  // --models with a preset name renders the preset's flat values and records
  // the caller value in the build state.
  const localFixture = await buildFixture("local-preset", ["--models", "local"]);
  const localState = JSON.parse(await readText(localFixture.buildState));
  check(localState.modelsSource === "--models local", "local preset build state modelsSource records the --models preset");
  const localReview = await readText(join(localFixture.openCodeRoot, "agents", "agenticale", "review.md"));
  check(localReview.includes("model: local-llama/qwen3.8-27b#xhigh"), "local preset renders one provider-qualified model#variant line for review");

  // --models with a caller file that lists only some roles: listed roles
  // render explicit frontmatter, unlisted roles inherit the session model.
  const callerModels = join(scratch, "caller-models.json");
  await writeFile(callerModels, JSON.stringify({ review: "acme/rev#high" }), "utf8");
  const callerFixture = await buildFixture("caller-models", ["--models", callerModels]);
  const callerState = JSON.parse(await readText(callerFixture.buildState));
  check(callerState.modelsSource === `--models ${callerModels}`, "caller-file build state modelsSource records the --models path");
  const callerReview = await readText(join(callerFixture.openCodeRoot, "agents", "agenticale", "review.md"));
  check(callerReview.includes("model: acme/rev#high"), "caller file: the listed review role renders one explicit model line");
  const callerConsult = await readText(join(callerFixture.openCodeRoot, "agents", "agenticale", "consult.md"));
  check(!/^model:/m.test(callerConsult) && !/^reasoningEffort:/m.test(callerConsult), "caller file: an unlisted role inherits (no model line)");
  const callerRel = await listRelative(callerFixture.openCodeRoot);
  check(!callerRel.some((path) => path.endsWith("coordinator.md") || path.endsWith("consult-hard.md")), "caller file: unlisted optional roles and the coordinator do not render");

  // The exact example preset: two primary agents, seven workers and the state helper,
  // exact model values, and the workflow commands bound to the coordinator in
  // the current session with the skill load and $ARGUMENTS retained; the
  // configure command stays a caller-session launcher even with a coordinator.
  {
    const exampleFixture = await buildFixture("example-preset", ["--models", "example"]);
    const exampleRel = await listRelative(exampleFixture.openCodeRoot);
    check(exampleRel.length === 44 && exampleRel.includes(autonomousHelper), "example preset includes the Autonomous state helper");
    const exampleProfiles = exampleRel.filter((path) => path.startsWith("agents/agenticale/")).map((path) => path.split("/").pop().replace(".md", ""));
    check(JSON.stringify(exampleProfiles.sort()) === JSON.stringify([...ALL_ROLES, "coordinator", "autonomous"].sort()), "example preset renders exactly 2 primary + 7 worker profiles");
    for (const role of ALL_ROLES) {
      const text = await readText(join(exampleFixture.openCodeRoot, "agents", "agenticale", `${role}.md`));
      check(text.includes(`model: ${EXAMPLE_ASSIGNMENTS[role]}`), `example preset: ${role} renders the exact model line ${EXAMPLE_ASSIGNMENTS[role]}`);
      check(!/^reasoningEffort:/m.test(text), `example preset: ${role} has no separate reasoningEffort line`);
    }
    const exampleCoordinator = await readText(join(exampleFixture.openCodeRoot, "agents", "agenticale", "coordinator.md"));
    check(exampleCoordinator.includes("mode: all") && exampleCoordinator.includes(`model: ${EXAMPLE_ASSIGNMENTS.coordinator}`), "example preset: the coordinator is a primary agent with its exact model");
    const exampleAutonomous = await readText(join(exampleFixture.openCodeRoot, "agents", "agenticale", "autonomous.md"));
    check(exampleAutonomous.includes(`model: ${EXAMPLE_ASSIGNMENTS.autonomous}`), "example preset: autonomous renders its independent exact model");
    check(!/- action: subagent/.test(exampleCoordinator), "example preset: the coordinator can dispatch children (no subagent denial)");
    for (const name of ["work", "review"]) {
      const text = await readText(join(exampleFixture.openCodeRoot, "commands", `${name}.md`));
      check(/^agent: agenticale\/coordinator$/m.test(text) && /^subagent: false$/m.test(text), `example preset: ${name} command binds agenticale/coordinator with subagent: false`);
      check(text.includes(`\`${name}\``) && text.includes("$ARGUMENTS"), `example preset: ${name} command keeps the exact skill load and $ARGUMENTS`);
    }
    const exampleConfigureCommand = await readText(join(exampleFixture.openCodeRoot, "commands", "configure.md"));
    check(!/^agent:/m.test(exampleConfigureCommand) && !/^subagent:/m.test(exampleConfigureCommand), "example preset: the configure command stays a caller-session launcher despite the configured coordinator");
    check(exampleConfigureCommand.includes("`configure`") && exampleConfigureCommand.includes("$ARGUMENTS"), "example preset: configure command keeps the exact skill load and $ARGUMENTS");
    const exampleState = JSON.parse(await readText(exampleFixture.buildState));
    check(exampleState.coordinator !== null && exampleState.coordinator.model === EXAMPLE_ASSIGNMENTS.coordinator, "example preset build state records the coordinator assignment");
    check(exampleState.profiles.length === 7 && exampleState.profiles.every((p) => p.mode === "explicit"), "example preset build state records seven explicit worker profiles");
    // Qwen Code: the same seven workers render flat; the Qwen-direct
    // coordinator value renders the flat coordinator agent alongside them.
    const exampleQwenRel = await listRelative(exampleFixture.qwenCodeRoot);
    check(exampleQwenRel.length === 39, "example preset Qwen Code bundle has 39 files (8 flat profiles + 31 skill files)");
    const exampleQwenProfiles = exampleQwenRel.filter((path) => path.startsWith("agents/agenticale-")).map((path) => path.slice("agents/agenticale-".length).replace(".md", ""));
    check(JSON.stringify(exampleQwenProfiles.sort()) === JSON.stringify([...ALL_ROLES, "coordinator"].sort()), "example preset Qwen Code bundle renders the seven worker profiles plus the coordinator");
    check(exampleQwenRel.includes("agents/agenticale-coordinator.md"), "example preset Qwen Code bundle renders the flat coordinator profile (Qwen-direct value)");
    const exampleQwenModes = Object.fromEntries(exampleState.qwenCode.profiles.map((p) => [p.name, p.mode]));
    check(exampleState.qwenCode.profiles.length === 7, "example preset build state qwenCode profiles record seven workers");
    check(exampleQwenModes["review-deep"] === "codex" && exampleQwenModes["consult-hard"] === "codex", "example preset qwenCode openai/-routed workers are codex");
    check(["explore", "implement", "implement-hard", "review", "consult"].every((role) => exampleQwenModes[role] === "explicit"), "example preset qwenCode non-openai workers are explicit");
    check(exampleState.qwenCode.coordinator !== null && exampleState.qwenCode.coordinator.model === EXAMPLE_ASSIGNMENTS.coordinator && exampleState.qwenCode.coordinatorSkipped === null, "example preset build state records the Qwen-direct qwenCode coordinator and no skip");
    const exampleQwenImplement = await readText(join(exampleFixture.qwenCodeRoot, "agents", "agenticale-implement.md"));
    check(/^model: qwen3\.8-27b$/m.test(exampleQwenImplement), "example preset Qwen implement profile renders the bare local-llama model id");
    const exampleQwenCoordinator = await readText(join(exampleFixture.qwenCodeRoot, "agents", "agenticale-coordinator.md"));
    check(/^model: qwen4-max$/m.test(exampleQwenCoordinator) && !exampleQwenCoordinator.includes("executor:"), "example preset Qwen coordinator renders the bare alibaba-token-plan model id without an executor");
    // The plugin and standalone outputs are model-agnostic: identical file
    // sets with and without the coordinator config.
    check(JSON.stringify(await listRelative(exampleFixture.pluginRoot)) === JSON.stringify(pluginRel), "example preset plugin bundle file set matches the default build");
    check(JSON.stringify(await listRelative(exampleFixture.standaloneRoot)) === JSON.stringify(standaloneRel), "example preset standalone bundle file set matches the default build");
  }

  // The Qwen Code packaged default config: the coordinator value is
  // Qwen-direct, so the flat coordinator agent renders alongside the seven
  // workers (it carries the posture body but no worker ceilings).
  {
    const qwenDefaultFixture = await buildFixture("qwen-default-config", ["--models", "adapters/qwen-code/models.json"]);
    const qwenDefaultState = JSON.parse(await readText(qwenDefaultFixture.buildState));
    check(qwenDefaultState.modelsSource === "--models adapters/qwen-code/models.json", "qwen-code default config build state records the --models path");
    const qwenDefaultRel = await listRelative(qwenDefaultFixture.qwenCodeRoot);
  check(qwenDefaultRel.length === 39, "qwen-code default config bundle has 39 files (8 flat profiles + 31 skill files)");
    check(qwenDefaultRel.includes("agents/agenticale-coordinator.md"), "qwen-code default config renders the flat coordinator agent");
    const qwenCoordinator = await readText(join(qwenDefaultFixture.qwenCodeRoot, "agents", "agenticale-coordinator.md"));
    check(qwenCoordinator.includes("name: agenticale-coordinator") && qwenCoordinator.includes("model: qwen4-max"), "qwen-code coordinator renders the bare alibaba-token-plan model id");
    check(!/^maxTurns:/m.test(qwenCoordinator) && !qwenCoordinator.includes("disallowedTools:") && !qwenCoordinator.includes("executor:"), "qwen-code coordinator carries the posture body without worker ceilings or an executor");
    check(qwenDefaultState.qwenCode.coordinator !== null && qwenDefaultState.qwenCode.coordinator.model === "alibaba-token-plan/qwen4-max#high", "qwen-code default config build state records the qwenCode coordinator");
    check(qwenDefaultState.qwenCode.coordinatorSkipped === null, "qwen-code default config build state records no qwenCode coordinator skip");
    check(qwenDefaultState.profiles.every((p) => p.mode === "explicit"), "qwen-code default config renders every OpenCode worker explicitly as well");
  }

  // A codex-routed (openai/-prefixed) coordinator value cannot be a Qwen
  // session model: the flat coordinator agent is omitted from the qwen-code
  // output and the skip is recorded in the build state.
  {
    const codexCoordinatorModels = join(scratch, "codex-coordinator-models.json");
    await writeFile(codexCoordinatorModels, JSON.stringify({ coordinator: "openai/gpt-6.2-sol#high" }), "utf8");
    const codexCoordinatorFixture = await buildFixture("codex-coordinator", ["--models", codexCoordinatorModels]);
    const codexCoordinatorRel = await listRelative(codexCoordinatorFixture.qwenCodeRoot);
    check(!(await listRelative(codexCoordinatorFixture.openCodeRoot)).includes(autonomousHelper),
      "a coordinator-only map omits the Autonomous state helper");
    check(!codexCoordinatorRel.some((path) => path.endsWith("agenticale-coordinator.md")), "codex-routed coordinator is omitted from the qwen-code output");
    const codexCoordinatorState = JSON.parse(await readText(codexCoordinatorFixture.buildState));
    check(codexCoordinatorState.qwenCode.coordinator === null, "codex-routed coordinator build state records no qwenCode coordinator");
    check(typeof codexCoordinatorState.qwenCode.coordinatorSkipped === "string" && codexCoordinatorState.qwenCode.coordinatorSkipped.length > 0, "codex-routed coordinator build state records a nonempty coordinatorSkipped reason");
  }

  // Error handling: retired/unknown arguments, conflicts, and bad flat configs.
  const retiredRouting = spawnSync(process.execPath, [build, "--output", join(scratch, "err"), "--routing", join(scratch, "r.json")], { encoding: "utf8" });
  check(retiredRouting.status === 1 && /Unknown argument '--routing'/.test(retiredRouting.stderr), "retired --routing is an unknown argument");
  const retiredEffort = spawnSync(process.execPath, [build, "--output", join(scratch, "err"), "--effort", "low"], { encoding: "utf8" });
  check(retiredEffort.status === 1 && /Unknown argument '--effort'/.test(retiredEffort.stderr), "retired --effort is an unknown argument");
  const conflict = spawnSync(process.execPath, [build, "--output", join(scratch, "err"), "--models", "openai", "--no-model"], { encoding: "utf8" });
  check(conflict.status === 1 && /cannot be used together/.test(conflict.stderr), "--models and --no-model are rejected");

  const badModels = join(scratch, "bad-models.json");
  await writeFile(badModels, JSON.stringify({ review: 42 }), "utf8");
  const badModel = spawnSync(process.execPath, [build, "--output", join(scratch, "err"), "--models", badModels], { encoding: "utf8" });
  check(badModel.status === 1 && /Model for role 'review' must be a non-empty string/.test(badModel.stderr), "non-string model value is rejected");
  const unknownRole = join(scratch, "unknown-role.json");
  await writeFile(unknownRole, JSON.stringify({ bogus: "acme/model" }), "utf8");
  const unknownRoleRun = spawnSync(process.execPath, [build, "--output", join(scratch, "err"), "--models", unknownRole], { encoding: "utf8" });
  check(unknownRoleRun.status === 1 && /Unknown role in model config/.test(unknownRoleRun.stderr) && /'bogus'/.test(unknownRoleRun.stderr), "unknown role in the flat model config is rejected and named");
  const badEffort = join(scratch, "bad-effort.json");
  await writeFile(badEffort, JSON.stringify({ review: "acme/model#extreme" }), "utf8");
  const badEffortRun = spawnSync(process.execPath, [build, "--output", join(scratch, "err"), "--models", badEffort], { encoding: "utf8" });
  check(badEffortRun.status === 1 && /has an invalid reasoning effort 'extreme'/.test(badEffortRun.stderr) && /'acme\/model#extreme'/.test(badEffortRun.stderr), "invalid effort suffix is rejected and names role and value");
  const noSlash = join(scratch, "no-slash.json");
  await writeFile(noSlash, JSON.stringify({ implement: "gpt-6" }), "utf8");
  const noSlashRun = spawnSync(process.execPath, [build, "--output", join(scratch, "err"), "--models", noSlash], { encoding: "utf8" });
  check(noSlashRun.status === 1 && /Model for role 'implement' must be "provider\/model\[#effort\]"/.test(noSlashRun.stderr), "a model value without a provider slash is rejected");

  // Publication isolation: a default build must neither read nor embed the
  // caller's home/project model preferences, even when both are seeded in an
  // isolated fake home and a sibling project root. Model selection is a
  // build-time input only (--models), so no user preference file is ever
  // discoverable by the build.
  {
    const sentinelHome = join(scratch, "sentinel-home");
    const sentinelProject = join(scratch, "sentinel-project");
    await mkdir(join(sentinelHome, ".agenticale"), { recursive: true });
    await mkdir(join(sentinelProject, ".agenticale"), { recursive: true });
    const homePrefs = "- explore: SENTINEL-HOME-PREFERENCE-ZXQ9, high\n";
    const projectPrefs = "- review: SENTINEL-PROJECT-PREFERENCE-KT7W, high\n";
    await writeFile(join(sentinelHome, ".agenticale", "preferences.md"), homePrefs, "utf8");
    await writeFile(join(sentinelProject, ".agenticale", "preferences.md"), projectPrefs, "utf8");
    const iso = await buildFixture("isolation", [], { env: { HOME: sentinelHome, USERPROFILE: sentinelHome } });
    const builtContents = await Promise.all([
      ...(await listFiles(iso.pluginRoot)),
      ...(await listFiles(iso.standaloneRoot)),
      ...(await listFiles(iso.openCodeRoot)),
      ...(await listFiles(iso.qwenCodeRoot)),
      iso.buildState,
    ].map((path) => readFile(path, "utf8")));
    check(!builtContents.some((text) => text.includes("SENTINEL-HOME-PREFERENCE-ZXQ9")), "default build does not embed the home preferences sentinel");
    check(!builtContents.some((text) => text.includes("SENTINEL-PROJECT-PREFERENCE-KT7W")), "default build does not embed the project preferences sentinel");
    check((await readText(join(sentinelProject, ".agenticale", "preferences.md"))) === projectPrefs, "default build leaves the project preferences.md untouched");
    check((await readText(join(sentinelHome, ".agenticale", "preferences.md"))) === homePrefs, "default build leaves the home preferences.md untouched");
  }

  // Source/output confinement: --output must never target the repo root or a
  // source directory (a build would otherwise clobber authored source).
  const rootBuild = spawnSync(process.execPath, [build, "--output", repository], { encoding: "utf8" });
  check(rootBuild.status === 1 && /must not be the repository root/.test(rootBuild.stderr), "--output at the repository root is rejected");
  const insideSource = spawnSync(process.execPath, [build, "--output", join(repository, "skills", "evil")], { encoding: "utf8" });
  check(insideSource.status === 1 && /must not be inside the source directory skills/.test(insideSource.stderr), "--output inside a source directory is rejected");

  // F1: physical confinement. A symlinked/junctioned parent on the managed-root
  // path must be refused before any mutation, and external content must survive.
  const external = join(scratch, "external-f1");
  await mkdir(external, { recursive: true });
  const sentinel = join(external, "sentinel.txt");
  await writeFile(sentinel, "keep", "utf8");
  for (const [caseName, linkName] of [["linked parent (plugin)", "plugin"], ["linked root (opencode)", "opencode"], ["linked root (qwen-code)", "qwen-code"]]) {
    const out = join(scratch, `f1-${linkName}`);
    await mkdir(out, { recursive: true });
    await symlink(external, join(out, linkName), "junction");
    const linked = spawnSync(process.execPath, [build, "--output", out], { encoding: "utf8" });
    check(linked.status === 1 && /symlinked path|outside the output root/.test(linked.stderr), `F1 ${caseName} is refused`);
    check((await readFile(join(external, "sentinel.txt"), "utf8")).length > 0, `F1 ${caseName} leaves external content intact`);
    await rm(out, { recursive: true, force: true });
  }

  // F12: a MISSING --output beneath a junction that points into a source
  // directory must be refused (it would otherwise build into the source tree).
  // The build's confinement check runs against its OWN repositoryRoot, so use a
  // disposable copy of the source dirs and run the copied build.mjs; the check
  // must resolve the missing output through its nearest existing ancestor
  // physically, so the junction into skills/ is seen rather than hidden.
  {
    const copyRoot = join(scratch, "f12-repo");
    for (const dir of ["scripts", "skills", "adapters", "examples"]) {
      await cp(join(repository, dir), join(copyRoot, dir), { recursive: true });
    }
    await mkdir(join(copyRoot, "skills", "work"), { recursive: true });
    await writeFile(join(copyRoot, "skills", "work", "sentinel.txt"), "keep", "utf8");
    const alias = join(copyRoot, "source-alias");
    await symlink(join(copyRoot, "skills"), alias, "junction");
    const before = (await listFiles(join(copyRoot, "skills"))).length;
    const copiedBuild = join(copyRoot, "scripts", "build.mjs");
    const requestedOutput = join(alias, "missing-output");
    const missingOutput = spawnSync(process.execPath, [copiedBuild, "--output", requestedOutput], {
      encoding: "utf8",
    });
    const pathDiagnostics = JSON.stringify({
      copyRoot,
      realCopyRoot: await realpath(copyRoot),
      skills: join(copyRoot, "skills"),
      realSkills: await realpath(join(copyRoot, "skills")),
      alias,
      realAlias: await realpath(alias),
      requestedOutput,
      stdout: missingOutput.stdout.trim(),
    });
    check(
      missingOutput.status === 1 && /must not be inside the source directory skills/.test(missingOutput.stderr),
      `F12 missing output under a source-linked ancestor is refused (exit ${missingOutput.status}; stderr: ${missingOutput.stderr.trim()}; paths: ${pathDiagnostics})`,
    );
    check((await listFiles(join(copyRoot, "skills"))).length === before, "F12 refused build creates no new files in the source tree");
  }

  // F3: the real schema-1 baseline state must be recognized and migrated.
  const legacyOut = join(scratch, "f3-migrate");
  await mkdir(legacyOut, { recursive: true });
  await writeFile(join(legacyOut, ".agenticale-build.json"), JSON.stringify({ schema: 1, package: "agenticale", outputs: ["opencode", "copilot/agenticale"] }), "utf8");
  const legacyMigrate = spawnSync(process.execPath, [build, "--output", legacyOut], { encoding: "utf8" });
  check(legacyMigrate.status === 0, "F3 schema-1 baseline state is accepted and migrated");
  if (legacyMigrate.status !== 0) console.error(legacyMigrate.stdout, legacyMigrate.stderr);
  const migratedState = JSON.parse(await readText(join(legacyOut, ".agenticale-build.json")));
  check(migratedState.schemaVersion === 3 && migratedState.package.name === "agenticale", "F3 migrated state is schema 3");

  // F3: a legacy-state output that already holds content in a not-yet-owned new
  // root must be refused (the build would otherwise delete unowned content).
  const legacyGuard = join(scratch, "f3-guard");
  await mkdir(legacyGuard, { recursive: true });
  await writeFile(join(legacyGuard, ".agenticale-build.json"), JSON.stringify({ schema: 1, package: "agenticale", outputs: ["opencode", "copilot/agenticale"] }), "utf8");
  const newRootFile = join(legacyGuard, "plugin", "agenticale", "keep.txt");
  await mkdir(join(legacyGuard, "plugin", "agenticale"), { recursive: true });
  await writeFile(newRootFile, "keep", "utf8");
  const legacyGuardRun = spawnSync(process.execPath, [build, "--output", legacyGuard], { encoding: "utf8" });
  check(legacyGuardRun.status === 1 && /unmanaged bundle paths/.test(legacyGuardRun.stderr), "F3 legacy state with pre-existing new-root content is refused");
  check((await readFile(newRootFile, "utf8")) === "keep", "F3 refused guard leaves the new-root content intact");

  // F4: a schema-2 (pre-qwen-code) state must be recognized and migrated,
  // and its unowned new qwen-code root is content-conflict protected.
  const schema2Out = join(scratch, "f4-migrate");
  await mkdir(schema2Out, { recursive: true });
  await writeFile(join(schema2Out, ".agenticale-build.json"), JSON.stringify({ schemaVersion: 2, package: { name: "agenticale" }, outputs: ["plugin/agenticale", "standalone/.agents/skills", "opencode"] }), "utf8");
  const schema2Migrate = spawnSync(process.execPath, [build, "--output", schema2Out], { encoding: "utf8" });
  check(schema2Migrate.status === 0, "F4 schema-2 state is accepted and migrated");
  if (schema2Migrate.status !== 0) console.error(schema2Migrate.stdout, schema2Migrate.stderr);
  const schema2Migrated = JSON.parse(await readText(join(schema2Out, ".agenticale-build.json")));
  check(schema2Migrated.schemaVersion === 3 && schema2Migrated.outputs.includes("qwen-code"), "F4 migrated state is schema 3 and owns the qwen-code root");
  const schema2Guard = join(scratch, "f4-guard");
  await mkdir(schema2Guard, { recursive: true });
  await writeFile(join(schema2Guard, ".agenticale-build.json"), JSON.stringify({ schemaVersion: 2, package: { name: "agenticale" }, outputs: ["plugin/agenticale", "standalone/.agents/skills", "opencode"] }), "utf8");
  const qwenNewRootFile = join(schema2Guard, "qwen-code", "keep.txt");
  await mkdir(join(schema2Guard, "qwen-code"), { recursive: true });
  await writeFile(qwenNewRootFile, "keep", "utf8");
  const schema2GuardRun = spawnSync(process.execPath, [build, "--output", schema2Guard], { encoding: "utf8" });
  check(schema2GuardRun.status === 1 && /unmanaged bundle paths/.test(schema2GuardRun.stderr), "F4 schema-2 state with pre-existing qwen-code content is refused");
  check((await readFile(qwenNewRootFile, "utf8")) === "keep", "F4 refused guard leaves the qwen-code content intact");

  // F5: a malformed schema-3 state whose outputs are one newline-joined
  // string (instead of the four separate entries) must be rejected, not
  // treated as owning all four roots.
  const malformedOut = join(scratch, "f5-malformed");
  await mkdir(malformedOut, { recursive: true });
  await writeFile(join(malformedOut, ".agenticale-build.json"), JSON.stringify({ schemaVersion: 3, package: { name: "agenticale" }, outputs: ["plugin/agenticale\nstandalone/.agents/skills\nopencode\nqwen-code"] }), "utf8");
  const malformedRun = spawnSync(process.execPath, [build, "--output", malformedOut], { encoding: "utf8" });
  check(malformedRun.status === 1 && /Build state is invalid/.test(malformedRun.stderr), "F5 newline-joined outputs are rejected as an invalid build state");
} finally {
  await rm(scratch, { recursive: true, force: true });
}

console.log(`Build tests passed: ${assertions} assertions.`);
