import type {
  CustomValue,
  DatasetValue,
  FileValue,
  FilesValue,
  InputSpec,
  InputValue,
  LinkValue,
  LinksValue,
  MarkdownValue,
  ObjectiveValue,
  ReferenceValue,
  RepoValue,
  SecretValue,
  SkillValue,
  SkillsValue,
  TextValue,
} from "./kinds.js";

const spec = <V extends InputValue>(
  kind: V["kind"],
  validate: (raw: unknown) => V,
  required = true,
): InputSpec<V> => ({
  __input: true,
  kind,
  required,
  validate,
  optional() {
    return spec(kind, validate, false);
  },
});

const asString = (raw: unknown): string => {
  if (typeof raw !== "string") {
    throw new Error(`expected string, got ${typeof raw}`);
  }
  return raw;
};

const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

const normalizeRepo = (raw: unknown): RepoValue => {
  if (typeof raw === "string") {
    if (raw.startsWith("http") || raw.startsWith("git@")) {
      return { kind: "repo", url: raw };
    }
    return { kind: "repo", path: raw };
  }
  if (isObj(raw)) {
    return {
      kind: "repo",
      url: typeof raw.url === "string" ? raw.url : undefined,
      ref: typeof raw.ref === "string" ? raw.ref : undefined,
      path: typeof raw.path === "string" ? raw.path : undefined,
    };
  }
  throw new Error("repo input requires a string path/URL or { url|path, ref? }");
};

const normalizeLink = (raw: unknown, fetchDefault = false): LinkValue => {
  if (typeof raw === "string") return { kind: "link", url: raw, fetch: fetchDefault };
  if (isObj(raw) && typeof raw.url === "string") {
    return {
      kind: "link",
      url: raw.url,
      fetch: typeof raw.fetch === "boolean" ? raw.fetch : fetchDefault,
    };
  }
  throw new Error("link input requires a URL string or { url, fetch? }");
};

const normalizeFile = (raw: unknown): FileValue => {
  if (typeof raw === "string") return { kind: "file", hostPath: raw };
  if (isObj(raw) && typeof raw.hostPath === "string") {
    return {
      kind: "file",
      hostPath: raw.hostPath,
      sandboxPath: typeof raw.sandboxPath === "string" ? raw.sandboxPath : undefined,
      readonly: typeof raw.readonly === "boolean" ? raw.readonly : undefined,
    };
  }
  throw new Error("file input requires a host path string or { hostPath, sandboxPath?, readonly? }");
};

const normalizeSkillRef = (raw: unknown): { name: string; version?: string } => {
  if (typeof raw === "string") return { name: raw };
  if (isObj(raw) && typeof raw.name === "string") {
    return { name: raw.name, version: typeof raw.version === "string" ? raw.version : undefined };
  }
  throw new Error("skill input requires a name string or { name, version? }");
};

const normalizeObjective = (raw: unknown): ObjectiveValue => {
  if (typeof raw === "string") return { kind: "objective", description: raw };
  if (isObj(raw) && typeof raw.description === "string") {
    return {
      kind: "objective",
      description: raw.description,
      successCriteria: Array.isArray(raw.successCriteria)
        ? raw.successCriteria.filter((s): s is string => typeof s === "string")
        : undefined,
      acceptanceTests: Array.isArray(raw.acceptanceTests)
        ? raw.acceptanceTests.filter((s): s is string => typeof s === "string")
        : undefined,
    };
  }
  throw new Error("objective input requires a string or { description, successCriteria?, acceptanceTests? }");
};

const normalizeSecret = (raw: unknown, defaults: Partial<SecretValue>): SecretValue => {
  const envVar = defaults.envVar;
  if (typeof raw === "string") {
    if (!envVar) throw new Error("secret needs envVar (either in input.secret({envVar}) or via object form)");
    return { kind: "secret", envVar, source: "env", ref: raw };
  }
  if (isObj(raw)) {
    const ev = typeof raw.envVar === "string" ? raw.envVar : envVar;
    if (!ev) throw new Error("secret input requires envVar");
    return {
      kind: "secret",
      envVar: ev,
      source:
        raw.source === "env" || raw.source === "keychain" || raw.source === "1password"
          ? raw.source
          : "env",
      ref: typeof raw.ref === "string" ? raw.ref : undefined,
    };
  }
  throw new Error("secret input requires a ref string or { envVar, source?, ref? }");
};

const normalizeReference = (raw: unknown): ReferenceValue => {
  if (isObj(raw) && typeof raw.runId === "string" && typeof raw.artifactName === "string") {
    return { kind: "reference", runId: raw.runId, artifactName: raw.artifactName };
  }
  throw new Error("reference input requires { runId, artifactName }");
};

const normalizeDataset = (raw: unknown, defaultFormat: DatasetValue["format"] = "csv"): DatasetValue => {
  if (typeof raw === "string") {
    return { kind: "dataset", hostPath: raw, format: defaultFormat };
  }
  if (isObj(raw) && typeof raw.hostPath === "string") {
    const fmt = raw.format;
    return {
      kind: "dataset",
      hostPath: raw.hostPath,
      format:
        fmt === "csv" || fmt === "json" || fmt === "parquet" || fmt === "jsonl"
          ? fmt
          : defaultFormat,
      schema: isObj(raw.schema)
        ? (Object.fromEntries(
            Object.entries(raw.schema).filter(([, v]) => typeof v === "string"),
          ) as Record<string, string>)
        : undefined,
      sandboxPath: typeof raw.sandboxPath === "string" ? raw.sandboxPath : undefined,
    };
  }
  throw new Error("dataset input requires a host path string or { hostPath, format }");
};

export const input = {
  repo(_opts: { required?: boolean } = {}): InputSpec<RepoValue> {
    return spec("repo", normalizeRepo, _opts.required ?? true);
  },
  text(_opts: { required?: boolean } = {}): InputSpec<TextValue> {
    return spec(
      "text",
      (raw) => ({ kind: "text", value: asString(raw) }),
      _opts.required ?? true,
    );
  },
  markdown(_opts: { required?: boolean } = {}): InputSpec<MarkdownValue> {
    return spec(
      "markdown",
      (raw) => ({ kind: "markdown", value: asString(raw) }),
      _opts.required ?? true,
    );
  },
  link(opts: { required?: boolean; fetch?: boolean } = {}): InputSpec<LinkValue> {
    const fetchDefault = opts.fetch ?? false;
    return spec("link", (raw) => normalizeLink(raw, fetchDefault), opts.required ?? true);
  },
  links(
    opts: { required?: boolean; fetch?: boolean; max?: number } = {},
  ): InputSpec<LinksValue> {
    const fetchDefault = opts.fetch ?? false;
    const max = opts.max;
    return spec(
      "links",
      (raw): LinksValue => {
        const arr = Array.isArray(raw) ? raw : isObj(raw) && Array.isArray(raw.items) ? raw.items : null;
        if (!arr) throw new Error("links input requires an array of links or { items: [...] }");
        const items = arr.map((entry) => {
          const link = normalizeLink(entry, fetchDefault);
          return { url: link.url };
        });
        if (max !== undefined && items.length > max) {
          throw new Error(`links input exceeds max (${items.length} > ${max})`);
        }
        return { kind: "links", items, fetch: fetchDefault, max };
      },
      opts.required ?? true,
    );
  },
  file(_opts: { required?: boolean } = {}): InputSpec<FileValue> {
    return spec("file", normalizeFile, _opts.required ?? true);
  },
  files(opts: { required?: boolean; mountDir?: string } = {}): InputSpec<FilesValue> {
    return spec(
      "files",
      (raw): FilesValue => {
        const arr = Array.isArray(raw) ? raw : isObj(raw) && Array.isArray(raw.items) ? raw.items : null;
        if (!arr) throw new Error("files input requires an array");
        return {
          kind: "files",
          items: arr.map((e) => {
            const f = normalizeFile(e);
            const item: FilesValue["items"][number] = { hostPath: f.hostPath };
            if (f.sandboxPath !== undefined) item.sandboxPath = f.sandboxPath;
            if (f.readonly !== undefined) item.readonly = f.readonly;
            return item;
          }),
          mountDir: opts.mountDir,
        };
      },
      opts.required ?? true,
    );
  },
  dataset(
    opts: { required?: boolean; format?: DatasetValue["format"] } = {},
  ): InputSpec<DatasetValue> {
    return spec("dataset", (raw) => normalizeDataset(raw, opts.format), opts.required ?? true);
  },
  skill(
    nameOrOpts?: string | { name?: string; version?: string; required?: boolean },
  ): InputSpec<SkillValue> {
    const defaults: Partial<SkillValue> =
      typeof nameOrOpts === "string"
        ? { name: nameOrOpts }
        : nameOrOpts
          ? { name: nameOrOpts.name, version: nameOrOpts.version }
          : {};
    const required = typeof nameOrOpts === "object" && nameOrOpts?.required !== undefined
      ? nameOrOpts.required
      : true;
    return spec(
      "skill",
      (raw): SkillValue => {
        if (raw === undefined && defaults.name) {
          return {
            kind: "skill",
            name: defaults.name,
            ...(defaults.version !== undefined ? { version: defaults.version } : {}),
          };
        }
        const ref = normalizeSkillRef(raw);
        const result: SkillValue = { kind: "skill", name: ref.name };
        if (ref.version !== undefined) result.version = ref.version;
        return result;
      },
      required,
    );
  },
  skills(
    namesOrOpts?: string[] | { items?: string[]; required?: boolean },
  ): InputSpec<SkillsValue> {
    const defaults = Array.isArray(namesOrOpts)
      ? namesOrOpts.map((name) => ({ name }))
      : namesOrOpts?.items?.map((name) => ({ name })) ?? [];
    const required = Array.isArray(namesOrOpts)
      ? true
      : namesOrOpts?.required ?? true;
    return spec(
      "skills",
      (raw): SkillsValue => {
        if (raw === undefined && defaults.length > 0) {
          return { kind: "skills", items: defaults };
        }
        const arr = Array.isArray(raw) ? raw : isObj(raw) && Array.isArray(raw.items) ? raw.items : null;
        if (!arr) throw new Error("skills input requires an array of skill names or refs");
        return {
          kind: "skills",
          items: arr.map((e) => normalizeSkillRef(e)),
        };
      },
      required,
    );
  },
  objective(_opts: { required?: boolean } = {}): InputSpec<ObjectiveValue> {
    return spec("objective", normalizeObjective, _opts.required ?? true);
  },
  secret(opts: { envVar: string; source?: SecretValue["source"]; required?: boolean }): InputSpec<SecretValue> {
    const defaults: Partial<SecretValue> = { envVar: opts.envVar };
    if (opts.source !== undefined) defaults.source = opts.source;
    return spec(
      "secret",
      (raw) => normalizeSecret(raw, defaults),
      opts.required ?? true,
    );
  },
  reference(_opts: { required?: boolean } = {}): InputSpec<ReferenceValue> {
    return spec("reference", normalizeReference, _opts.required ?? true);
  },
  custom<P = unknown>(opts: {
    materialize: CustomValue["materialize"];
    payload?: P;
    required?: boolean;
  }): InputSpec<CustomValue> {
    return spec(
      "custom",
      (raw): CustomValue => ({
        kind: "custom",
        payload: raw ?? opts.payload,
        materialize: opts.materialize,
      }),
      opts.required ?? true,
    );
  },
};

export type { InputSpec, InputValue };
export type { MaterializedInput } from "./kinds.js";
export { emptyMaterialized, mergeMaterialized } from "./kinds.js";
