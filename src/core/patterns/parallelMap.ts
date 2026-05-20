import type { ParallelMap, Pattern } from "../types.js";

export const parallelMap = (
  name: string,
  sourcePath: string,
  body: (item: unknown, index: number) => Pattern,
  opts: { maxConcurrency?: number } = {},
): ParallelMap => {
  const node: ParallelMap = {
    kind: "parallelMap",
    name,
    sourcePath,
    body,
  };
  if (opts.maxConcurrency !== undefined) {
    (node as { maxConcurrency?: number }).maxConcurrency = opts.maxConcurrency;
  }
  return node;
};
