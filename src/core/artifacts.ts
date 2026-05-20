import { mkdir, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import type { ArtifactRef, Json, StepResult } from "./types.js";

export interface ArtifactStoreOptions {
  rootDir?: string;
  runId: string;
}

export interface ArtifactStore {
  runDir: string;
  inputsDir: string;
  outputsDir: string;
  logsDir: string;
  ensure(): Promise<void>;
  writeOutputJson(name: string, value: Json): Promise<ArtifactRef>;
  writeOutputFile(name: string, content: string | Buffer): Promise<ArtifactRef>;
}

export const createArtifactStore = (opts: ArtifactStoreOptions): ArtifactStore => {
  const root = opts.rootDir ?? join(homedir(), ".stellar-orchestrator");
  const runDir = join(root, "runs", opts.runId);
  const inputsDir = join(runDir, "inputs");
  const outputsDir = join(runDir, "outputs");
  const logsDir = join(runDir, "logs");

  return {
    runDir,
    inputsDir,
    outputsDir,
    logsDir,
    async ensure() {
      await mkdir(inputsDir, { recursive: true });
      await mkdir(outputsDir, { recursive: true });
      await mkdir(logsDir, { recursive: true });
    },
    async writeOutputJson(name, value) {
      const path = join(outputsDir, `${name}.json`);
      await writeFile(path, JSON.stringify(value, null, 2), "utf8");
      return { kind: "json", name, path, value };
    },
    async writeOutputFile(name, content) {
      const path = join(outputsDir, name);
      await mkdir(join(outputsDir, ...splitDir(name)), { recursive: true });
      await writeFile(path, content);
      return { kind: "file", name, path };
    },
  };
};

const splitDir = (name: string): string[] => {
  const parts = name.split("/");
  parts.pop();
  return parts;
};

const getByPath = (obj: unknown, path: string): unknown => {
  const segments = path.split(".");
  let current: unknown = obj;
  for (const seg of segments) {
    if (current === null || current === undefined) return undefined;
    if (typeof current !== "object") return undefined;
    if (Array.isArray(current)) {
      const idx = Number(seg);
      if (!Number.isInteger(idx)) return undefined;
      current = current[idx];
      continue;
    }
    current = (current as Record<string, unknown>)[seg];
  }
  return current;
};

export const resolveInputPath = (
  stepResults: Record<string, StepResult>,
  path: string,
): unknown => {
  const segments = path.split(".");
  const stepKey = segments.shift();
  if (!stepKey) return undefined;

  if (segments[0] === "*") {
    const tail = segments.slice(1).join(".");
    const collected: unknown[] = [];
    for (const [name, result] of Object.entries(stepResults)) {
      if (!name.startsWith(`${stepKey}-`) && name !== stepKey) continue;
      if (!result.output) continue;
      collected.push(tail ? getByPath(result.output, tail) : result.output);
    }
    return collected.filter((v) => v !== undefined);
  }

  const result = stepResults[stepKey];
  if (!result) return undefined;
  if (segments.length === 0) return result.output;
  if (!result.output) return undefined;
  return getByPath(result.output, segments.join("."));
};
