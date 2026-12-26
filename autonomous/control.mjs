import { fork } from "node:child_process";
import { mkdir, open, realpath, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { lockPathFor, isProcessAlive, parseArgs, readOptionalFile } from "./opencode.mjs";
import { repository } from "./store.mjs";
import { runLoop } from "./run.mjs";

async function main([action, value, ...extra]) {
  const cwd = await realpath(process.cwd());
  const repo = repository(cwd);
  const { dir } = repo;
  const pause = join(dir, "pause");
  if (extra.length || (value !== undefined && !value.trim())) throw Error("Expected one nonempty argument");
  if (action === "status" || action === "pause") {
    if (value) throw Error("Unexpected argument");
    const state = JSON.parse(await readOptionalFile(join(dir, "state.json")));
    if (!state) return console.log("No project");
    const lock = JSON.parse(await readOptionalFile(lockPathFor(cwd)));
    const running = isProcessAlive(lock?.pid);
    if (action === "pause" && running) await writeFile(pause, "", { flag: "a" });
    const steering = await readOptionalFile(join(dir, "steering.md"));
    const paused = await readOptionalFile(pause) !== null;
    const steeringPaused = /^mode: *pause\s*$/im.test(steering ?? "");
    const log = await open(join(dir, "supervisor.log"), "r").catch(error => {
      if (error.code !== "ENOENT") throw error;
    });
    let lastOutput;
    if (log) {
      try {
        const position = Math.max(0, (await log.stat()).size - 4096);
        const { buffer, bytesRead } = await log.read({ buffer: Buffer.alloc(4096), position });
        lastOutput = buffer.toString("utf8", 0, bytesRead).trim().slice(-1000);
      } finally {
        await log.close();
      }
    }
    console.log(JSON.stringify({
      running, paused, steeringPaused, goal: state.goal, complete: state.complete, blocked: state.blocked,
      active: state.active, retryAt: state.retryAt, last: state.sessions.at(-1),
      tasks: state.tasks.map(({ title, acceptance, receipt }) => ({ title, acceptance, done: !!receipt })),
      lastOutput,
    }));
    return;
  }
  if (!["start", "plan", "resume", "retry"].includes(action)) throw Error("Unknown action");
  const fresh = action === "start" || action === "plan";
  if (fresh && !value) throw Error("Goal required");
  if (process.send) {
    const options = parseArgs([]);
    options.goal = fresh ? value : "";
    options.message = fresh ? undefined : value;
    options.retry = action === "retry";
    if (action === "plan") options.maxSessions = 1;
    options.onReady = () => {
      process.send("Supervisor launched");
      process.disconnect();
    };
    const result = await runLoop(options);
    if (process.connected) process.send(result.reason);
    console.log(result.reason);
    process.exitCode = result.exitCode;
    return;
  }
  // Validate before creating the log. The child repeats validation under the lock.
  await repo.load(fresh ? value : "", true);
  await mkdir(dir, { recursive: true });
  const log = await open(join(dir, "supervisor.log"), "a", 0o600);
  try {
    const child = fork(new URL(import.meta.url), process.argv.slice(2), {
      detached: true, stdio: ["ignore", log.fd, log.fd, "ipc"],
    });
    child.once("message", message => {
      console.log(message);
      if (message === "Supervisor launched") child.unref();
    });
    child.once("exit", code => { process.exitCode = code ?? 1; });
  } finally {
    await log.close();
  }
}

main(process.argv.slice(2)).catch(error => {
  if (process.connected) process.send(error.message);
  console.error(error.message);
  process.exitCode = 1;
});
