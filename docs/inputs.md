# Inputs reference

Workflows declare what they need; you supply it at the call site. Every input is one of 14 typed *kinds*. This file explains, for each kind:

1. How to **declare** it on a workflow (`inputs: { ... }`)
2. How to **pass** it when you run (`run({ inputs: { ... } })`)
3. What the runtime **does** with it (mount, copy, env var, prompt prelude)

For task-oriented examples that combine multiple kinds, see **[recipes.md](./recipes.md)**.

---

## The two-step shape

Every input goes through two places:

```ts
// 1. Workflow author declares the SHAPE
const wf = defineWorkflow({
  inputs: {
    repo: input.repo(),                 // declaration
    objective: input.objective(),
    refs: input.links({ fetch: true }),
  },
  // ...
});

// 2. Caller supplies the VALUE at the call site
await run({
  workflow: wf,
  inputs: {
    repo: "git@github.com:owner/name.git",     // value
    objective: "Find the off-by-one bug.",
    refs: ["https://example.com/post", "https://example.com/issue"],
  },
});
```

The declaration is type-safe (TypeScript flags unknown keys and bad shapes). The call-site value is normalized into a discriminated-union `InputValue`, then materialized before each step that `uses` it.

---

## `input.repo()`

Source code repository. Materializes as a git worktree (managed by sandcastle) mounted into the sandbox.

**Declare:**
```ts
inputs: { repo: input.repo() }
```

**Pass at call site:**
```ts
// Local path (absolute or relative to process.cwd())
inputs: { repo: "/Users/me/code/my-project" }
inputs: { repo: "./relative-path" }

// Remote URL — sandcastle clones into a worktree
inputs: { repo: "https://github.com/owner/name.git" }
inputs: { repo: "git@github.com:owner/name.git" }

// Object form with explicit ref
inputs: { repo: { url: "https://github.com/owner/name.git", ref: "main" } }
inputs: { repo: { path: "/path/to/repo", ref: "feature-branch" } }
```

**What the runtime does:**
- Exposes `{{repo.url}}`, `{{repo.ref}}`, `{{repo.path}}` as prompt vars for templating
- Sandcastle handles the actual worktree creation, branch strategy, and mounting (this is sandcastle's core job — see its docs for branch strategies)

**Tip:** Local-path repos are great for development. For real off-laptop runs, use URLs so sandcastle can clone fresh inside the sandbox.

---

## `input.text()` / `input.markdown()`

Inline text. Use `text` for plain content and `markdown` when the content is structured (the prompt prelude treats it the same way today; the distinction is for future renderers).

**Declare:**
```ts
inputs: {
  description: input.text(),
  brief: input.markdown(),
}
```

**Pass:**
```ts
inputs: {
  description: "Fix the auth flow",
  brief: "# Brief\n\n## Goal\nWrite a 600-word post on...",
}
```

**What the runtime does:**
- Writes the content to `<runDir>/inputs/<name>.txt` (or `.md`)
- Copies into the sandbox at `/sandcastle/inputs/<name>.txt`
- Exposes `{{<name>}}` as a prompt var

---

## `input.link()` / `input.links()`

URL references. By default they're passed as URL strings only. With `fetch: true`, the runtime downloads the content into the run dir and copies it into the sandbox.

**Declare:**
```ts
inputs: {
  primary: input.link({ fetch: true }),
  refs:    input.links({ fetch: true, max: 30 }),
}
```

**Pass:**
```ts
inputs: {
  // Single link — string form or object form
  primary: "https://example.com/article",
  primary: { url: "https://example.com/article", fetch: true },

  // Multiple links — array of strings or array of objects
  refs: ["https://a", "https://b", "https://c"],
  refs: [{ url: "https://a" }, { url: "https://b" }],
  // Object-with-items form (useful if you want to set `fetch` per-call)
  refs: { items: [{ url: "https://a" }, { url: "https://b" }], fetch: true },
}
```

**What the runtime does:**
- Without `fetch`: just exposes the URL as a prompt var and prelude line
- With `fetch`: HTTP GET each URL, store HTML/JSON/text under `<runDir>/inputs/<name>/<slug>.html`, add to sandbox `copyIn`, append the path to the prompt prelude so the agent can read the file

**Tip:** Set `max:` to put a guardrail on accidental over-fetching.

---

## `input.file()` / `input.files()`

Files on your machine (single file or a list). Materializes by copying into the sandbox.

**Declare:**
```ts
inputs: {
  spec:        input.file(),
  attachments: input.files(),
}
```

**Pass:**
```ts
inputs: {
  // Single file — string path or object
  spec: "./specs/v2.md",
  spec: { hostPath: "/Users/me/specs/v2.md", sandboxPath: "/work/spec.md", readonly: true },

  // Multiple files
  attachments: ["./a.json", "./b.csv", "./c.png"],
  attachments: [
    { hostPath: "./a.json" },
    { hostPath: "./b.csv", sandboxPath: "/data/b.csv" },
  ],
}
```

**What the runtime does:**
- Stages copies into `<runDir>/inputs/<name>/` (so the original files aren't touched)
- Adds them to sandcastle's `copyIn` so they appear inside the sandbox
- Exposes `{{<name>.path}}` as a prompt var with the sandbox path

---

## `input.dataset()`

Tabular data with optional schema. Currently equivalent to a `file` with extra metadata exposed to the prompt.

**Declare:**
```ts
inputs: {
  rows: input.dataset({ format: "csv" }),
}
```

**Pass:**
```ts
inputs: {
  rows: "./data.csv",
  // or:
  rows: {
    hostPath: "./data.csv",
    format: "csv",
    schema: { user_id: "string", event: "string", ts: "iso8601" },
  },
}
```

**What the runtime does:**
- Same as `file` (stage + copy in)
- Adds `{{rows.format}}` and `{{rows.schema}}` as prompt vars so the agent knows what it's reading

---

## `input.skill()` / `input.skills()`

Reusable knowledge bundles. Resolves from a filesystem registry, mounts the skill directory at `/sandcastle/.skills/<name>` inside the sandbox.

**Declare:**
```ts
inputs: {
  // Bake-in default names
  skill:  input.skill("engineering-debugging"),
  skills: input.skills(["tdd", "writing-clearly"]),

  // Caller-supplied names
  extras: input.skills(),
}
```

**Pass:**
```ts
inputs: {
  // When the workflow baked in names, pass nothing and the defaults apply.
  // Override on a per-call basis:
  skill: "advanced-debugging",
  skill: { name: "tdd", version: "^2" },

  skills: ["research", "writing-clearly"],
  extras: ["domain/payments", "domain/auth"],
}
```

**Where skills live (resolution order):**
1. `./skills/<name>/` (workflow-local)
2. `./.skills/<name>/`
3. `~/.stellar-orchestrator/skills/<name>/`

Each skill dir must contain either `skill.json` or `SKILL.md` with frontmatter:

```markdown
---
name: engineering-debugging
description: Systematic debugging methodology
version: 1.0.0
---

# Body of the skill...
```

**What the runtime does:**
- Mounts the resolved directory read-only at `/sandcastle/.skills/<name>`
- Injects a manifest snippet into the prompt prelude pointing the agent at the mount path
- Format is compatible with `~/.claude/plugins/.../skills/` — drop existing skills into the registry to reuse them

---

## `input.objective()`

A structured goal with optional success criteria and acceptance tests. Renders into the prompt prelude so every step that `uses: ["objective"]` sees it.

**Declare:**
```ts
inputs: { objective: input.objective() }
```

**Pass:**
```ts
// Short form — string becomes `description`
inputs: { objective: "Find and fix the off-by-one in pagination." }

// Long form — full structure
inputs: {
  objective: {
    description: "Find and fix the off-by-one in pagination.",
    successCriteria: [
      "all tests pass",
      "no regressions in adjacent modules",
      "fix is under 50 lines",
    ],
    acceptanceTests: [
      "pagination at offset=1000 returns correct page",
      "edge case offset=0 still works",
    ],
  },
}
```

**What the runtime does:**
- Renders as a `## Objective` markdown block in the prompt prelude
- Exposes `{{objective.description}}`, `{{objective.successCriteria}}`, `{{objective.acceptanceTests}}` for explicit templating
- Patterns like `loop({ until })` and `supervisor` can read the objective from context to decide completion

---

## `input.secret()`

Credentials. Resolved from an env var, the macOS keychain, or 1Password CLI, then surfaced as an env var inside the sandbox. **The resolved value is never written to artifacts or logs**; the runtime registers it with a redactor that scrubs any event payload that contains it.

**Declare:**
```ts
inputs: {
  ghToken:    input.secret({ envVar: "GITHUB_TOKEN" }),
  openaiKey:  input.secret({ envVar: "OPENAI_API_KEY", source: "1password" }),
  signingKey: input.secret({ envVar: "SIGNING_KEY", source: "keychain" }),
}
```

**Pass:**
```ts
// Env source — string is the name of the env var to read (defaults to envVar if omitted)
inputs: {
  ghToken: "GITHUB_TOKEN",     // read process.env.GITHUB_TOKEN, surface as GITHUB_TOKEN in sandbox
  ghToken: "MY_LOCAL_VAR",     // read process.env.MY_LOCAL_VAR, still surface as GITHUB_TOKEN
}

// Or pass the full object
inputs: {
  ghToken: { envVar: "GITHUB_TOKEN", source: "env", ref: "MY_LOCAL_VAR" },
}

// 1Password — ref is an op:// URI
inputs: {
  openaiKey: { envVar: "OPENAI_API_KEY", source: "1password", ref: "op://vault/openai/api_key" },
}

// Keychain — ref is "service:account"
inputs: {
  signingKey: { envVar: "SIGNING_KEY", source: "keychain", ref: "my-app:default" },
}
```

**What the runtime does:**
- Resolves the value at materialize time (env lookup / `op read` / `security find-generic-password`)
- Sets it on sandcastle's `env` field so the agent process inherits it
- Registers the literal string with the run's `Redactor` — every event-log entry and materialize-log line is scrubbed before being persisted

**Never pass the secret value itself as input.** The runtime expects a *reference*; the secret itself stays in your env/keychain/1Password.

---

## `input.reference()`

Pointer to another run's artifact. Chains workflows together.

**Declare:**
```ts
inputs: {
  priorReport: input.reference(),
}
```

**Pass:**
```ts
inputs: {
  priorReport: { runId: "abc-123-def", artifactName: "report.md" },
}
```

**What the runtime does:**
- Looks up `~/.stellar-orchestrator/runs/<runId>/outputs/<artifactName>`
- Treats it like a `file` from there (stages + copies in)

**Tip:** Capture the prior `runSummary.runId` and pass it in to thread runs together.

---

## `input.custom()`

Escape hatch. You provide a `materialize` function; the runtime calls it with `MaterializeContext` and merges the returned `MaterializedInput`.

**Declare:**
```ts
inputs: {
  fromSlack: input.custom<{ channel: string; ts: string }>({
    payload: { channel: "C123", ts: "1700000000.000" },
    materialize: async (ctx) => {
      const dir = path.join(ctx.runDir, "inputs", "slack");
      await mkdir(dir, { recursive: true });
      const path = path.join(dir, "thread.json");
      await writeFile(path, await fetchSlackThread(/* ... */));
      return {
        promptVars: {},
        copyIn: [{ hostPath: path, sandboxPath: "/sandcastle/inputs/slack/thread.json" }],
        mounts: [],
        env: {},
        promptPrelude: "Slack thread mounted at /sandcastle/inputs/slack/thread.json",
        artifactPaths: {},
      };
    },
  }),
}
```

**Pass:**
```ts
inputs: {
  fromSlack: { channel: "C456", ts: "1700000005.000" },  // overrides payload
}
```

**What the runtime does:**
- Hands your function the run's `MaterializeContext` (run id, run dir, redactor, logger)
- Merges the returned `MaterializedInput` into the step's sandcastle options
- Use this when nothing else fits — Notion pages, Slack threads, internal APIs, S3 buckets, custom DB queries

---

## How `uses` and `inputs` interact

Each step declares two distinct things:

```ts
step("synthesize", {
  uses:   ["objective", "skills"],          // workflow-level inputs to materialize
  inputs: ["triage.hypothesis",             // prior step outputs to read
           "investigate.*.findings"],
})
```

- `uses` → the runtime materializes those workflow inputs and merges mounts/copies/env into the sandcastle call
- `inputs` → the runtime resolves each path against prior step outputs and renders them under a `## Prior outputs` markdown section appended to the prompt
- Globs in `inputs` (`step.*.field`) collect across `parallelMap`-spawned siblings

If you don't `use` an input on a step, it's available but **not** materialized for that step. This keeps each step's sandbox lean.

---

## Required vs optional

Every input is required by default. Mark it `optional()` to allow omission:

```ts
inputs: {
  repo:   input.repo(),                              // required
  notes:  input.markdown().optional(),               // optional
  creds:  input.secret({ envVar: "X" }).optional(),  // optional
}
```

At the call site:
```ts
inputs: {
  repo: "/path/to/repo",
  // notes and creds may be omitted
}
```

If an `optional()` input is omitted, downstream steps that `uses` it will throw — only depend on inputs that are guaranteed for the path you're executing.
