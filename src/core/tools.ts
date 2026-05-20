import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { HookCommand, McpServerConfig, StepHooks, ToolBundle } from "./types.js";

export interface MaterializedToolBundle {
  env: Record<string, string>;
  copyToWorktree: string[];
  hooks: StepHooks;
  mcpServers: Record<string, McpServerConfig>;
  mcpFilePath?: string;
}

export class ToolResolutionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ToolResolutionError";
  }
}

const mergeHookList = (
  a: HookCommand[] | undefined,
  b: HookCommand[] | undefined,
): HookCommand[] | undefined => {
  if (!a && !b) return undefined;
  return [...(a ?? []), ...(b ?? [])];
};

const mergeHooks = (a: StepHooks, b: StepHooks): StepHooks => {
  const result: StepHooks = {};
  const hostOnWt = mergeHookList(a.host?.onWorktreeReady, b.host?.onWorktreeReady);
  const hostOnSb = mergeHookList(a.host?.onSandboxReady, b.host?.onSandboxReady);
  const sbOnSb = mergeHookList(a.sandbox?.onSandboxReady, b.sandbox?.onSandboxReady);
  if (hostOnWt || hostOnSb) {
    result.host = {};
    if (hostOnWt) result.host.onWorktreeReady = hostOnWt;
    if (hostOnSb) result.host.onSandboxReady = hostOnSb;
  }
  if (sbOnSb) {
    result.sandbox = { onSandboxReady: sbOnSb };
  }
  return result;
};

export const materializeToolBundles = async (
  bundleNames: string[],
  bundles: Record<string, ToolBundle> | undefined,
  ctx: { runDir: string; stepName: string },
): Promise<MaterializedToolBundle> => {
  const merged: MaterializedToolBundle = {
    env: {},
    copyToWorktree: [],
    hooks: {},
    mcpServers: {},
  };

  if (bundleNames.length === 0) return merged;

  for (const name of bundleNames) {
    const bundle = bundles?.[name];
    if (!bundle) {
      throw new ToolResolutionError(
        `tool bundle "${name}" not found in registry (known: ${Object.keys(bundles ?? {}).join(", ") || "(none)"})`,
      );
    }
    Object.assign(merged.env, bundle.env ?? {});
    if (bundle.copyToWorktree) {
      merged.copyToWorktree.push(...bundle.copyToWorktree);
    }
    if (bundle.hooks) {
      merged.hooks = mergeHooks(merged.hooks, bundle.hooks);
    }
    if (bundle.mcpServers) {
      for (const [serverName, server] of Object.entries(bundle.mcpServers)) {
        merged.mcpServers[serverName] = server;
      }
    }
  }

  if (Object.keys(merged.mcpServers).length > 0) {
    const toolsDir = join(ctx.runDir, "tools");
    await mkdir(toolsDir, { recursive: true });
    const mcpPath = join(toolsDir, `${ctx.stepName}.mcp.json`);
    const mcpDoc = { mcpServers: merged.mcpServers };
    await writeFile(mcpPath, JSON.stringify(mcpDoc, null, 2), "utf8");
    merged.mcpFilePath = mcpPath;

    const hostHooks = merged.hooks.host ?? {};
    const onWorktreeReady = hostHooks.onWorktreeReady ?? [];
    onWorktreeReady.push({
      command: `cp ${quotePath(mcpPath)} .mcp.json`,
    });
    merged.hooks = {
      ...merged.hooks,
      host: { ...hostHooks, onWorktreeReady },
    };
  }

  return merged;
};

const quotePath = (path: string): string => {
  if (/^[A-Za-z0-9._/\-]+$/.test(path)) return path;
  return `'${path.replace(/'/g, "'\\''")}'`;
};

export const defineTools = <R extends Record<string, ToolBundle>>(tools: R): R => tools;

export const defineToolBundle = <B extends ToolBundle>(bundle: B): B => bundle;
