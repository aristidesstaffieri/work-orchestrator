import type { AgentProfile, HarnessName, SandboxFactory } from "./types.js";

export type HarnessFactory = (model: string, opts?: Record<string, unknown>) => unknown;

export interface HarnessRegistry {
  "claude-code"?: HarnessFactory;
  codex?: HarnessFactory;
  opencode?: HarnessFactory;
  pi?: HarnessFactory;
}

let cachedHarnesses: HarnessRegistry | null = null;
let overrideHarnesses: HarnessRegistry | null = null;

export const setHarnessRegistry = (registry: HarnessRegistry | null): void => {
  overrideHarnesses = registry;
  cachedHarnesses = null;
};

export const loadHarnessRegistry = async (): Promise<HarnessRegistry> => {
  if (overrideHarnesses) return overrideHarnesses;
  if (cachedHarnesses) return cachedHarnesses;
  const mod = (await import("@ai-hero/sandcastle")) as {
    claudeCode?: HarnessFactory;
    codex?: HarnessFactory;
    opencode?: HarnessFactory;
    pi?: HarnessFactory;
  };
  cachedHarnesses = {};
  if (mod.claudeCode) cachedHarnesses["claude-code"] = mod.claudeCode;
  if (mod.codex) cachedHarnesses.codex = mod.codex;
  if (mod.opencode) cachedHarnesses.opencode = mod.opencode;
  if (mod.pi) cachedHarnesses.pi = mod.pi;
  return cachedHarnesses;
};

export class ProfileResolutionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ProfileResolutionError";
  }
}

export const resolveAgentProfile = async (profile: AgentProfile): Promise<unknown> => {
  const registry = await loadHarnessRegistry();
  const factory = registry[profile.harness];
  if (!factory) {
    throw new ProfileResolutionError(
      `harness "${profile.harness}" not available — known: ${Object.keys(registry).join(", ") || "(none)"}`,
    );
  }
  const opts: Record<string, unknown> = {};
  if (profile.effort !== undefined) opts.effort = profile.effort;
  if (profile.captureSessions !== undefined) opts.captureSessions = profile.captureSessions;
  if (profile.env !== undefined) opts.env = profile.env;
  return factory(profile.model, opts);
};

export const resolveSandbox = (
  declared: string | SandboxFactory | undefined,
  sandboxes: Record<string, SandboxFactory> | undefined,
  fallback: string | SandboxFactory | undefined,
): SandboxFactory | undefined => {
  const pickByName = (name: string): SandboxFactory => {
    const sb = sandboxes?.[name];
    if (sb === undefined) {
      throw new ProfileResolutionError(
        `sandbox "${name}" not found in registry (known: ${Object.keys(sandboxes ?? {}).join(", ") || "(none)"})`,
      );
    }
    return sb;
  };

  if (declared !== undefined) {
    if (typeof declared === "string") return pickByName(declared);
    return declared;
  }
  if (fallback !== undefined) {
    if (typeof fallback === "string") return pickByName(fallback);
    return fallback;
  }
  return undefined;
};

export const resolveStepAgent = async (
  stepConfig: { role?: string; agent?: unknown },
  profiles: Record<string, AgentProfile> | undefined,
  defaultProfile: string | undefined,
): Promise<unknown> => {
  if (stepConfig.agent !== undefined) {
    return stepConfig.agent;
  }
  const profileKey = stepConfig.role ?? defaultProfile;
  if (!profileKey) {
    throw new ProfileResolutionError(
      `step requires either "agent" or "role" (or run with options.defaultProfile)`,
    );
  }
  const profile = profiles?.[profileKey];
  if (!profile) {
    throw new ProfileResolutionError(
      `profile "${profileKey}" not found in registry (known: ${Object.keys(profiles ?? {}).join(", ") || "(none)"})`,
    );
  }
  return resolveAgentProfile(profile);
};

export const defineProfile = <P extends AgentProfile>(profile: P): P => profile;

export const defineProfiles = <R extends Record<string, AgentProfile>>(profiles: R): R => profiles;

export const harnesses = {
  claudeCode: "claude-code",
  codex: "codex",
  opencode: "opencode",
  pi: "pi",
} as const satisfies Record<string, HarnessName>;
