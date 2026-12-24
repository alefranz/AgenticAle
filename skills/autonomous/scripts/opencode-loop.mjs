#!/usr/bin/env node
/**
 * AgenticAle overnight OpenCode loop runner.
 *
 * Packaged alongside the autonomous skill and installed with it.
 * Dependency-free (Node builtins only, ESM): runs sequential fresh
 * `opencode run --format json` sessions (default `--task`, or `--milestone`),
 * stopping fail-closed on completion, blockers, steering pauses, no-progress
 * loops, session timeouts, or schedule boundaries, and bridging provider
 * quota cooldowns automatically.
 */

import { execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { open, readFile, realpath, stat, unlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const DEFAULT_AGENT = "agenticale/coordinator";
export const DEFAULT_MODE = "task";
export const DEFAULT_MAX_SESSIONS = 30;
export const DEFAULT_QUOTA_COOLDOWN_MINUTES = 30;
export const DEFAULT_MAX_QUOTA_RETRIES = 8;
const HARD_STOP_ESCALATION_MS = 15_000;
const VALID_MODES = new Set(["task", "milestone"]);
const CONTINUABLE_HANDOFF_REASONS = new Set(["task-handoff", "milestone-acceptance", "milestone-handoff"]);

export class LoopError extends Error {
  constructor(message) {
    super(message);
    this.name = "LoopError";
  }
}

export class UsageError extends LoopError {
  constructor(message) {
    super(message);
    this.name = "UsageError";
  }
}

function parsePositiveInt(raw, flag) {
  if (!/^[1-9]\d*$/.test(String(raw))) {
    throw new UsageError(`${flag} requires a positive integer (got '${raw}').`);
  }
  const value = Number.parseInt(String(raw), 10);
  if (!Number.isSafeInteger(value) || value < 1) {
    throw new UsageError(`${flag} is out of range (got '${raw}').`);
  }
  return value;
}

function parseNonNegativeInt(raw, flag) {
  if (!/^\d+$/.test(String(raw))) {
    throw new UsageError(`${flag} requires a non-negative integer (got '${raw}').`);
  }
  const value = Number.parseInt(String(raw), 10);
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new UsageError(`${flag} is out of range (got '${raw}').`);
  }
  return value;
}

/** Parses local 24-hour `HH:MM` into `{ hours, minutes }`. */
export function parseTimeOfDay(raw, flag = "time") {
  const match = /^(\d{2}):(\d{2})$/.exec(String(raw ?? "").trim());
  if (!match) {
    throw new UsageError(`${flag} must use 24-hour HH:MM format (got '${raw}').`);
  }
  const hours = Number.parseInt(match[1], 10);
  const minutes = Number.parseInt(match[2], 10);
  if (hours < 0 || hours > 23 || minutes < 0 || minutes > 59) {
    throw new UsageError(`${flag} must be a valid 24-hour HH:MM time (got '${raw}').`);
  }
  return { hours, minutes };
}

/** Formats a timestamp as `YYYY-MM-DD HH:MM:SS` in local time. */
export function formatLocalTime(ms) {
  if (ms === null || ms === undefined) return "-";
  const d = new Date(ms);
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

/** Formats a duration in whole seconds/minutes/hours without locale dependence. */
export function formatDuration(ms) {
  const totalSeconds = Math.max(0, Math.round(ms / 1000));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  if (hours > 0) return `${hours}h ${String(minutes).padStart(2, "0")}m ${String(seconds).padStart(2, "0")}s`;
  if (minutes > 0) return `${String(minutes).padStart(2, "0")}m ${String(seconds).padStart(2, "0")}s`;
  return `${seconds}s`;
}

export function formatTokens(value) {
  const digits = String(Math.max(0, Math.trunc(Number.isFinite(value) ? value : 0)));
  let grouped = "";
  for (let i = 0; i < digits.length; i += 1) {
    if (i > 0 && (digits.length - i) % 3 === 0) grouped += ",";
    grouped += digits[i];
  }
  return grouped;
}

export function parseArgs(argv) {
  const options = {
    start: null,
    noNewAfter: null,
    hardStop: null,
    mode: DEFAULT_MODE,
    maxSessions: DEFAULT_MAX_SESSIONS,
    maxSessionMinutes: null,
    quotaCooldownMinutes: DEFAULT_QUOTA_COOLDOWN_MINUTES,
    maxQuotaRetries: DEFAULT_MAX_QUOTA_RETRIES,
    agent: DEFAULT_AGENT,
    noAgent: false,
    model: null,
    plannerModel: null,
    auto: true,
    cwd: process.cwd(),
    opencodeBin: "opencode",
    quiet: false,
    dryRun: false,
    help: false,
    goal: "",
  };

  let agentExplicit = false;
  let autoExplicit = false;
  let noAutoExplicit = false;
  const positional = [];

  const takeValue = (index, flag) => {
    if (index + 1 >= argv.length || !argv[index + 1]) {
      throw new UsageError(`${flag} requires a value.`);
    }
    return argv[index + 1];
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--") {
      positional.push(...argv.slice(i + 1));
      break;
    }
    if (arg === "--help" || arg === "-h") {
      options.help = true;
      return options;
    }

    const eqIndex = arg.indexOf("=");
    const flag = eqIndex > 0 && arg.startsWith("--") ? arg.slice(0, eqIndex) : arg;
    const inlineValue = eqIndex > 0 && arg.startsWith("--") ? arg.slice(eqIndex + 1) : null;
    const readVal = () => {
      if (inlineValue !== null) {
        if (inlineValue.length === 0) throw new UsageError(`${flag} requires a value.`);
        return inlineValue;
      }
      i += 1;
      return takeValue(i - 1, flag);
    };

    switch (flag) {
      case "--start":
        options.start = parseTimeOfDay(readVal(), "--start");
        break;
      case "--no-new-after":
        options.noNewAfter = parseTimeOfDay(readVal(), "--no-new-after");
        break;
      case "--hard-stop":
        options.hardStop = parseTimeOfDay(readVal(), "--hard-stop");
        break;
      case "--mode": {
        const mode = readVal().toLowerCase();
        if (!VALID_MODES.has(mode)) {
          throw new UsageError(`--mode must be 'task' or 'milestone' (got '${mode}').`);
        }
        options.mode = mode;
        break;
      }
      case "--max-sessions":
        options.maxSessions = parsePositiveInt(readVal(), "--max-sessions");
        break;
      case "--max-session-minutes":
        options.maxSessionMinutes = parsePositiveInt(readVal(), "--max-session-minutes");
        break;
      case "--quota-cooldown-minutes":
        options.quotaCooldownMinutes = parsePositiveInt(readVal(), "--quota-cooldown-minutes");
        break;
      case "--max-quota-retries":
        options.maxQuotaRetries = parseNonNegativeInt(readVal(), "--max-quota-retries");
        break;
      case "--agent":
        options.agent = readVal();
        agentExplicit = true;
        break;
      case "--no-agent":
        if (inlineValue !== null) throw new UsageError("--no-agent does not take a value.");
        options.noAgent = true;
        break;
      case "--planner-model":
        options.plannerModel = readVal().trim();
        if (!options.plannerModel || options.plannerModel.startsWith("-")) {
          throw new UsageError("--planner-model requires a model.");
        }
        break;
      case "--model":
        options.model = readVal();
        break;
      case "--auto":
        if (inlineValue !== null) throw new UsageError("--auto does not take a value.");
        options.auto = true;
        autoExplicit = true;
        break;
      case "--no-auto":
        if (inlineValue !== null) throw new UsageError("--no-auto does not take a value.");
        options.auto = false;
        noAutoExplicit = true;
        break;
      case "--cwd":
        options.cwd = resolve(readVal());
        break;
      case "--opencode-bin":
        options.opencodeBin = readVal();
        break;
      case "--quiet":
        if (inlineValue !== null) throw new UsageError("--quiet does not take a value.");
        options.quiet = true;
        break;
      case "--dry-run":
        if (inlineValue !== null) throw new UsageError("--dry-run does not take a value.");
        options.dryRun = true;
        break;
      default:
        if (arg.startsWith("-")) {
          throw new UsageError(`Unknown option '${arg}'. Run with --help for usage.`);
        }
        positional.push(arg);
        break;
    }
  }

  if (options.noAgent && agentExplicit) {
    throw new UsageError("--agent and --no-agent cannot be used together.");
  }
  if (autoExplicit && noAutoExplicit) {
    throw new UsageError("--auto and --no-auto cannot be used together.");
  }
  options.goal = positional.join(" ").trim();
  return options;
}

function atLocalDay(baseDate, dayOffset, tod) {
  return new Date(
    baseDate.getFullYear(),
    baseDate.getMonth(),
    baseDate.getDate() + dayOffset,
    tod.hours,
    tod.minutes,
    0,
    0,
  ).getTime();
}

function nextAtOrAfter(anchorMs, tod) {
  const anchorDate = new Date(anchorMs);
  const sameDay = atLocalDay(anchorDate, 0, tod);
  return sameDay >= anchorMs ? sameDay : atLocalDay(anchorDate, 1, tod);
}

/**
 * Resolves `--start`, `--no-new-after`, and `--hard-stop` against `now`,
 * supporting overnight midnight crossings and mid-window launches.
 */
export function resolveSchedule({ now = Date.now(), start = null, noNewAfter = null, hardStop = null } = {}) {
  const nowMs = now instanceof Date ? now.getTime() : Number(now);
  const nowDate = new Date(nowMs);

  let startAt = nowMs;
  let noNewAfterAt = null;
  let hardStopAt = null;

  if (start !== null && (noNewAfter !== null || hardStop !== null)) {
    // Check yesterday's and today's launch windows first so launching mid-window starts immediately.
    let activeWindow = null;
    for (const dayOffset of [-1, 0]) {
      const wStart = atLocalDay(nowDate, dayOffset, start);
      const wNoNew = noNewAfter ? nextAtOrAfter(wStart, noNewAfter) : null;
      const wHard = hardStop ? nextAtOrAfter(wNoNew ?? wStart, hardStop) : null;
      const launchEnd = wNoNew ?? wHard;
      if (nowMs >= wStart && launchEnd !== null && nowMs < launchEnd) {
        activeWindow = { startAt: nowMs, noNewAfterAt: wNoNew, hardStopAt: wHard };
        break;
      }
    }
    if (activeWindow) {
      ({ startAt, noNewAfterAt, hardStopAt } = activeWindow);
    } else {
      startAt = nextAtOrAfter(nowMs, start);
      noNewAfterAt = noNewAfter ? nextAtOrAfter(startAt, noNewAfter) : null;
      hardStopAt = hardStop ? nextAtOrAfter(noNewAfterAt ?? startAt, hardStop) : null;
    }
  } else if (start !== null) {
    startAt = nextAtOrAfter(nowMs, start);
  } else {
    noNewAfterAt = noNewAfter ? nextAtOrAfter(nowMs, noNewAfter) : null;
    hardStopAt = hardStop ? nextAtOrAfter(noNewAfterAt ?? nowMs, hardStop) : null;
  }

  if (noNewAfterAt !== null && hardStopAt !== null && hardStopAt < noNewAfterAt) {
    throw new UsageError("--hard-stop must not fall before --no-new-after.");
  }

  return { startAt, noNewAfterAt, hardStopAt };
}

/** Builds the autonomous skill launcher prompt matching adapters/opencode/commands/autonomous.md. */
export function buildAutonomousPrompt({ mode = DEFAULT_MODE, goal = "", isResume = false } = {}) {
  const scopeFlag = mode === "plan" ? "--plan" : mode === "milestone" ? "--milestone" : "--task";
  const parts = [scopeFlag];
  if (!isResume && goal) {
    parts.push("--", goal);
  }
  const args = parts.join(" ");
  return [
    "Explicitly load the skill with the exact ID `autonomous` using the skill tool,",
    `then follow it. Interpret the complete command arguments as: ${args}`,
  ].join("\n");
}

export function buildOpencodeArgs({ agent = DEFAULT_AGENT, noAgent = false, model = null, auto = true, title = null, prompt }) {
  const args = ["run", "--format", "json"];
  if (!noAgent && agent) args.push("--agent", agent);
  if (model) args.push("--model", model);
  if (auto) args.push("--auto");
  if (title) args.push("--title", title);
  args.push(prompt);
  return args;
}

/** Parses `.agenticale/active.md` for machine-readable `STOP_REASON` and `RETRY_AFTER` markers. */
export function parseActiveCheckpoint(text) {
  if (typeof text !== "string" || text.trim().length === 0) {
    return { stopReason: null, retryAfterMs: null };
  }
  const stopMatch = /^\s*(?:[-*]\s+)?(?:\*\*)?STOP_REASON(?:\*\*)?\s*:\s*`?([a-z0-9-]+)`?(?:\s|$)/im.exec(text);
  const stopReason = stopMatch ? stopMatch[1].toLowerCase() : null;

  const retryMatch =
    /^\s*(?:[-*]\s+)?(?:\*\*)?(?:RETRY_AFTER|retry[ _-]?time)(?:\*\*)?\s*:\s*`?(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)`?/im.exec(
      text,
    );
  let retryAfterMs = null;
  if (retryMatch) {
    const parsed = Date.parse(retryMatch[1]);
    if (Number.isFinite(parsed)) retryAfterMs = parsed;
  }
  return { stopReason, retryAfterMs };
}

/** Returns true when `.agenticale/steering.md` sets `mode: pause`. */
export function isSteeringPaused(text) {
  if (typeof text !== "string") return false;
  return /^\s*(?:[-*]\s+)?mode\s*:\s*pause\b/im.test(text);
}

/** Parses one NDJSON line emitted by `opencode run --format json`. */
export function parseJsonLine(line) {
  const trimmed = String(line ?? "").trim();
  if (!trimmed.startsWith("{")) return null;
  try {
    const parsed = JSON.parse(trimmed);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

export function extractPromptTokens(tokens) {
  if (!tokens || typeof tokens !== "object") return 0;
  const num = (v) => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : 0);
  const cache = tokens.cache && typeof tokens.cache === "object" ? tokens.cache : {};
  return num(tokens.input) + num(cache.read) + num(cache.write) + num(tokens.output) + num(tokens.reasoning);
}

const QUOTA_PATTERNS = [
  /\binsufficient_quota\b/i,
  /allocated quota exceeded/i,
  /usage limit has been reached/i,
  /quota exceeded/i,
  /rate limit(?:ed| exceeded)?/i,
  /too many requests/i,
];

/**
 * Classifies explicit provider quota / rate-limit errors (never auth/400/generic crashes).
 */
export function classifyQuotaError(error, stderrText = "") {
  const type = typeof error?.type === "string" ? error.type.toLowerCase() : "";
  if (type === "provider.quota" || type === "provider.rate-limit") return true;

  const status = typeof error?.status === "number" ? error.status : null;
  if (status === 400 || status === 401 || status === 403 || status === 404) return false;

  const chunks = [
    typeof error?.message === "string" ? error.message : "",
    typeof error?.code === "string" ? error.code : "",
    typeof error?.response?.body === "string" ? error.response.body : "",
    typeof stderrText === "string" ? stderrText : "",
  ].filter(Boolean);
  const combined = chunks.join("\n");
  if (!combined) return false;
  if (status === 429 && (QUOTA_PATTERNS.some((p) => p.test(combined)) || /quota|limit|429/i.test(combined))) {
    return true;
  }
  return QUOTA_PATTERNS.some((pattern) => pattern.test(combined));
}

export function hasProgress(before, after) {
  if (!before || !after) return true;
  return (
    before.head !== after.head ||
    before.status !== after.status ||
    before.backlogHash !== after.backlogHash ||
    before.activeHash !== after.activeHash
  );
}

/**
 * Pure post-session decision function: fail-closed unless goal/milestone/quota
 * evidence explicitly authorizes continuing or sleeping.
 */
export function decideNextAction({
  runResult,
  before,
  after,
  activeState = null,
  steeringPaused = false,
  sessionsRun = 1,
  maxSessions = DEFAULT_MAX_SESSIONS,
  consecutiveQuotaRetries = 0,
  maxQuotaRetries = DEFAULT_MAX_QUOTA_RETRIES,
  quotaCooldownMs = DEFAULT_QUOTA_COOLDOWN_MINUTES * 60_000,
  nowMs = Date.now(),
  noNewAfterMs = null,
  hardStopMs = null,
  hadInitialState = false,
  planning = false,
  planReady = false,
}) {
  if (runResult.abortedByHardStop) {
    return { action: "stop", reason: "hard-stop", exitCode: 0 };
  }
  if (runResult.abortedBySignal) {
    return { action: "stop", reason: "interrupted", exitCode: 130 };
  }
  if (runResult.abortedBySessionTimeout) {
    return { action: "stop", reason: "session-timeout", exitCode: 1 };
  }

  const progressed = hasProgress(before, after);
  const incompletePlan = { action: "stop", reason: "incomplete-plan", exitCode: 1 };

  if (runResult.exitCode !== 0 && classifyQuotaError(runResult.lastError, runResult.stderr)) {
    if (planning && (after.activeExists || after.backlogHash)) return incompletePlan;
    if (planning && sessionsRun >= maxSessions) {
      return { action: "stop", reason: "max-sessions", exitCode: 1 };
    }
    const nextQuotaRetries = progressed ? 0 : consecutiveQuotaRetries + 1;
    if (nextQuotaRetries > maxQuotaRetries) {
      return { action: "stop", reason: "quota-retry-limit", exitCode: 1 };
    }
    const explicitRetryMs = runResult.retryAfterMs ?? activeState?.retryAfterMs ?? null;
    const waitMs = Math.max(quotaCooldownMs, explicitRetryMs !== null ? explicitRetryMs - nowMs : 0);
    if (noNewAfterMs !== null && nowMs + waitMs > noNewAfterMs) {
      return { action: "stop", reason: "schedule-window-ended", exitCode: 0 };
    }
    if (hardStopMs !== null && nowMs + waitMs >= hardStopMs) {
      return { action: "stop", reason: "schedule-window-ended", exitCode: 0 };
    }
    return {
      action: "sleep-and-retry",
      reason: "coordinator-quota-wait",
      waitMs,
      nextQuotaRetries,
      retryOriginalGoal: !after.activeExists && !after.backlogHash && !hadInitialState,
    };
  }

  if (runResult.exitCode !== 0) {
    return { action: "stop", reason: "opencode-error", exitCode: runResult.exitCode ?? 1 };
  }

  if (planning && (!activeState?.stopReason || activeState.stopReason === "quota-wait"
    || CONTINUABLE_HANDOFF_REASONS.has(activeState.stopReason))) {
    if (activeState?.stopReason !== "task-handoff" || !planReady) return incompletePlan;
  }

  if (!after.activeExists) {
    return { action: "stop", reason: "completed", exitCode: 0 };
  }

  if (steeringPaused) {
    return { action: "stop", reason: "paused", exitCode: 0 };
  }

  if (activeState?.stopReason === "quota-wait") {
    const nextQuotaRetries = progressed ? 0 : consecutiveQuotaRetries + 1;
    if (nextQuotaRetries > maxQuotaRetries) {
      return { action: "stop", reason: "quota-retry-limit", exitCode: 1 };
    }
    const waitMs =
      activeState.retryAfterMs !== null && activeState.retryAfterMs !== undefined
        ? Math.max(0, activeState.retryAfterMs - nowMs)
        : quotaCooldownMs;
    if (noNewAfterMs !== null && nowMs + waitMs > noNewAfterMs) {
      return { action: "stop", reason: "schedule-window-ended", exitCode: 0 };
    }
    if (hardStopMs !== null && nowMs + waitMs >= hardStopMs) {
      return { action: "stop", reason: "schedule-window-ended", exitCode: 0 };
    }
    return {
      action: "sleep-and-retry",
      reason: "child-quota-wait",
      waitMs,
      nextQuotaRetries,
      retryOriginalGoal: false,
    };
  }

  if (CONTINUABLE_HANDOFF_REASONS.has(activeState?.stopReason)) {
    if (!progressed) {
      return { action: "stop", reason: "no-progress", exitCode: 1 };
    }
    if (sessionsRun >= maxSessions) {
      return { action: "stop", reason: "max-sessions", exitCode: 0 };
    }
    if (noNewAfterMs !== null && nowMs > noNewAfterMs) {
      return { action: "stop", reason: "schedule-window-ended", exitCode: 0 };
    }
    return { action: "continue", reason: activeState.stopReason, nextQuotaRetries: 0 };
  }

  return {
    action: "stop",
    reason: activeState?.stopReason ?? "unknown-stop",
    exitCode: 0,
  };
}

async function readOptionalFile(filePath) {
  try {
    return await readFile(filePath, "utf8");
  } catch (error) {
    if (error?.code === "ENOENT") return null;
    throw error;
  }
}

function sha256Text(text) {
  return text === null ? null : createHash("sha256").update(text, "utf8").digest("hex");
}

function runGit(cwd, args) {
  try {
    return execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 10_000 }).trim();
  } catch {
    return null;
  }
}

function hasPlannedTask(active, backlog) {
  const id = active?.match(/^NEXT:[ \t]*(T\d+)[ \t]*\r?$/m)?.[1];
  if (!id || !backlog) return false;
  return backlog.split("\n").some(line =>
    line.match(/^\s*[-*] \[ \] (?:\*\*)?(T\d+)\b/)?.[1] === id);
}

export async function snapshotProgress(cwd) {
  const activeText = await readOptionalFile(join(cwd, ".agenticale", "active.md"));
  const backlogText = await readOptionalFile(join(cwd, "BACKLOG.md"));
  return {
    head: runGit(cwd, ["rev-parse", "HEAD"]),
    status: runGit(cwd, ["status", "--porcelain"]),
    backlogHash: sha256Text(backlogText),
    activeHash: sha256Text(activeText),
    activeExists: activeText !== null,
  };
}

export function lockPathFor(cwd) {
  const hash = createHash("sha256").update(resolve(cwd), "utf8").digest("hex").slice(0, 16);
  return join(tmpdir(), `agenticale-opencode-loop-${hash}.lock`);
}

function isProcessAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error?.code === "EPERM";
  }
}

/** Acquires an exclusive lockfile in `os.tmpdir()` (never inside the git working tree). */
export async function acquireLock(cwd) {
  const realCwd = await realpath(cwd).catch(() => resolve(cwd));
  const lockPath = lockPathFor(realCwd);
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const handle = await open(lockPath, "wx");
      try {
        await handle.writeFile(JSON.stringify({ pid: process.pid, cwd: realCwd, startedAt: new Date().toISOString() }) + "\n");
      } finally {
        await handle.close();
      }
      return async () => {
        await unlink(lockPath).catch(() => {});
      };
    } catch (error) {
      if (error?.code !== "EEXIST") throw error;
      const existing = await readOptionalFile(lockPath);
      let existingPid = null;
      if (existing) {
        try {
          existingPid = JSON.parse(existing)?.pid ?? null;
        } catch {
          existingPid = null;
        }
      }
      if (existingPid !== null && isProcessAlive(existingPid)) {
        throw new LoopError(`Another opencode-loop instance is already running for ${realCwd} (PID ${existingPid}).`);
      }
      await unlink(lockPath).catch(() => {});
    }
  }
  throw new LoopError(`Could not acquire lockfile at ${lockPath}.`);
}

function sleepAbortable(ms, signal) {
  if (ms <= 0) return Promise.resolve(!signal?.aborted);
  return new Promise((resolvePromise) => {
    if (signal?.aborted) return resolvePromise(false);
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolvePromise(true);
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      resolvePromise(false);
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

function runOpencodeSession({ opencodeBin, args, cwd, quiet, hardStopAt, maxSessionMinutes = null, signal }) {
  return new Promise((resolvePromise, rejectPromise) => {
    const child = spawn(opencodeBin, args, {
      cwd,
      stdio: ["ignore", "pipe", "pipe"],
    });

    const telemetry = {
      sessionID: null,
      steps: 0,
      cost: 0,
      lastPromptTokens: 0,
      lastError: null,
      retryAfterMs: null,
      stderr: "",
      abortedByHardStop: false,
      abortedBySessionTimeout: false,
      abortedBySignal: false,
    };

    let stdoutBuffer = "";
    let escalationTimer = null;
    let hardStopTimer = null;
    let sessionTimeoutTimer = null;

    const terminateChild = (reason) => {
      if (reason === "hard-stop") telemetry.abortedByHardStop = true;
      else if (reason === "session-timeout") telemetry.abortedBySessionTimeout = true;
      else telemetry.abortedBySignal = true;
      if (child.exitCode !== null || child.killed) return;
      child.kill("SIGTERM");
      escalationTimer = setTimeout(() => {
        if (child.exitCode === null) child.kill("SIGKILL");
      }, HARD_STOP_ESCALATION_MS);
      escalationTimer.unref?.();
    };

    const onAbort = () => terminateChild("signal");
    signal?.addEventListener("abort", onAbort, { once: true });
    if (signal?.aborted) terminateChild("signal");

    if (hardStopAt !== null) {
      const remaining = hardStopAt - Date.now();
      if (remaining <= 0) {
        terminateChild("hard-stop");
      } else {
        hardStopTimer = setTimeout(() => terminateChild("hard-stop"), remaining);
        hardStopTimer.unref?.();
      }
    }

    if (maxSessionMinutes !== null && maxSessionMinutes > 0) {
      sessionTimeoutTimer = setTimeout(() => terminateChild("session-timeout"), maxSessionMinutes * 60_000);
      sessionTimeoutTimer.unref?.();
    }

    const handleLine = (line) => {
      const event = parseJsonLine(line);
      if (!event) return;
      if (!telemetry.sessionID && typeof event.sessionID === "string") {
        telemetry.sessionID = event.sessionID;
      }
      if (event.type === "step_finish" && event.part?.type === "step-finish") {
        telemetry.steps += 1;
        if (typeof event.part.cost === "number" && Number.isFinite(event.part.cost)) {
          telemetry.cost += event.part.cost;
        }
        const promptTokens = extractPromptTokens(event.part.tokens);
        if (promptTokens > 0) telemetry.lastPromptTokens = promptTokens;
      } else if (event.type === "text" && event.part?.type === "text" && !quiet) {
        const text = String(event.part.text ?? "").trim();
        if (text) process.stdout.write(`${text}\n`);
      } else if (event.type === "error" && event.error && typeof event.error === "object") {
        telemetry.lastError = event.error;
        if (!quiet && typeof event.error.message === "string") {
          process.stderr.write(`[opencode error] ${event.error.message}\n`);
        }
      }
    };

    child.stdout.on("data", (chunk) => {
      stdoutBuffer += chunk.toString("utf8");
      let newlineIndex = stdoutBuffer.indexOf("\n");
      while (newlineIndex >= 0) {
        const line = stdoutBuffer.slice(0, newlineIndex);
        stdoutBuffer = stdoutBuffer.slice(newlineIndex + 1);
        handleLine(line);
        newlineIndex = stdoutBuffer.indexOf("\n");
      }
    });

    child.stderr.on("data", (chunk) => {
      const text = chunk.toString("utf8");
      if (telemetry.stderr.length < 32_768) {
        telemetry.stderr += text.slice(0, 32_768 - telemetry.stderr.length);
      }
      if (!quiet) process.stderr.write(text);
    });

    child.on("error", (error) => {
      signal?.removeEventListener("abort", onAbort);
      if (hardStopTimer) clearTimeout(hardStopTimer);
      if (sessionTimeoutTimer) clearTimeout(sessionTimeoutTimer);
      if (escalationTimer) clearTimeout(escalationTimer);
      if (error?.code === "ENOENT") {
        rejectPromise(new LoopError(`OpenCode binary '${opencodeBin}' was not found on PATH.`));
      } else {
        rejectPromise(error);
      }
    });

    child.on("close", (code, sig) => {
      signal?.removeEventListener("abort", onAbort);
      if (hardStopTimer) clearTimeout(hardStopTimer);
      if (sessionTimeoutTimer) clearTimeout(sessionTimeoutTimer);
      if (escalationTimer) clearTimeout(escalationTimer);
      if (stdoutBuffer.trim()) handleLine(stdoutBuffer);
      resolvePromise({
        ...telemetry,
        exitCode: code ?? (sig ? 1 : 0),
      });
    });
  });
}

function cliUsage() {
  return `Usage:
  node opencode-loop.mjs [options] [-- <goal>]

Runs fresh sequential \`opencode run\` sessions (default \`--task\`, or \`--milestone\`),
starting a fresh session after each handoff until the goal is finished, paused,
blocked, or a schedule/session limit is reached. With no <goal>, resumes the
active BACKLOG.md / .agenticale/active.md state.

Schedule options (24h local time HH:MM):
  --start HH:MM                   Wait until this local time before session 1
  --no-new-after HH:MM            Do not start any new session after this time
  --hard-stop HH:MM               Terminate any still-running session at deadline

Run & safety options:
  --mode task|milestone           Unit per session: task (default) or milestone
  --max-sessions N                Max sessions per loop invocation (default: ${DEFAULT_MAX_SESSIONS})
  --max-session-minutes N         Wall-clock cap per session in minutes (default: none)
  --quota-cooldown-minutes N      Cooldown wait after quota errors (default: ${DEFAULT_QUOTA_COOLDOWN_MINUTES})
  --max-quota-retries N           Max consecutive no-work quota retries (default: ${DEFAULT_MAX_QUOTA_RETRIES})
  --agent ID                      OpenCode agent (default: ${DEFAULT_AGENT})
  --no-agent                      Omit --agent (use OpenCode default session agent)
  --planner-model SPEC            Separate initial planning session for new projects
  --model SPEC                    Pass --model provider/model[#variant]
  --auto                          Pass --auto to opencode run (default: enabled)
  --no-auto                       Do not pass --auto to opencode run
  --cwd PATH                      Project working directory (default: current directory)
  --opencode-bin PATH             OpenCode binary name or path (default: opencode)
  --quiet                         Print only session boundaries and final summary
  --dry-run                       Print schedule, lock path, and first command only
  -h, --help                      Show this help`;
}

export async function runLoop(options) {
  await stat(options.cwd).catch(() => {
    throw new LoopError(`Working directory does not exist: ${options.cwd}`);
  });

  const schedule = resolveSchedule({
    now: Date.now(),
    start: options.start,
    noNewAfter: options.noNewAfter,
    hardStop: options.hardStop,
  });

  const lockFile = lockPathFor(await realpath(options.cwd).catch(() => options.cwd));
  const initialActive = await readOptionalFile(join(options.cwd, ".agenticale", "active.md"));
  const initialBacklog = await readOptionalFile(join(options.cwd, "BACKLOG.md"));
  const hadInitialState = initialActive !== null || initialBacklog !== null;
  let planning = Boolean(options.plannerModel && options.goal && !hadInitialState);
  const sessionArgs = (attempt, isResume) => buildOpencodeArgs({
    agent: options.agent,
    noAgent: options.noAgent,
    model: planning ? options.plannerModel : options.model,
    auto: options.auto,
    title: planning ? "autonomous project plan" : `autonomous loop #${attempt}`,
    prompt: buildAutonomousPrompt({
      mode: planning ? "plan" : options.mode,
      goal: options.goal,
      isResume,
    }),
  });

  if (options.dryRun) {
    console.log(`cwd: ${options.cwd}`);
    console.log(`lock: ${lockFile}`);
    console.log(`mode: ${options.mode}`);
    console.log(`maxSessionMinutes: ${options.maxSessionMinutes ?? "-"}`);
    console.log(`startAt: ${formatLocalTime(schedule.startAt)}`);
    console.log(`noNewAfterAt: ${formatLocalTime(schedule.noNewAfterAt)}`);
    console.log(`hardStopAt: ${formatLocalTime(schedule.hardStopAt)}`);
    console.log(`command: ${options.opencodeBin} ${JSON.stringify(sessionArgs(1, !options.goal && hadInitialState))}`);
    return { exitCode: 0, stopReason: "dry-run", sessions: [] };
  }

  const releaseLock = await acquireLock(options.cwd);
  const abortController = new AbortController();
  const onSigInt = () => abortController.abort();
  const onSigTerm = () => abortController.abort();
  process.on("SIGINT", onSigInt);
  process.on("SIGTERM", onSigTerm);

  const sessions = [];
  let stopReason = "unknown";
  let exitCode = 0;

  try {
    const startWaitMs = schedule.startAt - Date.now();
    if (startWaitMs > 0) {
      console.log(`Waiting ${formatDuration(startWaitMs)} until ${formatLocalTime(schedule.startAt)}...`);
      const woke = await sleepAbortable(startWaitMs, abortController.signal);
      if (!woke) {
        return { exitCode: 130, stopReason: "interrupted", sessions };
      }
    }

    let sessionsRun = 0;
    let consecutiveQuotaRetries = 0;
    let isResume = !options.goal && hadInitialState;
    let nextWaitMs = 0;

    while (true) {
      if (abortController.signal.aborted) {
        stopReason = "interrupted";
        exitCode = 130;
        break;
      }

      if (nextWaitMs > 0) {
        console.log(`Quota cooldown: waiting ${formatDuration(nextWaitMs)} before retry...`);
        const woke = await sleepAbortable(nextWaitMs, abortController.signal);
        nextWaitMs = 0;
        if (!woke) {
          stopReason = "interrupted";
          exitCode = 130;
          break;
        }
      }

      const nowMs = Date.now();
      if (schedule.noNewAfterAt !== null && nowMs > schedule.noNewAfterAt) {
        stopReason = "schedule-window-ended";
        exitCode = 0;
        break;
      }
      if (schedule.hardStopAt !== null && nowMs >= schedule.hardStopAt) {
        stopReason = "hard-stop";
        exitCode = 0;
        break;
      }

      const steeringText = await readOptionalFile(join(options.cwd, ".agenticale", "steering.md"));
      if (isSteeringPaused(steeringText)) {
        stopReason = "paused";
        exitCode = 0;
        break;
      }

      const before = await snapshotProgress(options.cwd);
      if (planning && (before.activeExists || before.backlogHash)) {
        stopReason = "planning-state-changed";
        exitCode = 1;
        break;
      }
      const currentAttempt = sessionsRun + 1;
      const args = sessionArgs(currentAttempt, isResume);

      console.log(`\n[Session ${currentAttempt}/${options.maxSessions}] Starting (${formatLocalTime(Date.now())})...`);
      const startedAt = Date.now();
      const runResult = await runOpencodeSession({
        opencodeBin: options.opencodeBin,
        args,
        cwd: options.cwd,
        quiet: options.quiet,
        hardStopAt: schedule.hardStopAt,
        maxSessionMinutes: options.maxSessionMinutes,
        signal: abortController.signal,
      });
      const durationMs = Date.now() - startedAt;
      sessionsRun += 1;

      const after = await snapshotProgress(options.cwd);
      const activeText = await readOptionalFile(join(options.cwd, ".agenticale", "active.md"));
      const activeState = parseActiveCheckpoint(activeText);
      const postSteering = await readOptionalFile(join(options.cwd, ".agenticale", "steering.md"));

      const decision = decideNextAction({
        planning,
        planReady: planning && hasPlannedTask(activeText, await readOptionalFile(join(options.cwd, "BACKLOG.md"))),
        runResult,
        before,
        after,
        activeState,
        steeringPaused: isSteeringPaused(postSteering),
        sessionsRun,
        maxSessions: options.maxSessions,
        consecutiveQuotaRetries,
        maxQuotaRetries: options.maxQuotaRetries,
        quotaCooldownMs: options.quotaCooldownMinutes * 60_000,
        nowMs: Date.now(),
        noNewAfterMs: schedule.noNewAfterAt,
        hardStopMs: schedule.hardStopAt,
        hadInitialState,
      });

      sessions.push({
        attempt: currentAttempt,
        sessionID: runResult.sessionID,
        durationMs,
        steps: runResult.steps,
        lastPromptTokens: runResult.lastPromptTokens,
        cost: runResult.cost,
        decision: decision.reason,
      });

      console.log(
        `[Session ${currentAttempt}] Finished in ${formatDuration(durationMs)} | session=${runResult.sessionID ?? "-"} | peak_prompt=${formatTokens(runResult.lastPromptTokens)} | cost=$${runResult.cost.toFixed(4)} | next=${decision.action} (${decision.reason})`,
      );

      if (decision.action === "stop") {
        stopReason = decision.reason;
        exitCode = decision.exitCode;
        break;
      }

      consecutiveQuotaRetries = decision.nextQuotaRetries;
      if (decision.action === "sleep-and-retry") {
        nextWaitMs = decision.waitMs;
        isResume = !decision.retryOriginalGoal;
      } else {
        planning = false;
        isResume = true;
      }
    }
  } finally {
    process.off("SIGINT", onSigInt);
    process.off("SIGTERM", onSigTerm);
    await releaseLock();
  }

  const totalCost = sessions.reduce((sum, s) => sum + s.cost, 0);
  const totalMs = sessions.reduce((sum, s) => sum + s.durationMs, 0);
  console.log(`\n=== OpenCode autonomous loop finished ===`);
  console.log(`Stop reason : ${stopReason}`);
  console.log(`Sessions    : ${sessions.length}`);
  console.log(`Duration    : ${formatDuration(totalMs)}`);
  console.log(`Total cost  : $${totalCost.toFixed(4)}`);
  return { exitCode, stopReason, sessions };
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    console.log(cliUsage());
    return;
  }
  const result = await runLoop(options);
  process.exitCode = result.exitCode;
}

if (
  process.argv[1] &&
  (await realpath(process.argv[1]).catch(() => null)) === (await realpath(fileURLToPath(import.meta.url)).catch(() => null))
) {
  await main().catch((error) => {
    const message = error instanceof LoopError ? error.message : `Unexpected loop failure: ${error.message}`;
    console.error(`OpenCode loop error: ${message}`);
    process.exitCode = error instanceof UsageError ? 2 : 1;
  });
}
