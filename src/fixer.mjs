#!/usr/bin/env node
/**
 * The fixer loop: Omega finds drift, Tirion writes the fix, tests decide.
 *
 *   node src/fixer.mjs fix-readme-drift
 *
 * Creates branch night-fix/readme-drift, hands the sample-service README
 * drift to Tirion headlessly (`tirion --prompt`), then verifies: the diff
 * may only touch sample-service/README.md and the sample-service tests must
 * pass. Only then is the fix committed on the branch. Nothing is merged to
 * main by the crew; a human merges after the SonarQube gate passes.
 */
import { spawnSync } from "node:child_process";
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const ROOT = new URL("..", import.meta.url).pathname;
const BRANCH = "night-fix/readme-drift";
const ALLOWED_PATH = "sample-service/README.md";

function run(command, args, options = {}) {
  const result = spawnSync(command, args, {
    cwd: ROOT,
    encoding: "utf8",
    timeout: options.timeoutMs ?? 120_000,
    env: { ...process.env, ...options.env },
  });
  return { status: result.status, stdout: result.stdout ?? "", stderr: result.stderr ?? "" };
}

function logFix(event) {
  mkdirSync(join(ROOT, "runs"), { recursive: true });
  const line = JSON.stringify({ ts: new Date().toISOString(), ...event });
  appendFileSync(join(ROOT, "runs", "fixer.jsonl"), `${line}\n`);
  console.log(line);
}

function git(args) {
  return run("git", ["-c", "user.name=night-crew", "-c", "user.email=night-crew@localhost", ...args]);
}


/** Extract a printed write_file payload for `path` from Tirion output text. */
export function extractAuthoredFile(output, path) {
  const first = output.indexOf("{");
  const last = output.lastIndexOf("}");
  const candidates = first >= 0 && last > first ? [output.slice(first, last + 1), output] : [output];
  for (const block of candidates) {
    try {
      const parsed = JSON.parse(block.trim());
      const args = parsed.arguments ?? parsed;
      if (parsed.name === "write_file" && args.path === path && typeof args.content === "string") {
        return args.content;
      }
    } catch { /* not JSON, keep scanning */ }
  }
  return null;
}

export function fixReadmeDrift() {
  const startedAt = new Date().toISOString();
  const existing = git(["branch", "--list", BRANCH]).stdout.trim();
  const checkout = existing ? git(["checkout", BRANCH]) : git(["checkout", "-b", BRANCH]);
  if (checkout.status !== 0) throw new Error(`checkout failed: ${checkout.stderr}`);
  logFix({ event: "fix_started", branch: BRANCH, target: ALLOWED_PATH });

  const readme = readFileSync(join(ROOT, ALLOWED_PATH), "utf8");
  const prompt =
    "Here is sample-service/README.md:\n\n" + readme + "\n\n" +
    "Its run instructions say `npm run demo`, but sample-service/package.json defines " +
    "the script as `demo:local`, so the documented command fails for a new hire. " +
    "Reply with one write_file tool call whose content is the complete corrected README, " +
    "changing only the documented command to match package.json exactly. Keep every " +
    "other line identical. Do not explain.";
  const tirion = run("tirion", ["--prompt", prompt, "--mode", "build", "--access", "workspace"], {
    timeoutMs: 45 * 60 * 1000,
    env: {
      TIRION_BUILD_PROVIDER_PROFILE: "ollama",
      TIRION_BUILD_BASE_MODEL: process.env.TIRION_MODEL ?? "qwen2.5-coder:3b",
    },
  });
  logFix({ event: "tirion_finished", status: tirion.status, outputTail: tirion.stdout.slice(-500) });

  // Local-model adapter: qwen2.5-coder:3b in Tirion prints tool calls as JSON
  // text instead of emitting native tool calls (measured, see docs/tirion-sessions.md).
  // If Tirion authored a write_file payload for the allowed path, the crew applies
  // it verbatim; the allowlist and tests below still decide whether it lands.
  const nativeChanged = git(["status", "--porcelain", "--", "sample-service"]).stdout.trim();
  if (!nativeChanged) {
    const authored = extractAuthoredFile(tirion.stdout, ALLOWED_PATH);
    const plausible = authored !== null
      && authored.includes("npm run demo:local")
      && !/npm run demo(?!:)/.test(authored)
      && authored.length >= readme.length * 0.8;
    if (authored !== null && !plausible) {
      logFix({ event: "tirion_authored_rejected", reason: "content does not fix the drift or truncates the README", bytes: authored.length });
    }
    if (plausible) {
      writeFileSync(join(ROOT, ALLOWED_PATH), authored);
      logFix({ event: "tirion_authored_applied", path: ALLOWED_PATH, bytes: authored.length });
    }
  }

  const changed = git(["status", "--porcelain", "--", "sample-service"]).stdout
    .split("\n").filter(Boolean).map((line) => line.slice(3).trim());
  const disallowed = changed.filter((path) => path !== ALLOWED_PATH);
  if (disallowed.length > 0) {
    git(["checkout", "--", "sample-service"]);
    git(["checkout", "main"]);
    logFix({ event: "fix_rejected", reason: "diff touched disallowed paths", disallowed });
    return { ok: false, reason: "disallowed paths", disallowed };
  }
  if (changed.length === 0) {
    git(["checkout", "main"]);
    logFix({ event: "fix_no_change", reason: "Tirion made no edit" });
    return { ok: false, reason: "no change" };
  }

  const tests = run("npm", ["test", "--prefix", "sample-service"]);
  const diffStat = git(["diff", "--stat", "--", "sample-service"]).stdout.trim();
  if (tests.status !== 0) {
    git(["checkout", "--", "sample-service"]);
    git(["checkout", "main"]);
    logFix({ event: "fix_rejected", reason: "tests failed", diffStat });
    return { ok: false, reason: "tests failed" };
  }

  git(["add", ALLOWED_PATH]);
  const commit = git(["commit", "-m", "Fix README drift: documented demo command now matches package.json\n\nWritten by Tirion headlessly, verified by sample-service tests.\nNight Crew fixer loop; merge only after SonarQube gate passes."]);
  git(["checkout", "main"]);
  logFix({ event: "fix_committed", branch: BRANCH, diffStat, startedAt, endedAt: new Date().toISOString() });
  return { ok: commit.status === 0, branch: BRANCH, diffStat };
}

if (process.argv[2] === "fix-readme-drift") {
  const result = fixReadmeDrift();
  console.log(JSON.stringify(result));
  process.exit(result.ok ? 0 : 1);
}
