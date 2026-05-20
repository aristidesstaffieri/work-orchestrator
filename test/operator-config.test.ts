import { afterEach, describe, expect, it } from "vitest";
import { readFile } from "node:fs/promises";
import { z } from "zod";
import {
  defineWorkflow,
  step,
  sequence,
  input,
  run,
  setHarnessRegistry,
} from "../src/index.js";
import type { SandcastleRunner, SandcastleRunOptions } from "../src/adapters/sandcastle.js";
import type { AgentProfile, ToolBundle } from "../src/core/types.js";

afterEach(() => setHarnessRegistry(null));

describe("operator config — profiles + tools + sandboxes", () => {
  it("workflow uses symbolic roles; operator picks concrete harness/model at run time", async () => {
    setHarnessRegistry({
      "claude-code": (model, opts) => ({ __agent: "claude-code", model, opts }),
      codex: (model, opts) => ({ __agent: "codex", model, opts }),
    });

    const seen: SandcastleRunOptions[] = [];
    const runner: SandcastleRunner = {
      async run(options) {
        seen.push(options);
        return {
          stdout: "ok",
          iterations: [],
          commits: [],
          branch: "main",
          output: { ok: true },
        };
      },
    };

    const wf = defineWorkflow({
      name: "operator-config",
      inputs: {},
      graph: sequence([
        step("planner", { role: "planner", prompt: "ROLE_PLANNER plan", maxIterations: 1 }),
        step("worker", { role: "worker", prompt: "ROLE_WORKER work", maxIterations: 1 }),
      ]),
    });

    const profiles: Record<string, AgentProfile> = {
      planner: { harness: "claude-code", model: "claude-opus-4-7", effort: "high" },
      worker: { harness: "codex", model: "gpt-5.4", effort: "medium" },
    };
    const sb = { __sandbox: "vercel" };

    const summary = await run({
      workflow: wf,
      inputs: {},
      options: {
        runner,
        profiles,
        sandboxes: { vercel: sb },
        defaultSandbox: "vercel",
      },
    });

    expect(summary.status).toBe("succeeded");
    expect(seen).toHaveLength(2);
    const plannerAgent = seen[0]!.agent as { __agent: string; model: string };
    const workerAgent = seen[1]!.agent as { __agent: string; model: string };
    expect(plannerAgent.__agent).toBe("claude-code");
    expect(plannerAgent.model).toBe("claude-opus-4-7");
    expect(workerAgent.__agent).toBe("codex");
    expect(workerAgent.model).toBe("gpt-5.4");
    expect(seen[0]!.sandbox).toBe(sb);
    expect(seen[1]!.sandbox).toBe(sb);
  });

  it("operator can swap models without touching the workflow file", async () => {
    setHarnessRegistry({
      "claude-code": (model, opts) => ({ __agent: "claude-code", model, opts }),
    });

    const seen: SandcastleRunOptions[] = [];
    const runner: SandcastleRunner = {
      async run(options) {
        seen.push(options);
        return { stdout: "ok", iterations: [], commits: [], branch: "main" };
      },
    };

    const wf = defineWorkflow({
      name: "swap-model",
      inputs: {},
      graph: step("do", { role: "default", prompt: "ROLE_DEFAULT", maxIterations: 1 }),
    });

    // First run: opus
    await run({
      workflow: wf,
      inputs: {},
      options: {
        runner,
        profiles: { default: { harness: "claude-code", model: "claude-opus-4-7" } },
      },
    });
    // Second run: haiku (cheap iteration)
    await run({
      workflow: wf,
      inputs: {},
      options: {
        runner,
        profiles: { default: { harness: "claude-code", model: "claude-haiku-4-5" } },
      },
    });

    expect((seen[0]!.agent as { model: string }).model).toBe("claude-opus-4-7");
    expect((seen[1]!.agent as { model: string }).model).toBe("claude-haiku-4-5");
  });

  it("tool bundles inject env, write .mcp.json, and add a host hook", async () => {
    setHarnessRegistry({
      "claude-code": (model, opts) => ({ __agent: "claude-code", model, opts }),
    });

    let captured: SandcastleRunOptions | null = null;
    const runner: SandcastleRunner = {
      async run(options) {
        captured = options;
        return { stdout: "ok", iterations: [], commits: [], branch: "main" };
      },
    };

    const tools: Record<string, ToolBundle> = {
      web: {
        mcpServers: {
          brave: { command: "npx", args: ["-y", "@modelcontextprotocol/server-brave"], env: { BRAVE_API_KEY: "test-key" } },
        },
        env: { BRAVE_API_KEY: "test-key" },
      },
      github: {
        mcpServers: {
          github: { command: "github-mcp", env: {} },
        },
        env: { GITHUB_TOKEN: "ghp_x" },
      },
    };

    const wf = defineWorkflow({
      name: "with-tools",
      inputs: {},
      graph: step("research", {
        role: "researcher",
        tools: ["web", "github"],
        prompt: "ROLE_RESEARCHER research with tools",
        maxIterations: 1,
      }),
    });

    const summary = await run({
      workflow: wf,
      inputs: {},
      options: {
        runner,
        profiles: { researcher: { harness: "claude-code", model: "claude-opus-4-7" } },
        tools,
      },
    });

    expect(summary.status).toBe("succeeded");
    expect(captured).not.toBeNull();
    expect(captured!.env?.BRAVE_API_KEY).toBe("test-key");
    expect(captured!.env?.GITHUB_TOKEN).toBe("ghp_x");
    const hosts = (captured!.hooks as { host?: { onWorktreeReady?: Array<{ command: string }> } } | undefined)?.host;
    expect(hosts?.onWorktreeReady?.[0]?.command).toContain(".mcp.json");

    // The .mcp.json file written into the run dir should contain both servers
    const cpCommand = hosts!.onWorktreeReady![0]!.command;
    const mcpPath = cpCommand.replace(/^cp\s+/, "").replace(/\s+.mcp\.json$/, "").trim().replace(/'/g, "");
    const doc = JSON.parse(await readFile(mcpPath, "utf8"));
    expect(Object.keys(doc.mcpServers).sort()).toEqual(["brave", "github"]);
  });

  it("defaultProfile applies when step omits role", async () => {
    setHarnessRegistry({
      "claude-code": (model, opts) => ({ __agent: "claude-code", model, opts }),
    });

    const seen: SandcastleRunOptions[] = [];
    const runner: SandcastleRunner = {
      async run(options) {
        seen.push(options);
        return { stdout: "ok", iterations: [], commits: [], branch: "main" };
      },
    };

    const wf = defineWorkflow({
      name: "default-prof",
      inputs: {},
      graph: step("anon", { prompt: "ROLE_ANON", maxIterations: 1 }),
    });

    await run({
      workflow: wf,
      inputs: {},
      options: {
        runner,
        profiles: { fallback: { harness: "claude-code", model: "claude-sonnet-4-6" } },
        defaultProfile: "fallback",
      },
    });

    expect((seen[0]!.agent as { model: string }).model).toBe("claude-sonnet-4-6");
  });
});
