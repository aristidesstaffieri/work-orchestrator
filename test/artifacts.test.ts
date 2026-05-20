import { describe, expect, it } from "vitest";
import { resolveInputPath } from "../src/core/artifacts.js";
import type { StepResult } from "../src/core/types.js";

const result = (output: unknown): StepResult => ({
  status: "succeeded",
  artifacts: {},
  startedAt: 0,
  endedAt: 0,
  output,
});

describe("resolveInputPath", () => {
  it("returns step output for top-level key", () => {
    const v = resolveInputPath({ plan: result({ steps: [1, 2, 3] }) }, "plan");
    expect(v).toEqual({ steps: [1, 2, 3] });
  });

  it("descends nested paths", () => {
    const v = resolveInputPath({ plan: result({ steps: [1, 2, 3] }) }, "plan.steps");
    expect(v).toEqual([1, 2, 3]);
  });

  it("indexes into arrays via numeric segment", () => {
    const v = resolveInputPath({ plan: result({ steps: [1, 2, 3] }) }, "plan.steps.1");
    expect(v).toBe(2);
  });

  it("glob '*' collects across step name prefixes", () => {
    const v = resolveInputPath(
      {
        "investigate-0": result({ findings: "a", confidence: 0.5 }),
        "investigate-1": result({ findings: "b", confidence: 0.7 }),
        synthesize: result({ rootCause: "x" }),
      },
      "investigate.*.findings",
    );
    expect(v).toEqual(["a", "b"]);
  });

  it("glob '*' without tail returns whole outputs", () => {
    const v = resolveInputPath(
      {
        "worker-0": result({ k: 1 }),
        "worker-1": result({ k: 2 }),
      },
      "worker.*",
    );
    expect(v).toEqual([{ k: 1 }, { k: 2 }]);
  });

  it("returns undefined for missing step", () => {
    expect(resolveInputPath({}, "x.y")).toBeUndefined();
  });

  it("returns undefined for missing field", () => {
    expect(resolveInputPath({ a: result({ b: 1 }) }, "a.missing.deeper")).toBeUndefined();
  });
});
