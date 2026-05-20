import { randomUUID } from "node:crypto";
import { resolveInputPath } from "./artifacts.js";
import type { EventBus, RunContext, RunEvent, RunOptions, StepResult } from "./types.js";
import type { InputValue, MaterializedInput } from "./inputs/kinds.js";

export const createEventBus = (): EventBus => {
  const listeners = new Set<(event: RunEvent) => void>();
  return {
    emit(event) {
      for (const l of listeners) {
        try {
          l(event);
        } catch {
          // listeners must not break the run
        }
      }
    },
    on(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
};

export interface CreateContextOptions {
  runId?: string;
  runDir: string;
  inputs: Record<string, InputValue>;
  materialized: Record<string, MaterializedInput>;
  options: RunOptions;
  events?: EventBus;
  vars?: Record<string, string>;
}

interface SharedRunState {
  runId: string;
  runDir: string;
  inputs: Record<string, InputValue>;
  materialized: Record<string, MaterializedInput>;
  stepResults: Record<string, StepResult>;
  events: EventBus;
  options: RunOptions;
}

const buildContext = (shared: SharedRunState, vars: Record<string, string>): RunContext => {
  const ctx: RunContext = {
    runId: shared.runId,
    runDir: shared.runDir,
    inputs: shared.inputs,
    materialized: shared.materialized,
    stepResults: shared.stepResults,
    events: shared.events,
    options: shared.options,
    vars,
    get(path) {
      return resolveInputPath(shared.stepResults, path);
    },
    use(name) {
      const m = shared.materialized[name];
      if (!m) {
        throw new Error(`step requested input "${name}" but it was not materialized for this run`);
      }
      return m;
    },
    setStepResult(name, result) {
      shared.stepResults[name] = result;
    },
    withVars(extra) {
      return buildContext(shared, { ...vars, ...extra });
    },
  };
  return ctx;
};

export const createRunContext = (opts: CreateContextOptions): RunContext => {
  const shared: SharedRunState = {
    runId: opts.runId ?? randomUUID(),
    runDir: opts.runDir,
    inputs: opts.inputs,
    materialized: opts.materialized,
    stepResults: {},
    events: opts.events ?? createEventBus(),
    options: opts.options,
  };
  return buildContext(shared, { ...(opts.vars ?? {}) });
};
