import { z } from "zod";
import {
  defineWorkflow,
  step,
  sequence,
  input,
  agents,
} from "../src/index.js";

const outlineOutput = z.object({
  sections: z.array(z.object({ heading: z.string(), beats: z.array(z.string()) })),
});

const draftOutput = z.object({
  markdown: z.string(),
});

export const writingWorkflow = defineWorkflow({
  name: "writing",
  description: "Long-form writing workflow: outline → draft → revise → fact-check.",
  inputs: {
    brief: input.markdown(),
    skills: input.skills(["writing-clearly-and-concisely"]).optional(),
    audience: input.text().optional(),
    references: input.links({ fetch: true }).optional(),
  },
  graph: sequence([
    step("outline", {
      agent: agents.claudeCode("claude-opus-4-7"),
      uses: ["brief", "skills", "audience"],
      prompt: [
        "Produce a tight outline for the brief above.",
        "Return JSON: `{ sections: [{ heading, beats: [...] }] }`.",
      ].join("\n"),
      maxIterations: 1,
      output: outlineOutput,
    }),
    step("draft", {
      agent: agents.claudeCode("claude-opus-4-7", { effort: "high" }),
      uses: ["brief", "skills", "audience"],
      inputs: ["outline.sections"],
      prompt: [
        "Draft the full piece against the outline.",
        "Return JSON: `{ markdown }` with the full draft.",
      ].join("\n"),
      maxIterations: 1,
      output: draftOutput,
    }),
    step("revise", {
      agent: agents.claudeCode("claude-opus-4-7"),
      uses: ["skills"],
      inputs: ["draft.markdown"],
      prompt: "Revise for clarity, concision, and voice. Return the revised markdown.",
      maxIterations: 1,
    }),
    step("fact-check", {
      agent: agents.claudeCode("claude-sonnet-4-6"),
      uses: ["references"],
      inputs: ["revise"],
      prompt: "Identify factual claims and check them against the provided references. Report claims that are unsupported.",
      maxIterations: 1,
    }),
  ]),
});
