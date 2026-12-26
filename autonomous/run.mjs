#!/usr/bin/env node
import { rm } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { nextUnit, parseResult, promptFor } from "./project.mjs";
import { repository } from "./store.mjs";
import {
  acquireLock, buildOpencodeArgs, classifyQuotaError, isConnectionFailure, parseArgs, readOptionalFile,
  resolveSchedule, runOpencodeSession, sleepAbortable,
} from "./opencode.mjs";

const help = `node autonomous/run.mjs [options] [-- new goal]
Resume without a goal. Run in a clean, dedicated Git worktree.
Each accepted change is committed locally. OpenCode uses --auto by default.
  --cwd PATH                 Target worktree root
  --model ID                 OpenCode coordinator provider/model#variant
  --planner-model ID         Override model for planning and assessment
  --agent ID | --no-agent    Override agenticale/coordinator or use host default
  --max-sessions N           Session budget per invocation (30)
  --max-session-minutes N    Terminate long sessions
  --start HH:MM --no-new-after HH:MM --hard-stop HH:MM    Local schedule
  --quota-cooldown-minutes N --max-quota-retries N        Defaults 30 and 8
  --message TEXT             Give the next session only additional context
  --retry                    Retry a stopped unit, including inspected partial task edits
  --quiet --dry-run --no-auto --opencode-bin PATH`;

export async function runLoop(options) {
  const repo = repository(options.cwd);
  const release = await acquireLock(options.cwd);
  const controller = new AbortController();
  const abort = () => controller.abort();
  const { signal } = controller;
  process.on("SIGINT", abort);
  process.on("SIGTERM", abort);
  try {
    const window = resolveSchedule(options);
    const state = await repo.load(options.goal, options.dryRun);
    const stop = (reason, exitCode = 0) => ({ reason, exitCode });
    if (state.complete) return stop(state.complete);
    state.model = options.model ?? state.model ?? null;
    state.plannerModel = options.plannerModel ?? state.plannerModel ?? null;
    if (state.pending) {
      if (options.dryRun) return stop("Pending commit recovery");
      await repo.finishCommit(state);
    }
    if ((state.active || state.blocked) && !options.retry) {
      return stop((state.blocked || "Interrupted session") + ". Inspect changes before --retry.", 1);
    }
    let retry = options.retry;
    if (!options.dryRun && (!retry || options.goal)) await repo.save(state);
    const pause = join(repo.dir, "pause");
    if (!options.dryRun) await rm(pause, { force: true });
    options.onReady?.();
    for (let count = 0; count < options.maxSessions; count++) {
      const launch = Math.max(window.startAt, state.retryAt ?? 0);
      const deadline = Math.min(window.hardStopAt ?? Infinity, window.noNewAfterAt ?? Infinity);
      if (Math.max(Date.now(), launch) >= deadline) return stop("Schedule ended");
      if (!options.dryRun && !await sleepAbortable(launch - Date.now(), signal)) return stop("Interrupted", 130);
      if (Date.now() >= deadline) return stop("Schedule ended");
      if (await readOptionalFile(pause) !== null) return stop("Paused");
      const steering = await readOptionalFile(join(repo.dir, "steering.md")) ?? "";
      if (/^mode: *pause\s*$/im.test(steering)) return stop("Paused");
      const unit = { ...nextUnit(state), id: randomUUID() };
      const previous = state.active ?? state.sessions.at(-1);
      const stoppedTask = unit.role === "task" && previous?.role === "task"
        && previous.index === unit.index && (state.active || state.blocked || ["quota", "connection"].includes(previous.outcome));
      const partialFiles = repo.changes(state);
      if (partialFiles.length && (!stoppedTask || !retry)) {
        return stop(stoppedTask
          ? "Partial task edits found. Inspect git status and changes before --retry."
          : "Unexpected worktree changes. Inspect git status before resuming.", 1);
      }
      const model = unit.role === "task" ? state.model : (state.plannerModel ?? state.model);
      const args = buildOpencodeArgs({
        ...options, model, title: "Autonomous " + unit.role,
        prompt: promptFor(state, unit, steering, partialFiles, count === 0 ? options.message : undefined),
      });
      if (options.dryRun) return stop(JSON.stringify(args));
      if (signal.aborted) return stop("Interrupted", 130);
      const started = Date.now();
      if (retry) {
        delete state.blocked;
        state.retries = 0;
        delete state.connectionRetries;
        retry = false;
      }
      state.active = unit;
      await repo.save(state);
      const label = unit.role === "task" ? state.tasks[unit.index].title : unit.role;
      console.log(`Session ${count + 1}: ${label} (${model ?? "agent default"})`);
      const run = await runOpencodeSession({
        ...options, args, hardStopAt: window.hardStopAt, signal,
        onSession: sessionID => {
          state.active = { ...unit, sessionID };
          return repo.save(state);
        },
      });
      const { sessionID, tokens, cost, steps, exitCode } = run;
      const session = { ...unit, sessionID, started, durationMs: Date.now() - started, model, tokens, cost, steps, exitCode };
      state.sessions.push(session);
      await repo.save(state);
      if (run.abortedByHardStop || run.abortedBySignal || run.abortedBySessionTimeout) {
        return stop("Session interrupted. Inspect before --retry.", 1);
      }
      let report;
      if ((exitCode || run.lastError || !run.finished)
          && !classifyQuotaError(run.lastError, run.stderr)
          && isConnectionFailure(run.lastError, run.stderr)) {
        session.outcome = "connection";
        delete state.active;
        const attempt = (state.connectionRetries ?? 0) + 1;
        state.connectionRetries = attempt;
        delete state.retryAt;
        if (repo.changes(state).length) {
          state.blocked = "Connection failed with partial edits. Inspect changes before --retry.";
        } else if (attempt > 3) {
          state.blocked = "Connection retries exhausted. Check connectivity before --retry.";
        } else {
          state.retryAt = Date.now() + 10000 * 2 ** (attempt - 1);
        }
        await repo.save(state);
        if (state.blocked) return stop(state.blocked, 1);
        console.log("Connection failed. Retry " + attempt + "/3 scheduled for " + new Date(state.retryAt).toISOString());
        continue;
      }
      if (exitCode || run.lastError) {
        if (!classifyQuotaError(run.lastError, run.stderr)) throw new Error("OpenCode failed. Inspect before --retry.");
        report = { status: "quota", summary: "Provider quota exhausted" };
      } else {
        if (!run.finished || !sessionID) throw new Error("Missing terminal OpenCode event");
        report = parseResult(run.text, unit, state);
      }
      session.outcome = report.status;
      if (report.status === "quota" || report.status === "blocked") {
        delete state.active;
        state.blocked = report.summary;
        if (report.status === "quota") {
          state.retryAt = Date.now() + options.quotaCooldownMinutes * 60000;
          if (++state.retries <= options.maxQuotaRetries) delete state.blocked;
        }
        await repo.save(state);
        if (state.blocked) return stop(state.blocked, 1);
        if (repo.changes(state).length) {
          return stop("Quota exhausted with partial edits. Inspect git status and changes before --retry.", 1);
        }
        console.log("Quota cooldown until " + new Date(state.retryAt).toISOString());
        continue;
      }
      state.retries = 0;
      delete state.retryAt;
      delete state.connectionRetries;
      await repo.accept(state, unit, report);
      if (state.complete) return stop(state.complete);
      if (!options.quiet) {
        console.log(`[+${Math.floor(session.durationMs / 1000)}s] ${report.summary}`);
        if (report.status === "plan") {
          for (const task of report.tasks) console.log("- " + task.title);
        } else if (report.files.length) {
          console.log("Committed " + state.head.slice(0, 7));
        }
      }
    }
    return stop("Session limit reached");
  } finally {
    process.off("SIGINT", abort);
    process.off("SIGTERM", abort);
    await release();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const options = parseArgs(process.argv.slice(2));
    const result = options.help ? { reason: help, exitCode: 0 } : await runLoop(options);
    console.log(result.reason);
    process.exitCode = result.exitCode;
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
