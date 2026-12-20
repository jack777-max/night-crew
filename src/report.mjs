/**
 * Morning report rendering and finding dedup memory. Pure functions:
 * the same shift state always renders the same report.
 */

const SEVERITIES = ["critical", "high", "medium", "low", "info"];

/**
 * Merge one pass's findings into dedup memory.
 * @param {object} memory keyed by finding id
 * @param {Array<object>} findings findings from one pass
 * @param {string} seenAtIso when this pass saw them
 * @returns {object} new memory object (input is not mutated)
 */
export function mergeMemory(memory, findings, seenAtIso) {
  const next = { ...memory };
  for (const f of findings) {
    const prior = next[f.id];
    next[f.id] = {
      id: f.id,
      package: f.package,
      severity: f.severity,
      title: f.title,
      detail: f.detail,
      firstSeen: prior?.firstSeen ?? seenAtIso,
      lastSeen: seenAtIso,
      timesSeen: (prior?.timesSeen ?? 0) + 1,
    };
  }
  return next;
}

function fmtTime(iso) {
  return iso ? iso.replace("T", " ").slice(0, 16) + " UTC" : "unknown";
}

function countsBySeverity(findings) {
  const counts = {};
  for (const f of findings ?? []) counts[f.severity] = (counts[f.severity] ?? 0) + 1;
  return SEVERITIES.filter((s) => counts[s]).map((s) => `${counts[s]} ${s}`).join(", ") || "none";
}

/**
 * Render the morning report a maintainer reads with coffee.
 * Honest by construction: deterministic findings first, agent prose labelled,
 * verifier flags and failed passes in their own section.
 */
export function renderMorningReport({ shiftId, startedAt, endedAt, passes, memory }) {
  const done = passes.filter((p) => p.status === "completed");
  const failed = passes.filter((p) => p.status === "failed");
  const all = Object.values(memory);
  const lines = [];

  lines.push(`# Morning report: ${shiftId}`);
  lines.push("");
  lines.push(`Shift ran ${fmtTime(startedAt)} to ${fmtTime(endedAt)}. ` +
    `${done.length} passes completed, ${failed.length} failed. ` +
    `${all.length} distinct findings on the board.`);
  lines.push("");
  lines.push("## Needs your attention first");
  lines.push("");
  const urgent = all.filter((f) => f.severity === "critical" || f.severity === "high");
  if (urgent.length === 0) lines.push("Nothing critical or high. Coffee first, inbox second.");
  for (const f of urgent) {
    lines.push(`- **[${f.severity}] ${f.title}** — ${f.detail} ` +
      `(first seen ${fmtTime(f.firstSeen)}, seen ${f.timesSeen}x)`);
  }
  lines.push("");
  lines.push("## Everything the crew found");
  for (const severity of SEVERITIES) {
    const group = all.filter((f) => f.severity === severity);
    if (group.length === 0) continue;
    lines.push("");
    lines.push(`### ${severity}`);
    for (const f of group) {
      lines.push(`- ${f.title} — ${f.detail} (first ${fmtTime(f.firstSeen)}, last ${fmtTime(f.lastSeen)}, ${f.timesSeen}x)`);
    }
  }
  lines.push("");
  lines.push("## Pass by pass");
  lines.push("");
  lines.push("| # | started (UTC) | package | result | findings |");
  lines.push("|---|---------------|---------|--------|----------|");
  for (const p of passes) {
    lines.push(`| ${p.index} | ${fmtTime(p.startedAt)} | ${p.package} | ${p.status} | ${countsBySeverity(p.findings)} |`);
  }
  lines.push("");
  lines.push("## What the crew could not confirm");
  lines.push("");
  let flags = 0;
  for (const p of done) {
    if (p.verifierNote && !/VERDICT:\s*supported/i.test(p.verifierNote)) {
      flags += 1;
      lines.push(`- Pass ${p.index} (${p.package}) verifier: ${p.verifierNote.trim().split("\n").join(" / ")}`);
    }
  }
  for (const p of failed) {
    flags += 1;
    lines.push(`- Pass ${p.index} (${p.package}) failed: ${p.error ?? "unknown error"}`);
  }
  if (flags === 0) lines.push("Every analyst claim matched the evidence, and no pass failed.");
  lines.push("");
  lines.push("## Analyst notes (agent prose, verified above)");
  for (const p of done) {
    if (!p.analystNote) continue;
    lines.push("");
    lines.push(`### Pass ${p.index}: ${p.package}`);
    lines.push("");
    lines.push(p.analystNote.trim());
  }
  lines.push("");
  lines.push("---");
  lines.push("Night Crew: deterministic evidence and findings, Omega analyst + verifier agents, " +
    "Tirion-built code, SonarQube-gated. Full event log sits next to this report as JSONL.");
  lines.push("");
  return lines.join("\n");
}
