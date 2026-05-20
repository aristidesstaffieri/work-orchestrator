import { randomUUID } from "node:crypto";
import { writeFile, appendFile } from "node:fs/promises";
import { join } from "node:path";
import { createArtifactStore } from "../core/artifacts.js";
import { createEventBus, createRunContext } from "../core/context.js";
import { materializeInput } from "../core/inputs/materialize.js";
import { defaultSkillSearchPaths } from "../core/skills/registry.js";
import { Redactor } from "../core/inputs/secrets.js";
import { validateWorkflowInputs } from "../core/workflow.js";
import type {
  InputSpec,
  MaterializedInput,
  MaterializeContext,
} from "../core/inputs/kinds.js";
import type {
  EventBus,
  RunEvent,
  RunOptions,
  StepResult,
  Workflow,
} from "../core/types.js";
import { executePattern, type ExecutorOptions } from "./executor.js";

export interface RunArgs {
  workflow: Workflow;
  inputs: Record<string, unknown>;
  options?: RunOptions & ExecutorOptions;
  runId?: string;
  events?: EventBus;
}

export interface RunSummary {
  runId: string;
  workflow: string;
  status: "succeeded" | "failed";
  startedAt: number;
  endedAt: number;
  stepResults: Record<string, StepResult>;
  runDir: string;
  error?: { message: string; stack?: string };
}

export const run = async <I extends Record<string, InputSpec>>(
  args: { workflow: Workflow<I> } & Omit<RunArgs, "workflow">,
): Promise<RunSummary> => {
  const startedAt = Date.now();
  const events = args.events ?? createEventBus();
  const runId = args.runId ?? randomUUID();
  const store = createArtifactStore({ runId });
  await store.ensure();

  const redactor = new Redactor();
  const eventLogPath = join(store.logsDir, "events.jsonl");
  const eventLogger = (ev: RunEvent) => {
    const line = JSON.stringify(ev);
    appendFile(eventLogPath, redactor.scrub(line) + "\n").catch(() => {});
  };
  events.on(eventLogger);

  const log = (line: string) => {
    const safe = redactor.scrub(line);
    appendFile(join(store.logsDir, "materialize.log"), safe + "\n").catch(() => {});
  };

  const validated = validateWorkflowInputs(args.workflow, args.inputs);
  const materialized: Record<string, MaterializedInput> = {};
  const matCtx: MaterializeContext = {
    runId,
    runDir: store.runDir,
    redactSecret: (v) => redactor.add(v),
    log,
  };

  const skillSearchPaths = args.options?.skillSearchPaths ?? defaultSkillSearchPaths();
  for (const [name, value] of Object.entries(validated)) {
    const m = await materializeInput(name, value, matCtx, { skillSearchPaths });
    materialized[name] = m;
    events.emit({ type: "input.materialized", runId, name, kind: value.kind, at: Date.now() });
  }

  const ctxOptions: import("../core/types.js").RunOptions = {
    logDir: args.options?.logDir ?? store.logsDir,
    skillSearchPaths,
  };
  if (args.options?.defaultSandbox !== undefined) ctxOptions.defaultSandbox = args.options.defaultSandbox;
  if (args.options?.sandboxes !== undefined) ctxOptions.sandboxes = args.options.sandboxes;
  if (args.options?.profiles !== undefined) ctxOptions.profiles = args.options.profiles;
  if (args.options?.defaultProfile !== undefined) ctxOptions.defaultProfile = args.options.defaultProfile;
  if (args.options?.tools !== undefined) ctxOptions.tools = args.options.tools;
  if (args.options?.defaultTools !== undefined) ctxOptions.defaultTools = args.options.defaultTools;
  if (args.options?.cwd !== undefined) ctxOptions.cwd = args.options.cwd;
  if (args.options?.signal !== undefined) ctxOptions.signal = args.options.signal;

  const ctx = createRunContext({
    runId,
    runDir: store.runDir,
    inputs: validated,
    materialized,
    options: ctxOptions,
    events,
  });

  events.emit({ type: "run.started", runId, workflow: args.workflow.config.name, at: startedAt });

  const summary: RunSummary = {
    runId,
    workflow: args.workflow.config.name,
    status: "succeeded",
    startedAt,
    endedAt: 0,
    stepResults: ctx.stepResults,
    runDir: store.runDir,
  };

  try {
    const execOpts: ExecutorOptions = {};
    if (args.options?.runner) execOpts.runner = args.options.runner;
    await executePattern(args.workflow.config.graph, ctx, execOpts);
  } catch (err) {
    summary.status = "failed";
    summary.error = { message: (err as Error).message, stack: (err as Error).stack };
  }
  summary.endedAt = Date.now();

  await writeFile(
    join(store.runDir, "summary.json"),
    JSON.stringify(summary, null, 2),
    "utf8",
  );

  events.emit({
    type: "run.completed",
    runId,
    at: summary.endedAt,
    status: summary.status,
  });

  return summary;
};
