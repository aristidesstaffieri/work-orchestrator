import { mkdir, writeFile, copyFile, stat } from "node:fs/promises";
import { dirname, join, basename, isAbsolute, resolve as resolvePath } from "node:path";
import { Buffer } from "node:buffer";
import { findSkill } from "../skills/registry.js";
import { renderSkillPrelude } from "../skills/manifest.js";
import { resolveSecret } from "./secrets.js";
import {
  emptyMaterialized,
  mergeMaterialized,
  type DatasetValue,
  type FileValue,
  type FilesValue,
  type InputValue,
  type LinkValue,
  type LinksValue,
  type MarkdownValue,
  type MaterializeContext,
  type MaterializedInput,
  type ObjectiveValue,
  type ReferenceValue,
  type RepoValue,
  type SecretValue,
  type SkillValue,
  type SkillsValue,
  type TextValue,
  type CustomValue,
} from "./kinds.js";

const ensureDir = async (path: string) => {
  await mkdir(path, { recursive: true });
};

const sandboxInputBase = "/sandcastle/inputs";

const materializeText = async (
  name: string,
  v: TextValue,
  ctx: MaterializeContext,
): Promise<MaterializedInput> => {
  const dir = join(ctx.runDir, "inputs", name);
  await ensureDir(dir);
  const filePath = join(dir, `${name}.txt`);
  await writeFile(filePath, v.value, "utf8");
  const sandboxPath = `${sandboxInputBase}/${name}.txt`;
  return {
    promptVars: { [name]: v.value },
    mounts: [],
    copyIn: [{ hostPath: filePath, sandboxPath }],
    env: {},
    promptPrelude: "",
    artifactPaths: { [name]: filePath },
  };
};

const materializeMarkdown = async (
  name: string,
  v: MarkdownValue,
  ctx: MaterializeContext,
): Promise<MaterializedInput> => {
  const dir = join(ctx.runDir, "inputs", name);
  await ensureDir(dir);
  const filePath = join(dir, `${name}.md`);
  await writeFile(filePath, v.value, "utf8");
  const sandboxPath = `${sandboxInputBase}/${name}.md`;
  return {
    promptVars: { [name]: v.value },
    mounts: [],
    copyIn: [{ hostPath: filePath, sandboxPath }],
    env: {},
    promptPrelude: "",
    artifactPaths: { [name]: filePath },
  };
};

const materializeRepo = async (
  name: string,
  v: RepoValue,
  _ctx: MaterializeContext,
): Promise<MaterializedInput> => {
  if (!v.path && !v.url) {
    throw new Error(`repo input "${name}" requires url or path`);
  }
  const promptVars: Record<string, string> = {};
  if (v.url) promptVars[`${name}.url`] = v.url;
  if (v.ref) promptVars[`${name}.ref`] = v.ref;
  if (v.path) promptVars[`${name}.path`] = v.path;
  return {
    promptVars,
    mounts: [],
    copyIn: [],
    env: {},
    promptPrelude: "",
    artifactPaths: v.path ? { [name]: v.path } : {},
  };
};

const materializeLink = async (
  name: string,
  v: LinkValue,
  ctx: MaterializeContext,
): Promise<MaterializedInput> => {
  if (!v.fetch) {
    return {
      promptVars: { [name]: v.url, [`${name}.url`]: v.url },
      mounts: [],
      copyIn: [],
      env: {},
      promptPrelude: `Reference link: ${v.url}\n`,
      artifactPaths: {},
    };
  }
  const dir = join(ctx.runDir, "inputs", name);
  await ensureDir(dir);
  const filePath = join(dir, `${slugify(v.url)}.html`);
  const sandboxPath = `${sandboxInputBase}/${name}/${basename(filePath)}`;
  const res = await fetch(v.url, { redirect: "follow" });
  if (!res.ok) throw new Error(`link "${name}": fetch ${v.url} -> ${res.status}`);
  const body = await res.text();
  await writeFile(filePath, body, "utf8");
  ctx.log(`fetched ${v.url} -> ${filePath} (${body.length} bytes)`);
  return {
    promptVars: { [name]: v.url, [`${name}.url`]: v.url, [`${name}.path`]: sandboxPath },
    mounts: [],
    copyIn: [{ hostPath: filePath, sandboxPath }],
    env: {},
    promptPrelude: `Reference link: ${v.url} (fetched at ${sandboxPath})\n`,
    artifactPaths: { [name]: filePath },
  };
};

const materializeLinks = async (
  name: string,
  v: LinksValue,
  ctx: MaterializeContext,
): Promise<MaterializedInput> => {
  let merged = emptyMaterialized();
  await Promise.all(
    v.items.map(async (item, idx) => {
      const itemName = `${name}.${idx}`;
      const linkValue: LinkValue = { kind: "link", url: item.url, fetch: v.fetch };
      const m = await materializeLink(itemName, linkValue, ctx);
      merged = mergeMaterialized(merged, m);
    }),
  );
  merged.promptVars[`${name}.count`] = String(v.items.length);
  merged.promptVars[`${name}.urls`] = v.items.map((i) => i.url).join("\n");
  return merged;
};

const materializeFile = async (
  name: string,
  v: FileValue,
  ctx: MaterializeContext,
): Promise<MaterializedInput> => {
  const abs = isAbsolute(v.hostPath) ? v.hostPath : resolvePath(process.cwd(), v.hostPath);
  await stat(abs);
  const dir = join(ctx.runDir, "inputs", name);
  await ensureDir(dir);
  const staged = join(dir, basename(abs));
  await copyFile(abs, staged);
  const sandboxPath = v.sandboxPath ?? `${sandboxInputBase}/${name}/${basename(abs)}`;
  return {
    promptVars: { [name]: sandboxPath, [`${name}.path`]: sandboxPath },
    mounts: [],
    copyIn: [{ hostPath: staged, sandboxPath }],
    env: {},
    promptPrelude: "",
    artifactPaths: { [name]: staged },
  };
};

const materializeFiles = async (
  name: string,
  v: FilesValue,
  ctx: MaterializeContext,
): Promise<MaterializedInput> => {
  let merged = emptyMaterialized();
  for (let i = 0; i < v.items.length; i++) {
    const item = v.items[i]!;
    const itemName = `${name}.${i}`;
    const fileValue: FileValue = {
      kind: "file",
      hostPath: item.hostPath,
    };
    if (item.sandboxPath !== undefined) fileValue.sandboxPath = item.sandboxPath;
    if (item.readonly !== undefined) fileValue.readonly = item.readonly;
    const m = await materializeFile(itemName, fileValue, ctx);
    merged = mergeMaterialized(merged, m);
  }
  merged.promptVars[`${name}.count`] = String(v.items.length);
  return merged;
};

const materializeDataset = async (
  name: string,
  v: DatasetValue,
  ctx: MaterializeContext,
): Promise<MaterializedInput> => {
  const fileValue: FileValue = { kind: "file", hostPath: v.hostPath };
  if (v.sandboxPath !== undefined) fileValue.sandboxPath = v.sandboxPath;
  const m = await materializeFile(name, fileValue, ctx);
  m.promptVars[`${name}.format`] = v.format;
  if (v.schema) {
    m.promptVars[`${name}.schema`] = JSON.stringify(v.schema);
  }
  return m;
};

const materializeSkill = async (
  name: string,
  v: SkillValue,
  _ctx: MaterializeContext,
  searchPaths?: string[],
): Promise<MaterializedInput> => {
  const found = await findSkill(v.name, searchPaths);
  if (!found) {
    throw new Error(`skill "${v.name}" not found (searched: ${(searchPaths ?? []).join(", ")})`);
  }
  const sandboxPath = `/sandcastle/.skills/${v.name}`;
  const prelude = renderSkillPrelude(found.manifest, sandboxPath);
  return {
    promptVars: { [`${name}.path`]: sandboxPath, [`${name}.name`]: v.name },
    mounts: [{ hostPath: found.path, sandboxPath, readonly: true }],
    copyIn: [],
    env: {},
    promptPrelude: prelude,
    artifactPaths: { [name]: found.path },
  };
};

const materializeSkills = async (
  name: string,
  v: SkillsValue,
  ctx: MaterializeContext,
  searchPaths?: string[],
): Promise<MaterializedInput> => {
  let merged = emptyMaterialized();
  for (const item of v.items) {
    const skillValue: SkillValue = { kind: "skill", name: item.name };
    if (item.version !== undefined) skillValue.version = item.version;
    const m = await materializeSkill(`${name}.${item.name}`, skillValue, ctx, searchPaths);
    merged = mergeMaterialized(merged, m);
  }
  return merged;
};

const materializeObjective = async (
  name: string,
  v: ObjectiveValue,
  _ctx: MaterializeContext,
): Promise<MaterializedInput> => {
  const lines = [`## Objective`, ``, v.description];
  if (v.successCriteria?.length) {
    lines.push(``, `### Success criteria`);
    for (const c of v.successCriteria) lines.push(`- ${c}`);
  }
  if (v.acceptanceTests?.length) {
    lines.push(``, `### Acceptance tests`);
    for (const c of v.acceptanceTests) lines.push(`- ${c}`);
  }
  const md = lines.join("\n");
  return {
    promptVars: {
      [name]: v.description,
      [`${name}.description`]: v.description,
      [`${name}.successCriteria`]: (v.successCriteria ?? []).join("\n"),
      [`${name}.acceptanceTests`]: (v.acceptanceTests ?? []).join("\n"),
    },
    mounts: [],
    copyIn: [],
    env: {},
    promptPrelude: md,
    artifactPaths: {},
  };
};

const materializeSecret = async (
  name: string,
  v: SecretValue,
  ctx: MaterializeContext,
): Promise<MaterializedInput> => {
  const resolved = await resolveSecret(v);
  ctx.redactSecret(resolved.value);
  ctx.log(`secret ${name} resolved (env=${resolved.envVar}, source=${v.source ?? "env"})`);
  return {
    promptVars: {},
    mounts: [],
    copyIn: [],
    env: { [resolved.envVar]: resolved.value },
    promptPrelude: "",
    artifactPaths: {},
  };
};

const materializeReference = async (
  name: string,
  v: ReferenceValue,
  ctx: MaterializeContext,
): Promise<MaterializedInput> => {
  const otherRunDir = join(dirname(ctx.runDir), v.runId);
  const candidate = join(otherRunDir, "outputs", v.artifactName);
  const exists = await stat(candidate).then(() => true).catch(() => false);
  if (!exists) {
    throw new Error(
      `reference input "${name}": artifact ${v.artifactName} not found in run ${v.runId} (looked at ${candidate})`,
    );
  }
  const fileValue: FileValue = { kind: "file", hostPath: candidate };
  return materializeFile(name, fileValue, ctx);
};

const materializeCustom = async (
  _name: string,
  v: CustomValue,
  ctx: MaterializeContext,
): Promise<MaterializedInput> => {
  return v.materialize(ctx);
};

export const materializeInput = async (
  name: string,
  value: InputValue,
  ctx: MaterializeContext,
  opts: { skillSearchPaths?: string[] } = {},
): Promise<MaterializedInput> => {
  switch (value.kind) {
    case "text": return materializeText(name, value, ctx);
    case "markdown": return materializeMarkdown(name, value, ctx);
    case "repo": return materializeRepo(name, value, ctx);
    case "link": return materializeLink(name, value, ctx);
    case "links": return materializeLinks(name, value, ctx);
    case "file": return materializeFile(name, value, ctx);
    case "files": return materializeFiles(name, value, ctx);
    case "dataset": return materializeDataset(name, value, ctx);
    case "skill": return materializeSkill(name, value, ctx, opts.skillSearchPaths);
    case "skills": return materializeSkills(name, value, ctx, opts.skillSearchPaths);
    case "objective": return materializeObjective(name, value, ctx);
    case "secret": return materializeSecret(name, value, ctx);
    case "reference": return materializeReference(name, value, ctx);
    case "custom": return materializeCustom(name, value, ctx);
  }
};

const slugify = (s: string): string =>
  Buffer.from(s).toString("base64url").slice(0, 40);
