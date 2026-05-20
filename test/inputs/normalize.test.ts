import { describe, expect, it } from "vitest";
import { input } from "../../src/core/inputs/index.js";

describe("input helpers — normalization", () => {
  it("repo accepts a URL string", () => {
    const spec = input.repo();
    const v = spec.validate("https://github.com/foo/bar.git");
    expect(v).toEqual({ kind: "repo", url: "https://github.com/foo/bar.git" });
  });

  it("repo accepts a local path string", () => {
    const v = input.repo().validate("/tmp/repo");
    expect(v).toEqual({ kind: "repo", path: "/tmp/repo" });
  });

  it("repo accepts an object", () => {
    const v = input.repo().validate({ url: "https://x/y.git", ref: "main" });
    expect(v).toEqual({ kind: "repo", url: "https://x/y.git", ref: "main" });
  });

  it("link accepts URL string", () => {
    const v = input.link().validate("https://example.com");
    expect(v).toEqual({ kind: "link", url: "https://example.com", fetch: false });
  });

  it("link({fetch:true}) sets fetch by default", () => {
    const v = input.link({ fetch: true }).validate("https://example.com");
    expect(v.fetch).toBe(true);
  });

  it("links accepts an array of strings", () => {
    const v = input.links().validate(["https://a", "https://b"]);
    expect(v.items.map((i) => i.url)).toEqual(["https://a", "https://b"]);
  });

  it("links max enforces upper bound", () => {
    expect(() => input.links({ max: 1 }).validate(["a", "b"])).toThrow(/max/);
  });

  it("objective accepts a string", () => {
    const v = input.objective().validate("Fix the bug");
    expect(v).toEqual({ kind: "objective", description: "Fix the bug" });
  });

  it("objective accepts a structured object", () => {
    const v = input.objective().validate({
      description: "Fix bug",
      successCriteria: ["tests pass"],
    });
    expect(v.successCriteria).toEqual(["tests pass"]);
  });

  it("skill defaults to its preset name", () => {
    const v = input.skill("tdd").validate(undefined);
    expect(v).toEqual({ kind: "skill", name: "tdd" });
  });

  it("skills accepts preset names array", () => {
    const v = input.skills(["a", "b"]).validate(undefined);
    expect(v.items.map((i) => i.name)).toEqual(["a", "b"]);
  });

  it("secret requires envVar", () => {
    const v = input.secret({ envVar: "GH_TOKEN" }).validate("FROM_ENV_KEY");
    expect(v.envVar).toBe("GH_TOKEN");
    expect(v.ref).toBe("FROM_ENV_KEY");
  });

  it("text validates a string", () => {
    expect(input.text().validate("hi")).toEqual({ kind: "text", value: "hi" });
    expect(() => input.text().validate(42 as unknown)).toThrow();
  });

  it("optional() flips required flag", () => {
    expect(input.text().required).toBe(true);
    expect(input.text().optional().required).toBe(false);
  });

  it("file accepts string path", () => {
    const v = input.file().validate("./README.md");
    expect(v).toEqual({ kind: "file", hostPath: "./README.md" });
  });

  it("dataset defaults format from option", () => {
    const v = input.dataset({ format: "json" }).validate("/tmp/data");
    expect(v).toEqual({ kind: "dataset", hostPath: "/tmp/data", format: "json" });
  });

  it("reference requires runId + artifactName", () => {
    expect(() => input.reference().validate({ runId: "x" } as unknown)).toThrow();
    const v = input.reference().validate({ runId: "x", artifactName: "y" });
    expect(v).toEqual({ kind: "reference", runId: "x", artifactName: "y" });
  });
});
