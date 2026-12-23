/**
 * Deterministic evidence collector. Every source is fetched independently;
 * a failure is recorded in `errors` and never stops the other sources.
 * No external dependencies, only global fetch.
 */

const TIMEOUT_MS = 20_000;

async function fetchJson(url, options = {}) {
  const response = await fetch(url, { ...options, signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!response.ok) throw new Error(`${url} -> HTTP ${response.status}`);
  return response.json();
}

async function fetchText(url) {
  const response = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!response.ok) throw new Error(`${url} -> HTTP ${response.status}`);
  return response.text();
}

/** Sorted unique script names from `npm run <name>` mentions in a README. */
export function readmeScriptNames(readme) {
  const names = new Set();
  for (const match of readme.matchAll(/npm run ([A-Za-z0-9:_-]+)/g)) names.add(match[1]);
  return [...names].sort((a, b) => a.localeCompare(b));
}

function severityOf(vuln) {
  const fromDb = vuln.database_specific?.severity;
  if (typeof fromDb === "string") return fromDb;
  const cvss = (vuln.severity ?? []).map((s) => s.score).join(" ");
  return cvss || null;
}

/**
 * Collect fresh evidence for one watchlist entry.
 * @param {{package: string, repo: string}} entry
 * @returns {Promise<object>} JSON-serializable evidence, nulls instead of undefined
 */
export async function collectEvidence(entry) {
  const { package: pkg, repo } = entry;
  const encoded = encodeURIComponent(pkg);
  const errors = [];
  const evidence = {
    package: pkg,
    repo,
    fetchedAt: new Date().toISOString(),
    version: null,
    publishedAt: null,
    deprecated: null,
    license: null,
    dependencyCount: 0,
    unpackedSize: null,
    weeklyDownloads: null,
    vulnerabilities: [],
    repoPushedAt: null,
    repoOpenIssues: null,
    repoArchived: false,
    repoStars: null,
    readmeScripts: [],
    manifestScripts: [],
    missingScripts: [],
    errors,
  };

  let latest = null;
  try {
    latest = await fetchJson(`https://registry.npmjs.org/${encoded}/latest`);
    evidence.version = latest.version ?? null;
    evidence.deprecated = latest.deprecated ?? null;
    evidence.license = typeof latest.license === "string" ? latest.license : null;
    evidence.dependencyCount = Object.keys(latest.dependencies ?? {}).length;
    evidence.unpackedSize = latest.dist?.unpackedSize ?? null;
  } catch (error) {
    errors.push(`npm latest: ${error.message}`);
  }

  try {
    const packument = await fetchJson(`https://registry.npmjs.org/${encoded}`);
    evidence.publishedAt = evidence.version ? packument.time?.[evidence.version] ?? null : null;
  } catch (error) {
    errors.push(`npm packument: ${error.message}`);
  }

  try {
    const downloads = await fetchJson(`https://api.npmjs.org/downloads/point/last-week/${encoded}`);
    evidence.weeklyDownloads = downloads.downloads ?? null;
  } catch (error) {
    errors.push(`npm downloads: ${error.message}`);
  }

  if (evidence.version) {
    try {
      const osv = await fetchJson("https://api.osv.dev/v1/query", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ package: { name: pkg, ecosystem: "npm" }, version: evidence.version }),
      });
      evidence.vulnerabilities = (osv.vulns ?? []).map((vuln) => ({
        id: vuln.id,
        summary: vuln.summary ?? null,
        severity: severityOf(vuln),
      }));
    } catch (error) {
      errors.push(`osv: ${error.message}`);
    }
  }

  try {
    const headers = { Accept: "application/vnd.github+json", "User-Agent": "night-crew" };
    if (process.env.GITHUB_TOKEN) headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
    const repoData = await fetchJson(`https://api.github.com/repos/${repo}`, { headers });
    evidence.repoPushedAt = repoData.pushed_at ?? null;
    evidence.repoOpenIssues = repoData.open_issues_count ?? null;
    evidence.repoArchived = Boolean(repoData.archived);
    evidence.repoStars = repoData.stargazers_count ?? null;
    if (!evidence.license) evidence.license = repoData.license?.spdx_id ?? null;
  } catch (error) {
    errors.push(`github repo: ${error.message}`);
  }

  try {
    const readme = await fetchText(`https://raw.githubusercontent.com/${repo}/HEAD/README.md`);
    evidence.readmeScripts = readmeScriptNames(readme);
  } catch (error) {
    errors.push(`readme: ${error.message}`);
  }

  try {
    const manifest = await fetchJson(`https://raw.githubusercontent.com/${repo}/HEAD/package.json`);
    evidence.manifestScripts = Object.keys(manifest.scripts ?? {}).sort((a, b) => a.localeCompare(b));
  } catch (error) {
    errors.push(`manifest: ${error.message}`);
  }

  evidence.missingScripts = evidence.readmeScripts.filter(
    (name) => !evidence.manifestScripts.includes(name),
  );
  return evidence;
}
