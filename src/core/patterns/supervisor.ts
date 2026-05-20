import type { Pattern, Step, Supervisor } from "../types.js";

export const supervisor = (opts: {
  planner: Step;
  workers: Record<string, Pattern>;
  reducer: Step;
  maxRounds?: number;
}): Supervisor => {
  const node: Supervisor = {
    kind: "supervisor",
    planner: opts.planner,
    workers: opts.workers,
    reducer: opts.reducer,
  };
  if (opts.maxRounds !== undefined) (node as { maxRounds?: number }).maxRounds = opts.maxRounds;
  return node;
};
