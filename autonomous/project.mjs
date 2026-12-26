// One milestone is a bounded DAG. Only the supervisor assigns durable IDs.
function requireField(condition, message) {
  if (!condition) throw new Error(message);
}

const prose = value => typeof value === "string" && value.trim() && value.length <= 4096;

export function validatePlan(tasks) {
  requireField(Array.isArray(tasks) && tasks.length > 0 && tasks.length <= 8, "Expected 1–8 tasks");
  const remaining = new Set(tasks.keys());
  const plan = tasks.map(({ title, acceptance, dependsOn }) => {
    requireField(prose(title) && prose(acceptance), "Missing task or acceptance criteria");
    requireField(Array.isArray(dependsOn) && dependsOn.every(i =>
      Number.isInteger(i) && i >= 0 && i < tasks.length), "Unknown dependency");
    return { title, acceptance, dependsOn };
  });
  while (remaining.size) {
    const ready = [...remaining].find(i => plan[i].dependsOn.every(d => !remaining.has(d)));
    requireField(ready !== undefined, "Dependency cycle");
    remaining.delete(ready);
  }
  return plan;
}

export function nextUnit(state) {
  if (!state.tasks.length) return { role: "plan" };
  const index = state.tasks.findIndex(t => !t.receipt && t.dependsOn.every(i => state.tasks[i].receipt));
  if (index >= 0) return { role: "task", index };
  requireField(state.tasks.every(t => t.receipt), "No ready task");
  return { role: "assess" };
}

export function promptFor(state, unit, steering, partialFiles = [], message) {
  const request = {
    id: unit.id, goal: state.goal, steering, revision: state.head, base: state.base,
    milestones: state.milestones.slice(-8).map(({ summary, assessment }) => ({ summary, assessment })), tasks: state.tasks, ...unit,
    ...(message ? { userMessage: message } : {}),
    ...(partialFiles.length ? { partialFiles } : {}),
  };
  const instructions = unit.role === "task" ? [
    "Explicitly load the work skill. Run exactly tasks[index] unattended under its normal review gates and budget.",
    ...(partialFiles.length ? [
      "This is a retry. Inspect partialFiles and the full diff from revision, including untracked files.",
      "Continue the unfinished work, preserving valid edits. Check and review the entire task, including inherited changes.",
      "Report all paths still changed from revision, even if you made no further edits to them.",
    ] : []),
    "Report every changed repository-relative path including additions and deletions. Use [] for investigation.",
    'Success: {"id":"...","status":"done","summary":"changes","files":["path"],"checks":{"status":"passed","evidence":"commands and results"},"review":{"status":"passed","evidence":"tier, verdict and evidence"},"remaining":12,"blockers":[]}.',
    'For investigation with no changes, use review status "not_required" with the reason in evidence.',
    "Only report done if checks passed, every required review passed and all acceptance criteria are satisfied.",
  ] : [
    "Read-only project planning. Read repository instructions. Inspect the repository, using explore if needed. No edits.",
    "Plan one coherent milestone of 1–8 bounded tasks. Dependencies are zero-based indexes within this array.",
    'Return {"id":"...","status":"plan","summary":"milestone objective","tasks":[{"title":"...","acceptance":"...","dependsOn":[]}]}.',
    ...(unit.role === "assess" ? [
      "First independently assess the completed milestone and original goal against receipts and the full diff from base.",
      "Dispatch a fresh review or review-deep specialist for product changes. Include the verdict and evidence in summary.",
      "Plan only remaining in-scope work including any required fixes. Do not repeat an accepted milestone.",
      'If the whole goal is verified, return {"id":"...","status":"complete","summary":"evidence"} instead.',
    ] : []),
  ];
  return [
    ...instructions,
    ...(message ? ["Apply userMessage to this session only. Attribute user-reported checks to the user in the evidence."] : []),
    "No Git writes, PRs, project-state edits or interactive questions. Pass restrictions to all children.",
    "Use brief plain language for progress. When a background child is running, describe the work and end the turn as directed. Resume on its result. Never issue a report while waiting.",
    'Only for a stop requiring intervention return {"id":"...","status":"blocked","summary":"reason and next action"}.',
    'For explicit provider quota exhaustion use status "quota" with evidence. Never change models.',
    "Only the final report must be a single JSON object without fences. Echo the exact request id.",
    JSON.stringify(request),
  ].join("\n");
}

export function parseResult(text, unit, state) {
  let result;
  try {
    result = JSON.parse(text);
  } catch {
    throw new Error("Expected a final JSON report. Inspect the OpenCode session before --retry.");
  }
  requireField(result?.id === unit.id && prose(result.summary), "Invalid or stale report");
  const { status, summary } = result;
  if (status === "blocked" || status === "quota") return { status, summary };
  if (unit.role === "task") {
    const { checks, review, files, blockers, remaining } = result;
    requireField(status === "done"
      && Array.isArray(blockers) && !blockers.length && Number.isInteger(remaining) && remaining >= 0,
      "Missing task evidence or unresolved blockers");
    requireField(Array.isArray(files) && files.every(prose), "Missing changed paths");
    requireField(checks?.status === "passed" && prose(checks.evidence), "Checks must pass with evidence");
    requireField(prose(review?.evidence) && (review.status === "passed"
      || (!files.length && review.status === "not_required")), "Missing required review evidence");
    return { status, summary, checks, review, files, remaining };
  }
  if (unit.role === "assess" && status === "complete") return { status, summary };
  requireField(status === "plan", "Expected a milestone plan");
  const tasks = validatePlan(result.tasks);
  const fingerprint = tasks.map(t => t.title.trim().toLowerCase()).sort().join("\n");
  requireField(!state.milestones.some(m => m.fingerprint === fingerprint), "Repeated milestone");
  return { status, summary, tasks, fingerprint };
}
