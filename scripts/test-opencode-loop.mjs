#!/usr/bin/env node

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmod, mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import {
  DEFAULT_AGENT,
  DEFAULT_MAX_QUOTA_RETRIES,
  DEFAULT_MAX_SESSIONS,
  DEFAULT_QUOTA_COOLDOWN_MINUTES,
  LoopError,
  UsageError,
  acquireLock,
  buildOpencodeArgs,
  classifyQuotaError,
  extractPromptTokens,
  lockPathFor,
  parseArgs,
  parseJsonLine,
  parseTimeOfDay,
  resolveSchedule,
} from "../autonomous/opencode.mjs";

const repository = resolve(import.meta.dirname, "..");
const modulePath = join(repository, "autonomous", "run.mjs");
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
  assert.throws(() => parseArgs(["--message", "--dry-run"]), /requires a value/);
  assert.throws(() => parseArgs(["--message=  "]), /requires a value/);
  const defaults = parseArgs([]);
  check(defaults.agent === DEFAULT_AGENT, "parseArgs: default agent");
  check(defaults.noAgent === false, "parseArgs: default noAgent false");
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
  checkUsageError(() => parseArgs(["--mode", "invalid"]), "invalid mode", "Unknown option");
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
  const cliArgs = buildOpencodeArgs({
    agent: DEFAULT_AGENT,
    noAgent: false,
    model: "prov/mod#high",
    auto: true,
    title: "autonomous loop #1",
    prompt: "prompt",
  });
  check(JSON.stringify(cliArgs.slice(0, 11)) === JSON.stringify([
    "run", "--standalone", "--format", "json", "--agent", DEFAULT_AGENT, "--model", "prov/mod#high", "--auto", "--title", "autonomous loop #1",
  ]), "buildOpencodeArgs orders flags cleanly");

  const defaultAutoArgs = buildOpencodeArgs({ prompt: "prompt" });
  check(defaultAutoArgs.includes("--auto"), "buildOpencodeArgs includes --auto by default");

  const noAgentArgs = buildOpencodeArgs({ noAgent: true, auto: false, prompt: "prompt" });
  check(!noAgentArgs.includes("--agent") && !noAgentArgs.includes("--auto"), "buildOpencodeArgs omits --agent and --auto when disabled");
}

// --- 4. Checkpoint, steering, NDJSON & quota parsing ------------------------

{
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

  const { runLoop } = await import("../autonomous/run.mjs");
  const { repository: openRepo } = await import("../autonomous/store.mjs");
  const { parseResult, validatePlan } = await import("../autonomous/project.mjs");
  const task = { title: "deliver", acceptance: "verified", dependsOn: [] };
  assert.throws(() => validatePlan([{ ...task, dependsOn: [0] }]), /cycle/);
  assert.throws(() => validatePlan([{ ...task, dependsOn: [1] }]), /dependency/);
  assert.throws(() => validatePlan([]), /tasks/);
  assert.throws(() => parseResult('{"id":"old"}', { id: "current" }), /stale/);
  assert.throws(() => parseResult("Review underway.", { id: "current" }), /final JSON report/);
  assert.throws(() => parseResult('{"id":"a","status":"done","summary":"ok"}',
    { role: "task", id: "a" }), /evidence/);
  const done = {
    id: "a", status: "done", summary: "ok", remaining: 20, blockers: [], files: ["file"],
    checks: { status: "passed", evidence: "tests passed" },
    review: { status: "passed", evidence: "tier 1 passed" },
  };
  const parseTask = report => parseResult(JSON.stringify(report), { role: "task", id: "a" });
  assert.throws(() => parseTask({ ...done, checks: { status: "pending", evidence: "not run" } }), /Checks/);
  assert.throws(() => parseTask({ ...done, review: { status: "pending", evidence: "waiting" } }), /review/);
  assert.throws(() => parseTask({ ...done, checks: "not run", review: "pending" }), /Checks/);
  const investigation = { ...done, review: { status: "not_required", evidence: "investigation only" } };
  assert.throws(() => parseTask(investigation), /review/);
  assert.equal(parseTask({ ...investigation, files: [] }).status, "done");
  assert.throws(() => parseResult(JSON.stringify({ id: "a", status: "plan", summary: "repeat", tasks: [task] }),
    { role: "assess", id: "a" }, { milestones: [{ fingerprint: "deliver" }] }), /Repeated/);

  const fake = join(scratch, "fake-opencode");
  const script = join(scratch, "fixture.mjs");
  await writeFile(fake, `#!/bin/sh\nexec "${process.execPath}" "${script}" "$@"\n`);
  await chmod(fake, 0o755);
  await writeFile(script, `
    import { readFileSync, writeFileSync } from "node:fs";
    import { setTimeout as sleep } from "node:timers/promises";
    const request = JSON.parse(process.argv.at(-1).split("\\n").at(-1));
    const { id, role, index, goal } = request;
    if (goal === "pause test" && role === "plan") {
      for (let i = 0; i < 300; i++) {
        try { readFileSync(".git/agenticale/pause"); break; } catch { await sleep(10); }
      }
    }
    if (goal === "chat" && (index === 1 ? request.userMessage !== "keep it small" : request.userMessage)) throw Error("Wrong steering");
    if (goal === "project" && index === 0 && request.userMessage !== "GPU passed") throw new Error("Missing message");
    if (role === "assess" && request.userMessage) throw new Error("Repeated message");
    const emit = event => console.log(JSON.stringify({ ...event, sessionID: id }));
    emit({ type: "step_start", part: { type: "step-start" } });
    for (let i = 0; i < 100; i++) {
      if (JSON.parse(readFileSync(".git/agenticale/state.json")).active.sessionID === id) break;
      if (i === 99) throw new Error("Missing active session ID");
      await sleep(10);
    }
    if (goal === "partial" && !request.partialFiles) {
      writeFileSync("README.md", "edited");
      writeFileSync("partial.ts", "partial");
      emit({ type: "error", error: { type: "provider.quota" } });
    } else if (goal === "disconnect" || goal === "dirty disconnect") {
      if (goal === "dirty disconnect") writeFileSync("partial.ts", "partial");
      emit({ type: "error", error: { message: "Connection lost while reading the response: ECONNRESET" } });
    } else if (goal === "quota") {
      emit({ type: "error", error: { type: "provider.quota" } });
    } else {
      let report;
      if (role === "plan") {
        report = { id, status: "plan", summary: "deliver",
          tasks: [{ title: "finish", acceptance: "ok", dependsOn: [1] }, ${JSON.stringify(task)}] };
      } else if (role === "task") {
        if (index === 1 && !request.partialFiles) writeFileSync("new file", goal === "pause test" ? "revised" : "content");
        report = { ...${JSON.stringify(done)}, id, files: index === 1 ? ["new file"] : [] };
        if (goal === "partial") {
          report.files = ["partial.ts"];
          if (request.steering === "Use tests") report.files.push("README.md");
        }
      } else report = { id, status: "complete", summary: "verified" };
      if (goal === "blocked") report = { id, status: "blocked", summary: "need help" };
      emit({ type: "tool_use", part: { tool: "subagent", state: { input: {
        agent: "agenticale/review", description: "Inspect changes", prompt: "private prompt"
      } } } });
      emit({ type: "text", part: { type: "text", text: "Review underway." } });
      emit({ type: "step_finish", part: { type: "step-finish", reason: "stop" } });
      emit({ type: "step_start", part: { type: "step-start" } });
      emit({ type: "text", part: { type: "text", text: JSON.stringify(report) } });
      emit({ type: "step_finish", part: { type: "step-finish", reason: "stop", cost: 0.25, tokens: { input: 30 } } });
    }
  `);
  const chat = join(scratch, "chat");
  execFileSync("git", ["clone", repoDir, chat], { stdio: "ignore" });
  execFileSync("git", ["config", "user.name", "Test User"], { cwd: chat });
  execFileSync("git", ["config", "user.email", "test@example.com"], { cwd: chat });
  await writeFile(join(scratch, "opencode"), await readFile(fake), { mode: 0o755 });
  const control = (...args) => execFileSync(process.execPath,
    [join(repository, "autonomous/control.mjs"), ...args], {
      cwd: chat, encoding: "utf8", timeout: 5000,
      env: { ...process.env, PATH: scratch + ":" + process.env.PATH },
    });
  const idle = async () => {
    for (let i = 0; i < 60; i++) {
      const state = JSON.parse(control("status"));
      if (!state.running) return state;
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    throw Error("Supervisor did not stop");
  };
  assert.match(control("status"), /No project/);
  assert.match(control("plan", "chat"), /launched/);
  assert.equal((await idle()).tasks.length, 2);
  assert.match(control("resume", "keep it small"), /launched/);
  assert.equal((await idle()).complete, "verified");

  assert.match(control("start", "pause test"), /launched/);
  for (let i = 0; i < 50 && !JSON.parse(control("status")).active; i++) {
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  assert.equal(JSON.parse(control("pause")).paused, true);
  const paused = await idle();
  assert.equal(paused.tasks.length, 2);
  assert.equal(paused.last.role, "plan");
  assert.match(control("resume"), /launched/);
  const resumed = await idle();
  assert.equal(resumed.paused, false);
  assert.equal(resumed.complete, "verified");

  const options = parseArgs(["--cwd", repoDir, "--opencode-bin", fake, "--quiet",
    "--model", "test/coord", "--planner-model", "test/plan"]);
  const repo = openRepo(repoDir);
  const read = () => repo.load("");
  const steering = join(repo.dir, "steering.md");
  const start = goal => runLoop({ ...options, goal, maxSessions: 1 });
  check((await runLoop({ ...options, goal: "new", dryRun: true })).reason.includes("test/plan"), "preview planner");
  await assert.rejects(read, /new project/);
  const output = execFileSync(process.execPath, [modulePath, "--cwd", repoDir, "--opencode-bin", fake,
    "--model", "test/coord", "--planner-model", "test/plan", "--max-sessions", "1", "--", "project"],
    { encoding: "utf8" });
  assert.match(output, /\[\+\d+s\] agenticale\/review — Inspect changes/);
  assert.match(output, /Review underway\./);
  assert.match(output, /- deliver/);
  assert.doesNotMatch(output, /private prompt|"status"|"id"/);
  check((await read()).tasks.length === 2, "plan persisted");
  await assert.rejects(start("other"), /Active project/);
  await writeFile(steering, "mode: pause");
  check((await runLoop(options)).reason === "Paused", "pause before launch");
  await writeFile(steering, "Use tests");
  const prior = await read();
  const hook = join(repoDir, ".git", "hooks", "pre-commit");
  await writeFile(hook, "#!/bin/sh\nexit 1\n", { mode: 0o755 });
  await assert.rejects(runLoop({ ...options, model: null, plannerModel: null, maxSessions: 1 }), /git commit/);
  const pending = await read();
  check(pending.pending && pending.head === prior.head, "failed commit retains approved tree");
  await rm(hook);
  await repo.finishCommit(pending);
  const committed = await read();
  check(committed.tasks[1].receipt.revision !== prior.head, "ready dependency committed first");
  check(committed.sessions[1].model === "test/coord", "task model selected");
  check(committed.sessions[1].cost === 0.25 && committed.sessions[1].tokens === 30, "usage recorded");
  // Simulate interruption after commit and before receipt persistence.
  const tree = execFileSync("git", ["rev-parse", "HEAD^{tree}"], { cwd: repoDir, encoding: "utf8" }).trim();
  await repo.save({ ...committed, head: prior.head, tasks: prior.tasks,
    pending: { tree, index: 1, report: committed.tasks[1].receipt } });
  check((await runLoop({ ...options, model: null, plannerModel: null, message: "GPU passed" })).reason === "verified", "resumed to assessment");
  const completed = await read();
  check(completed.head === committed.head && completed.sessions.at(-1).model === "test/plan",
    "no duplicate commit and planner reassesses");
  check((await runLoop(options)).reason === "verified", "completed goal stays closed");
  await start("blocked");
  check((await runLoop(options)).exitCode === 1 && (await read()).sessions.length === 1, "no blind blocker retry");
  const interrupted = await read();
  delete interrupted.blocked;
  interrupted.active = { role: "task" };
  await repo.save(interrupted);
  check((await runLoop(options)).exitCode === 1, "crash requires acknowledgement");
  await writeFile(join(repoDir, "unrelated"), "partial");
  check((await runLoop({ ...options, retry: true })).exitCode === 1, "refuse edits for an unmatched task");
  check((await read()).active.role === "task", "failed retry retains interruption");
  check(await readFile(join(repoDir, "unrelated"), "utf8") === "partial", "preserved partial edits");
  await rm(join(repoDir, "unrelated"));
  await repo.save({ ...interrupted, goal: "disconnect" });
  const single = { ...options, maxSessions: 1 };
  await runLoop({ ...single, retry: true });
  for (const delay of [10, 20, 40]) {
    const waiting = await read();
    const last = waiting.sessions.at(-1);
    check(last.outcome === "connection" && !waiting.active && !waiting.blocked &&
      waiting.retryAt >= last.started + last.durationMs + delay * 1000, "connection backoff " + delay);
    await repo.save({ ...waiting, retryAt: 0 });
    await runLoop(single);
  }
  check(/exhausted/.test((await read()).blocked), "connection retries bounded across resumes");
  await repo.save({ ...interrupted, tasks: prior.tasks, goal: "dirty disconnect" });
  const dirty = await runLoop({ ...options, retry: true });
  check(dirty.exitCode === 1 && /partial edits/.test(dirty.reason), "dirty disconnect requires inspection");
  await rm(join(repoDir, "partial.ts"));
  await repo.save({ ...interrupted, goal: "quota" });
  const quota = await runLoop({ ...options, retry: true, quotaCooldownMinutes: 0, maxQuotaRetries: 1 });
  check(quota.exitCode === 1 && (await read()).retries === 2, "quota retries bounded");
  check((await read()).sessions.at(-1).cost === null, "missing cost is unknown");

  const resume = { ...options, retry: true, maxSessions: 1, quotaCooldownMinutes: 0 };
  await repo.save({ ...interrupted, tasks: prior.tasks, goal: "partial", active: { role: "task", index: 1 } });
  await writeFile(join(repoDir, "partial.ts"), "unfinished");
  check((await runLoop({ ...resume, dryRun: true })).reason.includes("partialFiles"),
    "interrupted task can resume with edits");
  await rm(join(repoDir, "partial.ts"));
  const partial = await runLoop({ ...resume, maxSessions: 2 });
  check(partial.exitCode === 1 && /--retry/.test(partial.reason), "dirty quota stops before automatic retry");
  const stopped = await read();
  check(stopped.sessions.length === interrupted.sessions.length + 1, "one quota attempt");
  check((await runLoop(options)).exitCode === 1, "ordinary resume refuses partial edits");
  const preview = await runLoop({ ...resume, message: parseArgs(["--message", "GPU passed"]).message, dryRun: true });
  const request = JSON.parse(JSON.parse(preview.reason).at(-1).split("\n").at(-1));
  assert.equal(request.userMessage, "GPU passed");
  assert.equal(request.goal, "partial");
  assert.equal(request.steering, "Use tests");
  assert.deepEqual(request.partialFiles, ["README.md", "partial.ts"]);
  assert.deepEqual(await read(), stopped);
  const git = (...args) => execFileSync("git", args, { cwd: repoDir, encoding: "utf8" });
  await repo.save({ ...stopped, head: prior.head });
  await assert.rejects(runLoop(resume), /Branch or HEAD changed/);
  await repo.save(stopped);
  git("add", "README.md");
  await assert.rejects(runLoop(resume), /Unexpected staged changes/);
  git("restore", "--staged", "README.md");
  await writeFile(steering, "Omit inherited edit");
  await assert.rejects(runLoop(resume), /Worktree differs/);
  check((await read()).head === stopped.head && !git("diff", "--cached"), "incomplete report leaves edits unstaged");
  await writeFile(steering, "Use tests");
  await runLoop(resume);
  const recovered = await read();
  check(recovered.tasks[1].receipt.revision === recovered.head && recovered.head !== stopped.head,
    "retry commits the full task after checks and review");
  check(git("show", "HEAD:partial.ts") === "partial" && git("show", "HEAD:README.md") === "edited",
    "inherited edits preserved");
  check(!git("status", "--porcelain"), "clean after recovery");

  const helpOut = execFileSync(process.execPath, [modulePath, "--help"], { encoding: "utf8" });
  check(helpOut.includes("--planner-model") && helpOut.includes("--max-session-minutes") && helpOut.includes("--no-new-after") && helpOut.includes("--hard-stop"), "CLI --help documents mode, session timeout, and schedule flags");
} finally {
  await rm(scratch, { recursive: true, force: true });
}

console.log(`opencode-loop tests passed: ${assertions} assertions`);
