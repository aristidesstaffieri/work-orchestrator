import type { Step, StepConfig } from "./types.js";

export function step<TOut = unknown>(
  nameOrConfig: string | (StepConfig<TOut> & { name: string }),
  config?: Omit<StepConfig<TOut>, "name">,
): Step<TOut> {
  if (typeof nameOrConfig === "string") {
    if (!config) throw new Error(`step(${nameOrConfig}, config): config is required when using string form`);
    return { kind: "step", config: { ...config, name: nameOrConfig } };
  }
  return { kind: "step", config: nameOrConfig };
}
