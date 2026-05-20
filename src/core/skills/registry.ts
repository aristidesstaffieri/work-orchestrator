import { readdir, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { parseSkillManifest, type SkillManifest } from "./manifest.js";

export interface ResolvedSkill {
  path: string;
  manifest: SkillManifest;
}

export const defaultSkillSearchPaths = (): string[] => {
  const cwd = process.cwd();
  const home = homedir();
  return [
    join(cwd, "skills"),
    join(cwd, ".skills"),
    join(home, ".stellar-orchestrator", "skills"),
  ];
};

const isDir = async (path: string): Promise<boolean> => {
  try {
    const s = await stat(path);
    return s.isDirectory();
  } catch {
    return false;
  }
};

const searchSkillInDir = async (
  rootDir: string,
  name: string,
): Promise<ResolvedSkill | null> => {
  const candidates = [join(rootDir, name)];
  let entries: string[] = [];
  try {
    entries = await readdir(rootDir);
  } catch {
    return null;
  }
  for (const entry of entries) {
    if (entry === name) continue;
    candidates.push(join(rootDir, entry));
  }
  for (const candidate of candidates) {
    if (!(await isDir(candidate))) continue;
    const manifest = await parseSkillManifest(candidate);
    if (manifest && manifest.name === name) {
      return { path: candidate, manifest };
    }
  }
  return null;
};

export const findSkill = async (
  name: string,
  searchPaths?: string[],
): Promise<ResolvedSkill | null> => {
  const paths = searchPaths ?? defaultSkillSearchPaths();
  for (const root of paths) {
    if (!(await isDir(root))) continue;
    const found = await searchSkillInDir(root, name);
    if (found) return found;
  }
  return null;
};

export const listSkills = async (searchPaths?: string[]): Promise<ResolvedSkill[]> => {
  const paths = searchPaths ?? defaultSkillSearchPaths();
  const out: ResolvedSkill[] = [];
  const seen = new Set<string>();
  for (const root of paths) {
    if (!(await isDir(root))) continue;
    let entries: string[];
    try {
      entries = await readdir(root);
    } catch {
      continue;
    }
    for (const entry of entries) {
      const candidate = join(root, entry);
      if (!(await isDir(candidate))) continue;
      const manifest = await parseSkillManifest(candidate);
      if (manifest && !seen.has(manifest.name)) {
        seen.add(manifest.name);
        out.push({ path: candidate, manifest });
      }
    }
  }
  return out;
};
