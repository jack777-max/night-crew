/**
 * Deterministic finding rules. Pure function of the scout's evidence:
 * the same evidence always yields the same findings, so the morning
 * report can be trusted even when the agents' prose cannot.
 */

const DAY_MS = 24 * 60 * 60 * 1000;
const SEVERITY_ORDER = { critical: 0, high: 1, medium: 2, low: 3, info: 4 };

function ageDays(iso, now) {
  if (!iso) return null;
  const ms = now.getTime() - Date.parse(iso);
  return Number.isNaN(ms) ? null : Math.floor(ms / DAY_MS);
}

function finding(evidence, rule, severity, title, detail) {
  return { id: `${evidence.package}:${rule}`, package: evidence.package, severity, title, detail };
}

/**
 * @param {object} evidence scout evidence (see scout.mjs)
 * @param {Date} now evaluation time
 * @returns {Array<{id:string, package:string, severity:string, title:string, detail:string}>}
 */
export function deriveFindings(evidence, now = new Date()) {
  const findings = [];
  const publishedAge = ageDays(evidence.publishedAt, now);
  const pushedAge = ageDays(evidence.repoPushedAt, now);
  const downloads = evidence.weeklyDownloads ?? 0;

  if (evidence.deprecated) {
    findings.push(finding(evidence, "deprecated", "high",
      `${evidence.package} is deprecated`,
      `npm deprecation notice: ${evidence.deprecated}`));
  }
  for (const vuln of evidence.vulnerabilities ?? []) {
    const critical = /critical/i.test(vuln.severity ?? "");
    findings.push(finding(evidence, `vuln:${vuln.id}`, critical ? "critical" : "high",
      `Known vulnerability ${vuln.id} in ${evidence.package}@${evidence.version ?? "?"}`,
      vuln.summary ?? "See OSV advisory."));
  }
  if (evidence.repoArchived) {
    findings.push(finding(evidence, "archived", "high",
      `${evidence.repo} is archived`,
      "The upstream repository is read-only; no fixes will land."));
  }
  if (publishedAge !== null && publishedAge > 730) {
    findings.push(finding(evidence, "stale-publish", downloads > 10_000_000 ? "high" : "medium",
      `No release in ${publishedAge} days`,
      `Latest version ${evidence.version ?? "?"} was published ${evidence.publishedAt}.` +
        (downloads > 10_000_000 ? ` Still downloaded ${downloads.toLocaleString("en-US")} times a week, so the blast radius is large.` : "")));
  } else if (publishedAge !== null && publishedAge > 365) {
    findings.push(finding(evidence, "aging-publish", "low",
      `Last release was ${publishedAge} days ago`,
      `Latest version ${evidence.version ?? "?"} was published ${evidence.publishedAt}.`));
  }
  if (pushedAge !== null && pushedAge > 365 && !evidence.repoArchived) {
    findings.push(finding(evidence, "quiet-repo", "medium",
      `Repository quiet for ${pushedAge} days`,
      `Last push to ${evidence.repo} was ${evidence.repoPushedAt}.`));
  }
  if ((evidence.missingScripts ?? []).length > 0) {
    findings.push(finding(evidence, "readme-drift", "medium",
      "README tells users to run scripts that do not exist",
      `Missing from package.json scripts: ${evidence.missingScripts.join(", ")}.`));
  }
  if (!evidence.license) {
    findings.push(finding(evidence, "no-license", "medium",
      "No license declared on npm",
      "The registry metadata carries no license field."));
  }
  if ((evidence.dependencyCount ?? 0) > 30) {
    findings.push(finding(evidence, "many-deps", "low",
      `${evidence.dependencyCount} direct dependencies`,
      "Large dependency surface to keep audited."));
  }
  if ((evidence.errors ?? []).length > 0) {
    findings.push(finding(evidence, "fetch-errors", "info",
      "Some evidence could not be fetched this pass",
      evidence.errors.join(" | ")));
  }
  if (findings.length === 0) {
    findings.push(finding(evidence, "clean", "info",
      `${evidence.package} looks healthy`,
      `Version ${evidence.version ?? "?"}, no deprecation, no known vulnerabilities, repo active.`));
  }
  return findings.sort((a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity]);
}
