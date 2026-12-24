#!/usr/bin/env node
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { DatabaseSync } from "node:sqlite";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildTimeline, main, parseArgs } from "../autonomous/timeline.mjs";

let checks = 0;
const check = (condition, message) => { assert.ok(condition, message); checks++; };
assert.deepEqual(parseArgs(["--db", "/tmp/test.db"]), { db: "/tmp/test.db" }); checks++;
assert.throws(() => parseArgs(["--wat"]), /Unknown/); checks++;

const dir = await mkdtemp(join(tmpdir(), "agenticale-timeline-"));
try {
  const dbPath = join(dir, "opencode.db");
  const db = new DatabaseSync(dbPath);
  db.exec(`CREATE TABLE session_v2(id TEXT, parent_id TEXT, agent TEXT, time_created INTEGER,
    time_updated INTEGER, time_busy INTEGER, time_idle INTEGER, idle_outcome TEXT,
    tokens_input INTEGER, tokens_output INTEGER, tokens_reasoning INTEGER,
    tokens_cache_read INTEGER, tokens_cache_write INTEGER, model TEXT);
    CREATE TABLE session_message(session_id TEXT, type TEXT, seq INTEGER, time_created INTEGER, data TEXT);
`);
  const insertSession = db.prepare("INSERT INTO session_v2 VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)");
  insertSession.run("ses_root", null, "coordinator", 1000, 4000, 1000, 4000, "stop", 10, 20, 3, 4, 5, "openai/gpt");
  insertSession.run("ses_child", "ses_root", "worker", 2000, 3000, 2000, 3000, "stop", 30, 40, 6, 7, 8, "anthropic/claude");
  insertSession.run("ses_other", null, "private", 100, 200, 100, 200, "stop", 999, 999, 0, 0, 0, "private/model");
  insertSession.run("ses_active", null, "coordinator", 5000, 7000, 6500, 6000, "stop", 1, 2, 0, 0, 0, null);
  const message = db.prepare("INSERT INTO session_message VALUES(?,?,?,?,?)");
  message.run("ses_root", "assistant", 1, 1100, JSON.stringify({ model: { id: "gpt", providerID: "openai", variant: "high" }, time: { completed: 3900 }, secret: "PRIVATE PROMPT SENTINEL" }));
  message.run("ses_root", "synthetic", 2, 3500, JSON.stringify({ metadata: { source: "subagent", childID: "ses_child" } }));
  message.run("ses_root", "assistant", 3, 2600, JSON.stringify({
    model: { id: "gpt", providerID: "openai", variant: "high" },
    error: { type: "provider.transport", message: "WebSocket closed with code 1000" },
  }));
  message.run("ses_other", "assistant", 101, 110, JSON.stringify({ error: { type: "provider.transport", message: "PRIVATE UNRELATED ERROR" } }));
  const report = buildTimeline({ sessions: [{ sessionID: "ses_root", started: 900, role: "plan", model: "openai/gpt" }] }, db);
  const active = buildTimeline({ sessions: [], active: { sessionID: "ses_active", role: "task" } }, db);
  assert.equal(active.events[0].time, 5000);
  assert.equal(active.events.length, 1);
  assert.equal(report.events.find(e => e.kind === "delivered-child-result").time, 3500);
  assert.equal(report.events.find(e => e.kind === "completed-child").time, 3000);
  db.close();
  check(report.output.includes("dispatch/start"), "ledger dispatch is shown");
  check(report.output.includes("completed-child"), "completed child is shown");
  check(report.output.includes("delivered-child-result"), "synthetic child result delivery is shown");
  check(report.output.includes("transport-error"), "provider transport error is shown");
  check(report.output.includes("4 5 3") && report.output.includes("7 8 6"), "cache and reasoning usage are shown");
  check(report.output.includes("Root ses_root: 42 tokens; tree total: 133 tokens"), "root and inclusive tree totals are reported");
  check(!report.output.includes("PRIVATE PROMPT SENTINEL"), "message text is never printed");
  check(!report.output.includes("PRIVATE UNRELATED ERROR") && !report.output.includes("ses_other"), "unrelated sessions and private error text are excluded");
  check(report.output.includes("openai/gpt#high"), "effective model and variant are shown");

  const repo = join(dir, "repo");
  await mkdir(repo, { recursive: true });
  execFileSync("git", ["init", "-q"], { cwd: repo });
  const gitDir = join(repo, ".git");
  await mkdir(join(gitDir, "agenticale"), { recursive: true });
  await writeFile(join(gitDir, "agenticale", "state.json"), JSON.stringify({ sessions: [] }));
  check(main(["--db", dbPath], repo).length === 0, "CLI opens the ledger and explicit database read-only");
} finally {
  await rm(dir, { recursive: true, force: true });
}
console.log(`autonomous timeline: ${checks} checks passed`);
