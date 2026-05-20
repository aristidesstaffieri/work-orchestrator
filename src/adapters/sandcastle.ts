import type { Step, StepHooks, StepResult, RunContext } from "../core/types.js";
import { emptyMaterialized, mergeMaterialized, type MaterializedInput } from "../core/inputs/kinds.js";
import { resolveSandbox, resolveStepAgent } from "../core/profiles.js";
import { materializeToolBundles, type MaterializedToolBundle } from "../core/tools.js";

export interface SandcastleRunner {
  run(options: SandcastleRunOptions): Promise<SandcastleRunResult>;
}

export interface SandcastleRunOptions {
  agent: unknown;
  sandbox?: unknown;
  prompt?: string;
  promptFile?: string;
  promptArgs?: Record<string, string>;
  maxIterations?: number;
  idleTimeoutSeconds?: number;
  completionSignal?: string | string[];
  cwd?: string;
  branchStrategy?: { type: "head" | "merge-to-head" | "branch"; branch?: string };
  mounts?: Array<{ hostPath: string; sandboxPath: string; readonly?: boolean }>;
  copyToWorktree?: string[];
  copyIn?: Array<{ hostPath: string; sandboxPath: string }>;
  env?: Record<string, string>;
  hooks?: unknown;
  output?: unknown;
  logging?: unknown;
  signal?: AbortSignal;
}

export interface SandcastleRunResult {
  output?: unknown;
  stdout: string;
  iterations: Array<{ sessionId?: string; sessionFilePath?: string; usage?: unknown }>;
  commits: Array<{ sha: string }>;
  branch?: string;
  completionSignal?: string;
  logFilePath?: string;
}

let cachedRunner: SandcastleRunner | null = null;

export const loadSandcastleRunner = async (): Promise<SandcastleRunner> => {
  if (cachedRunner) return cachedRunner;
  const mod = (await import("@ai-hero/sandcastle")) as {
    run: (options: SandcastleRunOptions) => Promise<SandcastleRunResult>;
  };
  cachedRunner = {
    async run(options) {
      return mod.run(options);
    },
  };
  return cachedRunner;
};

export const setSandcastleRunner = (runner: SandcastleRunner | null): void => {
  cachedRunner = runner;
};

export interface BuildOptionsResult {
  options: SandcastleRunOptions;
  materialized: MaterializedInput;
  tools: MaterializedToolBundle;
}

export const buildSandcastleOptions = async (
  step: Step,
  ctx: RunContext,
): Promise<BuildOptionsResult> => {
  const cfg = step.config;
  const uses = cfg.uses ?? [];
  let materialized = emptyMaterialized();
  for (const name of uses) {
    const m = ctx.use(name);
    materialized = mergeMaterialized(materialized, m);
  }

  const toolNames = cfg.tools ?? ctx.options.defaultTools ?? [];
  const tools = await materializeToolBundles(toolNames, ctx.options.tools, {
    runDir: ctx.runDir,
    stepName: cfg.name,
  });

  const agent = await resolveStepAgent(
    cfg,
    ctx.options.profiles,
    ctx.options.defaultProfile,
  );

  const sandbox = resolveSandbox(
    cfg.sandbox,
    ctx.options.sandboxes,
    ctx.options.defaultSandbox,
  );

  const promptArgs: Record<string, string> = {
    ...materialized.promptVars,
    ...(cfg.vars ?? {}),
    ...ctx.vars,
  };

  const priorOutputs = renderPriorOutputs(cfg.inputs ?? [], ctx);

  const promptPieces: string[] = [];
  if (materialized.promptPrelude) promptPieces.push(materialized.promptPrelude);
  if (cfg.prompt) promptPieces.push(cfg.prompt);
  if (priorOutputs) promptPieces.push(priorOutputs);
  const finalPrompt = promptPieces.join("\n\n").trim();

  const options: SandcastleRunOptions = {
    agent,
  };

  if (sandbox !== undefined) options.sandbox = sandbox;

  if (cfg.promptFile) {
    options.promptFile = cfg.promptFile;
    options.promptArgs = promptArgs;
  } else if (finalPrompt) {
    if (Object.keys(promptArgs).length > 0) {
      options.prompt = applyTemplateVars(finalPrompt, promptArgs);
    } else {
      options.prompt = finalPrompt;
    }
  }

  if (cfg.maxIterations !== undefined) options.maxIterations = cfg.maxIterations;
  if (cfg.idleTimeoutSeconds !== undefined) options.idleTimeoutSeconds = cfg.idleTimeoutSeconds;
  if (cfg.completionSignal !== undefined) options.completionSignal = cfg.completionSignal;
  if (ctx.options.cwd !== undefined) options.cwd = ctx.options.cwd;
  if (ctx.options.signal !== undefined) options.signal = ctx.options.signal;
  if (cfg.output !== undefined) options.output = cfg.output;

  if (materialized.mounts.length > 0) options.mounts = materialized.mounts;
  if (materialized.copyIn.length > 0) options.copyIn = materialized.copyIn;

  const env = { ...materialized.env, ...tools.env };
  if (Object.keys(env).length > 0) options.env = env;

  if (tools.copyToWorktree.length > 0) options.copyToWorktree = [...tools.copyToWorktree];

  const stepHooks: StepHooks = cfg.hooks ?? {};
  const mergedHooks = mergeStepHooks(tools.hooks, stepHooks);
  if (hasAnyHook(mergedHooks)) options.hooks = mergedHooks;

  return { options, materialized, tools };
};

const mergeStepHooks = (a: StepHooks, b: StepHooks): StepHooks => {
  const result: StepHooks = {};
  const hostOnWt = [...(a.host?.onWorktreeReady ?? []), ...(b.host?.onWorktreeReady ?? [])];
  const hostOnSb = [...(a.host?.onSandboxReady ?? []), ...(b.host?.onSandboxReady ?? [])];
  const sbOnSb = [...(a.sandbox?.onSandboxReady ?? []), ...(b.sandbox?.onSandboxReady ?? [])];
  if (hostOnWt.length || hostOnSb.length) {
    result.host = {};
    if (hostOnWt.length) result.host.onWorktreeReady = hostOnWt;
    if (hostOnSb.length) result.host.onSandboxReady = hostOnSb;
  }
  if (sbOnSb.length) result.sandbox = { onSandboxReady: sbOnSb };
  return result;
};

const hasAnyHook = (h: StepHooks): boolean =>
  Boolean(
    h.host?.onWorktreeReady?.length ||
      h.host?.onSandboxReady?.length ||
      h.sandbox?.onSandboxReady?.length,
  );

const applyTemplateVars = (template: string, vars: Record<string, string>): string => {
  return template.replace(/\{\{\s*([A-Za-z0-9_.-]+)\s*\}\}/g, (match, key: string) => {
    const v = vars[key];
    return v === undefined ? match : v;
  });
};

const renderPriorOutputs = (paths: string[], ctx: RunContext): string => {
  if (paths.length === 0) return "";
  const lines: string[] = ["## Prior outputs"];
  for (const path of paths) {
    const value = ctx.get(path);
    if (value === undefined) continue;
    lines.push("", `### ${path}`, "", "```", stringify(value), "```");
  }
  if (lines.length === 1) return "";
  return lines.join("\n");
};

const stringify = (value: unknown): string => {
  if (value === null || value === undefined) return "";
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
};

export const stepResultFromSandcastle = (
  r: SandcastleRunResult,
  startedAt: number,
): StepResult => {
  const result: StepResult = {
    status: "succeeded",
    artifacts: {
      stdout: { kind: "stdout", name: "stdout", value: r.stdout },
    },
    startedAt,
    endedAt: Date.now(),
    iterations: r.iterations.length,
    commits: r.commits,
  };
  if (r.output !== undefined) result.output = r.output;
  if (r.branch !== undefined) {
    result.branch = r.branch;
    result.artifacts["git-branch"] = { kind: "git-branch", name: "git-branch", ref: r.branch };
  }
  if (r.commits.length > 0) {
    result.artifacts.commits = {
      kind: "git-commit",
      name: "commits",
      value: r.commits.map((c) => c.sha),
    };
  }
  if (r.logFilePath !== undefined) result.logFilePath = r.logFilePath;
  return result;
};
