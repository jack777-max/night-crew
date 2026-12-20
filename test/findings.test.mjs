import assert from "node:assert/strict";
import test from "node:test";
import { deriveFindings } from "../src/findings.mjs";

const NOW = new Date("2026-12-21T00:00:00Z");
const base = {
  package: "demo", repo: "demo/demo", version: "1.0.0", deprecated: null,
  license: "MIT", dependencyCount: 2, weeklyDownloads: 1000,
  vulnerabilities: [], repoPushedAt: "2026-12-20T00:00:00Z",
  publishedAt: "2026-12-01T00:00:00Z", repoArchived: false,
  missingScripts: [], errors: [],
};

test("clean evidence yields one info finding", () => {
  const findings = deriveFindings(base, NOW);
  assert.equal(findings.length, 1);
  assert.equal(findings[0].severity, "info");
});

test("deprecated plus vulnerability escalates", () => {
  const findings = deriveFindings({
    ...base, deprecated: "use something else",
    vulnerabilities: [{ id: "GHSA-1", summary: "bad", severity: "CRITICAL" }],
  }, NOW);
  assert.equal(findings[0].severity, "critical");
  assert.ok(findings.some((f) => f.id === "demo:deprecated" && f.severity === "high"));
});

test("stale publish with huge downloads is high", () => {
  const findings = deriveFindings({
    ...base, publishedAt: "2020-01-01T00:00:00Z", weeklyDownloads: 50_000_000,
  }, NOW);
  assert.ok(findings.some((f) => f.id === "demo:stale-publish" && f.severity === "high"));
});

test("readme drift and missing license are medium", () => {
  const findings = deriveFindings({ ...base, missingScripts: ["demo"], license: null }, NOW);
  assert.ok(findings.some((f) => f.id === "demo:readme-drift"));
  assert.ok(findings.some((f) => f.id === "demo:no-license"));
});

test("archived repo is high, fetch errors are info", () => {
  const findings = deriveFindings({ ...base, repoArchived: true, errors: ["npm timeout"] }, NOW);
  assert.ok(findings.some((f) => f.id === "demo:archived" && f.severity === "high"));
  assert.ok(findings.some((f) => f.id === "demo:fetch-errors" && f.severity === "info"));
});
