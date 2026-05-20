import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  defineWorkflow,
  parallel,
  parallelMap,
  run,
  sequence,
  step,
  input,
} from "../src/index.js";
import type { SandcastleRunner } from "../src/adapters/sandcastle.js";

const buildMockRunner = (
  outputs: Record<string, unknown>,
  events: string[] = [],
): SandcastleRunner => ({
  async run(options) {
    const prompt = (options.prompt ?? options.promptFile ?? "").toString();
    events.push(prompt.slice(0, 80));
    // Figure out which step we're executing by inspecting promptArgs / vars
    // Tests pass a step-name marker via promptArgs in their prompts.
    let key = "";
    for (const candidate of Object.keys(outputs)) {
      if (prompt.includes(`__step:${candidate}__`)) {
        key = candidate;
        break;
      }
    }
    return {
      stdout: "ok",
      iterations: [{ sessionId: "s1" }],
      commits: [],
      branch: "main",
      output: outputs[key],
    };
  },
});

describe("sequence", () => {
  it("executes children in order, passing outputs forward", async () => {
    const order: string[] = [];
    const runner: SandcastleRunner = {
      async run(options) {
        const p = (options.prompt ?? "").toString();
        order.push(p);
        const first = p.startsWith("STEP_A");
        return {
          stdout: "ok",
          iterations: [],
          commits: [],
          branch: "main",
          output: first ? { val: 1 } : { val: 2 },
        };
      },
    };
    const wf = defineWorkflow({
      name: "test-seq",
      inputs: {},
      graph: sequence([
        step("a", {
          agent: "x",
          prompt: "STEP_A do thing",
          maxIterations: 1,
          output: z.object({ val: z.number() }),
        }),
        step("b", {
          agent: "x",
          prompt: "STEP_B do thing",
          inputs: ["a.val"],
          maxIterations: 1,
          output: z.object({ val: z.number() }),
        }),
      ]),
    });
    const summary = await run({ workflow: wf, inputs: {}, options: { runner } });
    expect(summary.status).toBe("succeeded");
    expect(order[0]?.startsWith("STEP_A")).toBe(true);
    expect(order[1]?.startsWith("STEP_B")).toBe(true);
    expect(summary.stepResults.a?.output).toEqual({ val: 1 });
    expect(summary.stepResults.b?.output).toEqual({ val: 2 });
    // step b's prompt should contain the rendered prior output of step a
    expect(order[1]).toContain("Prior outputs");
    expect(order[1]).toContain("a.val");
  });
});

describe("parallel", () => {
  it("executes children concurrently and records all results", async () => {
    const concurrent: number[] = [];
    let inFlight = 0;
    let peak = 0;
    const runner: SandcastleRunner = {
      async run(options) {
        inFlight++;
        peak = Math.max(peak, inFlight);
        await new Promise((r) => setTimeout(r, 5));
        inFlight--;
        concurrent.push(peak);
        return {
          stdout: (options.prompt ?? "").toString(),
          iterations: [],
          commits: [],
          branch: "main",
        };
      },
    };
    const wf = defineWorkflow({
      name: "par",
      inputs: {},
      graph: parallel([
        step("p1", { agent: "x", prompt: "p1", maxIterations: 1 }),
        step("p2", { agent: "x", prompt: "p2", maxIterations: 1 }),
        step("p3", { agent: "x", prompt: "p3", maxIterations: 1 }),
      ]),
    });
    const summary = await run({ workflow: wf, inputs: {}, options: { runner } });
    expect(summary.status).toBe("succeeded");
    expect(peak).toBeGreaterThanOrEqual(2);
    expect(Object.keys(summary.stepResults).sort()).toEqual(["p1", "p2", "p3"]);
  });
});

describe("parallelMap", () => {
  it("fans out over source array and supports glob lookup downstream", async () => {
    const runner: SandcastleRunner = {
      async run(options) {
        const p = (options.prompt ?? "").toString();
        if (p.startsWith("ROLE_SYNTHESIZE")) {
          return {
            stdout: p,
            iterations: [],
            commits: [],
            branch: "main",
            output: { collected: p },
          };
        }
        if (p.startsWith("ROLE_TRIAGE")) {
          return {
            stdout: "ok",
            iterations: [],
            commits: [],
            branch: "main",
            output: { suspects: ["mod-a", "mod-b", "mod-c"] },
          };
        }
        if (p.startsWith("ROLE_INVESTIGATE")) {
          const match = p.match(/suspect=([a-z-]+)/);
          return {
            stdout: "ok",
            iterations: [],
            commits: [],
            branch: "main",
            output: { findings: `looked at ${match?.[1] ?? "?"}`, confidence: 0.5 },
          };
        }
        return { stdout: p, iterations: [], commits: [], branch: "main" };
      },
    };

    const wf = defineWorkflow({
      name: "pm",
      inputs: {},
      graph: sequence([
        step("triage", {
          agent: "x",
          prompt: "ROLE_TRIAGE",
          maxIterations: 1,
          output: z.object({ suspects: z.array(z.string()) }),
        }),
        parallelMap("investigate", "triage.suspects", (suspect, idx) =>
          step(`investigate-${idx}`, {
            agent: "x",
            prompt: "ROLE_INVESTIGATE suspect={{suspect}}",
            vars: { suspect: String(suspect) },
            maxIterations: 1,
            output: z.object({ findings: z.string(), confidence: z.number() }),
          }),
        ),
        step("synthesize", {
          agent: "x",
          prompt: "ROLE_SYNTHESIZE synthesize the findings",
          inputs: ["investigate.*.findings"],
          maxIterations: 1,
        }),
      ]),
    });
    const summary = await run({ workflow: wf, inputs: {}, options: { runner } });
    expect(summary.status).toBe("succeeded");
    const names = Object.keys(summary.stepResults).sort();
    expect(names).toEqual(["investigate-0", "investigate-1", "investigate-2", "synthesize", "triage"]);
    // synthesize received the glob-collected findings via its prompt
    const syn = summary.stepResults.synthesize!;
    expect((syn.output as { collected: string }).collected).toContain("looked at mod-a");
    expect((syn.output as { collected: string }).collected).toContain("looked at mod-b");
    expect((syn.output as { collected: string }).collected).toContain("looked at mod-c");
  });
});

describe("input materialization end-to-end", () => {
  it("wires repo + objective + secret into the sandcastle call", async () => {
    process.env.E2E_TEST_TOKEN = "tkn-12345";
    try {
      const seen: Array<{
        prompt?: string;
        env?: Record<string, string>;
        copyIn?: Array<{ hostPath: string; sandboxPath: string }>;
        mounts?: Array<{ hostPath: string; sandboxPath: string }>;
      }> = [];
      const runner: SandcastleRunner = {
        async run(options) {
          seen.push({
            prompt: typeof options.prompt === "string" ? options.prompt : undefined,
            env: options.env,
            copyIn: options.copyIn,
            mounts: options.mounts,
          });
          return {
            stdout: "ok",
            iterations: [],
            commits: [],
            branch: "main",
          };
        },
      };
      const wf = defineWorkflow({
        name: "e2e",
        inputs: {
          repo: input.repo(),
          objective: input.objective(),
          creds: input.secret({ envVar: "GITHUB_TOKEN" }),
        },
        graph: step("do", {
          agent: "x",
          uses: ["repo", "objective", "creds"],
          prompt: "Run the agent",
          maxIterations: 1,
        }),
      });
      const summary = await run({
        workflow: wf,
        inputs: {
          repo: "/tmp/repo",
          objective: { description: "Fix the bug", successCriteria: ["pass tests"] },
          creds: "E2E_TEST_TOKEN",
        },
        options: { runner },
      });
      expect(summary.status).toBe("succeeded");
      expect(seen[0]!.env?.GITHUB_TOKEN).toBe("tkn-12345");
      expect(seen[0]!.prompt).toContain("## Objective");
      expect(seen[0]!.prompt).toContain("Fix the bug");
      expect(seen[0]!.prompt).toContain("Run the agent");
    } finally {
      delete process.env.E2E_TEST_TOKEN;
    }
  });
});
