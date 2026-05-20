import { readFile } from "node:fs/promises";
import { join } from "node:path";

export interface SkillManifest {
  name: string;
  description?: string;
  version?: string;
  entry?: string;
  tags?: string[];
  raw?: string;
}

const parseFrontmatter = (content: string): { fm: Record<string, string>; body: string } => {
  const match = content.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  if (!match) return { fm: {}, body: content };
  const [, head, body] = match;
  const fm: Record<string, string> = {};
  for (const line of (head ?? "").split(/\r?\n/)) {
    const m = line.match(/^([A-Za-z0-9_-]+)\s*:\s*(.*)$/);
    if (m) fm[m[1]!] = (m[2] ?? "").trim();
  }
  return { fm, body: body ?? "" };
};

export const parseSkillManifest = async (
  dirPath: string,
): Promise<SkillManifest | null> => {
  const jsonPath = join(dirPath, "skill.json");
  try {
    const data = await readFile(jsonPath, "utf8");
    const parsed = JSON.parse(data) as Record<string, unknown>;
    if (typeof parsed.name !== "string") return null;
    const manifest: SkillManifest = { name: parsed.name };
    if (typeof parsed.description === "string") manifest.description = parsed.description;
    if (typeof parsed.version === "string") manifest.version = parsed.version;
    if (typeof parsed.entry === "string") manifest.entry = parsed.entry;
    if (Array.isArray(parsed.tags)) {
      manifest.tags = parsed.tags.filter((t): t is string => typeof t === "string");
    }
    return manifest;
  } catch {
    // fall through to SKILL.md
  }

  for (const name of ["SKILL.md", "skill.md"]) {
    const mdPath = join(dirPath, name);
    try {
      const content = await readFile(mdPath, "utf8");
      const { fm, body } = parseFrontmatter(content);
      const skillName = fm.name ?? "";
      if (!skillName) continue;
      const manifest: SkillManifest = { name: skillName };
      if (fm.description) manifest.description = fm.description;
      if (fm.version) manifest.version = fm.version;
      if (fm.entry) manifest.entry = fm.entry;
      manifest.raw = body.trim();
      return manifest;
    } catch {
      continue;
    }
  }
  return null;
};

export const renderSkillPrelude = (
  manifest: SkillManifest,
  mountPath: string,
): string => {
  const lines = [
    `## Skill: ${manifest.name}${manifest.version ? ` @ ${manifest.version}` : ""}`,
  ];
  if (manifest.description) {
    lines.push(``, manifest.description);
  }
  lines.push(``, `Skill files mounted at \`${mountPath}\`. Read \`${mountPath}/${manifest.entry ?? "SKILL.md"}\` for full content.`);
  return lines.join("\n");
};
