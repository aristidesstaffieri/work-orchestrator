import type { Pattern, Route, RunContext } from "../types.js";

export const route = (
  decide: (ctx: RunContext) => Promise<string> | string,
  branches: Record<string, Pattern>,
  fallback?: Pattern,
): Route => {
  const node: Route = { kind: "route", decide, branches };
  if (fallback !== undefined) (node as { fallback?: Pattern }).fallback = fallback;
  return node;
};
