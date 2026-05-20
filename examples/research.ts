import { z } from "zod";
import {
  defineWorkflow,
  step,
  sequence,
  input,
  run,
  agents,
} from "../src/index.js";

const gatherOutput = z.object({
  notes: z.array(z.object({ source: z.string(), summary: z.string() })),
});

const synthesisOutput = z.object({
  thesis: z.string(),
  evidence: z.array(z.string()),
  gaps: z.array(z.string()),
});

const critiqueOutput = z.object({
  weaknesses: z.array(z.string()),
  suggestions: z.array(z.string()),
});

export const researchWorkflow = defineWorkflow({
  name: "research",
  description: "Multi-source research workflow: gather → synthesize → critique → revise.",
  inputs: {
    objective: input.objective(),
    sources: input.links({ fetch: true, max: 30 }),
    skills: input.skills(["research"]).optional(),
  },
  graph: sequence([
    step("gather", {
      agent: agents.claudeCode("claude-opus-4-7", { effort: "high" }),
      uses: ["objective", "sources", "skills"],
      prompt: [
        "Read each fetched source and extract notes relevant to the objective.",
        "Return JSON: `{ notes: [{ source, summary }] }`.",
      ].join("\n"),
      maxIterations: 1,
      output: gatherOutput,
    }),
    step("synthesize", {
      agent: agents.claudeCode("claude-opus-4-7", { effort: "high" }),
      uses: ["objective"],
      inputs: ["gather.notes"],
      prompt: [
        "Synthesize the gathered notes into a thesis, supporting evidence, and gaps.",
        "Return JSON: `{ thesis, evidence: [...], gaps: [...] }`.",
      ].join("\n"),
      maxIterations: 1,
      output: synthesisOutput,
    }),
    step("critique", {
      agent: agents.claudeCode("claude-sonnet-4-6"),
      inputs: ["synthesize.thesis", "synthesize.evidence", "synthesize.gaps"],
      prompt: [
        "Critique the synthesis. Identify weaknesses and concrete suggestions for revision.",
        "Return JSON: `{ weaknesses, suggestions }`.",
      ].join("\n"),
      maxIterations: 1,
      output: critiqueOutput,
    }),
    step("revise", {
      agent: agents.claudeCode("claude-opus-4-7"),
      uses: ["objective"],
      inputs: ["synthesize.thesis", "critique.suggestions"],
      prompt: [
        "Revise the thesis incorporating the critique's suggestions.",
        "Output the final markdown report.",
      ].join("\n"),
      maxIterations: 1,
    }),
  ]),
});
