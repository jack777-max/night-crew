/**
 * The Night Crew Omega workflow: one pass over one watchlist entry.
 *
 * Steps run in order and the runner checkpoints after every superstep, so a
 * killed process resumes at the next step instead of repeating finished work
 * (pattern follows Omega cookbook 39, crash-safe workflow).
 *
 *   input -> scout (tool) -> analyst (agent) -> verifier (agent)
 *         -> record (tool) -> output
 *
 * Deterministic code collects evidence and derives findings. The two agents
 * only explain and check; their text is labelled in the report and never
 * replaces the evidence.
 */
import {
  AgentWorkflowRunner,
  OmegaRuntime,
  ProviderRegistry,
  ToolRegistry,
  agentStep,
  createOllamaChatProvider,
  defineWorkflow,
  inputStep,
  outputStep,
  tool,
  toolStep,
} from "@future-agi/omega-core";
import { deriveFindings } from "./findings.mjs";
import { collectEvidence } from "./scout.mjs";

/** Compact, model-friendly summary of the evidence. Agents cite these fields. */
export function summarizeEvidence(evidence, findings) {
  const lines = [
    `package: ${evidence.package}@${evidence.version ?? "unknown"}`,
    `deprecated: ${evidence.deprecated ?? "no"}`,
    `license: ${evidence.license ?? "unknown"}`,
    `weeklyDownloads: ${evidence.weeklyDownloads ?? "unknown"}`,
    `dependencyCount: ${evidence.dependencyCount}`,
    `vulnerabilities: ${evidence.vulnerabilities.map((v) => v.id).join(", ") || "none"}`,
    `repoPushedAt: ${evidence.repoPushedAt ?? "unknown"}`,
    `repoArchived: ${evidence.repoArchived}`,
    `repoOpenIssues: ${evidence.repoOpenIssues ?? "unknown"}`,
    `missingScripts: ${evidence.missingScripts.join(", ") || "none"}`,
    `fetchErrors: ${evidence.errors.join(" | ") || "none"}`,
    "deterministic findings:",
    ...findings.map((f) => `- [${f.severity}] ${f.id}: ${f.title}`),
  ];
  return lines.join("\n");
}

export function analystSpec(modelId) {
  return {
    id: "analyst",
    name: "Analyst",
    instructions:
      "You are the night-shift analyst for a dependency audit crew. You get evidence fields and " +
      "deterministic findings for one npm package. In at most 6 short bullet lines, explain what " +
      "matters most for a maintainer and what to do first. Cite the evidence field behind every " +
      "claim like (field: deprecated). Never invent numbers, versions, dates or vulnerabilities " +
      "that are not in the evidence. If the evidence is clean, say so in one line.",
    model: modelId,
    tools: [],
  };
}

export function verifierSpec(modelId) {
  return {
    id: "verifier",
    name: "Verifier",
    instructions:
      "You are the night-shift verifier. You get the same evidence and the analyst's note. " +
      "Check every claim in the note against the evidence fields. Reply with at most 5 short " +
      "lines: start with 'VERDICT: supported' if every claim matches the evidence, otherwise " +
      "'VERDICT: flags' followed by one line per unsupported or exaggerated claim, naming the " +
      "field that contradicts it or is missing. Do not add new findings.",
    model: modelId,
    tools: [],
  };
}

/**
 * Build the runner and workflow for one shift.
 * @param {object} opts
 * @param {string} opts.modelId provider id agents name, e.g. "ollama:qwen2.5-coder:3b"
 * @param {object} opts.provider Omega model provider instance
 * @param {(pass: object) => Promise<object>} opts.recordPass persists a finished pass
 * @param {(event: object) => void} [opts.onEvent] checkpoint/event sink
 */
export function createCrew({ modelId, provider, recordPass, onEvent }) {
  const scoutTool = tool({
    name: "scout_collect",
    description: "Collect fresh dependency and repo evidence for one watchlist entry.",
    inputSchema: { package: "string", repo: "string" },
    execute: async ({ package: pkg, repo }) => {
      const evidence = await collectEvidence({ package: pkg, repo });
      const findings = deriveFindings(evidence, new Date());
      return {
        package: pkg,
        repo,
        evidence,
        findings,
        evidenceSummary: summarizeEvidence(evidence, findings),
      };
    },
  });

  const recordTool = tool({
    name: "record_pass",
    description: "Persist a finished pass into shift memory and the morning report.",
    inputSchema: {
      package: "string",
      analystNote: "string",
      verifierNote: "string",
    },
    execute: async ({ package: pkg, analystNote, verifierNote, scout }) =>
      recordPass({ package: pkg, analystNote, verifierNote, scout }),
  });

  const tools = new ToolRegistry();
  tools.register(scoutTool);
  tools.register(recordTool);
  const runtime = new OmegaRuntime({
    tools,
    providers: new ProviderRegistry().register(provider),
  });
  const runner = new AgentWorkflowRunner({
    runtime,
    agents: [analystSpec(modelId), verifierSpec(modelId)],
    onEvent,
  });

  const { workflow } = defineWorkflow({
    id: "night-crew-pass",
    name: "Night Crew pass",
    steps: [
      inputStep(),
      toolStep("scout", "scout_collect", {
        arguments: { package: "{{input.package}}", repo: "{{input.repo}}" },
        retry: { maxAttempts: 2, backoffMs: 5000 },
      }),
      agentStep("analyst", analystSpec(modelId), {
        config: { timeout: { runMs: 1_800_000, idleMs: 900_000 } },
        input:
          "Evidence for tonight's pass:\n{{nodes.scout.content.evidenceSummary}}\n\n" +
          "Write the analyst note now.",
      }),
      agentStep("verifier", verifierSpec(modelId), {
        config: { timeout: { runMs: 1_800_000, idleMs: 900_000 } },
        input:
          "Evidence:\n{{nodes.scout.content.evidenceSummary}}\n\n" +
          "Analyst note:\n{{nodes.analyst.content}}\n\nVerify the note now.",
      }),
      toolStep("record", "record_pass", {
        arguments: {
          package: "{{input.package}}",
          analystNote: "{{nodes.analyst.content}}",
          verifierNote: "{{nodes.verifier.content}}",
          scout: "{{nodes.scout.content}}",
        },
      }),
      outputStep("final", { inputFrom: "nodes.record.content" }),
    ],
  });

  return { runner, workflow };
}

/** Provider for a local Ollama model. Free, no API key. */
export function ollamaProvider(model, baseUrl) {
  return createOllamaChatProvider({
    model,
    id: `ollama:${model}`,
    baseUrl,
    numCtx: 8192,
    keepAlive: "35m",
    options: { temperature: 0.2, num_predict: 320 },
    timeoutMs: 600_000,
  });
}
