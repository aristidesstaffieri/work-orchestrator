import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { findSkill, listSkills } from "../../src/core/skills/registry.js";

let workflowLocal: string;
let userGlobal: string;

beforeEach(async () => {
  workflowLocal = await mkdtemp(join(tmpdir(), "skills-local-"));
  userGlobal = await mkdtemp(join(tmpdir(), "skills-global-"));

  // Both registries have a "shared" skill (same name) — workflow-local should win
  await mkdir(join(workflowLocal, "shared"), { recursive: true });
  await writeFile(
    join(workflowLocal, "shared", "SKILL.md"),
    "---\nname: shared\ndescription: local-version\n---",
    "utf8",
  );

  await mkdir(join(userGlobal, "shared"), { recursive: true });
  await writeFile(
    join(userGlobal, "shared", "SKILL.md"),
    "---\nname: shared\ndescription: global-version\n---",
    "utf8",
  );

  // Only-global skill
  await mkdir(join(userGlobal, "only-global"), { recursive: true });
  await writeFile(
    join(userGlobal, "only-global", "skill.json"),
    JSON.stringify({ name: "only-global", description: "Global only" }),
    "utf8",
  );

  // Skill named differently from its dir (manifest-truthful)
  await mkdir(join(workflowLocal, "different-dir"), { recursive: true });
  await writeFile(
    join(workflowLocal, "different-dir", "SKILL.md"),
    "---\nname: real-name\n---",
    "utf8",
  );
});

describe("findSkill", () => {
  it("prefers workflow-local over user-global", async () => {
    const found = await findSkill("shared", [workflowLocal, userGlobal]);
    expect(found?.manifest.description).toBe("local-version");
  });

  it("falls back to user-global when local missing", async () => {
    const found = await findSkill("only-global", [workflowLocal, userGlobal]);
    expect(found?.manifest.name).toBe("only-global");
  });

  it("returns null for missing skill", async () => {
    const found = await findSkill("does-not-exist", [workflowLocal, userGlobal]);
    expect(found).toBeNull();
  });

  it("locates skill whose dir name differs from manifest name", async () => {
    const found = await findSkill("real-name", [workflowLocal]);
    expect(found?.manifest.name).toBe("real-name");
    expect(found?.path.endsWith("different-dir")).toBe(true);
  });
});

describe("listSkills", () => {
  it("lists all unique skills across paths, local winning on conflict", async () => {
    const all = await listSkills([workflowLocal, userGlobal]);
    const names = all.map((s) => s.manifest.name).sort();
    expect(names).toContain("shared");
    expect(names).toContain("only-global");
    expect(names).toContain("real-name");
    const shared = all.find((s) => s.manifest.name === "shared");
    expect(shared?.manifest.description).toBe("local-version");
  });
});
