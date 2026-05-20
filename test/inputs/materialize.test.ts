import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { materializeInput } from "../../src/core/inputs/materialize.js";
import type { MaterializeContext } from "../../src/core/inputs/kinds.js";

const makeCtx = (runDir: string): { ctx: MaterializeContext; secrets: string[]; logs: string[] } => {
  const secrets: string[] = [];
  const logs: string[] = [];
  const ctx: MaterializeContext = {
    runId: "run-test",
    runDir,
    redactSecret: (v) => secrets.push(v),
    log: (line) => logs.push(line),
  };
  return { ctx, secrets, logs };
};

let runDir: string;
beforeEach(async () => {
  runDir = await mkdtemp(join(tmpdir(), "orch-test-"));
  await mkdir(join(runDir, "inputs"), { recursive: true });
});

describe("materializeInput", () => {
  it("text writes the value to inputs/", async () => {
    const { ctx } = makeCtx(runDir);
    const m = await materializeInput("brief", { kind: "text", value: "hello" }, ctx);
    expect(m.promptVars.brief).toBe("hello");
    expect(m.copyIn.length).toBe(1);
    const written = await readFile(m.copyIn[0]!.hostPath, "utf8");
    expect(written).toBe("hello");
  });

  it("markdown writes .md and exposes promptVars", async () => {
    const { ctx } = makeCtx(runDir);
    const m = await materializeInput(
      "doc",
      { kind: "markdown", value: "# Hi\n\nWorld" },
      ctx,
    );
    expect(m.copyIn[0]!.sandboxPath.endsWith(".md")).toBe(true);
    expect(m.promptVars.doc).toContain("# Hi");
  });

  it("objective renders a markdown prelude with criteria", async () => {
    const { ctx } = makeCtx(runDir);
    const m = await materializeInput(
      "obj",
      {
        kind: "objective",
        description: "Fix a bug",
        successCriteria: ["tests pass", "no regressions"],
      },
      ctx,
    );
    expect(m.promptPrelude).toContain("## Objective");
    expect(m.promptPrelude).toContain("Fix a bug");
    expect(m.promptPrelude).toContain("tests pass");
    expect(m.promptVars["obj.description"]).toBe("Fix a bug");
  });

  it("secret reaches sandbox env and is reported to redactor", async () => {
    const { ctx, secrets, logs } = makeCtx(runDir);
    process.env.MATERIALIZE_TEST_TOKEN = "super-secret-value-12345";
    try {
      const m = await materializeInput(
        "creds",
        { kind: "secret", envVar: "GITHUB_TOKEN", source: "env", ref: "MATERIALIZE_TEST_TOKEN" },
        ctx,
      );
      expect(m.env.GITHUB_TOKEN).toBe("super-secret-value-12345");
      expect(secrets).toContain("super-secret-value-12345");
      expect(logs.some((l) => l.includes("secret creds resolved"))).toBe(true);
      // Materialized struct itself does not include the secret as a promptVar
      expect(JSON.stringify(m.promptVars)).not.toContain("super-secret-value-12345");
    } finally {
      delete process.env.MATERIALIZE_TEST_TOKEN;
    }
  });

  it("link without fetch passes the URL as a prompt var", async () => {
    const { ctx } = makeCtx(runDir);
    const m = await materializeInput(
      "src",
      { kind: "link", url: "https://example.com", fetch: false },
      ctx,
    );
    expect(m.promptVars.src).toBe("https://example.com");
    expect(m.copyIn).toEqual([]);
  });

  it("link with fetch downloads and copies in", async () => {
    const { ctx } = makeCtx(runDir);
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response("<html>hi</html>", { status: 200, headers: { "content-type": "text/html" } }),
    );
    try {
      const m = await materializeInput(
        "src",
        { kind: "link", url: "https://example.com/page", fetch: true },
        ctx,
      );
      expect(m.copyIn.length).toBe(1);
      const body = await readFile(m.copyIn[0]!.hostPath, "utf8");
      expect(body).toBe("<html>hi</html>");
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it("file copies into the run's inputs dir", async () => {
    const src = join(runDir, "hello.txt");
    await writeFile(src, "world", "utf8");
    const { ctx } = makeCtx(runDir);
    const m = await materializeInput("notes", { kind: "file", hostPath: src }, ctx);
    expect(m.copyIn.length).toBe(1);
    const body = await readFile(m.copyIn[0]!.hostPath, "utf8");
    expect(body).toBe("world");
    expect(m.promptVars["notes.path"]).toContain("/notes/");
  });

  it("links materializes multiple URLs concurrently", async () => {
    const { ctx } = makeCtx(runDir);
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(async () => new Response("body", { status: 200 }));
    try {
      const m = await materializeInput(
        "refs",
        { kind: "links", items: [{ url: "https://a" }, { url: "https://b" }], fetch: true },
        ctx,
      );
      expect(m.copyIn.length).toBe(2);
      expect(m.promptVars["refs.count"]).toBe("2");
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it("skill resolves a local SKILL.md and mounts the directory", async () => {
    const skillRoot = join(runDir, "skills");
    const skillDir = join(skillRoot, "my-skill");
    await mkdir(skillDir, { recursive: true });
    await writeFile(
      join(skillDir, "SKILL.md"),
      "---\nname: my-skill\ndescription: A test skill\n---\nBody",
      "utf8",
    );
    const { ctx } = makeCtx(runDir);
    const m = await materializeInput(
      "skill",
      { kind: "skill", name: "my-skill" },
      ctx,
      { skillSearchPaths: [skillRoot] },
    );
    expect(m.mounts[0]!.hostPath).toBe(skillDir);
    expect(m.mounts[0]!.sandboxPath).toBe("/sandcastle/.skills/my-skill");
    expect(m.promptPrelude).toContain("Skill: my-skill");
  });
});
