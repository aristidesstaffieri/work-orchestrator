import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type { SecretValue } from "./kinds.js";

const execFileP = promisify(execFile);

export interface SecretResolution {
  envVar: string;
  value: string;
}

export class SecretResolutionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SecretResolutionError";
  }
}

export const resolveSecret = async (s: SecretValue): Promise<SecretResolution> => {
  const source = s.source ?? "env";
  let value: string | undefined;
  if (source === "env") {
    const key = s.ref ?? s.envVar;
    value = process.env[key];
    if (!value) {
      throw new SecretResolutionError(
        `secret ${s.envVar}: env var ${key} is not set`,
      );
    }
  } else if (source === "1password") {
    if (!s.ref) throw new SecretResolutionError(`secret ${s.envVar}: 1password source requires ref (op:// URI)`);
    try {
      const { stdout } = await execFileP("op", ["read", s.ref]);
      value = stdout.trim();
    } catch (err) {
      throw new SecretResolutionError(
        `secret ${s.envVar}: failed to read from 1password (${s.ref}): ${(err as Error).message}`,
      );
    }
  } else if (source === "keychain") {
    if (!s.ref) throw new SecretResolutionError(`secret ${s.envVar}: keychain source requires ref ("service:account")`);
    const [service, account] = s.ref.split(":");
    if (!service || !account) {
      throw new SecretResolutionError(`secret ${s.envVar}: keychain ref must be "service:account"`);
    }
    try {
      const { stdout } = await execFileP("security", [
        "find-generic-password",
        "-s",
        service,
        "-a",
        account,
        "-w",
      ]);
      value = stdout.trim();
    } catch (err) {
      throw new SecretResolutionError(
        `secret ${s.envVar}: failed to read from keychain (${s.ref}): ${(err as Error).message}`,
      );
    }
  } else {
    throw new SecretResolutionError(`secret ${s.envVar}: unknown source ${source}`);
  }

  if (!value) {
    throw new SecretResolutionError(`secret ${s.envVar}: resolved value is empty`);
  }
  return { envVar: s.envVar, value };
};

export class Redactor {
  private secrets: Set<string> = new Set();

  add(value: string): void {
    if (value && value.length >= 4) this.secrets.add(value);
  }

  scrub(text: string): string {
    let out = text;
    for (const s of this.secrets) {
      if (!s) continue;
      out = out.split(s).join("[REDACTED]");
    }
    return out;
  }

  has(value: string): boolean {
    return this.secrets.has(value);
  }

  size(): number {
    return this.secrets.size;
  }
}
