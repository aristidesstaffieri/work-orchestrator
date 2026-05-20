import { z } from "zod";

export type InputKind =
  | "repo"
  | "text"
  | "markdown"
  | "link"
  | "links"
  | "file"
  | "files"
  | "dataset"
  | "skill"
  | "skills"
  | "objective"
  | "secret"
  | "reference"
  | "custom";

export interface RepoValue {
  kind: "repo";
  url?: string;
  ref?: string;
  path?: string;
}

export interface TextValue {
  kind: "text";
  value: string;
}

export interface MarkdownValue {
  kind: "markdown";
  value: string;
}

export interface LinkValue {
  kind: "link";
  url: string;
  fetch?: boolean;
}

export interface LinksValue {
  kind: "links";
  items: Array<{ url: string }>;
  fetch?: boolean;
  max?: number;
}

export interface FileValue {
  kind: "file";
  hostPath: string;
  sandboxPath?: string;
  readonly?: boolean;
}

export interface FilesValue {
  kind: "files";
  items: Array<{ hostPath: string; sandboxPath?: string; readonly?: boolean }>;
  mountDir?: string;
}

export interface DatasetValue {
  kind: "dataset";
  hostPath: string;
  format: "csv" | "json" | "parquet" | "jsonl";
  schema?: Record<string, string>;
  sandboxPath?: string;
}

export interface SkillValue {
  kind: "skill";
  name: string;
  version?: string;
}

export interface SkillsValue {
  kind: "skills";
  items: Array<{ name: string; version?: string }>;
}

export interface ObjectiveValue {
  kind: "objective";
  description: string;
  successCriteria?: string[];
  acceptanceTests?: string[];
}

export interface SecretValue {
  kind: "secret";
  envVar: string;
  source?: "env" | "keychain" | "1password";
  ref?: string;
}

export interface ReferenceValue {
  kind: "reference";
  runId: string;
  artifactName: string;
}

export interface CustomValue {
  kind: "custom";
  payload: unknown;
  materialize: (ctx: MaterializeContext) => Promise<MaterializedInput>;
}

export type InputValue =
  | RepoValue
  | TextValue
  | MarkdownValue
  | LinkValue
  | LinksValue
  | FileValue
  | FilesValue
  | DatasetValue
  | SkillValue
  | SkillsValue
  | ObjectiveValue
  | SecretValue
  | ReferenceValue
  | CustomValue;

export interface InputSpec<V extends InputValue = InputValue> {
  __input: true;
  kind: V["kind"];
  required: boolean;
  defaults?: Partial<V>;
  validate(raw: unknown): V;
  optional(): InputSpec<V>;
}

export interface MaterializeContext {
  runId: string;
  runDir: string;
  redactSecret(value: string): void;
  log(line: string): void;
}

export interface MaterializedInput {
  promptVars: Record<string, string>;
  mounts: Array<{ hostPath: string; sandboxPath: string; readonly?: boolean }>;
  copyIn: Array<{ hostPath: string; sandboxPath: string }>;
  env: Record<string, string>;
  promptPrelude: string;
  artifactPaths: Record<string, string>;
}

export const emptyMaterialized = (): MaterializedInput => ({
  promptVars: {},
  mounts: [],
  copyIn: [],
  env: {},
  promptPrelude: "",
  artifactPaths: {},
});

export const mergeMaterialized = (
  a: MaterializedInput,
  b: MaterializedInput,
): MaterializedInput => ({
  promptVars: { ...a.promptVars, ...b.promptVars },
  mounts: [...a.mounts, ...b.mounts],
  copyIn: [...a.copyIn, ...b.copyIn],
  env: { ...a.env, ...b.env },
  promptPrelude:
    a.promptPrelude && b.promptPrelude
      ? `${a.promptPrelude}\n\n${b.promptPrelude}`
      : a.promptPrelude || b.promptPrelude,
  artifactPaths: { ...a.artifactPaths, ...b.artifactPaths },
});

export const RepoZ = z.object({
  url: z.string().optional(),
  ref: z.string().optional(),
  path: z.string().optional(),
});

export const LinkZ = z.union([
  z.string().url(),
  z.object({ url: z.string().url(), fetch: z.boolean().optional() }),
]);

export const SkillRefZ = z.union([
  z.string(),
  z.object({ name: z.string(), version: z.string().optional() }),
]);

export const ObjectiveZ = z.object({
  description: z.string(),
  successCriteria: z.array(z.string()).optional(),
  acceptanceTests: z.array(z.string()).optional(),
});

export const FileRefZ = z.union([
  z.string(),
  z.object({
    hostPath: z.string(),
    sandboxPath: z.string().optional(),
    readonly: z.boolean().optional(),
  }),
]);
