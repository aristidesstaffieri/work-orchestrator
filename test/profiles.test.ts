import { afterEach, describe, expect, it } from "vitest";
import {
  ProfileResolutionError,
  resolveAgentProfile,
  resolveSandbox,
  resolveStepAgent,
  setHarnessRegistry,
} from "../src/core/profiles.js";
import type { AgentProfile } from "../src/core/types.js";

const stubHarnessRegistry = () => {
  const calls: Array<{ harness: string; model: string; opts?: unknown }> = [];
  setHarnessRegistry({
    "claude-code": (model, opts) => {
      calls.push({ harness: "claude-code", model, opts });
      return { __agent: "claude-code", model, opts };
    },
    codex: (model, opts) => {
      calls.push({ harness: "codex", model, opts });
      return { __agent: "codex", model, opts };
    },
  });
  return calls;
};

afterEach(() => setHarnessRegistry(null));

describe("resolveAgentProfile", () => {
  it("invokes the registered harness factory with model + opts", async () => {
    const calls = stubHarnessRegistry();
    const profile: AgentProfile = {
      harness: "claude-code",
      model: "claude-opus-4-7",
      effort: "high",
    };
    const agent = await resolveAgentProfile(profile);
    expect((agent as { model: string }).model).toBe("claude-opus-4-7");
    expect(calls).toHaveLength(1);
    expect(calls[0]!.opts).toEqual({ effort: "high" });
  });

  it("merges env into opts", async () => {
    stubHarnessRegistry();
    const profile: AgentProfile = {
      harness: "codex",
      model: "gpt-5.4",
      env: { OPENAI_API_KEY: "sk-test" },
    };
    const agent = (await resolveAgentProfile(profile)) as { opts: { env: Record<string, string> } };
    expect(agent.opts.env).toEqual({ OPENAI_API_KEY: "sk-test" });
  });

  it("rejects unknown harness", async () => {
    setHarnessRegistry({});
    await expect(
      resolveAgentProfile({ harness: "claude-code", model: "x" }),
    ).rejects.toBeInstanceOf(ProfileResolutionError);
  });
});

describe("resolveSandbox", () => {
  it("returns declared factory when non-string", () => {
    const sb = { __sb: 1 };
    const res = resolveSandbox(sb, {}, undefined);
    expect(res).toBe(sb);
  });

  it("looks up declared name in registry", () => {
    const sb = { __sb: "vercel" };
    const res = resolveSandbox("vercel", { vercel: sb }, undefined);
    expect(res).toBe(sb);
  });

  it("falls back to default when nothing declared", () => {
    const sb = { __sb: "default" };
    const res = resolveSandbox(undefined, undefined, sb);
    expect(res).toBe(sb);
  });

  it("falls back to default name via registry", () => {
    const sb = { __sb: "default" };
    const res = resolveSandbox(undefined, { docker: sb }, "docker");
    expect(res).toBe(sb);
  });

  it("returns undefined when nothing set", () => {
    expect(resolveSandbox(undefined, undefined, undefined)).toBeUndefined();
  });

  it("throws when string name missing from registry", () => {
    expect(() => resolveSandbox("missing", { other: {} }, undefined)).toThrow(
      ProfileResolutionError,
    );
  });
});

describe("resolveStepAgent", () => {
  it("prefers direct agent over role", async () => {
    stubHarnessRegistry();
    const direct = { __agent: "direct" };
    const res = await resolveStepAgent({ agent: direct, role: "planner" }, {}, undefined);
    expect(res).toBe(direct);
  });

  it("resolves role via profiles", async () => {
    stubHarnessRegistry();
    const profile: AgentProfile = {
      harness: "claude-code",
      model: "claude-opus-4-7",
    };
    const res = (await resolveStepAgent(
      { role: "planner" },
      { planner: profile },
      undefined,
    )) as { model: string };
    expect(res.model).toBe("claude-opus-4-7");
  });

  it("uses defaultProfile when role missing", async () => {
    stubHarnessRegistry();
    const res = (await resolveStepAgent(
      {},
      { worker: { harness: "codex", model: "gpt-5.4" } },
      "worker",
    )) as { __agent: string };
    expect(res.__agent).toBe("codex");
  });

  it("throws when neither agent, role, nor defaultProfile provided", async () => {
    await expect(resolveStepAgent({}, {}, undefined)).rejects.toBeInstanceOf(
      ProfileResolutionError,
    );
  });

  it("throws when role missing from profiles", async () => {
    await expect(
      resolveStepAgent({ role: "ghost" }, { planner: { harness: "codex", model: "x" } }, undefined),
    ).rejects.toBeInstanceOf(ProfileResolutionError);
  });
});
