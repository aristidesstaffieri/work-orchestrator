import { readFile } from "node:fs/promises";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { materializeToolBundles, ToolResolutionError } from "../src/core/tools.js";
import type { ToolBundle } from "../src/core/types.js";

let runDir: string;
beforeEach(async () => {
  runDir = await mkdtemp(join(tmpdir(), "tools-test-"));
});

describe("materializeToolBundles", () => {
  it("returns empty merged bundle when no names given", async () => {
    const m = await materializeToolBundles([], {}, { runDir, stepName: "x" });
    expect(m.env).toEqual({});
    expect(m.mcpServers).toEqual({});
    expect(m.mcpFilePath).toBeUndefined();
    expect(m.hooks).toEqual({});
  });

  it("merges env from multiple bundles", async () => {
    const bundles: Record<string, ToolBundle> = {
      a: { env: { A: "1" } },
      b: { env: { B: "2" } },
    };
    const m = await materializeToolBundles(["a", "b"], bundles, { runDir, stepName: "step1" });
    expect(m.env).toEqual({ A: "1", B: "2" });
  });

  it("writes .mcp.json when mcpServers present, adds host hook to copy it", async () => {
    const bundles: Record<string, ToolBundle> = {
      web: {
        mcpServers: {
          brave: { command: "npx", args: ["@brave/mcp"], env: { BRAVE_API_KEY: "x" } },
        },
      },
    };
    const m = await materializeToolBundles(["web"], bundles, { runDir, stepName: "research" });
    expect(m.mcpFilePath).toBeTruthy();
    const doc = JSON.parse(await readFile(m.mcpFilePath!, "utf8"));
    expect(doc.mcpServers.brave.command).toBe("npx");
    expect(m.hooks.host?.onWorktreeReady?.[0]?.command).toContain("cp ");
    expect(m.hooks.host?.onWorktreeReady?.[0]?.command).toContain(".mcp.json");
  });

  it("merges hooks from multiple bundles in order", async () => {
    const bundles: Record<string, ToolBundle> = {
      a: {
        hooks: {
          sandbox: { onSandboxReady: [{ command: "echo a" }] },
        },
      },
      b: {
        hooks: {
          sandbox: { onSandboxReady: [{ command: "echo b" }] },
        },
      },
    };
    const m = await materializeToolBundles(["a", "b"], bundles, { runDir, stepName: "step" });
    expect(m.hooks.sandbox?.onSandboxReady?.map((h) => h.command)).toEqual([
      "echo a",
      "echo b",
    ]);
  });

  it("throws when bundle name unknown", async () => {
    await expect(
      materializeToolBundles(["ghost"], { a: {} }, { runDir, stepName: "s" }),
    ).rejects.toBeInstanceOf(ToolResolutionError);
  });

  it("appends bundle copyToWorktree paths", async () => {
    const bundles: Record<string, ToolBundle> = {
      a: { copyToWorktree: [".env", "secrets.json"] },
    };
    const m = await materializeToolBundles(["a"], bundles, { runDir, stepName: "s" });
    expect(m.copyToWorktree).toEqual([".env", "secrets.json"]);
  });
});
