import { describe, expect, it } from "vitest";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildSandcastleOptions, stepResultFromSandcastle } from "../src/adapters/sandcastle.js";
import { createRunContext } from "../src/core/context.js";
import { step } from "../src/core/step.js";

const minimalCtx = async () => {
  const runDir = await mkdtemp(join(tmpdir(), "adapter-"));
  return createRunContext({
    runDir,
    inputs: {},
    materialized: {
      repo: {
        promptVars: { repo: "/tmp/r" },
        mounts: [{ hostPath: "/tmp/r", sandboxPath: "/sandcastle/repo" }],
        copyIn: [],
        env: {},
        promptPrelude: "",
        artifactPaths: {},
      },
      creds: {
        promptVars: {},
        mounts: [],
        copyIn: [],
        env: { GITHUB_TOKEN: "tkn" },
        promptPrelude: "",
        artifactPaths: {},
      },
    },
    options: {},
  });
};

describe("buildSandcastleOptions", () => {
  it("merges materialized uses into mounts/env and renders {{vars}}", async () => {
    const ctx = await minimalCtx();
    const s = step("do", {
      agent: "agent-x",
      uses: ["repo", "creds"],
      prompt: "Operate on {{repo}}",
      maxIterations: 1,
    });
    const { options } = await buildSandcastleOptions(s, ctx);
    expect(options.agent).toBe("agent-x");
    expect(options.mounts?.[0]!.sandboxPath).toBe("/sandcastle/repo");
    expect(options.env?.GITHUB_TOKEN).toBe("tkn");
    expect(options.prompt).toBe("Operate on /tmp/r");
    expect(options.maxIterations).toBe(1);
  });

  it("preserves promptFile branch and forwards promptArgs", async () => {
    const ctx = await minimalCtx();
    const s = step("do", {
      agent: "agent-x",
      uses: ["repo"],
      promptFile: ".sandcastle/prompt.md",
      vars: { extra: "hello" },
      maxIterations: 1,
    });
    const { options } = await buildSandcastleOptions(s, ctx);
    expect(options.promptFile).toBe(".sandcastle/prompt.md");
    expect(options.promptArgs?.extra).toBe("hello");
    expect(options.promptArgs?.repo).toBe("/tmp/r");
  });

  it("uses defaultSandbox when step doesn't set one", async () => {
    const ctx = await minimalCtx();
    const sandboxSentinel = { __sandbox: "docker-default" };
    const ctxWithSb = createRunContext({
      runDir: ctx.runDir,
      inputs: {},
      materialized: ctx.materialized,
      options: { defaultSandbox: sandboxSentinel },
    });
    const s = step("do", { agent: "a", prompt: "hi", maxIterations: 1 });
    const { options } = await buildSandcastleOptions(s, ctxWithSb);
    expect(options.sandbox).toBe(sandboxSentinel);
  });

  it("resolves a string defaultSandbox via the sandboxes registry", async () => {
    const sb = { __sandbox: "vercel" };
    const ctx = await minimalCtx();
    const ctxWithReg = createRunContext({
      runDir: ctx.runDir,
      inputs: {},
      materialized: ctx.materialized,
      options: {
        defaultSandbox: "vercel",
        sandboxes: { vercel: sb },
      },
    });
    const s = step("do", { agent: "a", prompt: "hi", maxIterations: 1 });
    const { options } = await buildSandcastleOptions(s, ctxWithReg);
    expect(options.sandbox).toBe(sb);
  });
});

describe("stepResultFromSandcastle", () => {
  it("captures branch, commits, iterations, and output", () => {
    const r = stepResultFromSandcastle(
      {
        stdout: "out",
        iterations: [{ sessionId: "s1" }, { sessionId: "s2" }],
        commits: [{ sha: "abc123" }],
        branch: "agent/x",
        output: { ok: true },
        logFilePath: "/tmp/log",
      },
      1000,
    );
    expect(r.status).toBe("succeeded");
    expect(r.iterations).toBe(2);
    expect(r.branch).toBe("agent/x");
    expect(r.commits).toEqual([{ sha: "abc123" }]);
    expect(r.output).toEqual({ ok: true });
    expect(r.logFilePath).toBe("/tmp/log");
    expect(r.artifacts["git-branch"]?.ref).toBe("agent/x");
  });
});
