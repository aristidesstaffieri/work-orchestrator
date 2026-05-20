import type { InputSpec, InputValue } from "./inputs/kinds.js";
import type { Workflow, WorkflowConfig } from "./types.js";

export const defineWorkflow = <I extends Record<string, InputSpec>>(
  config: WorkflowConfig<I>,
): Workflow<I> => ({
  kind: "workflow",
  config,
});

export const validateWorkflowInputs = <I extends Record<string, InputSpec>>(
  workflow: Workflow<I>,
  raw: Record<string, unknown>,
): Record<string, InputValue> => {
  const out: Record<string, InputValue> = {};
  const specs = workflow.config.inputs;
  for (const [name, spec] of Object.entries(specs)) {
    const value = raw[name];
    if (value === undefined) {
      if (spec.required) {
        try {
          out[name] = spec.validate(undefined);
        } catch {
          throw new Error(`workflow "${workflow.config.name}": required input "${name}" missing`);
        }
        continue;
      }
      continue;
    }
    out[name] = spec.validate(value);
  }
  for (const givenName of Object.keys(raw)) {
    if (!(givenName in specs)) {
      throw new Error(`workflow "${workflow.config.name}": unknown input "${givenName}"`);
    }
  }
  return out;
};
