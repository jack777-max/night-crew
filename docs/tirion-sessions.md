# Tirion build log

Night Crew is built with Tirion 0.5.0.983 in headless mode (`tirion --prompt ...`)
on a free local model, `qwen2.5-coder:3b` served by Ollama. No paid API, no key.
Measured on this machine: Tirion's first prompt is about 10.4k tokens, prompt
processing runs near 14 tokens/s and generation near 2 tokens/s, so one build
session takes tens of minutes. That constraint shaped the split below, and it
is disclosed rather than hidden.

| # | Date (UTC) | Session | Task | Outcome | Reviewer fixes |
|---|-----------|---------|------|---------|----------------|
| 1 | 2026-12-20 17:01 | sess_1f22d645c9eae4d9 | Write src/scout.mjs evidence collector | completed in 17m09s, 10396 in / 1080 out tokens, $0.00, but no tool calls: draft printed as text (docs/tirion-drafts/). Draft rejected: imported node-fetch against instructions, invalid fetch timeout option, wrong OSV field, missing evidence fields | orchestrator scout.mjs kept; draft kept as evidence |

Orchestration code (Omega workflow, shift runner, deterministic findings,
morning report, fixer loop, tests) was written by the coordinating agent while
Tirion sessions run, so the 6-hour unattended shift could start the same night.
Tirion remains in the loop where it matters most for trust: it writes code
changes (see src/fixer.mjs), and nothing it writes merges without tests and
the SonarQube quality gate.
| 2 | 2026-12-20 17:22 | fixer loop | Fix sample-service README drift on branch | Tirion printed a read_slice tool call as JSON text, made no edit; fixer correctly rejected no-change and returned to main | fixer v2: prompt carries file content, crew applies Tirion-authored write_file payload verbatim, allowlist + tests still decide |
| 3 | 2026-12-20 17:41 | fixer loop v2 | Fix README drift, prompt carries file content | Tirion authored a truncated README that still said npm run demo; adapter extraction also broke on nested code fences. No edit landed | extractor fixed to brace-span parsing; plausibility guard added: authored content must contain demo:local, must not keep bare demo, must keep 80% of file |
| 4 | 2026-12-20 17:55 | fixer loop v2 | Fix README drift | SUCCESS: Tirion authored corrected README with npm run demo:local (dropped the title line, kept everything else), crew applied verbatim, sample-service tests passed, committed on branch night-fix/readme-drift, not merged | none to authored content; merge waits for SonarQube gate |
