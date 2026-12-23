# Night Crew

A small team of AI agents that does the boring dependency and repo-health audit overnight,
so a maintainer wakes up to one morning report worth opening.

Built for the WeMakeDevs **Night Shift** hackathon (17–23 Dec 2026):
written with **Tirion** (Sonar's coding agent), run on **Omega** (Future AGI's agent
framework), checked by **SonarQube Cloud** on every push.

## The boring job

Every team has a watchlist of packages they depend on and nobody has time to re-check them:
which ones got deprecated, which picked up a known vulnerability, which repos went quiet,
whose README still tells new hires to run a script that no longer exists. Night Crew checks
the watchlist while you sleep, one package per pass, every 30 minutes, with fresh data from
the npm registry, the OSV vulnerability database, the GitHub API, and each package's own
README and `package.json`.

## The crew (Omega workflow, checkpointed after every step)

1. **Scout** (tool step, deterministic) collects evidence JSON: latest version, publish date,
   deprecation notice, license, dependency count, weekly downloads, OSV vulnerabilities,
   repo activity, and README `npm run` commands vs the scripts that actually exist.
   Fetch failures are recorded in the evidence, never hidden.
2. **Analyst** (agent) triages the evidence into findings with severities and cites the
   evidence field behind every claim. Deterministic rules in `src/findings.mjs` produce the
   base findings; the analyst explains and prioritises them.
3. **Verifier** (agent) re-checks every analyst claim against the raw evidence and flags
   anything unsupported. Flags land in the report under "What the crew could not confirm".
4. **Reporter** (tool step) merges findings into dedup memory (first seen / last seen /
   times seen) and rewrites the morning report. The same finding every pass becomes one
   line, not thirteen.

If the process is killed mid-pass, the next start resumes from the last checkpoint:
completed steps are not repeated (see the pull-the-plug drill in `docs/`).

## Run it

Requirements: Node.js 22.18+, a local [Ollama](https://ollama.com) server with a small
model (free, no API key), network access to npm / OSV / GitHub.

```bash
npm ci
ollama pull qwen2.5-coder:3b
node src/shift.mjs start tonight          # passes every 30 min for 6+ hours
node src/shift.mjs resume tonight         # continue after a crash or kill
node src/shift.mjs report tonight         # print the current morning report
npm test
```

Set `NIGHT_MODEL=ollama:qwen2.5:3b` to use a different local model, and
`PASS_INTERVAL_MS` to change the pass cadence for a quick demo.

Outputs land in `runs/`: `<shiftId>.jsonl` (event log), `<shiftId>.morning-report.md`,
`<shiftId>.memory.json` (finding dedup memory), `<shiftId>.checkpoint.json`.

## Quality gate

SonarQube Cloud project: https://sonarcloud.io/summary/overall?id=jack777-max_night-crew&branch=main
(public project, automatic analysis on `main`, event quality gate Sonar way).

## The submitted run

Shift `night-2026-12-21` covered all 13 watchlist packages: 12 passes succeeded,
pass 0 (express) failed on a workflow timeout before the timeout fix. It started
2026-12-20 17:14 UTC, the host died after pass 2, and the shift was resumed from
Omega checkpoints on 2026-12-23 (01:05 to 07:28 UTC) until `shift_completed`.
Every resume, failure and checkpoint is in `runs/night-2026-12-21.jsonl` with real
timestamps; nothing was backdated. The morning report is
`runs/night-2026-12-21.morning-report.md`: 16 distinct findings, topped by the
deprecated and vulnerable `request` package. A separate pull-the-plug drill
(kill -9 mid-pass, resume from checkpoint) is logged in `docs/pull-the-plug.md`.

## How this was built (honesty note)

Tirion was the build tool, in headless sessions on the free local model
(`qwen2.5-coder:3b` via Ollama); session prompts and outcomes, including rejected
drafts, are logged in `docs/tirion-sessions.md`. A coordinating AI agent (Muse)
orchestrated, reviewed and fixed where the small local model fell short, disclosed
in the same log. The run log in `runs/` is the real run: real timestamps, real API
responses, no staged data.

## License

MIT
