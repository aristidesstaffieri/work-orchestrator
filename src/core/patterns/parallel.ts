import type { Parallel, Pattern } from "../types.js";

export const parallel = (
  children: Pattern[],
  opts: { maxConcurrency?: number } = {},
): Parallel => {
  const node: Parallel = { kind: "parallel", children };
  if (opts.maxConcurrency !== undefined) {
    (node as { maxConcurrency?: number }).maxConcurrency = opts.maxConcurrency;
  }
  return node;
};
