# stellar-orchestrator

Workflow orchestration over [sandcastle](https://github.com/mattpocock/sandcastle): multi-stage sandboxed agent pipelines for engineering, research, writing, and any long-running task that's not appropriate for your laptop.

Sandcastle gives you one sandbox + one agent + one prompt. This library gives you composable workflows — sequencing, parallelism, fan-out, conditional routing, loops, supervisor patterns — with a polymorphic input system (repos, links, files, skills, objectives, secrets, references) and structured artifact handoff between stages.

## Install

```sh
pnpm add stellar-orchestrator @ai-hero/sandcastle
```

Node 22+ is required.

## Hello world

```ts
import {
  defineWorkflow,
  step,
  sequence,
  input,
  run,
  agents,
} from "stellar-orchestrator";
import { z } from "zod";

const hello = defineWorkflow({
  name: "hello",
  inputs: {
    objective: input.objective(),
  },
  graph: sequence([
    step("plan", {
      agent: agents.claudeCode("claude-opus-4-7"),
      uses: ["objective"],
      prompt: "Plan how to satisfy the objective above. Return JSON.",
      maxIterations: 1,
      output: z.object({ steps: z.array(z.string()) }),
    }),
    step("execute", {
      agent: agents.claudeCode("claude-opus-4-7"),
      inputs: ["plan.steps"],
      prompt: "Execute the steps above.",
      maxIterations: 3,
    }),
  ]),
});

const summary = await run({
  workflow: hello,
  inputs: { objective: "Add a CHANGELOG.md to the project." },
  options: {
    defaultSandbox: (await import("@ai-hero/sandcastle/sandboxes/docker")).docker(),
  },
});
console.log(summary);
```

## Inputs are polymorphic

Real tasks need more than a single string. The input system has typed kinds for the things workflows actually consume:

| Kind | Helper | What it does |
|------|--------|--------------|
| `repo` | `input.repo()` | URL or local path; sandcastle clones into a worktree, mounts into the sandbox |
| `text` / `markdown` | `input.text()` / `input.markdown()` | Inline content; written to `inputs/` and exposed as prompt vars |
| `link` / `links` | `input.link({ fetch })` / `input.links({ fetch, max })` | URL refs; optionally fetched and copied into the sandbox |
| `file` / `files` | `input.file()` / `input.files()` | Local files; staged and copied into the sandbox |
| `dataset` | `input.dataset({ format })` | Tabular data (CSV/JSON/Parquet/JSONL) with optional schema |
| `skill` / `skills` | `input.skill("name")` / `input.skills([...])` | Reusable knowledge bundles; resolved from a filesystem registry, mounted at `.skills/<name>` |
| `objective` | `input.objective()` | Structured goal with success criteria + acceptance tests; rendered into the prompt |
| `secret` | `input.secret({ envVar })` | Resolved from env / macOS keychain / 1Password CLI; redacted from logs |
| `reference` | `input.reference()` | Pointer to another run's artifact (chain workflows together) |
| `custom` | `input.custom({ materialize })` | Escape hatch with a user-supplied materializer |

Each step declares which workflow inputs it `uses` and which prior step `inputs` it consumes:

```ts
step("synthesize", {
  agent: agents.claudeCode("claude-opus-4-7"),
  uses:   ["objective"],                            // workflow input
  inputs: ["triage.hypothesis", "investigate.*.findings"],  // prior step outputs (globs OK)
  prompt: "Synthesize the findings.",
  maxIterations: 1,
});
```

### How do I pass a repo? (and the rest)

A repo input accepts either a local path or a remote URL — sandcastle does the right thing for each:

```ts
// Local path
await run({ workflow, inputs: { repo: "/Users/me/code/my-project" } });
await run({ workflow, inputs: { repo: "./relative-path" } });

// Remote URL (cloned fresh inside the sandbox)
await run({ workflow, inputs: { repo: "https://github.com/owner/name.git" } });
await run({ workflow, inputs: { repo: "git@github.com:owner/name.git" } });

// Object form with explicit ref
await run({
  workflow,
  inputs: { repo: { url: "https://github.com/owner/name.git", ref: "main" } },
});
```

For the typed shape of every input kind (repo, text, link, file, dataset, skill, objective, secret, reference, custom), see **[docs/inputs.md](./docs/inputs.md)**.

For end-to-end recipes — bug-fix in a remote repo, research from URLs, writing from a brief + reference files, data analysis, chained runs, secrets, custom inputs, and a realistic multi-input incident-triage example — see **[docs/recipes.md](./docs/recipes.md)**.

## Operator vs. author: profiles, tools, sandboxes

Workflows are authored once; **operators** (the person running them) swap the underlying models, harnesses, sandboxes, and tools without touching the workflow file. Steps refer to capabilities symbolically — the operator binds them at run time.

```ts
import { defineProfiles, defineTools } from "stellar-orchestrator";

// Operator picks harness + model per role
const profiles = defineProfiles({
  planner:  { harness: "claude-code", model: "claude-opus-4-7", effort: "high" },
  worker:   { harness: "claude-code", model: "claude-sonnet-4-6" },
  reviewer: { harness: "codex",       model: "gpt-5.4", effort: "medium" },
  cheap:    { harness: "claude-code", model: "claude-haiku-4-5" },
});

// Operator defines what "tools" mean — usually MCP servers + env + hooks
const tools = defineTools({
  "repo-read": {
    mcpServers: {
      filesystem: { command: "npx", args: ["-y", "@modelcontextprotocol/server-filesystem", "/workspace"] },
    },
  },
  github: {
    mcpServers: {
      github: { command: "npx", args: ["-y", "@modelcontextprotocol/server-github"] },
    },
    env: { GITHUB_TOKEN: "${GITHUB_TOKEN}" },
  },
  web: {
    mcpServers: {
      brave: { command: "npx", args: ["-y", "@modelcontextprotocol/server-brave"], env: { BRAVE_API_KEY: "..." } },
    },
  },
});

// Workflow author references roles + tools symbolically
const wf = defineWorkflow({
  name: "bug-hunt",
  inputs: { /* ... */ },
  graph: sequence([
    step("triage",      { role: "planner", tools: ["repo-read"] }),
    step("investigate", { role: "worker",  tools: ["repo-read"] }),
    step("apply-fix",   { role: "worker",  tools: ["github"]    }),
  ]),
});

// Operator binds everything at run time
await run({
  workflow: wf,
  inputs: { /* ... */ },
  options: {
    profiles,
    tools,
    defaultSandbox: "docker",
    sandboxes: {
      docker: (await import("@ai-hero/sandcastle/sandboxes/docker")).docker(),
      vercel: (await import("@ai-hero/sandcastle/sandboxes/vercel")).vercel(),
    },
  },
});
```

### What gets bound

| Step field | Operator option | What it does |
|-----------|-----------------|--------------|
| `role: "planner"` | `profiles.planner` | Selects harness + model + effort |
| `tools: ["github"]` | `tools.github` | Adds MCP servers (`.mcp.json` injected), env vars, hooks |
| `sandbox: "vercel"` | `sandboxes.vercel` | Selects sandcastle provider |
| (omitted role) | `defaultProfile` | Fallback profile for unannotated steps |
| (omitted sandbox) | `defaultSandbox` | Fallback sandbox (string registry key or direct factory) |
| (omitted tools) | `defaultTools` | Tool bundles applied to every step |

### Direct mode (escape hatch)

If a step really needs a specific agent factory or sandbox object — for example, a one-off configuration that doesn't deserve a profile — pass them directly. The runtime prefers `agent`/`sandbox` over `role`/string lookups:

```ts
import { agents } from "stellar-orchestrator";

step("special", {
  agent: agents.claudeCode("claude-opus-4-7", { effort: "max" }),
  sandbox: agents.vercel(),
});
```

### MCP injection details

Each step's combined tool bundles write a `.mcp.json` to `<runDir>/tools/<stepName>.mcp.json`. A `host.onWorktreeReady` hook then copies it to the worktree root (`.mcp.json`) so Claude Code / compatible agents discover it on start. Bundle env vars merge into sandcastle's `env`. Bundle hooks append to step-level hooks; nothing is overwritten.

If your harness reads MCP from a different path or uses a different config format, write a small adapter that translates `mcpServers` → that harness's expected layout.

## Orchestration styles

Patterns are composable combinators. Children can be other patterns.

```ts
import { sequence, parallel, parallelMap, route, loop, supervisor } from "stellar-orchestrator";

sequence([a, b, c]);                                     // run in order
parallel([a, b, c], { maxConcurrency: 2 });              // run concurrently
parallelMap("workers", "plan.items", (item, i) =>        // fan out / fan in
  step(`work-${i}`, { /* uses item */ })
);
route(
  async (ctx) => ctx.get("triage.kind") as string,       // conditional branching
  { bug: fixBugFlow, feature: addFeatureFlow },
  fallbackFlow,
);
loop({ body: critiqueAndRevise, until: (ctx) => done(ctx), maxIterations: 5 });
supervisor({ planner, workers: { search, write, test }, reducer });
```

## Examples

Three reference workflows ship in `examples/`:

- `examples/bug-hunt.ts` — `repo + objective + skills + links` → triage → parallelMap investigation → synthesize → apply-fix
- `examples/research.ts` — `links(fetch) + objective + skill:research` → gather → synthesize → critique → revise
- `examples/writing.ts` — `markdown brief + skill:writing-clearly` → outline → draft → revise → fact-check

Run them:

```sh
pnpm example:bug-hunt
pnpm example:research
pnpm example:writing
```

## Skills

Skills are reusable knowledge bundles compatible with the `~/.claude/plugins/.../skills/` format (`SKILL.md` with frontmatter, or `skill.json`).

Resolution order:
1. `./skills/<name>` (workflow-local)
2. `./.skills/<name>` (workflow-local hidden)
3. `~/.stellar-orchestrator/skills/<name>` (user-global)

```sh
# Drop a skill at ./skills/my-skill/SKILL.md with `name:` in frontmatter, then:
```

```ts
inputs: { skills: input.skills(["my-skill"]) }
```

## Long-running, off-laptop

The default `sandcastle` provider is your choice — for genuine off-laptop execution, use `vercel()` which runs work in Firecracker VMs:

```ts
import { vercel } from "@ai-hero/sandcastle/sandboxes/vercel";

await run({
  workflow,
  inputs,
  options: { defaultSandbox: vercel() },
});
```

A long-lived daemon (`orch serve`) with persistence and crash-resume is on the roadmap (M2–M3). Today's library runs in-process; wrap your `run()` call in a long-lived host (Fly.io machine, Hetzner box, etc.) for the same effect.

## Observability

Subscribe to live events:

```ts
import { createEventBus } from "stellar-orchestrator";

const events = createEventBus();
events.on((ev) => console.log(ev));
await run({ workflow, inputs, events });
```

All runs persist:

```
~/.stellar-orchestrator/runs/<runId>/
  inputs/          ← materialized input blobs
  outputs/         ← step outputs
  logs/events.jsonl, materialize.log
  summary.json     ← final run summary (steps, status, errors)
```

## Verification

```sh
pnpm typecheck   # tsc --noEmit
pnpm test        # vitest run (53 tests)
```

For a real end-to-end smoke, run `pnpm example:bug-hunt` against a small repo with `SANDCASTLE_PROVIDER=docker`.

## Docs

- **[docs/inputs.md](./docs/inputs.md)** — typed reference for every input kind with call-site shapes
- **[docs/recipes.md](./docs/recipes.md)** — ten worked recipes, from "bug-fix a remote repo" through "realistic multi-input incident triage"
- **[examples/](./examples/)** — runnable workflows demonstrating varied input shapes

## Roadmap

Milestone 1 (this release):
- Core types, input system, materializers, skill registry
- `sequence`, `parallel`, `parallelMap`, plus `route` / `loop` / `supervisor` surfaces
- Sandcastle adapter, in-memory run, artifact store

Next milestones (per `/Users/aristidesstaffieri/.claude/plans/misty-gathering-squid.md`):
- M2: SQLite persistence + crash-resume
- M3: `orch serve` daemon + CLI
- M4: HTTP API + SSE for external clients
- M5: route/loop/supervisor harden + template library
- M6: Remote deployment recipes (Fly.io, Hetzner)

## License

MIT.
