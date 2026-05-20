import type {
  EventBus,
  Loop,
  Parallel,
  ParallelMap,
  Pattern,
  Route,
  RunContext,
  Sequence,
  Step,
  StepResult,
  Supervisor,
} from "../core/types.js";
import {
  buildSandcastleOptions,
  loadSandcastleRunner,
  stepResultFromSandcastle,
  type SandcastleRunner,
} from "../adapters/sandcastle.js";

export interface ExecutorOptions {
  runner?: SandcastleRunner;
}

export class ExecutionError extends Error {
  readonly step?: string;
  override readonly cause?: unknown;
  constructor(message: string, step?: string, cause?: unknown) {
    super(message);
    this.name = "ExecutionError";
    if (step !== undefined) this.step = step;
    if (cause !== undefined) this.cause = cause;
  }
}

export const executePattern = async (
  pattern: Pattern,
  ctx: RunContext,
  opts: ExecutorOptions = {},
): Promise<void> => {
  switch (pattern.kind) {
    case "step":
      await executeStep(pattern, ctx, opts);
      return;
    case "sequence":
      await executeSequence(pattern, ctx, opts);
      return;
    case "parallel":
      await executeParallel(pattern, ctx, opts);
      return;
    case "parallelMap":
      await executeParallelMap(pattern, ctx, opts);
      return;
    case "route":
      await executeRoute(pattern, ctx, opts);
      return;
    case "loop":
      await executeLoop(pattern, ctx, opts);
      return;
    case "supervisor":
      await executeSupervisor(pattern, ctx, opts);
      return;
  }
};

const executeStep = async (
  step: Step,
  ctx: RunContext,
  opts: ExecutorOptions,
): Promise<void> => {
  const name = step.config.name;
  const startedAt = Date.now();
  ctx.events.emit({ type: "step.started", runId: ctx.runId, step: name, at: startedAt });
  try {
    const { options } = await buildSandcastleOptions(step, ctx);
    const runner = opts.runner ?? (await loadSandcastleRunner());
    const result = await runner.run(options);
    const stepResult = stepResultFromSandcastle(result, startedAt);
    ctx.setStepResult(name, stepResult);
    ctx.events.emit({
      type: "step.completed",
      runId: ctx.runId,
      step: name,
      status: stepResult.status,
      at: stepResult.endedAt,
    });
  } catch (err) {
    const stepResult: StepResult = {
      status: "failed",
      artifacts: {},
      startedAt,
      endedAt: Date.now(),
      error: { message: (err as Error).message, stack: (err as Error).stack },
    };
    ctx.setStepResult(name, stepResult);
    ctx.events.emit({
      type: "step.completed",
      runId: ctx.runId,
      step: name,
      status: "failed",
      at: stepResult.endedAt,
    });
    throw new ExecutionError(`step "${name}" failed: ${(err as Error).message}`, name, err);
  }
};

const executeSequence = async (
  pattern: Sequence,
  ctx: RunContext,
  opts: ExecutorOptions,
): Promise<void> => {
  for (const child of pattern.children) {
    await executePattern(child, ctx, opts);
  }
};

const executeParallel = async (
  pattern: Parallel,
  ctx: RunContext,
  opts: ExecutorOptions,
): Promise<void> => {
  const max = pattern.maxConcurrency ?? pattern.children.length;
  await runWithLimit(pattern.children, max, (child) => executePattern(child, ctx, opts));
};

const executeParallelMap = async (
  pattern: ParallelMap,
  ctx: RunContext,
  opts: ExecutorOptions,
): Promise<void> => {
  const source = ctx.get(pattern.sourcePath);
  if (!Array.isArray(source)) {
    throw new ExecutionError(
      `parallelMap "${pattern.name}": sourcePath "${pattern.sourcePath}" did not resolve to an array (got ${typeof source})`,
    );
  }
  const max = pattern.maxConcurrency ?? source.length;
  await runWithLimit(source, max, (item, index) => {
    const child = pattern.body(item, index);
    return executePattern(child, ctx, opts);
  });
};

const executeRoute = async (
  pattern: Route,
  ctx: RunContext,
  opts: ExecutorOptions,
): Promise<void> => {
  const chosen = await pattern.decide(ctx);
  const branch = pattern.branches[chosen] ?? pattern.fallback;
  if (!branch) {
    throw new ExecutionError(`route: no branch matched "${chosen}" and no fallback set`);
  }
  await executePattern(branch, ctx, opts);
};

const executeLoop = async (
  pattern: Loop,
  ctx: RunContext,
  opts: ExecutorOptions,
): Promise<void> => {
  for (let i = 0; i < pattern.maxIterations; i++) {
    await executePattern(pattern.body, ctx.withVars({ "loop.iteration": String(i) }), opts);
    if (await pattern.until(ctx, i)) return;
  }
  throw new ExecutionError(`loop: maxIterations (${pattern.maxIterations}) reached without "until" returning true`);
};

const executeSupervisor = async (
  pattern: Supervisor,
  ctx: RunContext,
  opts: ExecutorOptions,
): Promise<void> => {
  const maxRounds = pattern.maxRounds ?? 5;
  for (let round = 0; round < maxRounds; round++) {
    await executeStep(pattern.planner, ctx.withVars({ "supervisor.round": String(round) }), opts);
    const decision = ctx.get(`${pattern.planner.config.name}.nextWorker`);
    if (decision === "done" || decision === undefined || decision === null) break;
    if (typeof decision !== "string") {
      throw new ExecutionError(
        `supervisor: planner output "${pattern.planner.config.name}.nextWorker" must be a string or "done"`,
      );
    }
    const worker = pattern.workers[decision];
    if (!worker) {
      throw new ExecutionError(`supervisor: unknown worker "${decision}"`);
    }
    await executePattern(worker, ctx, opts);
  }
  await executeStep(pattern.reducer, ctx, opts);
};

const runWithLimit = async <T>(
  items: T[],
  max: number,
  task: (item: T, index: number) => Promise<void>,
): Promise<void> => {
  if (max <= 0) max = 1;
  let i = 0;
  const workers: Promise<void>[] = [];
  for (let w = 0; w < Math.min(max, items.length); w++) {
    workers.push(
      (async () => {
        while (true) {
          const idx = i++;
          if (idx >= items.length) return;
          await task(items[idx]!, idx);
        }
      })(),
    );
  }
  await Promise.all(workers);
};

export const emitRunEvent = (events: EventBus, ev: Parameters<EventBus["emit"]>[0]): void => {
  events.emit(ev);
};
