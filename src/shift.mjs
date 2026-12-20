#!/usr/bin/env node
/**
 * Night Crew shift runner.
 *
 *   node src/shift.mjs start <shiftId>    run passes until the shift is done
 *   node src/shift.mjs resume <shiftId>   continue a shift after a crash/kill
 *   node src/shift.mjs report <shiftId>   print the current morning report
 *
 * One pass audits one watchlist entry through the Omega workflow in
 * workflow.mjs. Passes repeat every PASS_INTERVAL_MS (default 30 minutes)
 * until the watchlist is covered and at least MIN_SHIFT_MS (default 6 hours)
 * has elapsed. Every event is appended to runs/<shiftId>.jsonl with a real
 * timestamp; the morning report is rewritten after every pass.
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { mergeMemory, renderMorningReport } from "./report.mjs";
import { createCrew, ollamaProvider } from "./workflow.mjs";

const ROOT = new URL("..", import.meta.url).pathname;
const RUNS = join(ROOT, "runs");
const PASS_INTERVAL_MS = Number(process.env.PASS_INTERVAL_MS ?? 30 * 60 * 1000);
const MIN_SHIFT_MS = Number(process.env.MIN_SHIFT_MS ?? 6 * 60 * 60 * 1000);
const MODEL = (process.env.NIGHT_MODEL ?? "ollama:qwen2.5-coder:3b").replace(/^ollama:/, "");
const OLLAMA_BASE_URL = process.env.OLLAMA_BASE_URL ?? "http://localhost:11434";

const paths = (shiftId) => ({
  state: join(RUNS, `${shiftId}.state.json`),
  checkpoint: join(RUNS, `${shiftId}.checkpoint.json`),
  log: join(RUNS, `${shiftId}.jsonl`),
  report: join(RUNS, `${shiftId}.morning-report.md`),
  memory: join(RUNS, `${shiftId}.memory.json`),
});

function logEvent(shiftId, event) {
  const line = JSON.stringify({ ts: new Date().toISOString(), shiftId, ...event });
  appendFileSync(paths(shiftId).log, `${line}\n`);
  console.log(line);
}

function saveJson(file, value) {
  writeFileSync(`${file}.tmp`, `${JSON.stringify(value, null, 2)}\n`);
  renameSync(`${file}.tmp`, file);
}

function loadState(shiftId) {
  const file = paths(shiftId).state;
  if (!existsSync(file)) return null;
  return JSON.parse(readFileSync(file, "utf8"));
}

function writeReport(state) {
  const md = renderMorningReport({
    shiftId: state.shiftId,
    startedAt: state.startedAt,
    endedAt: state.endedAt ?? new Date().toISOString(),
    passes: state.passes,
    memory: state.memory,
  });
  writeFileSync(paths(state.shiftId).report, md);
  saveJson(paths(state.shiftId).memory, state.memory);
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function runShift(shiftId, { resume }) {
  mkdirSync(RUNS, { recursive: true });
  const watchlist = JSON.parse(readFileSync(join(ROOT, "watchlist.json"), "utf8"));
  let state = loadState(shiftId);
  if (!state) {
    if (resume) throw new Error(`no state for shift ${shiftId}; use start first`);
    state = {
      shiftId,
      startedAt: new Date().toISOString(),
      endedAt: null,
      nextIndex: 0,
      passes: [],
      memory: {},
    };
    saveJson(paths(shiftId).state, state);
    logEvent(shiftId, { event: "shift_started", model: `ollama:${MODEL}`, watchlistSize: watchlist.length, passIntervalMs: PASS_INTERVAL_MS, minShiftMs: MIN_SHIFT_MS });
  } else {
    logEvent(shiftId, { event: "shift_resumed", passesDone: state.passes.length, nextIndex: state.nextIndex });
  }

  const startedMs = Date.parse(state.startedAt);
  let currentPass = null;

  const recordPass = async ({ package: pkg, analystNote, verifierNote, scout }) => {
    const endedAt = new Date().toISOString();
    state.memory = mergeMemory(state.memory, scout.findings, endedAt);
    const pass = {
      index: currentPass.index,
      package: pkg,
      repo: scout.repo,
      startedAt: currentPass.startedAt,
      endedAt,
      status: "completed",
      findings: scout.findings,
      evidenceSummary: scout.evidenceSummary,
      analystNote,
      verifierNote,
    };
    state.passes.push(pass);
    state.nextIndex = currentPass.index + 1;
    saveJson(paths(shiftId).state, state);
    writeReport(state);
    logEvent(shiftId, { event: "pass_recorded", index: pass.index, package: pkg, findings: scout.findings.length, severities: scout.findings.map((f) => f.severity) });
    return { recorded: true, package: pkg, findings: scout.findings.length };
  };

  const onEvent = (event) => {
    if (event.kind === "workflow.checkpointed") {
      saveJson(paths(shiftId).checkpoint, {
        passIndex: currentPass?.index,
        workflowRunId: event.workflowRunId,
        checkpoint: event.checkpoint,
        savedAt: new Date().toISOString(),
      });
      logEvent(shiftId, {
        event: "checkpoint",
        passIndex: currentPass?.index,
        phase: event.checkpoint.phase,
        superstep: event.checkpoint.superstep,
        completed: event.checkpoint.completedNodeIds,
        next: event.checkpoint.nextNodeIds,
      });
    }
  };

  const { runner, workflow } = createCrew({
    modelId: `ollama:${MODEL}`,
    provider: ollamaProvider(MODEL, OLLAMA_BASE_URL),
    recordPass,
    onEvent,
  });

  while (true) {
    const elapsed = Date.now() - startedMs;
    const coveredAll = state.nextIndex >= watchlist.length;
    if (coveredAll && elapsed >= MIN_SHIFT_MS) break;
    const entry = watchlist[state.nextIndex % watchlist.length];
    currentPass = { index: state.nextIndex, startedAt: new Date().toISOString() };
    logEvent(shiftId, { event: "pass_started", index: currentPass.index, package: entry.package, repo: entry.repo });

    const saved = existsSync(paths(shiftId).checkpoint)
      ? JSON.parse(readFileSync(paths(shiftId).checkpoint, "utf8"))
      : null;
    try {
      let result;
      if (saved && saved.passIndex === currentPass.index && saved.checkpoint?.phase !== "finished") {
        logEvent(shiftId, { event: "pass_resuming_from_checkpoint", index: currentPass.index, completed: saved.checkpoint.completedNodeIds, next: saved.checkpoint.nextNodeIds });
        result = await runner.resume(workflow, { input: saved.checkpoint.state.input }, { checkpoint: saved.checkpoint });
      } else {
        result = await runner.run(workflow, { input: entry });
      }
      logEvent(shiftId, { event: "pass_finished", index: currentPass.index, package: entry.package, status: result.status });
      if (result.status !== "succeeded") {
        const stepErrors = (result.steps ?? [])
          .filter((step) => step.error)
          .map((step) => `${step.nodeId}: ${JSON.stringify(step.error).slice(0, 400)}`);
        throw new Error(`workflow status ${result.status}; ${stepErrors.join(" | ") || "no step error recorded"}`);
      }
    } catch (error) {
      logEvent(shiftId, { event: "pass_failed", index: currentPass.index, package: entry.package, error: String(error?.message ?? error) });
      state.passes.push({ index: currentPass.index, package: entry.package, repo: entry.repo, startedAt: currentPass.startedAt, endedAt: new Date().toISOString(), status: "failed", findings: [], error: String(error?.message ?? error) });
      state.nextIndex = currentPass.index + 1;
      saveJson(paths(shiftId).state, state);
      writeReport(state);
    }

    const remaining = MIN_SHIFT_MS - (Date.now() - startedMs);
    const morePasses = state.nextIndex < watchlist.length || remaining > 0;
    if (morePasses) {
      const waitMs = Math.min(PASS_INTERVAL_MS, Math.max(remaining, PASS_INTERVAL_MS));
      logEvent(shiftId, { event: "sleeping_until_next_pass", waitMs, nextIndex: state.nextIndex });
      await sleep(waitMs);
    }
  }

  state.endedAt = new Date().toISOString();
  saveJson(paths(shiftId).state, state);
  writeReport(state);
  logEvent(shiftId, { event: "shift_completed", passes: state.passes.length, startedAt: state.startedAt, endedAt: state.endedAt, durationMs: Date.parse(state.endedAt) - startedMs });
}

const [command, shiftId] = process.argv.slice(2);
if (!command || !shiftId) {
  console.error("usage: node src/shift.mjs <start|resume|report> <shiftId>");
  process.exit(1);
}
if (command === "report") {
  const state = loadState(shiftId);
  if (!state) throw new Error(`no state for shift ${shiftId}`);
  writeReport(state);
  console.log(readFileSync(paths(shiftId).report, "utf8"));
} else if (command === "start" || command === "resume") {
  await runShift(shiftId, { resume: command === "resume" });
} else {
  console.error(`unknown command ${command}`);
  process.exit(1);
}
