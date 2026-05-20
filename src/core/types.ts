import type { z } from "zod";
import type { InputSpec, InputValue, MaterializedInput } from "./inputs/kinds.js";

export type Json =
  | string
  | number
  | boolean
  | null
  | Json[]
  | { [k: string]: Json };

export type AgentFactory = unknown;
export type SandboxFactory = unknown;

export type HarnessName = "claude-code" | "codex" | "opencode" | "pi";

export interface AgentProfile {
  harness: HarnessName;
  model: string;
  effort?: "low" | "medium" | "high" | "max" | "xhigh";
  captureSessions?: boolean;
  env?: Record<string, string>;
}

export interface McpServerConfig {
  command: string;
  args?: string[];
  env?: Record<string, string>;
  cwd?: string;
}

export interface ToolBundle {
  description?: string;
  mcpServers?: Record<string, McpServerConfig>;
  env?: Record<string, string>;
  copyToWorktree?: string[];
  hooks?: StepHooks;
}

export interface HookCommand {
  command: string;
  timeoutMs?: number;
  sudo?: boolean;
}

export interface StepHooks {
  host?: {
    onWorktreeReady?: HookCommand[];
    onSandboxReady?: HookCommand[];
  };
  sandbox?: {
    onSandboxReady?: HookCommand[];
  };
}

export interface ArtifactRef {
  kind: "file" | "git-branch" | "git-commit" | "json" | "stdout";
  name: string;
  path?: string;
  value?: Json;
  ref?: string;
}

export type ArtifactDecl = string;

export interface StepConfig<TOut = unknown> {
  name: string;
  agent?: AgentFactory;
  role?: string;
  sandbox?: string | SandboxFactory;
  tools?: string[];
  prompt?: string;
  promptFile?: string;
  uses?: string[];
  inputs?: string[];
  vars?: Record<string, string>;
  output?: z.ZodType<TOut>;
  artifacts?: ArtifactDecl[];
  maxIterations?: number;
  idleTimeoutSeconds?: number;
  completionSignal?: string | string[];
  retries?: number;
  hooks?: StepHooks;
}

export interface Step<TOut = unknown> {
  readonly kind: "step";
  readonly config: StepConfig<TOut>;
}

export type Pattern = Step | Sequence | Parallel | ParallelMap | Route | Loop | Supervisor;

export interface Sequence {
  readonly kind: "sequence";
  readonly children: Pattern[];
}

export interface Parallel {
  readonly kind: "parallel";
  readonly children: Pattern[];
  readonly maxConcurrency?: number;
}

export interface ParallelMap {
  readonly kind: "parallelMap";
  readonly name: string;
  readonly sourcePath: string;
  readonly body: (item: unknown, index: number) => Pattern;
  readonly maxConcurrency?: number;
}

export interface Route {
  readonly kind: "route";
  readonly decide: (ctx: RunContext) => Promise<string> | string;
  readonly branches: Record<string, Pattern>;
  readonly fallback?: Pattern;
}

export interface Loop {
  readonly kind: "loop";
  readonly body: Pattern;
  readonly until: (ctx: RunContext, iteration: number) => Promise<boolean> | boolean;
  readonly maxIterations: number;
}

export interface Supervisor {
  readonly kind: "supervisor";
  readonly planner: Step;
  readonly workers: Record<string, Pattern>;
  readonly reducer: Step;
  readonly maxRounds?: number;
}

export interface WorkflowConfig<I extends Record<string, InputSpec> = Record<string, InputSpec>> {
  name: string;
  description?: string;
  inputs: I;
  outputs?: Record<string, InputSpec>;
  graph: Pattern;
}

export interface Workflow<I extends Record<string, InputSpec> = Record<string, InputSpec>> {
  readonly kind: "workflow";
  readonly config: WorkflowConfig<I>;
}

export type WorkflowInputs<W extends Workflow> =
  W extends Workflow<infer I>
    ? { [K in keyof I]: I[K] extends InputSpec<infer V> ? V | InputRawFor<V> : never }
    : never;

export type InputRawFor<V extends InputValue> =
  V extends { kind: "text" } ? string
  : V extends { kind: "markdown" } ? string
  : V extends { kind: "repo" } ? string | { url?: string; ref?: string; path?: string }
  : V extends { kind: "link" } ? string | { url: string; fetch?: boolean }
  : V extends { kind: "links" } ? Array<string | { url: string }> | { items: Array<string | { url: string }>; fetch?: boolean }
  : V extends { kind: "file" } ? string | { hostPath: string; sandboxPath?: string; readonly?: boolean }
  : V extends { kind: "files" } ? Array<string | { hostPath: string }>
  : V extends { kind: "skill" } ? string | { name: string; version?: string }
  : V extends { kind: "skills" } ? Array<string | { name: string; version?: string }>
  : V extends { kind: "objective" } ? string | { description: string; successCriteria?: string[]; acceptanceTests?: string[] }
  : V extends { kind: "secret" } ? string | { envVar: string; ref?: string; source?: "env" | "keychain" | "1password" }
  : V extends { kind: "reference" } ? { runId: string; artifactName: string }
  : V extends { kind: "dataset" } ? string | { hostPath: string; format: "csv" | "json" | "parquet" | "jsonl" }
  : unknown;

export interface StepResult {
  status: "succeeded" | "failed" | "skipped";
  output?: unknown;
  artifacts: Record<string, ArtifactRef>;
  startedAt: number;
  endedAt: number;
  error?: { message: string; stack?: string };
  iterations?: number;
  commits?: Array<{ sha: string }>;
  branch?: string;
  logFilePath?: string;
}

export interface RunContext {
  readonly runId: string;
  readonly runDir: string;
  readonly inputs: Record<string, InputValue>;
  readonly materialized: Record<string, MaterializedInput>;
  readonly stepResults: Record<string, StepResult>;
  readonly events: EventBus;
  readonly options: RunOptions;
  get(path: string): unknown;
  use(name: string): MaterializedInput;
  setStepResult(name: string, result: StepResult): void;
  withVars(vars: Record<string, string>): RunContext;
  readonly vars: Record<string, string>;
}

export interface RunOptions {
  defaultSandbox?: string | SandboxFactory;
  sandboxes?: Record<string, SandboxFactory>;
  profiles?: Record<string, AgentProfile>;
  defaultProfile?: string;
  tools?: Record<string, ToolBundle>;
  defaultTools?: string[];
  cwd?: string;
  logDir?: string;
  signal?: AbortSignal;
  skillSearchPaths?: string[];
}

export type RunEvent =
  | { type: "run.started"; runId: string; workflow: string; at: number }
  | { type: "run.completed"; runId: string; at: number; status: "succeeded" | "failed" }
  | { type: "step.started"; runId: string; step: string; at: number }
  | { type: "step.completed"; runId: string; step: string; status: StepResult["status"]; at: number }
  | { type: "step.log"; runId: string; step: string; line: string; at: number }
  | { type: "input.materialized"; runId: string; name: string; kind: string; at: number };

export interface EventBus {
  emit(event: RunEvent): void;
  on(listener: (event: RunEvent) => void): () => void;
}
