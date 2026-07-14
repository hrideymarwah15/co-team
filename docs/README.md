# Co-Team — Technical PRD

> Version: 0.2.0 · VS Code Extension (TypeScript) · Multi-Agent AI System

Co-Team is a VS Code extension that routes software-engineering tasks through a sequentially-composed pipeline of specialised LLM agents. A complexity classifier selects the minimum viable agent set per request, compresses inter-agent context to 80–200 tokens per hop, and enforces a quality gate before writing any files to disk.

**This document is the canonical technical reference.** Every interface, data contract, behavioral rule, and extension point is described precisely so that any LLM or engineer can reason about, debug, or extend the system without reading source code.

---

## Table of Contents

1. [Overview](#overview)
2. [System Architecture](#system-architecture)
3. [Data Contracts](#data-contracts)
4. [The Pipeline — Step-by-Step](#the-pipeline--step-by-step)
5. [Complexity Classifier](#complexity-classifier)
6. [Agents](#agents)
7. [Modes](#modes)
8. [Providers](#providers)
9. [Feedback Loop](#feedback-loop)
10. [Learning Engine](#learning-engine)
11. [Self-Modification Engine](#self-modification-engine)
12. [Executor — File Operations](#executor--file-operations)
13. [Memory](#memory)
14. [Setup](#setup)
15. [Commands](#commands)
16. [Settings](#settings)
17. [Source Architecture](#source-architecture)

---

## Overview

| Property | Value |
|---|---|
| **Version** | 0.2.0 |
| **Platform** | VS Code Extension (TypeScript, ESM) |
| **Minimum VS Code** | 1.95+ |
| **Hard dependency** | GitHub Copilot Chat extension (provides `vscode.lm` API) |
| **Language** | TypeScript 5.x, strict mode |
| **LLM providers** | 3: GitHub Copilot (`vscode.lm`), OpenRouter (REST), Ollama (REST) |
| **Agent roles** | 6: planner, coder, designer, docs, business, executive |
| **Routing modes** | 5: turbo, balanced, full, free, local |
| **Complexity levels** | 4: turbo, simple, medium, complex |
| **Max agent calls** | 6 (complex mode) + up to 3 feedback-loop retries per agent |
| **File writing API** | `vscode.workspace.fs.writeFile` — writes real files to workspace on disk |

---

## System Architecture

```
User Input (sidebar webview)
        │
        ▼
CoTeamViewProvider          ← VS Code WebviewViewProvider
        │  postMessage()
        ▼
Orchestrator.run(task)
        │
        ├─ 1. WorkspaceScanner.scan()           → WorkspaceData
        │       └─ Compressor.buildWorkspaceContext() → ~800 tokens string
        │
        ├─ 2. ModelRouter.analyzeComplexity()   → Complexity
        │       └─ ModelRouter.getRequiredAgents() → AgentRole[]
        │
        ├─ 3. LearningEngine.getRecommendedAgents()  → optional hint
        │
        ├─ 4. Agent pipeline (sequential)
        │       planner → coder → designer → docs → business
        │       Each: BaseAgent.run() → AgentResult
        │             └─ ModelRouter.send() → LLMResponse
        │             └─ FeedbackLoop.validateAgent() → auto-retry up to 2x
        │             └─ Compressor.compressAgentOutput(output, N tokens)
        │                   → compressed summary stored in context.conversationHistory
        │
        ├─ 5. Executive.summarize(task, results)    → full build plan string
        │       └─ Reads full coder output + compressed summaries of others
        │       └─ Enforces QUALITY_ENFORCEMENT rules (15 mandatory checks)
        │       └─ Must produce ## FILES_TO_CREATE section
        │
        ├─ 6. Executor.execute(buildPlan)           → ExecutionResult
        │       └─ Parses [relative/path] file blocks
        │       └─ vscode.workspace.fs.createDirectory()
        │       └─ vscode.workspace.fs.writeFile()
        │
        ├─ 7. FeedbackLoop.analyze(results, execution, summary, iteration)
        │       └─ If needsRetry && iteration < 3 → re-run failed agents → repeat from 5
        │
        ├─ 8. LearningEngine.recordRun(RunMetrics)
        │
        └─ 9. Memory.store(task, results, summary, usage, mode, complexity, qualityScore)
```

---

## Data Contracts

All interfaces are defined in `src/providers/types.ts` and `src/agents/base.ts`.

### LLMMessage
```typescript
interface LLMMessage {
  role: 'user' | 'assistant' | 'system';
  content: string;
}
```

### LLMResponse
```typescript
interface LLMResponse {
  text: string;         // Raw model output
  inputTokens: number;
  outputTokens: number;
  model: string;        // Exact model ID used
  provider: string;     // 'copilot' | 'openrouter' | 'ollama'
}
```

### LLMProvider (interface all providers implement)
```typescript
interface LLMProvider {
  name: string;
  send(messages: LLMMessage[], opts?: SendOptions): Promise<LLMResponse>;
  available(): Promise<boolean>;
}

interface SendOptions {
  maxTokens?: number;
  temperature?: number;
  preferredModel?: string;  // Overrides router selection for this call
}
```

### AgentResult
```typescript
interface AgentResult {
  role: AgentRole;          // 'planner' | 'coder' | 'designer' | 'docs' | 'business'
  output: string;           // Full raw LLM response
  keyInsights: string[];    // Extracted bullet points (for Executive context)
  executiveSummary: string; // Content after role-specific summary key (e.g., PLANNER_SUMMARY)
  summaryKey: string;       // e.g., 'PLANNER_SUMMARY', 'DEV_SUMMARY'
  timestamp: number;        // Unix ms
  tokens: { input: number; output: number };
  model: string;
  provider: string;
  retryCount: number;       // 0–2, incremented on FeedbackLoop auto-retry
  validationErrors: number;
}
```

### TaskContext (passed through agent pipeline)
```typescript
interface TaskContext {
  task: string;
  conversationHistory: AgentResult[];  // Grows as each agent completes
  workspaceContext?: string;           // Compressed workspace snapshot (~800 tokens)
}
```

### TokenUsage
```typescript
interface TokenUsage {
  input: number;
  output: number;
  copilotTokens: number;
  freeTokens: number;
  localTokens: number;
  calls: number;
}
```

### Complexity / Mode
```typescript
type Complexity = 'turbo' | 'simple' | 'medium' | 'complex';
type Mode       = 'turbo' | 'balanced' | 'full' | 'free' | 'local';
```

### AgentModelConfig (per-agent model override)
```typescript
interface AgentModelConfig {
  planner?:   string;   // Model ID or 'auto'
  coder?:     string;
  designer?:  string;
  docs?:      string;
  business?:  string;
  executive?: string;
}
```

### ExecutionResult
```typescript
interface ExecutionResult {
  executed: boolean;
  files: FileOperation[];
  errors: string[];
  deleted: string[];
}

interface FileOperation {
  filePath: string;              // Relative path from workspace root
  action: 'create' | 'edit' | 'delete';
  content: string;
}
```

### OrchestrationResult (returned to webview)
```typescript
interface OrchestrationResult {
  task: string;
  agentResults: AgentResult[];
  summary: string;              // Full executive build plan output
  execution: ExecutionResult;
  tokenUsage: TokenUsage;
  mode: string;
  complexity: string;
  qualityScore: number;         // 0–100, computed by FeedbackLoop
  feedbackIterations: number;   // 0–2
  learningInsights: string[];   // Human-readable tips from LearningEngine
}
```

### ProgressEvent (streamed to UI during execution)
```typescript
type WorkflowStep = 
  'scanning' | 'planning' | 'agents' | 'storing' | 
  'executive' | 'executing' | 'validating' | 'retrying' | 
  'learning' | 'done';

interface ProgressEvent {
  step: WorkflowStep;
  role?: AgentRole | 'executive' | 'executor' | 'scanner' | 'feedback' | 'learning';
  message: string;
  completedAgents: AgentRole[];
  tokensSoFar?: TokenUsage;
}
```

---

## The Pipeline — Step-by-Step

### Step 1 — Workspace Scan (`WorkspaceScanner`)

- Reads currently open editor documents and the directory tree of the first workspace folder.
- Scores files for relevance to the user's task using keyword overlap.
- `Compressor.buildWorkspaceContext(structure, relevantFiles, 800)` produces a ≤800-token string injected into every agent's prompt as read-only context.
- Failures are caught and logged; the pipeline continues without workspace context.

### Step 2 — Complexity Analysis (`ModelRouter.analyzeComplexity`)

The classifier uses **word count + keyword scoring** on the raw task string:

| Output | Condition |
|--------|-----------|
| `turbo` | `words < 12` AND `simpleScore > 0` AND `complexScore === 0` |
| `complex` | `complexScore >= 2` OR `words > 60` OR `buildScore >= 3` |
| `medium` | `buildScore >= 1` OR `words > 25` |
| `simple` | fallthrough |

**Signal keyword sets:**
- `buildSignals`: build, create, implement, generate, make, code, write, app, api, website, component, function, class, module, service
- `complexSignals`: full-stack, fullstack, microservice, architecture, system, database, auth, deploy, multi, complex, integrate, migrate, redesign
- `simpleSignals`: fix, bug, typo, rename, refactor, update, change, add, remove, delete, move, simple, quick

Mode overrides: `mode === 'turbo'` forces `turbo`; `mode === 'full'` forces `complex`.

### Step 3 — Agent Selection

```
turbo   → [] (no specialist agents, executive does everything in one call)
simple  → ['planner', 'coder']
medium  → ['planner', 'coder', 'designer']
complex → ['planner', 'coder', 'designer', 'docs', 'business']
```

`Executive` always runs after the specialist agents regardless of complexity.

### Step 4 — Agent Pipeline Execution

Agents run **sequentially** (not in parallel):

1. **Planner** runs first (if required).
2. **Specialist agents** (coder, designer, docs, business) run in order.
3. After each agent completes, its `AgentResult` is appended to `context.conversationHistory`.
4. The next agent receives compressed summaries (`Compressor.compressAgentOutput`) of all prior results — **not** raw outputs.
5. If **coder fails**, the pipeline throws immediately. All other agent failures are non-fatal (logged, skipped).

Each `BaseAgent.run()` call:
- Builds a prompt: system rules + agent-specific prompt + workspace context + prior agent summaries + task.
- Calls `ModelRouter.send(messages, role, opts)`.
- Validates output with `FeedbackLoop.validateAgent(output, role)`.
- If critical validation errors found and `retryCount < 2`: appends correction context and retries.
- Returns `AgentResult`.

### Step 5 — Executive Synthesis

`Executive.summarize(task, results, modelOverride?)`:
- Receives **full raw coder output** (no truncation).
- Receives **compressed planner output** (≤500 tokens).
- Receives **compressed designer/docs/business outputs** (≤300 tokens each).
- Prepends `QUALITY_ENFORCEMENT` block (15 mandatory output rules).
- Sends single LLM call to produce `## FILES_TO_CREATE` section.

**QUALITY_ENFORCEMENT** rules enforced on the Executive's output:
1. Must output `## FILES_TO_CREATE` section.
2. Each file starts with `[relative/path]` on its own line — no markdown fences around content.
3. Every file must be complete — no `// TODO`, `// implement here`, ellipsis.
4. `package.json` must list every dependency imported in any file.
5. Use TypeScript unless the user explicitly asked for JavaScript.
6. React: use `createRoot` from `react-dom/client`, never `ReactDOM.render`.
7. Express: always include `cors`, `helmet`, `express-rate-limit` middleware and an error handler.
8. OpenAI: use `new OpenAI()` from openai v4+, never `Configuration/OpenAIApi`.
9. Stripe: use PaymentIntents API, never the Charges API.
10. All secrets via `process.env`; include `.env.example` with placeholder values.
11. Include `.gitignore` covering `node_modules/`, `dist/`, `.env`, `*.log`.
12. Include `README.md` with setup instructions.
13. Component names in imports must match export names exactly.
14. Every API endpoint called by the frontend must exist in the backend code.
15. Use modern ES2022+ syntax: optional chaining, nullish coalescing, async/await.

**Turbo mode** skips the specialist agents entirely and calls `Executive.turboSynthesize(task, workspaceContext)` — a single-shot call with only the system rules, executive prompt, quality enforcement, and the task itself.

### Step 6 — Feedback Loop & Retry (up to 3 iterations)

After each Executive + Executor cycle:

`FeedbackLoop.analyze(results, execution, summary, iteration)` returns `FeedbackResult`:
- `qualityScore: number` (0–100)
- `needsRetry: boolean`
- `retryAgents: AgentRole[]`
- `correctionContext: string` (error description appended to task for retry)
- `errors: Array<{ type: string; severity: 'critical' | 'warning' }>`

If `needsRetry && iteration < 3`, failed agents are re-run with the corrected task, and the Executive re-synthesizes.

### Step 7 — File Execution (`Executor`)

`Executor.execute(executiveOutput)`:
- Parses `## FILES_TO_CREATE` section via regex.
- Each file block: `[relative/path]\n<content until next [path] or end>`.
- Also parses `## FILES_TO_DELETE` section.
- For each path: sanitises (no `..`, no absolute paths), creates parent directories, writes file.
- Uses `vscode.workspace.fs.writeFile` — official VS Code FileSystem API.
- Determines `action: 'create'` or `'edit'` by calling `vscode.workspace.fs.stat` first.

### Step 8 — Learning & Memory

`LearningEngine.recordRun(RunMetrics)` stores per-run data (task type, agents used, quality score, duration, token usage, errors) to disk in the extension's global storage path.

`Memory.store(...)` persists task history and `AgentResult[]` arrays across sessions via VS Code `globalState`.

---

## Complexity Classifier

```
Input: task string (natural language)

1. Normalise: task.toLowerCase()
2. Count words: task.split(/\s+/).length
3. Score signal sets (keyword intersection counts):
   - buildScore   = count(buildSignals   ∩ words-in-task)
   - complexScore = count(complexSignals ∩ words-in-task)
   - simpleScore  = count(simpleSignals  ∩ words-in-task)
4. Apply rules in priority order:
   turbo   if words < 12 && simpleScore > 0 && complexScore === 0
   complex if complexScore >= 2 || words > 60 || buildScore >= 3
   medium  if buildScore >= 1 || words > 25
   simple  (default)
```

---

## Agents

### Token Budgets (hard-coded in `src/agents/base.ts`)

| Role | Max Prompt Tokens | Max Output Tokens | Context Per Prior Agent |
|------|-------------------|-------------------|-------------------------|
| planner | 2,000 | 4,096 | 100 |
| coder | 3,500 | **8,192** | 200 |
| designer | 2,000 | 4,096 | 100 |
| docs | 2,000 | 4,096 | 100 |
| business | 1,500 | 2,048 | 80 |

### Summary Keys (used to extract Executive-facing summaries from output)

| Role | Summary Key |
|------|-------------|
| planner | `PLANNER_SUMMARY` |
| coder | `DEV_SUMMARY` |
| designer | `DESIGN_SUMMARY` |
| docs | `DOC_SUMMARY` |
| business | `BIZ_SUMMARY` |

The `BaseAgent` looks for the summary key in the model output and extracts the text after it as `executiveSummary`. This is what gets compressed and passed to subsequent agents.

### Agent Prompts (Runtime-Loaded)

Prompts are **not hard-coded**. `promptLoader.ts` reads `agents.md` from the extension's install directory at runtime on every orchestration run (`clearPromptCache()` is called before each run). This allows hot-reload of agent behavior by editing `agents.md`.

Section structure of `agents.md` expected by `promptLoader`:
- `## SYSTEM RULES` → `prompts.systemRules`
- `## 1. PLANNER AGENT` → `prompts.agents.planner`
- `## 2. CODING AGENT` → `prompts.agents.coder`
- `## 3. DESIGN / VIBE AGENT` → `prompts.agents.designer`
- `## 4. DOCUMENTATION AGENT` → `prompts.agents.docs`
- `## 5. BUSINESS / STRATEGY AGENT` → `prompts.agents.business`
- `## 6. EXECUTIVE HEAD` → `prompts.agents.executive`

### Agent Validation (FeedbackLoop.validateAgent)

Before returning an `AgentResult`, `BaseAgent` calls `FeedbackLoop.validateAgent(output, role)`. If **critical** severity errors are found and `retryCount < 2`, the agent retries with a correction prompt that includes the error description. Up to **2 automatic retries per agent call**.

---

## Modes

| Mode | Complexity Override | Provider Strategy | Agent Set |
|------|---------------------|-------------------|-----------|
| `turbo` | Always `turbo` | Copilot first | Executive only (1 call) |
| `balanced` | Detected | Free/local first → Copilot as last resort | By complexity |
| `full` | Always `complex` | Copilot first | All 5 specialists + Executive |
| `free` | Detected | OpenRouter free tier only — **no Copilot fallback** | By complexity |
| `local` | Detected | Ollama only — **no Copilot fallback** | By complexity |

**Important:** In `balanced` mode the router tries Ollama → OpenRouter → Copilot in that order. Copilot is the last resort, not the default, to preserve the user's Copilot token quota.

---

## Providers

### GitHub Copilot (`src/providers/copilot.ts`)

- Uses VS Code's `vscode.lm` API: `vscode.lm.selectChatModels({ vendor: 'copilot' })`.
- Sends messages via `model.sendRequest(messages, opts, cancellationToken)`.
- `available()`: resolves to `true` if `vscode.lm.selectChatModels` returns at least one model.
- Token tracking: counts via `response.usage.inputTokens` / `response.usage.outputTokens`.
- **Available model IDs (as of v0.2.0):**
  - `claude-opus-4.6`, `claude-4.5-sonnet`, `gpt-4o`, `gpt-4o-mini`, `o1-mini`

### OpenRouter (`src/providers/openrouter.ts`)

- REST API: `POST https://openrouter.ai/api/v1/chat/completions`
- Auth header: `Authorization: Bearer <coTeam.openRouterApiKey>`
- `available()`: checks if the API key is set in VS Code settings.
- Response parsed from `data.choices[0].message.content`.
- **Default free models:**
  - `google/gemini-2.5-flash:free`
  - `deepseek/deepseek-r1:free`
  - `qwen/qwen-2.5-72b-instruct:free`
  - `meta-llama/llama-3.3-70b-instruct:free`
  - `google/gemini-2.0-flash-exp:free`
  - `mistralai/mistral-small-3.1-24b-instruct:free`

### Ollama (`src/providers/ollama.ts`)

- REST API: `POST {ollamaEndpoint}/api/chat` (default: `http://localhost:11434`)
- `available()`: HEAD request to `/api/tags` with 2s timeout.
- Model auto-detection: if `coTeam.ollamaModel` is blank, queries `/api/tags` and picks the first available from the preferred list.
- **Preferred models (in order):** `kimi-k2.5-thinking`, `deepseek-coder-v2`, `qwen2.5-coder:7b`, `codellama:13b`

### ModelRouter (`src/providers/router.ts`)

Determines which provider to use per agent call. Provider availability is cached for **60 seconds** to avoid slow repeated HTTP probes.

**Routing logic by mode:**

```
turbo / full:
  → Try Copilot first
  → If unavailable, try OpenRouter
  → If unavailable, try Ollama

balanced:
  → Try Ollama first
  → If unavailable, try OpenRouter
  → If unavailable, try Copilot  ← Copilot is last resort

free:
  → OpenRouter only (no fallback to Copilot)

local:
  → Ollama only (no fallback to Copilot)
```

`ModelRouter.send(messages, role, opts)` accepts `opts.preferredModel` to override the selected model for a single call (used by `AgentModelConfig` per-agent overrides).

---

## Feedback Loop

`FeedbackLoop` (`src/feedback/feedbackLoop.ts`) provides two functions:

### `FeedbackLoop.validateAgent(output, role) → ValidationResult`

Called inside `BaseAgent.run()` after each LLM response. Checks role-specific structure requirements:
- **planner**: must contain `## Objective`, `## Technology Stack`, `## File Structure`, `PLANNER_SUMMARY`
- **coder**: must contain `## Technical Solution`, `## Code`, `DEV_SUMMARY`
- **designer**: must contain `## Design Direction`, `DESIGN_SUMMARY`
- **docs**: must contain `## Documentation`, `DOC_SUMMARY`
- **business**: must contain `## Strategic Insight`, `BIZ_SUMMARY`

Severity levels: `critical` (triggers retry) or `warning` (logged only).

### `FeedbackLoop.analyze(results, execution, summary, iteration) → FeedbackResult`

Called after each Executive + Executor cycle. Computes `qualityScore` based on:
- Number of files created vs expected
- Presence of `FILES_TO_CREATE` in summary
- Agent output quality scores
- Execution errors

If `qualityScore < threshold` and `iteration < 3`, sets `needsRetry = true` and populates `retryAgents` and `correctionContext`.

---

## Learning Engine

`LearningEngine` (`src/learning/learningEngine.ts`) runs unsupervised optimization using historical run data.

### `classifyTask(task) → TaskType`

Classifies a task string into a category (e.g., `'frontend'`, `'backend'`, `'fullstack'`, `'fix'`, `'docs'`).

### `getRecommendedAgents(taskType, complexity) → AgentRole[]`

Returns agent roles that have historically produced higher quality scores for a given task type and complexity combination. Used as a soft hint in Orchestrator.

### `getPredictedErrors(taskType) → string[]`

Returns common error types seen for a given task type from historical data, enabling the Executive to produce pre-emptive correction guidance.

### `recordRun(RunMetrics)`

```typescript
interface RunMetrics {
  id: string;               // 'run_${Date.now()}'
  timestamp: number;
  task: string;
  taskType: string;
  complexity: Complexity;
  mode: Mode;
  qualityScore: number;
  tokenUsage: TokenUsage;
  agentsUsed: AgentRole[];
  agentsSkipped: AgentRole[];
  modelsUsed: Record<string, string>;   // role → model ID
  providersUsed: Record<string, string>;
  errors: string[];
  retryCount: number;
  executionSuccess: boolean;
  filesCreated: number;
  durationMs: number;
}
```

Persisted to `{extensionGlobalStoragePath}/learning.json`.

### `getInsights() → Insight[]`

Returns human-readable strings summarising observed patterns (e.g., "DeepSeek R1 produces higher quality for backend tasks than GPT-4o-mini"). Surface these in `OrchestrationResult.learningInsights`.

---

## Self-Modification Engine

`SelfModEngine` (`src/selfmod/selfmod.ts`) allows Co-Team to analyse its own source code and propose patches.

**Invocation:**
```
Command Palette → "Co-Team: Self-Improve"
Optional focus area: 'orchestrator' | 'agents' | 'providers' | 'executor' | (blank = auto)
```

**Output:** `SelfModSuggestion[]`
```typescript
interface SelfModSuggestion {
  filePath: string;       // Relative path to the source file being improved
  problem: string;        // Human-readable description of the issue
  currentCode: string;    // The existing code block
  proposedCode: string;   // The replacement code block
  rationale: string;      // Why this change improves the system
}
```

**Safety contract:** No file is modified without explicit user approval. The UI presents each suggestion as a diff; the user must click "Apply" per suggestion.

**Mechanism:** The engine reads the source files for the given focus area, concatenates them into an LLM prompt, and asks the model to identify concrete, actionable improvement patches. The model is instructed to return structured `SelfModSuggestion[]` JSON.

---

## Executor — File Operations

`Executor.execute(executiveOutput: string): Promise<ExecutionResult>`

### Parsing Logic

1. Finds `## FILES_TO_CREATE` header in the executive output string.
2. Scans line by line for `[relative/path]` blocks (regex: `/^\[([^\]]+)\]$/`).
3. Collects all lines between consecutive `[path]` markers as file content.
4. Also finds `## FILES_TO_DELETE` and collects `[path]` entries for deletion.

### Path Sanitisation (applied to every path before write/delete)

- Replace `\` with `/`
- Strip leading `/` characters (reject absolute paths)
- Strip leading `./`
- Reject paths containing `..` (directory traversal)
- Reject empty paths, `/`, `.`

### Write Sequence

```
for each FileOperation op:
  fileUri = vscode.Uri.joinPath(workspaceFolders[0].uri, op.filePath)
  parentUri = ... (parent directory)
  await vscode.workspace.fs.createDirectory(parentUri)     // mkdir -p
  await vscode.workspace.fs.writeFile(fileUri, encode(op.content))
  op.action = stat(fileUri) succeeds before write → 'edit', else → 'create'
```

### After Execution

A VS Code information message is shown: `"Co-Team: Created N file(s): path1, path2, ..."` with an "Open Files" button. The sidebar webview displays a `FILES CREATED` panel listing all operations with `+` (create) or `~` (edit) icons.

---

## Memory

`Memory` (`src/memory/memory.ts`) persists data to VS Code `globalState` (survives extension restarts).

Stores per-run:
- `task: string`
- `results: AgentResult[]` (full agent outputs)
- `summary: string` (executive output)
- `tokenUsage: TokenUsage`
- `mode: string`
- `complexity: string`
- `qualityScore: number`

Used by the webview to display conversation history and allow users to reference previous tasks.

---

## Setup

### Prerequisites

- VS Code **1.95+**
- **GitHub Copilot Chat** extension — installed and signed in

### Steps

**1. Install Co-Team**

Search "Co-Team" in the Extensions panel, or install via VSIX:

```bash
code --install-extension co-team-0.2.0.vsix
```

**2. Open the Sidebar**

Click the Co-Team robot icon in the Activity Bar, or run `Co-Team: Open Panel` from the Command Palette (`⌘⇧P`).

**3. (Optional) Add OpenRouter Key**

Run `Co-Team: Set OpenRouter API Key` and paste your key from [openrouter.ai/keys](https://openrouter.ai/keys). Free tier is available.

**4. (Optional) Start Ollama**

For fully local inference:

```bash
ollama serve
ollama pull deepseek-coder-v2
```

**5. Pick Your Mode**

Set `coTeam.mode` in VS Code Settings. Start with `balanced`.

---

## Commands

| Command ID | Label | Description |
|------------|-------|-------------|
| `coTeam.start` | Co-Team: Open Panel | Opens the sidebar webview |
| `coTeam.setApiKey` | Set OpenRouter API Key | Stores key in global VS Code settings (password field) |
| `coTeam.selfImprove` | Self-Improve | Runs SelfModEngine, shows patch suggestions for user approval |

---

## Settings

| Key | Type | Default | Description |
|-----|------|---------|-------------|
| `coTeam.mode` | `string` | `balanced` | Routing mode: `turbo` \| `balanced` \| `full` \| `free` \| `local` |
| `coTeam.openRouterApiKey` | `string` | `""` | OpenRouter API key — stored in global settings, never committed |
| `coTeam.ollamaEndpoint` | `string` | `http://localhost:11434` | Ollama REST API base URL |
| `coTeam.ollamaModel` | `string` | `""` | Preferred Ollama model ID — blank for auto-detect from `/api/tags` |

```jsonc
// .vscode/settings.json
{
  "coTeam.mode": "balanced",
  "coTeam.openRouterApiKey": "sk-or-...",
  "coTeam.ollamaEndpoint": "http://localhost:11434",
  "coTeam.ollamaModel": "deepseek-coder-v2"
}
```

---

## Source Architecture

```
src/
├── extension.ts              # activate(): registers sidebar, commands, status bar
├── orchestrator.ts           # Orchestrator.run() — full pipeline, feedback loop, learning
├── promptLoader.ts           # loadPrompts(extensionPath): reads agents.md at runtime
│
├── agents/
│   └── base.ts               # BaseAgent — token-budgeted, provider-routed, auto-retry
│
├── context/
│   ├── workspace.ts          # WorkspaceScanner.scan() → WorkspaceData
│   └── compressor.ts         # Compressor.buildWorkspaceContext() / compressAgentOutput()
│
├── executive/
│   └── executive.ts          # Executive.summarize() / turboSynthesize()
│                             # Enforces QUALITY_ENFORCEMENT rules, produces FILES_TO_CREATE
│
├── executor/
│   └── executor.ts           # Executor.execute() — parses, sanitises, writes files to disk
│
├── feedback/
│   └── feedbackLoop.ts       # FeedbackLoop.validateAgent() / analyze()
│
├── learning/
│   └── learningEngine.ts     # LearningEngine — unsupervised optimization from run history
│
├── memory/
│   └── memory.ts             # Memory.store() / get() — VS Code globalState persistence
│
├── providers/
│   ├── copilot.ts            # CopilotProvider — vscode.lm API adapter
│   ├── openrouter.ts         # OpenRouterProvider — REST API adapter
│   ├── ollama.ts             # OllamaProvider — local REST API adapter
│   ├── router.ts             # ModelRouter — complexity analysis, provider selection
│   └── types.ts              # All shared interfaces and type definitions
│
├── selfmod/
│   └── selfmod.ts            # SelfModEngine.analyze() — reads own source, proposes patches
│
└── webview/
    └── CoTeamViewProvider.ts # Sidebar: WebviewViewProvider, message passing, progress stream
```

### Key Invariants

1. **No agent sees another agent's full output.** Only compressed summaries (80–200 tokens) flow between agents. The Executive is the only exception — it receives the **full coder output** plus compressed summaries of all others.
2. **Copilot tokens are conserved.** In `balanced`, `free`, and `local` modes, the router prefers Ollama and OpenRouter before touching Copilot.
3. **No file is written without an explicit `## FILES_TO_CREATE` section** in the executive output. The Executor returns early with an error if the section is absent.
4. **No path traversal.** The Executor rejects any path containing `..` or starting with `/`.
5. **Agent prompts are runtime-loaded.** Editing `agents.md` takes effect on the next run without recompiling the extension.
6. **All retries are bounded.** Maximum 2 retries per agent call; maximum 3 feedback-loop iterations per orchestration run.

---

## Troubleshooting

| Problem | Likely cause | Fix |
|---------|-------------|-----|
| "No ## FILES_TO_CREATE marker found" | Executive output malformed | Use a concrete build task, not an advisory question |
| "No workspace folder open" | Extension Host launched without a folder | File → Open Folder in the Extension Host window |
| Agent output rejected / retry loop | Structurally invalid LLM response | Check Debug Console logs; try `turbo` mode for simpler tasks |
| Ollama not detected | Ollama not running | Run `ollama serve` in a terminal |
| OpenRouter 401 | API key missing or wrong | Run `Co-Team: Set OpenRouter API Key` |
| Model not available on Copilot | Copilot Chat extension not signed in | Sign in to GitHub Copilot in VS Code |
| Self-improvement patch not applied | User must explicitly approve | Click "Apply" next to the suggestion |

---

*Co-Team v0.2.0 — Requires GitHub Copilot Chat*  
*Prompt source of truth: `agents.md` (root of the extension directory)*
