import { z } from "zod";
import {
  defineWorkflow,
  step,
  sequence,
  parallelMap,
  input,
  run,
  defineProfiles,
  defineTools,
} from "../src/index.js";

// Workflow author uses symbolic roles + tool keys.
// Operators supply concrete models/harnesses/tools at run time.

const triageOutput = z.object({
  suspects: z.array(z.string()),
  hypothesis: z.string(),
});

const investigateOutput = z.object({
  findings: z.string(),
  confidence: z.number(),
});

const synthesizeOutput = z.object({
  rootCause: z.string(),
  fix: z.string(),
});

export const bugHuntWorkflow = defineWorkflow({
  name: "bug-hunt",
  description: "Hunt and fix a bug in a repo using parallel investigation of suspect modules.",
  inputs: {
    repo: input.repo(),
    objective: input.objective(),
    skills: input.skills(["engineering-debugging", "tdd"]).optional(),
    references: input.links({ fetch: true, max: 20 }).optional(),
    notes: input.markdown().optional(),
    creds: input.secret({ envVar: "GITHUB_TOKEN" }).optional(),
  },
  graph: sequence([
    step("triage", {
      role: "planner",
      uses: ["repo", "objective", "skills", "notes"],
      tools: ["repo-read"],
      prompt: [
        "Read the objective and reference notes above.",
        "Identify the most likely modules harboring the bug.",
        "Return JSON with `suspects` (file paths or module names) and `hypothesis`.",
      ].join("\n"),
      maxIterations: 1,
      output: triageOutput,
    }),
    parallelMap("investigate", "triage.suspects", (suspect, idx) =>
      step(`investigate-${idx}`, {
        role: "worker",
        uses: ["repo", "skills"],
        tools: ["repo-read"],
        vars: { suspect: String(suspect) },
        prompt: [
          "Investigate module `{{suspect}}` for the suspected bug.",
          "Form a hypothesis, validate it with focused reading + tests, and report findings.",
          "Return JSON with `findings` (markdown) and `confidence` (0–1).",
        ].join("\n"),
        maxIterations: 2,
        output: investigateOutput,
      }),
    ),
    step("synthesize", {
      role: "planner",
      uses: ["objective"],
      inputs: ["triage.hypothesis", "investigate.*.findings"],
      prompt: [
        "Synthesize the parallel investigation findings.",
        "Decide the most likely root cause and propose a concrete fix.",
        "Return JSON with `rootCause` and `fix`.",
      ].join("\n"),
      maxIterations: 1,
      output: synthesizeOutput,
    }),
    step("apply-fix", {
      role: "worker",
      uses: ["repo", "creds"],
      tools: ["github"],
      inputs: ["synthesize.fix"],
      prompt: [
        "Apply the fix described above. Commit it. Run the test suite.",
        "If tests pass, push the branch.",
      ].join("\n"),
      maxIterations: 3,
      artifacts: ["git:branch", "patch.diff"],
    }),
  ]),
});

// --- Operator-side config (the parts you swap without editing the workflow) ---

export const profiles = defineProfiles({
  // Heavy reasoning model for triage + synthesis
  planner: { harness: "claude-code", model: "claude-opus-4-7", effort: "high" },
  // Cheaper, faster model for parallel investigation + execution
  worker:  { harness: "claude-code", model: "claude-sonnet-4-6" },
  // Alternative: route some steps to a different harness entirely
  reviewer: { harness: "codex", model: "gpt-5.4", effort: "medium" },
});

export const tools = defineTools({
  "repo-read": {
    description: "Filesystem MCP server for read-only repo exploration.",
    mcpServers: {
      filesystem: {
        command: "npx",
        args: ["-y", "@modelcontextprotocol/server-filesystem", "/workspace"],
      },
    },
  },
  github: {
    description: "GitHub MCP server + token in env for issue/PR operations.",
    mcpServers: {
      github: { command: "npx", args: ["-y", "@modelcontextprotocol/server-github"] },
    },
    env: { GITHUB_TOKEN: "${GITHUB_TOKEN}" },
  },
});

if (import.meta.url === `file://${process.argv[1]}`) {
  const summary = await run({
    workflow: bugHuntWorkflow,
    inputs: {
      repo: process.cwd(),
      objective: {
        description: "Find and fix the off-by-one error in pagination.",
        successCriteria: ["all tests pass", "no regressions in adjacent modules"],
      },
      skills: ["engineering-debugging", "tdd"],
    },
    options: {
      profiles,
      tools,
      defaultSandbox: "docker",
      sandboxes: {
        docker: await import("@ai-hero/sandcastle/sandboxes/docker").then((m) => m.docker()),
      },
    },
  });
  console.log(JSON.stringify(summary, null, 2));
}
