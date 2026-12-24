#!/usr/bin/env node
// Deterministic unit and end-to-end tests for the autonomous skill's OpenCode
// loop runner (skills/autonomous/scripts/opencode-loop.mjs): argument parsing,
// overnight schedule resolution, checkpoint/steering parsing, provider quota
// classification, pure next-action decisions, lockfile contention/recovery,
// and end-to-end mocked `opencode run --format json` execution.

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmod, mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import {
  DEFAULT_AGENT,
  DEFAULT_MAX_QUOTA_RETRIES,
  DEFAULT_MAX_SESSIONS,
  DEFAULT_MODE,
  DEFAULT_QUOTA_COOLDOWN_MINUTES,
  LoopError,
  UsageError,
  acquireLock,
  buildAutonomousPrompt,
  buildOpencodeArgs,
  classifyQuotaError,
  decideNextAction,
  extractPromptTokens,
  isSteeringPaused,
  lockPathFor,
  parseActiveCheckpoint,
  parseArgs,
  parseJsonLine,
  parseTimeOfDay,
  resolveSchedule,
  runLoop,
  snapshotProgress,
} from "../skills/autonomous/scripts/opencode-loop.mjs";

const repository = resolve(import.meta.dirname, "..");
const modulePath = join(repository, "skills", "autonomous", "scripts", "opencode-loop.mjs");
let assertions = 0;

function check(condition, label) {
  assert.ok(condition, label);
  assertions += 1;
}

function checkUsageError(fn, label, needle) {
  let thrown = null;
  try {
    fn();
  } catch (error) {
    thrown = error;
  }
  check(thrown instanceof UsageError, `${label} throws UsageError`);
  if (thrown instanceof UsageError && needle) {
    check(thrown.message.includes(needle), `${label} error mentions '${needle}'`);
  }
}

function localMs(year, month, day, hour, minute) {
  return new Date(year, month - 1, day, hour, minute, 0, 0).getTime();
}

// --- 1. Argument parsing ----------------------------------------------------

{
  const defaults = parseArgs([]);
  check(defaults.agent === DEFAULT_AGENT, "parseArgs: default agent");
  check(defaults.noAgent === false, "parseArgs: default noAgent false");
  check(defaults.mode === DEFAULT_MODE && DEFAULT_MODE === "task", "parseArgs: default mode is task");
  check(defaults.maxSessions === DEFAULT_MAX_SESSIONS && DEFAULT_MAX_SESSIONS === 30, "parseArgs: default maxSessions is 30");
  check(defaults.maxSessionMinutes === null, "parseArgs: default maxSessionMinutes is null");
  check(defaults.quotaCooldownMinutes === DEFAULT_QUOTA_COOLDOWN_MINUTES, "parseArgs: default cooldown");
  check(defaults.maxQuotaRetries === DEFAULT_MAX_QUOTA_RETRIES, "parseArgs: default maxQuotaRetries");
  check(defaults.auto === true, "parseArgs: --auto is enabled by default");
  check(defaults.goal === "", "parseArgs: empty goal defaults to empty string");

  const parsed = parseArgs([
    "--start", "02:00",
    "--no-new-after=06:30",
    "--hard-stop", "08:00",
    "--mode", "milestone",
    "--max-sessions", "5",
    "--max-session-minutes", "45",
    "--quota-cooldown-minutes", "15",
    "--max-quota-retries", "0",
    "--agent", "custom/coord",
    "--model", "openai/gpt-6.2-sol#high",
    "--auto",
    "--quiet",
    "--dry-run",
    "--",
    "Build", "CSV", "export",
  ]);
  check(parsed.start.hours === 2 && parsed.start.minutes === 0, "parseArgs: --start 02:00");
  check(parsed.noNewAfter.hours === 6 && parsed.noNewAfter.minutes === 30, "parseArgs: --no-new-after=06:30");
  check(parsed.hardStop.hours === 8 && parsed.hardStop.minutes === 0, "parseArgs: --hard-stop 08:00");
  check(parsed.mode === "milestone", "parseArgs: --mode milestone");
  check(parsed.maxSessions === 5, "parseArgs: --max-sessions");
  check(parsed.maxSessionMinutes === 45, "parseArgs: --max-session-minutes");
  check(parsed.quotaCooldownMinutes === 15, "parseArgs: --quota-cooldown-minutes");
  check(parsed.maxQuotaRetries === 0, "parseArgs: --max-quota-retries allows 0");
  check(parsed.agent === "custom/coord", "parseArgs: --agent");
  check(parsed.model === "openai/gpt-6.2-sol#high", "parseArgs: --model");
  check(parsed.auto === true, "parseArgs: --auto");
  check(parsed.quiet === true, "parseArgs: --quiet");
  check(parsed.dryRun === true, "parseArgs: --dry-run");
  check(parsed.goal === "Build CSV export", "parseArgs: goal text after --");

  const noAgent = parseArgs(["--no-agent", "--no-auto", "Resume"]);
  check(noAgent.noAgent === true && noAgent.auto === false && noAgent.goal === "Resume", "parseArgs: --no-agent and --no-auto with positional goal");

  checkUsageError(() => parseArgs(["--agent", "x", "--no-agent"]), "agent + no-agent", "cannot be used together");
  checkUsageError(() => parseArgs(["--auto", "--no-auto"]), "auto + no-auto", "cannot be used together");
  checkUsageError(() => parseArgs(["--mode", "invalid"]), "invalid mode", "task' or 'milestone");
  checkUsageError(() => parseArgs(["--budget", "120"]), "removed --budget flag", "Unknown option");
  checkUsageError(() => parseArgs(["--unknown-flag"]), "unknown flag", "Unknown option");
  checkUsageError(() => parseArgs(["--max-sessions", "0"]), "zero max-sessions", "positive integer");
  checkUsageError(() => parseArgs(["--max-session-minutes", "0"]), "zero max-session-minutes", "positive integer");
  checkUsageError(() => parseArgs(["--start", "25:00"]), "invalid hour", "valid 24-hour");
  checkUsageError(() => parseArgs(["--hard-stop", "8:00"]), "single-digit hour", "HH:MM");
}

// --- 2. Overnight schedule resolution ---------------------------------------

{
  const s1 = resolveSchedule({
    now: localMs(2026, 11, 29, 23, 30),
    start: parseTimeOfDay("02:00"),
    noNewAfter: parseTimeOfDay("06:30"),
    hardStop: parseTimeOfDay("08:00"),
  });
  check(s1.startAt === localMs(2026, 11, 30, 2, 0), "schedule 23:30 -> tomorrow 02:00");
  check(s1.noNewAfterAt === localMs(2026, 11, 30, 6, 30), "schedule 23:30 -> tomorrow 06:30 cutoff");
  check(s1.hardStopAt === localMs(2026, 11, 30, 8, 0), "schedule 23:30 -> tomorrow 08:00 hard stop");

  const s2 = resolveSchedule({
    now: localMs(2026, 11, 30, 2, 15),
    start: parseTimeOfDay("02:00"),
    noNewAfter: parseTimeOfDay("06:30"),
    hardStop: parseTimeOfDay("08:00"),
  });
  check(s2.startAt === localMs(2026, 11, 30, 2, 15), "schedule 02:15 -> inside window, starts immediately");
  check(s2.noNewAfterAt === localMs(2026, 11, 30, 6, 30), "schedule 02:15 -> today 06:30 cutoff");
  check(s2.hardStopAt === localMs(2026, 11, 30, 8, 0), "schedule 02:15 -> today 08:00 hard stop");

  const s3 = resolveSchedule({
    now: localMs(2026, 11, 30, 0, 30),
    start: parseTimeOfDay("23:00"),
    noNewAfter: parseTimeOfDay("05:00"),
    hardStop: parseTimeOfDay("06:00"),
  });
  check(s3.startAt === localMs(2026, 11, 30, 0, 30), "schedule 00:30 in 23:00-05:00 -> starts immediately");
  check(s3.noNewAfterAt === localMs(2026, 11, 30, 5, 0), "schedule 00:30 in 23:00-05:00 -> today 05:00 cutoff");
  check(s3.hardStopAt === localMs(2026, 11, 30, 6, 0), "schedule 00:30 in 23:00-05:00 -> today 06:00 hard stop");

  const s4 = resolveSchedule({
    now: localMs(2026, 11, 30, 7, 0),
    start: parseTimeOfDay("02:00"),
    noNewAfter: parseTimeOfDay("06:30"),
  });
  check(s4.startAt === localMs(2026, 12, 1, 2, 0), "schedule 07:00 past 06:30 -> next day 02:00");
  check(s4.noNewAfterAt === localMs(2026, 12, 1, 6, 30), "schedule 07:00 -> next day 06:30");

  const s5 = resolveSchedule({
    now: localMs(2026, 11, 29, 22, 0),
    noNewAfter: parseTimeOfDay("03:00"),
  });
  check(s5.noNewAfterAt === localMs(2026, 11, 30, 3, 0), "schedule 22:00 without start -> tomorrow 03:00");

  const s6 = resolveSchedule({
    now: localMs(2026, 11, 30, 2, 0),
    noNewAfter: parseTimeOfDay("06:30"),
    hardStop: parseTimeOfDay("08:00"),
  });
  check(s6.noNewAfterAt === localMs(2026, 11, 30, 6, 30), "schedule 02:00 without start -> today 06:30");
  check(s6.hardStopAt === localMs(2026, 11, 30, 8, 0), "schedule 02:00 without start -> today 08:00");
}

// --- 3. Prompt & OpenCode CLI argument builders -----------------------------

{
  const newTaskPrompt = buildAutonomousPrompt({ goal: "Add CSV export", isResume: false });
  check(newTaskPrompt.includes("exact ID `autonomous`"), "prompt loads autonomous skill");
  check(newTaskPrompt.includes("arguments as: --task -- Add CSV export"), "prompt defaults to --task and goal");

  const resumeTaskPrompt = buildAutonomousPrompt({ goal: "Add CSV export", isResume: true });
  check(resumeTaskPrompt.endsWith("arguments as: --task"), "resume prompt drops goal and keeps --task");

  const newMilestonePrompt = buildAutonomousPrompt({ mode: "milestone", goal: "Add CSV export", isResume: false });
  check(newMilestonePrompt.includes("arguments as: --milestone -- Add CSV export"), "milestone prompt passes --milestone and goal");

  const resumeMilestonePrompt = buildAutonomousPrompt({ mode: "milestone", goal: "Add CSV export", isResume: true });
  check(resumeMilestonePrompt.endsWith("arguments as: --milestone"), "milestone resume prompt keeps --milestone only");

  const cliArgs = buildOpencodeArgs({
    agent: DEFAULT_AGENT,
    noAgent: false,
    model: "prov/mod#high",
    auto: true,
    title: "autonomous loop #1",
    prompt: resumeTaskPrompt,
  });
  check(JSON.stringify(cliArgs.slice(0, 10)) === JSON.stringify([
    "run", "--format", "json", "--agent", DEFAULT_AGENT, "--model", "prov/mod#high", "--auto", "--title", "autonomous loop #1",
  ]), "buildOpencodeArgs orders flags cleanly");

  const defaultAutoArgs = buildOpencodeArgs({ prompt: resumeTaskPrompt });
  check(defaultAutoArgs.includes("--auto"), "buildOpencodeArgs includes --auto by default");

  const noAgentArgs = buildOpencodeArgs({ noAgent: true, auto: false, prompt: resumeTaskPrompt });
  check(!noAgentArgs.includes("--agent") && !noAgentArgs.includes("--auto"), "buildOpencodeArgs omits --agent and --auto when disabled");
}

// --- 4. Checkpoint, steering, NDJSON & quota parsing ------------------------

{
  const handoff = parseActiveCheckpoint("## CURRENT STATE\nRun: 12/240\nSTOP_REASON: milestone-handoff\n## NEXT\nStart M2\n");
  check(handoff.stopReason === "milestone-handoff" && handoff.retryAfterMs === null, "parses STOP_REASON: milestone-handoff");

  const quota = parseActiveCheckpoint(
    "## CURRENT STATE\nSTOP_REASON: `quota-wait`\n- RETRY_AFTER: 2026-11-30T04:15:00Z\n",
  );
  check(quota.stopReason === "quota-wait", "parses backticked STOP_REASON: quota-wait");
  check(quota.retryAfterMs === Date.parse("2026-11-30T04:15:00Z"), "parses ISO-8601 RETRY_AFTER");

  check(parseActiveCheckpoint("## CURRENT STATE\nrunning\n").stopReason === null, "missing STOP_REASON returns null");

  check(isSteeringPaused("- mode: pause\n- priority: T2\n") === true, "steering pause detected");
  check(isSteeringPaused("- mode: continue\n") === false, "steering continue not paused");

  check(parseJsonLine('{"type":"step_finish","sessionID":"ses_1"}')?.type === "step_finish", "parseJsonLine valid");
  check(parseJsonLine("not json") === null, "parseJsonLine non-JSON");
  check(extractPromptTokens({ input: 1000, output: 200, reasoning: 50, cache: { read: 9000, write: 500 } }) === 10750, "extractPromptTokens sums prompt + output + cache + reasoning");

  // Exact shape seen in OpenCode v2.3.0 Alibaba Cloud quota trace
  check(
    classifyQuotaError({
      type: "provider.quota",
      message: "Allocated quota exceeded, please increase your quota limit.",
      status: 429,
      response: { body: '{"error":{"type":"insufficient_quota","code":"insufficient_quota"}}' },
    }) === true,
    "classifyQuotaError matches provider.quota",
  );
  check(classifyQuotaError({ type: "provider.rate-limit", message: "Too many requests", status: 429 }) === true, "classifyQuotaError matches provider.rate-limit");
  check(classifyQuotaError({ type: "unknown", message: "The usage limit has been reached" }) === true, "classifyQuotaError matches usage limit");
  check(classifyQuotaError({ type: "provider.auth", message: "Invalid API key", status: 401 }) === false, "classifyQuotaError rejects 401 auth");
  check(classifyQuotaError({ type: "invalid_request", message: "Bad request", status: 400 }) === false, "classifyQuotaError rejects 400");
  check(classifyQuotaError(null, "Segmentation fault") === false, "classifyQuotaError rejects generic crash");
}

// --- 5. Pure decision matrix ------------------------------------------------

{
  const before = { head: "abc", status: "", backlogHash: "b1", activeHash: "a1", activeExists: true };
  const afterProgressed = { head: "def", status: "", backlogHash: "b2", activeHash: "a2", activeExists: true };
  const afterDone = { head: "def", status: "", backlogHash: "b2", activeHash: null, activeExists: false };
  const okRun = { exitCode: 0, abortedByHardStop: false, abortedBySignal: false, lastError: null, stderr: "" };

  check(
    decideNextAction({ runResult: okRun, before, after: afterDone }).reason === "completed",
    "decide: missing active.md stops completed",
  );
  for (const handoffReason of ["task-handoff", "milestone-acceptance", "milestone-handoff"]) {
    const d = decideNextAction({
      runResult: okRun,
      before,
      after: afterProgressed,
      activeState: { stopReason: handoffReason, retryAfterMs: null },
      sessionsRun: 1,
      maxSessions: 30,
    });
    check(d.action === "continue" && d.reason === handoffReason, `decide: ${handoffReason} with progress continues`);
  }
  check(
    decideNextAction({
      runResult: okRun,
      before,
      after: before,
      activeState: { stopReason: "task-handoff", retryAfterMs: null },
    }).reason === "no-progress",
    "decide: task-handoff without progress fails closed (no-progress)",
  );
  check(
    decideNextAction({
      runResult: okRun,
      before,
      after: afterProgressed,
      activeState: { stopReason: "milestone-handoff", retryAfterMs: null },
      sessionsRun: 30,
      maxSessions: 30,
    }).reason === "max-sessions",
    "decide: milestone-handoff at maxSessions stops",
  );
  check(
    decideNextAction({
      runResult: okRun,
      before,
      after: afterProgressed,
      activeState: { stopReason: "task-handoff", retryAfterMs: null },
      nowMs: 1000,
      noNewAfterMs: 999,
    }).reason === "schedule-window-ended",
    "decide: task-handoff past noNewAfter stops",
  );
  check(
    decideNextAction({
      runResult: okRun,
      before,
      after: afterProgressed,
      steeringPaused: true,
      activeState: { stopReason: "milestone-handoff", retryAfterMs: null },
    }).reason === "paused",
    "decide: steering pause stops",
  );

  const dTimeout = decideNextAction({
    runResult: { exitCode: 1, abortedByHardStop: false, abortedBySessionTimeout: true, abortedBySignal: false, lastError: null, stderr: "" },
    before,
    after: afterProgressed,
  });
  check(dTimeout.action === "stop" && dTimeout.reason === "session-timeout" && dTimeout.exitCode === 1, "decide: session-timeout stops with exitCode 1");

  for (const terminalReason of ["paused", "needs-user", "blocked", "persistence-blocked", null]) {
    const d = decideNextAction({
      runResult: okRun,
      before,
      after: afterProgressed,
      activeState: terminalReason ? { stopReason: terminalReason, retryAfterMs: null } : null,
    });
    check(d.action === "stop" && d.reason === (terminalReason ?? "unknown-stop"), `decide: fail-closed on ${terminalReason}`);
  }

  // Coordinator quota hit mid-session (exit 1, provider.quota)
  const quotaRun = {
    exitCode: 1,
    abortedByHardStop: false,
    abortedBySignal: false,
    lastError: { type: "provider.quota", message: "Allocated quota exceeded", status: 429 },
    stderr: "",
  };
  const empty = { ...before, activeExists: false, backlogHash: null, activeHash: null };
  const plannerQuota = { planning: true, runResult: quotaRun, before: empty, after: empty };
  check(decideNextAction(plannerQuota).retryOriginalGoal, "quota before plan retries original goal");
  check(decideNextAction({ ...plannerQuota, maxSessions: 1 }).reason === "max-sessions", "planner retry respects budget");
  check(decideNextAction({ ...plannerQuota, after: { ...empty, backlogHash: "partial" } }).reason === "incomplete-plan",
    "partial plan on quota cannot launch a coordinator");

  const dQuotaProgress = decideNextAction({
    runResult: quotaRun,
    before,
    after: afterProgressed,
    consecutiveQuotaRetries: 3,
    quotaCooldownMs: 60_000,
    nowMs: 1_000,
    noNewAfterMs: 100_000,
  });
  check(
    dQuotaProgress.action === "sleep-and-retry" && dQuotaProgress.nextQuotaRetries === 0 && dQuotaProgress.waitMs === 60_000,
    "decide: coordinator quota with progress resets no-work retry count",
  );

  const dQuotaNoProgress = decideNextAction({
    runResult: quotaRun,
    before,
    after: before,
    consecutiveQuotaRetries: 8,
    maxQuotaRetries: 8,
  });
  check(
    dQuotaNoProgress.action === "stop" && dQuotaNoProgress.reason === "quota-retry-limit",
    "decide: coordinator quota stops at maxQuotaRetries",
  );

  const dQuotaPastWindow = decideNextAction({
    runResult: quotaRun,
    before,
    after: before,
    quotaCooldownMs: 30 * 60_000,
    nowMs: 1_000,
    noNewAfterMs: 10 * 60_000,
  });
  check(
    dQuotaPastWindow.action === "stop" && dQuotaPastWindow.reason === "schedule-window-ended",
    "decide: coordinator quota stops instead of sleeping past noNewAfter",
  );

  const dRound0Quota = decideNextAction({
    runResult: quotaRun,
    before: { head: "abc", status: "", backlogHash: null, activeHash: null, activeExists: false },
    after: { head: "abc", status: "", backlogHash: null, activeHash: null, activeExists: false },
    hadInitialState: false,
    quotaCooldownMs: 1_000,
    nowMs: 1_000,
  });
  check(dRound0Quota.retryOriginalGoal === true, "decide: round-0 quota failure retries original goal");

  // Child STOP_REASON: quota-wait with explicit RETRY_AFTER
  const dChildQuota = decideNextAction({
    runResult: okRun,
    before,
    after: afterProgressed,
    activeState: { stopReason: "quota-wait", retryAfterMs: 50_000 },
    nowMs: 10_000,
    quotaCooldownMs: 30 * 60_000,
  });
  check(
    dChildQuota.action === "sleep-and-retry" && dChildQuota.reason === "child-quota-wait" && dChildQuota.waitMs === 40_000,
    "decide: child quota-wait uses exact RETRY_AFTER delta",
  );

  // Non-quota exit 1
  const dCrash = decideNextAction({
    runResult: { exitCode: 1, abortedByHardStop: false, abortedBySignal: false, lastError: { type: "unknown", message: "boom" }, stderr: "" },
    before,
    after: afterProgressed,
  });
  check(dCrash.action === "stop" && dCrash.reason === "opencode-error" && dCrash.exitCode === 1, "decide: non-quota error stops");
}

// --- 6. End-to-end mocked opencode runner & lockfile tests -----------------

const scratch = await mkdtemp(join(tmpdir(), "agenticale-loop-test-"));

try {
  // Repo fixture with git history
  const repoDir = join(scratch, "repo");
  await mkdir(repoDir, { recursive: true });
  execFileSync("git", ["init"], { cwd: repoDir, stdio: "ignore" });
  execFileSync("git", ["config", "user.name", "Test User"], { cwd: repoDir, stdio: "ignore" });
  execFileSync("git", ["config", "user.email", "test@example.com"], { cwd: repoDir, stdio: "ignore" });
  await writeFile(join(repoDir, "README.md"), "# Test\n", "utf8");
  execFileSync("git", ["add", "README.md"], { cwd: repoDir, stdio: "ignore" });
  execFileSync("git", ["commit", "-m", "init"], { cwd: repoDir, stdio: "ignore" });

  // Fake opencode shim using process.execPath explicitly (no PATH assumption)
  const fakeScript = join(scratch, "fake-opencode.mjs");
  const fakeLog = join(scratch, "calls.json");
  const fakeShim = join(scratch, "fake-opencode");

  await writeFile(
    fakeScript,
    `#!/usr/bin/env node
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const logPath = ${JSON.stringify(fakeLog)};
let calls = [];
try { calls = JSON.parse(readFileSync(logPath, "utf8")); } catch {}
calls.push(process.argv.slice(2));
writeFileSync(logPath, JSON.stringify(calls, null, 2));

const cwd = process.cwd();
const n = calls.length;

if (n === 1) {
  mkdirSync(join(cwd, ".agenticale"), { recursive: true });
  writeFileSync(join(cwd, "BACKLOG.md"), "- [x] M1 T1\\n- [ ] M1 T2\\n- [ ] M2 T3\\n");
  writeFileSync(join(cwd, ".agenticale", "active.md"), "STOP_REASON: task-handoff\\nNEXT: M1 T2\\n");
  process.stdout.write(JSON.stringify({ type: "step_finish", sessionID: "ses_1", part: { type: "step-finish", cost: 0.12, tokens: { input: 2000, output: 100, reasoning: 0, cache: { read: 8000, write: 0 } } } }) + "\\n");
  process.exit(0);
}

if (n === 2) {
  writeFileSync(join(cwd, "BACKLOG.md"), "- [x] M1 T1\\n- [x] M1 T2\\n- [ ] M1 acceptance\\n- [ ] M2 T3\\n");
  writeFileSync(join(cwd, ".agenticale", "active.md"), "STOP_REASON: milestone-acceptance\\nNEXT: M1 acceptance\\n");
  process.stdout.write(JSON.stringify({ type: "step_finish", sessionID: "ses_2", part: { type: "step-finish", cost: 0.10, tokens: { input: 2000, output: 100, reasoning: 0, cache: { read: 7000, write: 0 } } } }) + "\\n");
  process.exit(0);
}

if (n === 3) {
  process.stdout.write(JSON.stringify({ type: "step_finish", sessionID: "ses_3", part: { type: "step-finish", cost: 0.05, tokens: { input: 1000, output: 50, reasoning: 0, cache: { read: 5000, write: 0 } } } }) + "\\n");
  process.stdout.write(JSON.stringify({ type: "error", sessionID: "ses_3", error: { type: "provider.quota", message: "Allocated quota exceeded", status: 429 } }) + "\\n");
  process.exit(1);
}

if (n === 4) {
  writeFileSync(join(cwd, "BACKLOG.md"), "- [x] M1 complete\\n- [ ] M2 T3\\n");
  writeFileSync(join(cwd, ".agenticale", "active.md"), "STOP_REASON: milestone-handoff\\nNEXT: M2 T3\\n");
  process.stdout.write(JSON.stringify({ type: "step_finish", sessionID: "ses_4", part: { type: "step-finish", cost: 0.14, tokens: { input: 2500, output: 120, reasoning: 0, cache: { read: 9000, write: 0 } } } }) + "\\n");
  process.exit(0);
}

writeFileSync(join(cwd, "BACKLOG.md"), "- [x] M1 complete\\n- [x] M2 complete\\n");
rmSync(join(cwd, ".agenticale", "active.md"), { force: true });
process.stdout.write(JSON.stringify({ type: "step_finish", sessionID: "ses_5", part: { type: "step-finish", cost: 0.18, tokens: { input: 3000, output: 150, reasoning: 0, cache: { read: 12000, write: 0 } } } }) + "\\n");
process.exit(0);
`,
    "utf8",
  );
  await writeFile(fakeShim, `#!/bin/sh\nexec "${process.execPath}" "${fakeScript}" "$@"\n`, "utf8");
  await chmod(fakeShim, 0o755);

  await writeFile(join(repoDir, "BACKLOG.md"), "- [ ] T1 First task");
  const result = await runLoop({
    start: null,
    noNewAfter: null,
    hardStop: null,
    mode: "task",
    maxSessions: 8,
    maxSessionMinutes: null,
    quotaCooldownMinutes: 0.0001,
    maxQuotaRetries: 3,
    agent: DEFAULT_AGENT,
    noAgent: false,
    model: null,
    auto: false,
    cwd: repoDir,
    opencodeBin: fakeShim,
    quiet: true,
    dryRun: false,
    goal: "Implement task loop test",
  });

  check(result.exitCode === 0 && result.stopReason === "completed", "e2e loop: completes with exitCode 0");
  check(result.sessions.length === 5, "e2e loop: ran 5 sessions (task-handoff, milestone-acceptance, quota retry, milestone-handoff, complete)");
  check(result.sessions[0].lastPromptTokens === 10_100, "e2e loop: captured step_finish prompt tokens");

  const recordedCalls = JSON.parse(await readFile(fakeLog, "utf8"));
  check(recordedCalls[0].at(-1).includes("--task -- Implement task loop test"), "existing backlog receives steering without replanning");
  check(recordedCalls[1].at(-1).endsWith("arguments as: --task"), "e2e loop: call 2 resumes with --task only");
  check(recordedCalls[2].at(-1).endsWith("arguments as: --task"), "e2e loop: call 3 resumes after milestone-acceptance with --task only");
  check(recordedCalls[3].at(-1).endsWith("arguments as: --task"), "e2e loop: call 4 resumes after quota with --task only");
  check(recordedCalls[4].at(-1).endsWith("arguments as: --task"), "e2e loop: call 5 resumes after milestone-handoff with --task only");

  const plannerOptions = parseArgs(["--planner-model", "test/planner", "--model", "test/worker",
    "--opencode-bin", fakeShim, "--no-auto", "--quiet", "--", "Plan project"]);
  await writeFile(fakeScript, `
import { appendFileSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
appendFileSync("sessions", JSON.stringify(process.argv.slice(2)) + "\\n");
if (process.argv.at(-1).includes("--plan --")) {
  mkdirSync(".agenticale");
  writeFileSync("BACKLOG.md", "- [ ] T1 First");
  writeFileSync(".agenticale/active.md", "STOP_REASON: task-handoff\\nNEXT: T1\\n");
} else {
  rmSync(".agenticale/active.md", { force: true });
}
`);
  const cwd = await mkdtemp(join(scratch, "project-"));
  const planned = await runLoop({ ...plannerOptions, cwd });
  const calls = (await readFile(join(cwd, "sessions"), "utf8")).trim().split("\n").map(line => JSON.parse(line));
  check(planned.stopReason === "completed" && calls.length === 2, "plan and execution are separate");
  check(calls[0].includes("test/planner") && calls[0].at(-1).endsWith("--plan -- Plan project"), "planner receives goal");
  check(calls[1].includes("test/worker") && calls[1].at(-1).endsWith("--task"), "fresh coordinator resumes");
  for (const model of [null, "test/coordinator"]) {
    const dir = await mkdtemp(join(scratch, "default-plan-"));
    const result = await runLoop({ ...plannerOptions, cwd: dir, plannerModel: null, model });
    const sessions = (await readFile(join(dir, "sessions"), "utf8")).trim().split("\n").map(line => JSON.parse(line));
    check(result.stopReason === "completed" && sessions.length === 2
      && sessions[0].at(-1).endsWith("--plan -- Plan project") && sessions[1].at(-1).endsWith("--task"),
      "new projects always plan before execution");
    check(sessions.every(args => model ? args.includes(model) : !args.includes("--model")),
      "planning inherits coordinator model selection");
  }
  const limited = await mkdtemp(join(scratch, "limited-"));
  const one = await runLoop({ ...plannerOptions, cwd: limited, maxSessions: 1 });
  check(one.stopReason === "max-sessions", "planning consumes a session");
  const resumed = await runLoop({ ...plannerOptions, cwd: limited, goal: "" });
  check(resumed.stopReason === "completed" && resumed.sessions.length === 1, "existing state skips planner");
  for (const checkpoint of ["", "STOP_REASON: task-handoff\nNEXT: T1"]) {
    await writeFile(fakeScript, `
      import { mkdirSync, writeFileSync } from "node:fs";
      mkdirSync(".agenticale");
      writeFileSync("BACKLOG.md", "- [ ] T10 depends on T1");
      if (${!!checkpoint}) writeFileSync(".agenticale/active.md", ${JSON.stringify(checkpoint)});
    `);
    const invalid = await runLoop({ ...plannerOptions, cwd: await mkdtemp(join(scratch, "invalid-")) });
    check(invalid.stopReason === "incomplete-plan" && invalid.exitCode === 1, "missing or unmatched handoff stops");
  }

  // Lockfile should be cleaned up and never inside repoDir
  const lockExistsAfter = await stat(lockPathFor(repoDir)).then(() => true, () => false);
  check(lockExistsAfter === false, "e2e loop: lockfile cleaned up after run");
  const snap = await snapshotProgress(repoDir);
  check(!snap.status.includes(".lock"), "e2e loop: no lockfile in git working tree");

  // Lockfile contention & stale PID recovery
  const release = await acquireLock(repoDir);
  let blocked = false;
  try {
    await acquireLock(repoDir);
  } catch (error) {
    blocked = error instanceof LoopError && error.message.includes("already running");
  } finally {
    await release();
  }
  check(blocked, "lockfile: refuses concurrent instance for same cwd");

  // Stale PID lockfile is recovered
  const lockPath = lockPathFor(repoDir);
  await writeFile(lockPath, JSON.stringify({ pid: 99999999, cwd: repoDir }) + "\n", "utf8");
  const releaseStale = await acquireLock(repoDir);
  await releaseStale();
  check(true, "lockfile: recovers stale PID lock");

  // CLI --dry-run and --help smoke
  const dryRun = execFileSync(process.execPath, [modulePath, "--dry-run", "--cwd", repoDir, "--start", "02:00", "--no-new-after", "06:30", "--", "Nightly goal"], {
    encoding: "utf8",
  });
  check(dryRun.includes("mode: task") && dryRun.includes("startAt:") && dryRun.includes("command:"), "CLI --dry-run prints mode, schedule, and command");

  const helpOut = execFileSync(process.execPath, [modulePath, "--help"], { encoding: "utf8" });
  check(helpOut.includes("--mode task|milestone") && helpOut.includes("--max-session-minutes") && helpOut.includes("--no-new-after") && helpOut.includes("--hard-stop"), "CLI --help documents mode, session timeout, and schedule flags");
} finally {
  await rm(scratch, { recursive: true, force: true });
}

console.log(`opencode-loop tests passed: ${assertions} assertions`);
