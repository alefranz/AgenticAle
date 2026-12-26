import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { open, readFile, realpath, stat, unlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
export const DEFAULT_AGENT = "agenticale/coordinator";
export const DEFAULT_MAX_SESSIONS = 30;
export const DEFAULT_QUOTA_COOLDOWN_MINUTES = 30;
export const DEFAULT_MAX_QUOTA_RETRIES = 8;
const HARD_STOP_ESCALATION_MS = 15_000;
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
export function parseArgs(argv) {
  const options = {
    start: null,
    noNewAfter: null,
    hardStop: null,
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
      case "--message":
        if (inlineValue === null && argv[i + 1]?.startsWith("--")) throw new UsageError("--message requires a value.");
        options.message = readVal().trim();
        if (!options.message) throw new UsageError("--message requires a value.");
        break;
      case "--retry":
        if (inlineValue !== null) throw new UsageError("--retry does not take a value.");
        options.retry = true;
        break;
      case "--start":
        options.start = parseTimeOfDay(readVal(), "--start");
        break;
      case "--no-new-after":
        options.noNewAfter = parseTimeOfDay(readVal(), "--no-new-after");
        break;
      case "--hard-stop":
        options.hardStop = parseTimeOfDay(readVal(), "--hard-stop");
        break;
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

export function buildOpencodeArgs({ agent = DEFAULT_AGENT, noAgent = false, model = null, auto = true, title = null, prompt }) {
  const args = ["run", "--standalone", "--format", "json"];
  if (!noAgent && agent) args.push("--agent", agent);
  if (model) args.push("--model", model);
  if (auto) args.push("--auto");
  if (title) args.push("--title", title);
  args.push(prompt);
  return args;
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

export function isConnectionFailure(error, stderr = "") {
  const data = error?.data ?? error;
  const status = data?.statusCode ?? data?.status ?? error?.status;
  if (status >= 400 && status < 500) return false;
  const message = error ? [error.code, error.message, data.code, data.message].join(" ") : stderr;
  return /\b(?:ECONNRESET|ECONNREFUSED|ETIMEDOUT|EAI_AGAIN)\b|connection lost while reading the response/i.test(message);
}

export async function readOptionalFile(filePath) {
  try {
    return await readFile(filePath, "utf8");
  } catch (error) {
    if (error?.code === "ENOENT") return null;
    throw error;
  }
}

export function lockPathFor(cwd) {
  const hash = createHash("sha256").update(resolve(cwd), "utf8").digest("hex").slice(0, 16);
  return join(tmpdir(), `agenticale-opencode-loop-${hash}.lock`);
}

export function isProcessAlive(pid) {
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
      if (existingPid === null || isProcessAlive(existingPid)) {
        throw new LoopError(`Another opencode-loop instance is already running for ${realCwd} (PID ${existingPid}).`);
      }
      await unlink(lockPath).catch(() => {});
    }
  }
  throw new LoopError(`Could not acquire lockfile at ${lockPath}.`);
}

export function sleepAbortable(ms, signal) {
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

export function runOpencodeSession({ opencodeBin, args, cwd, quiet, hardStopAt, maxSessionMinutes = null, signal, onSession }) {
  return new Promise((resolvePromise, rejectPromise) => {
    const child = spawn(opencodeBin, args, {
      cwd,
      stdio: ["ignore", "pipe", "pipe"],
    });

    const telemetry = {
      sessionID: null,
      steps: 0,
      cost: null,
      lastError: null,
      text: "",
      finished: false,
      tokens: null,
      stderr: "",
      abortedByHardStop: false,
      abortedBySessionTimeout: false,
      abortedBySignal: false,
    };

    const started = Date.now();
    let sessionSaved;
    let saveError;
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

    const progress = (message) => {
      if (!quiet && message) process.stdout.write(`[+${Math.floor((Date.now() - started) / 1000)}s] ${message}\n`);
    };

    const handleLine = (line) => {
      const event = parseJsonLine(line);
      if (!event) return;
      if (!telemetry.sessionID && typeof event.sessionID === "string" && event.sessionID) {
        telemetry.sessionID = event.sessionID;
        sessionSaved = Promise.resolve().then(() => onSession?.(event.sessionID)).catch(error => {
          saveError = error;
          terminateChild("signal");
        });
      }
      if (event.sessionID && telemetry.sessionID !== event.sessionID) return;
      if (event.type === "step_start") {
        telemetry.finished = false;
        telemetry.text = "";
      } else if (event.type === "step_finish" && event.part?.type === "step-finish") {
        telemetry.finished = event.part.reason === "stop";
        telemetry.steps += 1;
        if (typeof event.part.cost === "number" && Number.isFinite(event.part.cost)) {
          telemetry.cost = (telemetry.cost ?? 0) + event.part.cost;
        }
        const promptTokens = extractPromptTokens(event.part.tokens);
        if (promptTokens > 0) telemetry.tokens = (telemetry.tokens ?? 0) + promptTokens;
      } else if (event.type === "tool_use" && event.part?.tool === "subagent") {
        const { agent, description } = event.part.state?.input ?? {};
        if (agent) progress([agent, description].filter(Boolean).join(" — "));
      } else if (event.type === "text" && event.part?.type === "text") {
        const text = String(event.part.text ?? "").trim();
        telemetry.finished = false;
        telemetry.text = text;
        const report = parseJsonLine(text);
        if (!report) progress(text);
        else if (report.status === "in_progress") progress(report.summary);
      } else if (event.type === "error" && event.error && typeof event.error === "object") {
        telemetry.lastError = event.error;
        if (!quiet && typeof event.error.message === "string") {
          process.stderr.write(`[opencode error] ${event.error.message}\n`);
        }
      }
    };

    child.stdout.setEncoding("utf8");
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

    child.on("close", async (code, sig) => {
      signal?.removeEventListener("abort", onAbort);
      if (hardStopTimer) clearTimeout(hardStopTimer);
      if (sessionTimeoutTimer) clearTimeout(sessionTimeoutTimer);
      if (escalationTimer) clearTimeout(escalationTimer);
      if (stdoutBuffer.trim()) handleLine(stdoutBuffer);
      await sessionSaved;
      if (saveError) return rejectPromise(saveError);
      resolvePromise({
        ...telemetry,
        exitCode: code ?? (sig ? 1 : 0),
      });
    });
  });
}
