# Recipes

Concrete, copy-pasteable setups for common workflows. Each recipe shows:

1. The **workflow definition** (run once, lives in your repo)
2. The **call site** — what you actually pass into `run()`
3. What you'll see in the sandbox

For the typed shape of every input kind, see **[inputs.md](./inputs.md)**.
For profiles, tools, and sandboxes, see the main **[README](../README.md#operator-vs-author-profiles-tools-sandboxes)**.

---

## Table of contents

1. [Bug-fix in a GitHub repo (remote URL)](#1-bug-fix-in-a-github-repo-remote-url)
2. [Bug-fix in a local repo (your laptop)](#2-bug-fix-in-a-local-repo-your-laptop)
3. [Research from a list of URLs](#3-research-from-a-list-of-urls)
4. [Writing from a brief + reference files](#4-writing-from-a-brief--reference-files)
5. [Data analysis on a CSV/Parquet dataset](#5-data-analysis-on-a-csvparquet-dataset)
6. [Chain two workflows together (reference)](#6-chain-two-workflows-together-reference)
7. [Use secrets from env, keychain, and 1Password](#7-use-secrets-from-env-keychain-and-1password)
8. [Pull in custom skills](#8-pull-in-custom-skills)
9. [Custom input — fetch from Notion/Slack/internal API](#9-custom-input--fetch-from-notionslack-internal-api)
10. [All-in: realistic multi-input task](#10-all-in-realistic-multi-input-task)

---

## 1. Bug-fix in a GitHub repo (remote URL)

**Scenario.** You want to point the orchestrator at a GitHub repo, give it a goal, and have it open a fix PR. The repo is cloned fresh inside the sandbox — no local checkout needed.

**Workflow definition:**

```ts
// workflows/fix-bug-remote.ts
import { z } from "zod";
import { defineWorkflow, step, sequence, input } from "stellar-orchestrator";

export const fixBugRemote = defineWorkflow({
  name: "fix-bug-remote",
  inputs: {
    repo:      input.repo(),
    objective: input.objective(),
    ghToken:   input.secret({ envVar: "GITHUB_TOKEN" }),
  },
  graph: sequence([
    step("triage", {
      role: "planner",
      uses: ["repo", "objective"],
      prompt: "Read the objective, scan the repo, identify the suspect file(s). Return JSON.",
      output: z.object({ suspects: z.array(z.string()), hypothesis: z.string() }),
      maxIterations: 1,
    }),
    step("fix", {
      role: "worker",
      uses: ["repo", "ghToken"],
      inputs: ["triage.hypothesis", "triage.suspects"],
      prompt: [
        "Implement a fix. Commit it on a new branch.",
        "Push the branch and open a PR. Output the PR URL.",
      ].join("\n"),
      maxIterations: 5,
      artifacts: ["git:branch"],
    }),
  ]),
});
```

**Call site:**

```ts
// run.ts
import { run, defineProfiles } from "stellar-orchestrator";
import { vercel } from "@ai-hero/sandcastle/sandboxes/vercel";
import { fixBugRemote } from "./workflows/fix-bug-remote.js";

const profiles = defineProfiles({
  planner: { harness: "claude-code", model: "claude-opus-4-7", effort: "high" },
  worker:  { harness: "claude-code", model: "claude-opus-4-7" },
});

const summary = await run({
  workflow: fixBugRemote,
  inputs: {
    repo: { url: "https://github.com/acme/inventory-svc.git", ref: "main" },
    objective: {
      description: "Pagination returns 11 rows when limit=10 at offset>0.",
      successCriteria: ["pagination tests pass", "no regressions in /api/inventory"],
    },
    ghToken: "GITHUB_TOKEN",   // read from process.env.GITHUB_TOKEN
  },
  options: {
    profiles,
    defaultSandbox: vercel(),  // off-laptop execution
  },
});

console.log("PR URL artifact:", summary.stepResults.fix?.artifacts);
```

**What happens.** Sandcastle clones `inventory-svc` into a git worktree, mounts it into a Vercel Firecracker VM, runs Claude Code with `GITHUB_TOKEN` set in the sandbox env (and redacted from all logs), the agent reads the repo + objective, identifies the bug, commits a fix on a new branch, pushes via `gh`/`git`, and outputs a PR URL.

---

## 2. Bug-fix in a local repo (your laptop)

**Scenario.** Same as above but you point at a directory on your machine. Good for dev iteration.

**Call site only** (workflow is the same as recipe 1):

```ts
import { docker } from "@ai-hero/sandcastle/sandboxes/docker";

await run({
  workflow: fixBugRemote,
  inputs: {
    repo: "/Users/me/code/inventory-svc",   // local absolute path
    objective: "Fix the pagination off-by-one.",
    ghToken: "GITHUB_TOKEN",
  },
  options: {
    profiles,
    defaultSandbox: docker(),               // local sandbox via Docker
  },
});
```

You can also pass a *relative* path resolved against `process.cwd()`:

```ts
inputs: { repo: "./inventory-svc", /* ... */ }
```

---

## 3. Research from a list of URLs

**Scenario.** You want to research a topic across N sources, synthesize, critique, and revise.

**Workflow definition:**

```ts
// workflows/research-topic.ts
import { z } from "zod";
import { defineWorkflow, step, sequence, input } from "stellar-orchestrator";

export const researchTopic = defineWorkflow({
  name: "research-topic",
  inputs: {
    objective: input.objective(),
    sources:   input.links({ fetch: true, max: 30 }),
    skills:    input.skills(["research"]).optional(),
  },
  graph: sequence([
    step("gather", {
      role: "planner",
      uses: ["objective", "sources", "skills"],
      prompt: "Read each fetched source. Extract notes relevant to the objective.",
      output: z.object({
        notes: z.array(z.object({ source: z.string(), summary: z.string() })),
      }),
      maxIterations: 1,
    }),
    step("synthesize", {
      role: "planner",
      uses: ["objective"],
      inputs: ["gather.notes"],
      prompt: "Synthesize a thesis, supporting evidence, and gaps.",
      maxIterations: 1,
    }),
  ]),
});
```

**Call site:**

```ts
await run({
  workflow: researchTopic,
  inputs: {
    objective: "How do post-quantum signature schemes affect light clients in Stellar?",
    sources: [
      "https://datatracker.ietf.org/doc/draft-ietf-cose-dilithium/",
      "https://stellar.org/protocol/cap-NNN",
      "https://blog.cloudflare.com/pqc-2024/",
      "https://eprint.iacr.org/2024/xxxx",
    ],
    skills: ["research"],   // resolved from ./skills/research/SKILL.md
  },
  options: { profiles, defaultSandbox: vercel() },
});
```

**What happens.** Each URL is fetched, stored under `<runDir>/inputs/sources/...`, copied into the sandbox. The agent gets file paths in its prompt prelude so it reads them directly.

---

## 4. Writing from a brief + reference files

**Scenario.** Long-form writing where you supply the brief inline and one or more local files for reference (drafts, brand guides, prior posts).

**Workflow definition:**

```ts
// workflows/long-form.ts
import { z } from "zod";
import { defineWorkflow, step, sequence, input } from "stellar-orchestrator";

export const longForm = defineWorkflow({
  name: "long-form",
  inputs: {
    brief:      input.markdown(),
    references: input.files(),
    voice:      input.file().optional(),
    audience:   input.text().optional(),
    skills:     input.skills(["writing-clearly"]).optional(),
  },
  graph: sequence([
    step("outline", {
      role: "planner",
      uses: ["brief", "references", "voice", "audience", "skills"],
      prompt: "Draft a tight outline anchored to the brief.",
      output: z.object({
        sections: z.array(z.object({ heading: z.string(), beats: z.array(z.string()) })),
      }),
      maxIterations: 1,
    }),
    step("draft", {
      role: "planner",
      uses: ["brief", "voice", "skills"],
      inputs: ["outline.sections"],
      prompt: "Draft the full piece against the outline.",
      maxIterations: 1,
    }),
    step("revise", {
      role: "worker",
      uses: ["skills"],
      inputs: ["draft"],
      prompt: "Revise for clarity, concision, and voice. Return the revised markdown.",
      maxIterations: 1,
    }),
  ]),
});
```

**Call site:**

```ts
await run({
  workflow: longForm,
  inputs: {
    brief: `# Brief\n\n## Goal\nA 1,200-word post on post-quantum readiness...`,
    references: [
      "./posts/prior-post-on-crypto.md",
      "./brand/style-guide.md",
      "./research/findings.md",
    ],
    voice: "./brand/voice-samples.md",
    audience: "Engineers shipping production wallets",
    skills: ["writing-clearly"],
  },
  options: { profiles, defaultSandbox: docker() },
});
```

---

## 5. Data analysis on a CSV/Parquet dataset

**Scenario.** Hand a dataset to an agent that can write Python/Node to analyze it, then narrate findings.

**Workflow definition:**

```ts
// workflows/data-analysis.ts
import { z } from "zod";
import { defineWorkflow, step, sequence, input } from "stellar-orchestrator";

export const dataAnalysis = defineWorkflow({
  name: "data-analysis",
  inputs: {
    objective: input.objective(),
    dataset:   input.dataset({ format: "csv" }),
  },
  graph: sequence([
    step("explore", {
      role: "planner",
      uses: ["objective", "dataset"],
      tools: ["python-env"],
      prompt: [
        "Load the dataset at {{dataset.path}} (format={{dataset.format}}).",
        "Inspect shape, dtypes, distributions. Output a brief data dictionary.",
      ].join("\n"),
      maxIterations: 2,
      output: z.object({ summary: z.string(), columns: z.array(z.string()) }),
    }),
    step("analyze", {
      role: "planner",
      uses: ["objective", "dataset"],
      tools: ["python-env"],
      inputs: ["explore.summary", "explore.columns"],
      prompt: "Run the analysis the objective asks for. Write code, run it, capture results.",
      maxIterations: 4,
    }),
  ]),
});
```

**Call site:**

```ts
await run({
  workflow: dataAnalysis,
  inputs: {
    objective: {
      description: "Find weekly active users by region. Which region has the highest WoW growth?",
      successCriteria: ["regional breakdown chart", "narrative under 300 words"],
    },
    dataset: {
      hostPath: "/Users/me/data/events-2025.csv",
      format: "csv",
      schema: { user_id: "string", region: "string", event: "string", ts: "iso8601" },
    },
  },
  options: {
    profiles,
    defaultSandbox: docker(),
    tools: {
      "python-env": {
        // Lifecycle hook to install pandas before the agent starts
        hooks: {
          sandbox: { onSandboxReady: [{ command: "pip install pandas matplotlib", timeoutMs: 120_000 }] },
        },
      },
    },
  },
});
```

---

## 6. Chain two workflows together (reference)

**Scenario.** Run a research workflow first, then a writing workflow that consumes its output.

```ts
// 1. Run the research workflow
const research = await run({
  workflow: researchTopic,
  inputs: { objective: "post-quantum signatures for light clients", sources: [/* ... */] },
  options: { profiles, defaultSandbox: vercel() },
});

// 2. Run the writing workflow, pointing at the prior run's `synthesize` output
const writeup = await run({
  workflow: longForm,
  inputs: {
    brief: "Turn the prior research synthesis into a 1,500-word blog post.",
    references: [],  // no extra references
    // Pull the prior synthesis output as a file
    voice: { runId: research.runId, artifactName: "synthesize.json" } as never,
    // ^ this is what `input.reference()` looks like at the call site
    //   (declare the input as `input.reference()` to get this shape)
  },
  options: { profiles },
});
```

For a typed-clean version, declare the input as `input.reference()`:

```ts
const longFormFromRun = defineWorkflow({
  name: "long-form-from-run",
  inputs: {
    brief: input.markdown(),
    prior: input.reference(),
  },
  // ...
});

await run({
  workflow: longFormFromRun,
  inputs: {
    brief: "...",
    prior: { runId: research.runId, artifactName: "synthesize.json" },
  },
});
```

Run dirs live under `~/.stellar-orchestrator/runs/<runId>/`. The `outputs/` subdir holds the artifacts referenced.

---

## 7. Use secrets from env, keychain, and 1Password

```ts
const wf = defineWorkflow({
  name: "secrets-demo",
  inputs: {
    ghToken:    input.secret({ envVar: "GITHUB_TOKEN" }),
    openaiKey:  input.secret({ envVar: "OPENAI_API_KEY", source: "1password" }),
    signingKey: input.secret({ envVar: "SIGNING_KEY",    source: "keychain"   }),
  },
  graph: step("do", { role: "worker", uses: ["ghToken", "openaiKey", "signingKey"], prompt: "..." }),
});

await run({
  workflow: wf,
  inputs: {
    // Env: ref is the env-var name to read on the host (defaults to envVar if omitted)
    ghToken: "GITHUB_TOKEN",

    // 1Password: ref is an `op://` URI; runtime shells out to `op read`
    openaiKey: { envVar: "OPENAI_API_KEY", source: "1password",
                 ref: "op://Personal/openai/api_key" },

    // macOS keychain: ref is "service:account"; runtime shells out to `security find-generic-password`
    signingKey: { envVar: "SIGNING_KEY", source: "keychain",
                  ref: "my-app:default" },
  },
  options: { profiles, defaultSandbox: docker() },
});
```

The resolved values are set on the sandbox's `env`, never persisted to disk, and the run's redactor scrubs them out of every log line and event payload.

---

## 8. Pull in custom skills

**Scenario.** You have a markdown SKILL.md file that captures your team's methodology (e.g., debugging playbook, writing style guide). Mount it on every step that should follow it.

**1. Put the skill on disk.** Skills live in one of:

- `./skills/<name>/SKILL.md` (workflow-local — checked into the repo)
- `./.skills/<name>/SKILL.md` (workflow-local hidden)
- `~/.stellar-orchestrator/skills/<name>/SKILL.md` (user-global)

Workflow-local wins on conflict.

**2. SKILL.md format** (same as `~/.claude/plugins/.../skills/`):

```markdown
---
name: payments-debugging
description: Specific patterns for debugging payment flows
version: 1.0.0
---

# Body of the skill

When debugging payment flows...
```

**3. Use it in a workflow:**

```ts
const wf = defineWorkflow({
  name: "fix-payments",
  inputs: {
    repo: input.repo(),
    objective: input.objective(),
    skills: input.skills(["payments-debugging", "tdd"]),
  },
  graph: step("fix", {
    role: "worker",
    uses: ["repo", "objective", "skills"],
    prompt: "Follow the mounted skills to fix the bug.",
  }),
});

await run({
  workflow: wf,
  inputs: {
    repo: "/path/to/payments-svc",
    objective: "Reconciliation report shows $0.01 mismatches.",
    // Caller can also override the workflow's defaults:
    skills: ["payments-debugging", "advanced-tdd"],
  },
  options: { profiles, defaultSandbox: docker() },
});
```

Inside the sandbox each skill dir is mounted read-only at `/sandcastle/.skills/<name>`, and a manifest snippet is prepended to the prompt so the agent knows the skill exists and where to read it.

---

## 9. Custom input — fetch from Notion/Slack/internal API

**Scenario.** Your input source isn't a repo/link/file/dataset — it's a Notion page, a Slack thread, a row from your internal API. Use `input.custom`.

```ts
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { defineWorkflow, step, input, run } from "stellar-orchestrator";

const fromNotion = defineWorkflow({
  name: "from-notion",
  inputs: {
    page: input.custom<{ pageId: string }>({
      payload: { pageId: "" },
      async materialize(ctx) {
        // ctx.runDir is `~/.stellar-orchestrator/runs/<runId>`
        const dir = join(ctx.runDir, "inputs", "notion");
        await mkdir(dir, { recursive: true });
        const path = join(dir, "page.md");

        // Use the payload that was passed in (cast through `unknown`)
        const payload = (ctx as unknown as { payload: { pageId: string } }).payload;
        const md = await fetchNotionPage(payload.pageId);
        await writeFile(path, md, "utf8");

        ctx.log(`fetched notion page ${payload.pageId} → ${path}`);

        const sandboxPath = "/sandcastle/inputs/notion/page.md";
        return {
          promptVars: { "page.path": sandboxPath },
          mounts: [],
          copyIn: [{ hostPath: path, sandboxPath }],
          env: {},
          promptPrelude: `Notion page mounted at ${sandboxPath}`,
          artifactPaths: { page: path },
        };
      },
    }),
  },
  graph: step("read", { role: "worker", uses: ["page"], prompt: "Read the page and summarize." }),
});

await run({
  workflow: fromNotion,
  inputs: { page: { pageId: "abcdef-12345" } },
  options: { profiles, defaultSandbox: docker() },
});

async function fetchNotionPage(id: string) {
  // your code — call the Notion API, return markdown
  return `# Notion Page ${id}\n\n…`;
}
```

`MaterializedInput` is a small struct: `promptVars`, `mounts`, `copyIn`, `env`, `promptPrelude`, `artifactPaths`. Fill in whatever fits your source.

---

## 10. All-in: realistic multi-input task

**Scenario.** Triage incoming customer reports against the codebase, your runbook, and recent on-call notes, then draft a fix and open a PR. Combines: repo + objective + files + links + skills + secret + custom (slack thread).

**Workflow definition:**

```ts
import { z } from "zod";
import {
  defineWorkflow, step, sequence, parallel, input,
} from "stellar-orchestrator";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

export const tier1Triage = defineWorkflow({
  name: "tier1-triage",
  inputs: {
    repo:      input.repo(),
    incident:  input.objective(),
    runbook:   input.file(),
    notes:     input.files().optional(),
    refs:      input.links({ fetch: true, max: 15 }).optional(),
    skills:    input.skills(["incident-triage", "tdd"]),
    ghToken:   input.secret({ envVar: "GITHUB_TOKEN" }),
    slackThread: input.custom<{ channel: string; ts: string }>({
      payload: { channel: "", ts: "" },
      async materialize(ctx) {
        // see recipe 9
        return { promptVars: {}, mounts: [], copyIn: [], env: {}, promptPrelude: "", artifactPaths: {} };
      },
    }),
  },
  graph: sequence([
    parallel([
      step("classify", {
        role: "planner",
        uses: ["incident", "runbook", "slackThread", "skills"],
        prompt: "Classify the incident severity and component. Return JSON.",
        output: z.object({ severity: z.enum(["P0","P1","P2","P3"]), component: z.string() }),
        maxIterations: 1,
      }),
      step("scan-repo", {
        role: "worker",
        uses: ["repo", "incident", "skills"],
        prompt: "Identify candidate files. Return file paths.",
        output: z.object({ candidates: z.array(z.string()) }),
        maxIterations: 1,
      }),
    ]),
    step("propose-fix", {
      role: "planner",
      uses: ["incident", "skills", "refs"],
      inputs: ["classify.component", "scan-repo.candidates"],
      prompt: "Propose a concrete fix. Return JSON with `plan` and `risk`.",
      output: z.object({ plan: z.string(), risk: z.string() }),
      maxIterations: 1,
    }),
    step("apply-and-pr", {
      role: "worker",
      uses: ["repo", "ghToken", "skills"],
      tools: ["github"],
      inputs: ["propose-fix.plan"],
      prompt: "Implement the plan, commit, push, open a PR. Output the PR URL.",
      maxIterations: 4,
      artifacts: ["git:branch", "pr.url"],
    }),
  ]),
});
```

**Call site:**

```ts
import { run, defineProfiles, defineTools } from "stellar-orchestrator";
import { vercel } from "@ai-hero/sandcastle/sandboxes/vercel";
import { tier1Triage } from "./workflows/tier1-triage.js";

const profiles = defineProfiles({
  planner: { harness: "claude-code", model: "claude-opus-4-7", effort: "high" },
  worker:  { harness: "claude-code", model: "claude-sonnet-4-6" },
});

const tools = defineTools({
  github: {
    mcpServers: { github: { command: "npx", args: ["-y", "@modelcontextprotocol/server-github"] } },
    env: { GITHUB_TOKEN: "${GITHUB_TOKEN}" },
  },
});

await run({
  workflow: tier1Triage,
  inputs: {
    repo: "https://github.com/acme/inventory-svc.git",
    incident: {
      description: "Customer reports duplicate inventory items in the catalog.",
      successCriteria: ["dedup logic in place", "tests cover collision case"],
    },
    runbook: "./runbooks/duplicate-inventory.md",
    notes: ["./oncall-notes/2026-05-20.md", "./oncall-notes/2026-05-19.md"],
    refs: [
      "https://github.com/acme/inventory-svc/issues/4231",
      "https://acme.notion.site/duplicate-inventory-postmortem",
    ],
    skills: ["incident-triage", "tdd"],
    ghToken: "GITHUB_TOKEN",
    slackThread: { channel: "C0DUPS", ts: "1700000000.000" },
  },
  options: {
    profiles,
    tools,
    defaultSandbox: vercel(),
  },
});
```

**What you get.**

- Sandcastle clones the repo into an isolated worktree, mounts it into a Vercel Firecracker VM
- `runbook` and `notes` are staged and copied into the sandbox alongside the repo
- `refs` are fetched, content stored as artifacts, paths exposed in the prompt prelude
- `slackThread` is fetched by your custom materializer
- `skills` mount at `/sandcastle/.skills/incident-triage` and `.../tdd`
- `GITHUB_TOKEN` is set in the sandbox env and redacted from every log
- `tools.github` materializes a `.mcp.json` so Claude Code can use the GitHub MCP server
- `classify` and `scan-repo` run in parallel; `propose-fix` waits on both via glob/path lookups; `apply-and-pr` runs last with creds + tool access

Run state lives in `~/.stellar-orchestrator/runs/<runId>/` for inspection.

---

## Where to go next

- **[inputs.md](./inputs.md)** — typed shape of every input kind, gotchas
- **[../README.md](../README.md)** — orchestration patterns (sequence/parallel/route/loop/supervisor), profiles, tools, sandboxes
- **[../examples/](../examples/)** — runnable versions of recipes 1, 3, and 4
