#!/usr/bin/env node
import { extractPromptTokens } from "./opencode.mjs";
import { DatabaseSync } from "node:sqlite";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const help = `node autonomous/timeline.mjs [--db PATH]
Read the current worktree's autonomous ledger and OpenCode session database.
--db PATH   OpenCode database (default: $XDG_DATA_HOME/opencode/opencode.db,
            or ~/.local/share/opencode/opencode.db)`;

const stamp = value => new Date(value).toISOString();

export function parseArgs(args) {
  let db;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--help" || args[i] === "-h") return { help: true };
    if (args[i] === "--db" && args[i + 1]) db = args[++i];
    else if (args[i].startsWith("--db=")) db = args[i].slice(5);
    else throw new Error(`Unknown or incomplete option: ${args[i]}`);
  }
  return { db };
}

export function buildTimeline(ledger, db) {
  const roots = new Map();
  for (const entry of ledger.sessions) {
    if (entry.sessionID) roots.set(entry.sessionID, entry);
  }
  if (ledger.active?.sessionID && !roots.has(ledger.active.sessionID)) {
    roots.set(ledger.active.sessionID, ledger.active);
  }
  const events = [];
  const usage = [];
  const add = (time, kind, id, detail) => events.push({ time, kind, id, detail });
  const sessions = db.prepare(`
    WITH RECURSIVE tree(id, depth) AS (
      SELECT ?, 0
      UNION ALL
      SELECT s.id, tree.depth + 1 FROM session_v2 s JOIN tree ON s.parent_id = tree.id
    )
    SELECT s.id, s.parent_id, s.agent, s.time_created, s.time_idle, s.time_busy, tree.depth,
      s.tokens_input, s.tokens_output, s.tokens_reasoning, s.tokens_cache_read, s.tokens_cache_write,
      (SELECT json_extract(m.data, '$.model') FROM session_message m
       WHERE m.session_id = s.id AND m.type = 'assistant' ORDER BY m.seq DESC LIMIT 1) AS model
    FROM tree JOIN session_v2 s ON s.id = tree.id ORDER BY tree.depth, s.time_created`);
  const messages = db.prepare(`
    SELECT time_created, json_extract(data, '$.time.completed') AS completed,
      json_extract(data, '$.metadata.childID') AS childID,
      json_extract(data, '$.error.type') AS error,
      json_extract(data, '$.error.message') AS message
    FROM session_message WHERE session_id = ? AND (
      (type = 'synthetic' AND json_extract(data, '$.metadata.source') = 'subagent')
      OR (type = 'assistant' AND json_extract(data, '$.error.type') = 'provider.transport'))`);
  for (const [rootID, entry] of roots) {
    const tree = sessions.all(rootID);
    if (!tree.length) {
      usage.push(`Session ${rootID} missing from OpenCode history`);
      continue;
    }
    let total = 0;
    let rootTokens = 0;
    for (const session of tree) {
      const { id, parent_id, depth, time_created, time_idle, time_busy } = session;
      const model = JSON.parse(session.model ?? "null");
      const name = model?.id ? `${model.providerID}/${model.id}${model.variant ? "#" + model.variant : ""}` : "-";
      const role = depth ? session.agent : entry.role;
      const start = depth ? time_created : entry.started ?? time_created;
      add(start, "dispatch/start", id, depth ? `child of ${parent_id} ${role}` : role);
      if (time_idle && time_idle >= (time_busy ?? 0)) {
        add(time_idle, depth ? "completed-child" : "idle", id, role);
      }
      for (const row of messages.all(id)) {
        if (row.childID) add(row.time_created, "delivered-child-result", row.childID, `to ${id}`);
        if (row.error) {
          const code = row.message?.match(/WebSocket closed with code (\d{4})/)?.[1];
          add(row.completed ?? row.time_created, "transport-error", id, code ? `WebSocket ${code}` : row.error);
        }
      }
      const tokens = {
        input: session.tokens_input, output: session.tokens_output, reasoning: session.tokens_reasoning,
        cache: { read: session.tokens_cache_read, write: session.tokens_cache_write },
      };
      const count = extractPromptTokens(tokens);
      if (!depth) rootTokens = count;
      total += count;
      usage.push(`${"  ".repeat(depth)}${id}  ${role}  ${name}  ${tokens.input} ${tokens.output} ${tokens.cache.read} ${tokens.cache.write} ${tokens.reasoning}`);
    }
    usage.push(`Root ${rootID}: ${rootTokens} tokens; tree total: ${total} tokens`, "");
  }
  events.sort((a, b) => a.time - b.time);
  const lines = events.map(e => `${stamp(e.time)}  ${e.kind.padEnd(22)} ${e.id}  ${e.detail}`);
  if (usage.length) lines.push("", "Session usage (input output cache-read cache-write reasoning)", ...usage);
  return { events, output: lines.join("\n").trimEnd() };
}

export function main(args, cwd = process.cwd(), env = process.env) {
  const options = parseArgs(args);
  if (options.help) return help;
  const gitDir = execFileSync("git", ["rev-parse", "--absolute-git-dir"], { cwd, encoding: "utf8" }).trim();
  const stateFile = join(gitDir, "agenticale", "state.json");
  const dataHome = env.XDG_DATA_HOME || join(homedir(), ".local", "share");
  const dbPath = resolve(options.db || join(dataHome, "opencode", "opencode.db"));
  const db = new DatabaseSync(dbPath, { readOnly: true });
  try {
    const ledger = JSON.parse(readFileSync(stateFile, "utf8"));
    db.exec("BEGIN");
    return buildTimeline(ledger, db).output;
  } finally {
    db.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try { console.log(main(process.argv.slice(2))); }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}
