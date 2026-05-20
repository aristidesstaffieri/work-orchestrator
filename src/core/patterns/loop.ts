import type { Loop, Pattern, RunContext } from "../types.js";

export const loop = (opts: {
  body: Pattern;
  until: (ctx: RunContext, iteration: number) => Promise<boolean> | boolean;
  maxIterations: number;
}): Loop => ({
  kind: "loop",
  body: opts.body,
  until: opts.until,
  maxIterations: opts.maxIterations,
});
