import assert from "node:assert/strict";
import test from "node:test";
import { mergeMemory, renderMorningReport } from "../src/report.mjs";

const finding = { id: "demo:deprecated", package: "demo", severity: "high", title: "demo is deprecated", detail: "notice" };

test("mergeMemory dedups and counts sightings", () => {
  let memory = mergeMemory({}, [finding], "2026-12-21T01:00:00Z");
  memory = mergeMemory(memory, [finding], "2026-12-21T02:00:00Z");
  assert.equal(memory["demo:deprecated"].timesSeen, 2);
  assert.equal(memory["demo:deprecated"].firstSeen, "2026-12-21T01:00:00Z");
  assert.equal(memory["demo:deprecated"].lastSeen, "2026-12-21T02:00:00Z");
});

test("report surfaces urgent findings and verifier flags", () => {
  const memory = mergeMemory({}, [finding], "2026-12-21T01:00:00Z");
  const md = renderMorningReport({
    shiftId: "test-shift", startedAt: "2026-12-21T00:00:00Z", endedAt: "2026-12-21T06:00:00Z",
    passes: [{
      index: 0, package: "demo", startedAt: "2026-12-21T00:00:00Z", status: "completed",
      findings: [finding], analystNote: "- deprecated (field: deprecated)",
      verifierNote: "VERDICT: flags\n- claim about downloads unsupported",
    }],
    memory,
  });
  assert.match(md, /Morning report: test-shift/);
  assert.match(md, /\[high\] demo is deprecated/);
  assert.match(md, /could not confirm/);
  assert.match(md, /unsupported/);
});

test("report admits failed passes", () => {
  const md = renderMorningReport({
    shiftId: "s", startedAt: "2026-12-21T00:00:00Z", endedAt: "2026-12-21T06:00:00Z",
    passes: [{ index: 0, package: "demo", startedAt: "2026-12-21T00:00:00Z", status: "failed", findings: [], error: "boom" }],
    memory: {},
  });
  assert.match(md, /1 failed/);
  assert.match(md, /boom/);
});
