# Co-Team — Complete Codebase Knowledge Document

> **Generated:** May 30, 2026  
> **Version:** 0.4.0  
> **Type:** VS Code Extension (TypeScript, CommonJS)  
> **Repository:** https://github.com/hrideymarwah15/Capstone_project.git  

---

## Table of Contents

1. [Project Overview](#1-project-overview)
2. [Architecture & Pipeline](#2-architecture--pipeline)
3. [Core Entry Point: extension.ts](#3-core-entry-point-extensionts)
4. [Orchestrator: The Brain](#4-orchestrator-the-brain)
5. [Super Controller: Master Intelligence](#5-super-controller-master-intelligence)
6. [Base Agent System](#6-base-agent-system)
7. [Code Critic](#7-code-critic)
8. [Agent Selection Optimizer](#8-agent-selection-optimizer)
9. [Provider System & Routing](#9-provider-system--routing)
10. [Executive & Executive Audit](#10-executive--executive-audit)
11. [Executor](#11-executor)
12. [Context Management](#12-context-management)
13. [Memory Systems](#13-memory-systems)
14. [Learning Systems](#14-learning-systems)
14.5 [Perception Layer](#145-perception-layer)
15. [Feedback Loop](#15-feedback-loop)
16. [Critic System](#16-critic-system)
17. [Self-Reflection Engine](#17-self-reflection-engine)
18. [Self-Modification Engine](#18-self-modification-engine)
19. [Deployment Engine](#19-deployment-engine)
20. [Webview UI](#20-webview-ui)
21. [Prompt Loading System](#21-prompt-loading-system)
22. [Runtime Systems](#22-runtime-systems)
23. [Configuration & Commands](#23-configuration--commands)
24. [Data Flow Summary](#24-data-flow-summary)

---

## 1. Project Overview

Co-Team is a **VS Code extension** that implements a **multi-agent AI software engineering system**. It routes software-engineering tasks through a pipeline of specialized LLM agents (Planner, Coder, Designer, Docs, Business) and an Executive that synthesizes their outputs into actual file creations in the user's workspace.

### Key Value Proposition

- **100% Free/Local**: Uses only OpenRouter (free tier) and Ollama (local) — no paid API keys needed
- **Self-Improving**: Reads and modifies its own source code
- **Unsupervised Learning**: Tracks performance across runs, optimizes agent selection and model choice
- **5 Operating Modes**: Turbo, Balanced, Full, Free, Local
- **2 LLM Providers**: OpenRouter (free tier), Ollama (local)

### File Count: ~40 TypeScript source files across 18 directories

---

## 2. Architecture & Pipeline

```
User Input (sidebar webview)
        │
        ▼
CoTeamViewProvider          ← VS Code WebviewViewProvider
        │  postMessage()
        ▼
Orchestrator.run(task)
        │
        ├─ 0. Super Controller decides strategy
        ├─ 1. WorkspaceScanner.scan()           → WorkspaceData
        ├─ 2. Complexity Analysis               → Complexity
        ├─ 3. Knowledge Retrieval               → Augmented context
        ├─ 4. Agent pipeline (parallel)
        │       planner → coder → designer → docs → business
        │       Each: BaseAgent.run() → AgentResult
        ├─ 5. Code Critic                       → Pre-executive validation
        ├─ 6. Critic & Debate System            → Reviews
        ├─ 7. Executive Synthesis               → Build plan
        ├─ 8. Self-Reflection                   → Quality analysis
        ├─ 9. Feedback Loop                     → Retry up to 3x
        ├─ 10. Executive Audit                  → Production readiness
        ├─ 11. Executor.execute()               → Write files
        ├─ 12. Learning Engine                  → Record metrics
        └─ 13. Memory Store                     → Persist session
```

### Execution Modes

| Mode | Complexity | Agents | Providers |
|------|-----------|--------|-----------|
| Turbo | Always turbo | Executive only (1 LLM call) | Ollama→OpenRouter fallback |
| Balanced | Auto-detected | Varies by complexity | Ollama→OpenRouter fallback |
| Full | Always complex | All 5 + Executive | Ollama→OpenRouter fallback |
| Free | Auto-detected | Varies by complexity | OpenRouter only |
| Local | Auto-detected | Varies by complexity | Ollama only |

---

## 3. Core Entry Point: extension.ts

**Location:** `src/extension.ts`  
**Purpose:** VS Code extension activation/deactivation.

### Exports
- `activate(context: vscode.ExtensionContext)` — Called when VS Code activates the extension
- `deactivate()` — Cleanup on deactivation

### What It Does

1. **Creates Memory** instance (persists conversation history)
2. **Creates CoTeamViewProvider** (sidebar webview + orchestrator)
3. **Registers the sidebar view** (`coTeam.sidebar`)
4. **Registers 5 commands:**
   - `coTeam.start` — Opens the sidebar panel
   - `coTeam.selfImprove` — Triggers self-modification analysis with optional focus input
   - `coTeam.setApiKey` — Prompts for and saves OpenRouter API key
   - `coTeam.systemStatus` — Shows diagnostics output (total runs, avg quality, success rate, latency, knowledge base stats, self-improvement recommendation)
   - `coTeam.gitSnapshot` — Creates a git tag snapshot for rollback
5. **Creates status bar item** showing current mode (e.g., `$(hubot) Co-Team [balanced]`)
6. **Updates status bar** when configuration changes

### Key Dependencies
- `CoTeamViewProvider` from `./webview/CoTeamViewProvider`
- `Memory` from `./memory/memory`

---

## 4. Orchestrator: The Brain

**Location:** `src/orchestrator.ts` (676 lines)  
**Purpose:** Central orchestration engine — manages the entire multi-agent pipeline.

### Class: `Orchestrator`

**Properties (25+):**
- `router: ModelRouter` — Provider routing
- `scanner: WorkspaceScanner` — Workspace analysis
- `executive: Executive` — Build plan synthesis
- `executor: Executor` — File writing
- `selfMod: SelfModEngine` — Self-improvement
- `superController: SuperController` — Master intelligence
- `knowledgeStore: KnowledgeStore` — Pattern storage
- `gitManager: GitManager` — Git operations
- `processManager: ProcessManager` — Process lifecycle
- `mcpBridge: MCPBridge` — External tool connectivity
- `learningEngine: LearningEngine` — Run metrics
- `criticSystem: CriticSystem` — Review layer
- `reflectionEngine: SelfReflectionEngine` — Post-build analysis
- `agentOptimizer: AgentSelectionOptimizer` — Smart agent skipping
- `incrementalBuilder: IncrementalBuilder` — Changed-file-only builds
- `autoDebug: AutoDebugEngine` — Error recovery
- `projectMemory: ProjectMemory` — Cross-session knowledge
- `promptEvolution: PromptEvolutionEngine` — Prompt optimization
- `selfRoadmap: SelfRoadmapEngine` — Health/roadmap
- `toolLayer: ToolExecutionLayer` — Tool registry
- `codeCritic: CodeCritic` — Static code validation
- `auditEngine: ExecutiveAuditEngine` — Production readiness
- `retrievalEngine: RetrievalEngine` — Knowledge retrieval

### Methods

#### `run(task, onProgress?, modeOverride?, agentModels?) → OrchestrationResult`

The main pipeline method:
1. Reset usage and prompt cache
2. Determine mode and complexity
3. Get learning recommendations (task type, recommended agents, predicted errors)
4. Get project memory context
5. Get **Super Controller decision** (model selection, system enablement)
6. Trigger prompt evolution
7. **Scan workspace** (with fallback to project memory)
8. **Retrieve knowledge** (augment context with past solutions)
9. **Turbo mode**: Single LLM call via executive.turboSynthesize → execute → feedback → learn
10. **Multi-agent mode**:
    - Load prompts from agents.md
    - Run planner sequentially
    - Run specialist agents in **parallel** (Promise.allSettled)
    - **Code Critic** validates coder output before executive
    - **Critic System** reviews outputs
    - **Executive synthesis** with retry feedback loop (up to 3 iterations)
    - **Self-Reflection** on first iteration
    - **Executive Audit** — production readiness verification
11. Record metrics in learning engine
12. Index knowledge for future retrieval
13. Generate health report via self-roadmap
14. Return OrchestrationResult

#### `runSelfMod(focus?, onProgress?) → SelfModSuggestion[]`

Runs self-modification analysis on own source code.

### OrchestrationResult Interface
```typescript
{
    task: string;
    agentResults: AgentResult[];
    critiques: CritiqueResult[];
    summary: string;              // Executive build plan
    execution: ExecutionResult;
    tokenUsage: TokenUsage;
    mode: string;
    complexity: string;
    qualityScore: number;         // 0-100
    reflectionScore: number;      // 0-100
    feedbackIterations: number;   // 0-2
    debugIterations: number;
    learningInsights: string[];
    skipDecision?: SkipDecision;
    incrementalStats?: { changed: number; unchanged: number };
}
```

### Error Handling
- All non-critical failures are caught and logged (pipeline continues)
- Coder failure is fatal — throws immediately
- All enhanced AI engine initializations wrapped in try-catch with fallback to safe defaults
- The orchestrator has a **dual initialization** pattern: first attempt with extensionContext, fallback with undefined

---

## 5. Super Controller: Master Intelligence

**Location:** `src/superController.ts` (506 lines)  
**Purpose:** Central brain that coordinates all subsystems for optimal outcomes.

### Class: `SuperController`

**Constructor takes:**
- `LearningEngine` — For run history access
- `PromptEvolutionEngine` — For evolving prompts
- `SelfRoadmapEngine` — For health reports
- `ProjectMemory` — For project context
- Optional `ExtensionContext` — For persistence
- Optional config override

### Config (SuperControllerConfig)
```typescript
{
    minQualityThreshold: 60,          // Minimum quality to pass
    maxAutoRetries: 2,                 // Max retry attempts
    enableSelfImprovement: true,       // Auto self-improvement
    enableModelOptimization: true,     // Auto model rotation
    enableKnowledgeAugmentation: true, // Knowledge retrieval
    maxTokensPerBuild: 50_000,         // Max tokens per build
}
```

### Key Methods

#### `decide(task, currentMode) → ControllerDecision`

Analyzes task and returns:
- **mode**: turbo/simple/medium/complex/full
- **agentModels**: Optimal model per role based on performance history
- **enabledSystems**: Which subsystems to enable (critics, selfReflection, autoDebug, executiveAudit, codeCritic, knowledgeRetrieval)
- **reasoning**: Human-readable explanation

#### Complexity Analysis Logic
- **turbo** keywords: 'fix typo', 'rename', 'update text', 'change color', 'add comment' AND wordCount < 15
- **simple** keywords: 'add button', 'fix bug', 'update', 'change', 'remove' AND wordCount < 25
- **complex** keywords: 'build app', 'create project', 'full stack', 'saas', 'platform' OR wordCount > 50
- **full** keywords: 'enterprise', 'production', 'deploy', 'scale', 'startup'
- **default**: medium

#### `recordOutcome(task, decision, quality, tokens, latencyMs, modelsUsed) → { actions: string[] }`

After each build:
1. Records in run history (max 200 entries)
2. Updates model metrics (running averages)
3. If quality < threshold, evolves prompts
4. Every 10 runs: generates health report
5. Every 25 runs: triggers roadmap analysis

#### Model Selection (selectOptimalModels)
- 40% affinity score (model strengths match role needs)
- 30% historical quality per role
- 20% success rate
- 10% latency score
- Speed bonus for turbo/simple modes

#### Subsystem Selection by Complexity
- **turbo**: All disabled
- **simple**: autoDebug, executiveAudit, codeCritic enabled
- **medium**: All except critics disabled? No — critics, selfReflection, autoDebug, executiveAudit, codeCritic all enabled
- **complex/full**: All enabled

#### `shouldSelfImprove() → { should, reason }`
- Checks if quality is degraded (<50) or declining trend (>15 point drop)
- Requires 5+ runs of data

#### `getSystemState() → SystemState`
- Total runs, avg quality, avg latency, success rate
- Token budget, last health report, model performance

---

## 6. Base Agent System

**Location:** `src/agents/base.ts` (232 lines)  
**Purpose:** Generic agent that any specialist role can instantiate.

### Class: `BaseAgent`

#### Agent Roles
```typescript
type AgentRole = 'planner' | 'coder' | 'designer' | 'docs' | 'business';
```

#### Token Budgets Per Role
| Role | Prompt | Output | Context Per Agent |
|------|--------|--------|-------------------|
| planner | 2,000 | 4,096 | 100 |
| coder | 3,500 | 8,192 | 200 |
| designer | 2,000 | 4,096 | 100 |
| docs | 2,000 | 4,096 | 100 |
| business | 1,500 | 2,048 | 80 |

#### Summary Keys
| Role | Key |
|------|-----|
| planner | PLANNER_SUMMARY |
| coder | DEV_SUMMARY |
| designer | DESIGN_SUMMARY |
| docs | DOC_SUMMARY |
| business | BIZ_SUMMARY |

#### `run(task, context) → AgentResult`

1. Builds prompt with priority-ordered parts:
   - CORRECTIONS (priority 95) — from previous failed attempt
   - ROLE + rules + agent prompt (priority 100)
   - TASK (priority 90)
   - FORMAT with quality reminders (priority 80)
   - PREVIOUS AGENTS — compressed summaries (priority 60)
   - WORKSPACE context (priority 50)
2. Uses `Compressor.buildPrompt()` to fit within token budget
3. Calls ModelRouter.send()
4. Validates output via `FeedbackLoop.validateAgent()`
5. **Auto-retry**: Up to 2 retries if critical validation errors found
6. Extracts insights and summary from output via regex

#### Prompt Building Priority System
Higher priority content is included first and in full. Lower priority content gets compressed or truncated. The Compressor uses this to build the final prompt within budget.

---

## 7. Code Critic

**Location:** `src/agents/codeCritic.ts` (229 lines)  
**Purpose:** Static code validation before sending coder output to Executive.

### Class: `CodeCritic`

#### `analyze(coderOutput, language?) → CodeCriticResult`

Checks for:

**Anti-Patterns (regex-based):**
- **Completeness**: TODO, FIXME, HACK comments; "not implemented" errors; debug console.log
- **Performance**: await in forEach, N+1 queries, sync fs operations, JSON clone, unbounded while(true)
- **Security**: Unsanitized user input in template literals, SQL injection, command injection, open CORS
- **Type safety**: `as any`, `@ts-ignore`, non-null assertions
- **Pattern**: Class components, Promise with function keyword, .then() callbacks

**Structural Checks:**
- Balanced brackets (braces, parentheses, brackets)
- Excessive `any` type usage (>5% of lines)
- Missing error handling in async functions (<30% have try/catch)

#### Scoring
- Base: 100
- -20 per critical issue
- -8 per major issue
- -2 per minor issue
- Pass if critical = 0 AND major <= 3

#### `formatRepairPrompt(result) → string`
Generates a repair instruction block for the coder to fix issues.

---

## 8. Agent Selection Optimizer

**Location:** `src/agents/agentSelectionOptimizer.ts` (192 lines)  
**Purpose:** Decides which specialist agents are needed based on task analysis.

### Class: `AgentSelectionOptimizer`

#### Task Pattern Matching (9 patterns)
| Pattern | Keywords | Required Agents | Skipped Agents |
|---------|----------|----------------|----------------|
| bug-fix | fix bug, debug, error, crash, broken, not working, issue, stacktrace, exception | planner, coder | designer, docs, business |
| ui-only | add button, ui change, style, css, color, layout, responsive, animation, theme | planner, coder, designer | docs, business |
| backend-only | api, endpoint, backend, server, database, migration, schema, rest, graphql | planner, coder | designer, business |
| docs-only | readme, documentation, docs, jsdoc, comment, explain | planner, docs | designer, business |
| refactor | refactor, rename, reorganize, clean up, restructure, extract, simplify | planner, coder | designer, docs, business |
| testing | test, spec, unit test, integration test, e2e, coverage | planner, coder | designer, docs, business |
| devops | deploy, ci/cd, docker, dockerfile, kubernetes, vercel, railway, hosting | planner, coder | designer |
| business-full | startup, business model, monetize, revenue, pricing, market, competitor | all 5 | none |
| website | landing page, website, portfolio, homepage | planner, coder, designer | business |

#### `decide(task, complexity, forceAll?) → SkipDecision`
- forceAll → run all agents
- high complexity → run all agents
- Pattern match → return matched set (with historical quality check: if similar skips led to low quality before, run all)
- medium complexity with no match → run all agents
- low complexity with no match → skip business

#### `recordOutcome(task, decision, qualityScore)`
Tracks historical quality for future decisions (max 100 entries).

---

## 9. Provider System & Routing

### Types (`src/providers/types.ts`)

#### Model Profiles (AVAILABLE_MODELS)
| ID | Provider | Tier | Strengths | Latency |
|----|----------|------|-----------|---------|
| auto | auto | standard | general | 0ms |
| kimi-k2.5-thinking | ollama | local | reasoning, coding | 10000ms |
| deepseek-coder-v2 | ollama | local | coding, reasoning | 8000ms |
| qwen2.5-coder:7b | ollama | local | coding, structured | 3000ms |
| codellama:13b | ollama | local | coding | 5000ms |
| google/gemini-2.5-flash:free | openrouter | free | coding, reasoning, creative | 3000ms |
| deepseek/deepseek-r1:free | openrouter | free | reasoning, coding | 8000ms |
| qwen/qwen-2.5-72b-instruct:free | openrouter | free | general, structured, coding | 5000ms |
| meta-llama/llama-3.3-70b-instruct:free | openrouter | free | general, reasoning | 4000ms |
| google/gemini-2.0-flash-exp:free | openrouter | free | general, creative | 3000ms |

#### Role-Model Affinity (ROLE_MODEL_AFFINITY)
- planner: reasoning, structured
- coder: coding, reasoning
- designer: creative, structured
- docs: structured, general
- business: analytical, reasoning
- executive: reasoning, coding
- critic: reasoning, analytical

### Model Router (`src/providers/router.ts`) — 319 lines

**Smart routing with 60s availability cache.**

Routing logic:
- **local**: Ollama → OpenRouter (fallback)
- **free**: OpenRouter → Ollama (fallback)
- **turbo**: Ollama → OpenRouter (fallback)
- **full**: Ollama → OpenRouter (fallback)
- **balanced**: Ollama → OpenRouter (fallback)

Key features:
- Token usage tracking (freeTokens, localTokens)
- Route logging for debugging
- Retry logic (2 attempts, skip on timeout)
- Fallback chain respecting mode restrictions

### OpenRouter Provider (`src/providers/openrouter.ts`) — 117 lines
- REST API via Node.js https module
- Free models sorted by quality (6 models)
- Model fallback chain: tries each free model until one works
- 120s timeout
- Custom headers: HTTP-Referer, X-Title

### Ollama Provider (`src/providers/ollama.ts`) — 158 lines
- REST API via Node.js http/https
- Model auto-detection from /api/tags
- Preferred: kimi-k2.5-thinking → deepseek-coder-v2 → qwen2.5-coder:7b → codellama:13b
- 300s (5 min) timeout
- Configurable endpoint (default: http://localhost:11434)

---

## 10. Executive & Executive Audit

### Executive (`src/executive/executive.ts`) — 148 lines

**Purpose:** Synthesizes all agent outputs into a unified build plan (FILES_TO_CREATE).

#### Methods:
- **`summarize(task, results, modelOverride?) → string`**: Multi-agent mode. Receives full coder output + compressed others. Enforces QUALITY_ENFORCEMENT rules.
- **`turboSynthesize(task, workspaceContext?) → string`**: Single-call mode. Handles everything in one pass.

#### QUALITY_ENFORCEMENT (15 rules)
1. Must output ## FILES_TO_CREATE section
2. Each file: [relative/path] on its own line (no markdown fences around content)
3. No TODO/placeholder comments
4. package.json must list all dependencies
5. TypeScript preferred
6. React: createRoot, not ReactDOM.render
7. Express: cors + helmet + rate-limit + error handler
8. OpenAI: new OpenAI() v4+, not Configuration/OpenAIApi
9. Stripe: PaymentIntents API, not Charges API
10. Secrets via process.env + .env.example
11. .gitignore included
12. README.md included
13. Component import/export name consistency
14. Frontend API endpoints must exist in backend
15. Modern ES2022+ syntax

### Executive Audit Engine (`src/executive/executiveAuditEngine.ts`) — 574 lines

**Purpose:** Production readiness gatekeeper. Runs BEFORE shipping code.

#### `audit(executiveOutput, declaredDependencies?) → AuditResult`

8 audit categories:
1. **Import Validation**: Every relative import must resolve to a real file in the build
2. **Export Consistency**: Every imported symbol must be exported by the target file
3. **Dependency Audit**: All npm packages must be in package.json
4. **File Completeness**: No TODO/FIXME/HACK, no empty function bodies
5. **Security Scan**: Hardcoded secrets, eval(), innerHTML, open CORS
6. **Architecture Validation**: Deprecated patterns, circular dependencies
7. **Type Safety**: Excessive `any` usage
8. **Environment Audit**: .env.example must exist if env vars are used

#### Scoring
- Base: 100
- -25 per critical issue
- -10 per error
- -3 per warning
- -1 per info
- Pass: critical=0 AND error ≤ 2

#### AuditFinding Types
- severity: critical | error | warning | info
- category: import | export | dependency | completeness | security | architecture | type-safety | environment

---

## 11. Executor

**Location:** `src/executor/executor.ts` (374 lines)  
**Purpose:** Parses FILES_TO_CREATE from executive output and writes files to workspace.

### Class: `Executor`

#### `execute(executiveOutput) → ExecutionResult`

**Parsing pipeline** (3 formats attempted):
1. **Bracket format** (canonical): `[path/file.ext]\n<content>`
2. **Markdown heading format** (Ollama): `### path/file.ext\n\`\`\`lang\n<content>\`\`\``
3. **Line-by-line fallback**: Scans for [path] markers

Also parses `## FILES_TO_DELETE` section.

**Safety checks:**
- Sanitizes paths (no `..`, no absolute paths, no trailing slashes)
- Rejects unsafe and invalid paths
- Determines create vs edit by checking file existence

**File writing:**
- Uses `vscode.workspace.fs.createDirectory` (mkdir -p)
- Uses `vscode.workspace.fs.writeFile`
- Shows notification with "Open Files" button

**Code detection heuristic** (`looksLikeCode`):
- JSON: starts with { or [
- Markdown: always true
- Config files (.gitignore, .env): always true
- Shell scripts: true
- HTML/CSS: true
- Code files: checks for import/export/function/class/interface/require patterns

---

## 12. Context Management

### Workspace Scanner (`src/context/workspace.ts`) — 200 lines

#### Class: `WorkspaceScanner`

**`scan(task?) → WorkspaceContext`**
- Walks workspace directory (max depth 7, max 300 files)
- Ignores: node_modules, .git, out, dist, build, .next, __pycache__, etc.
- Ignores binary files (.png, .jpg, .svg, .woff, .ttf, .map, .min.*)
- Max file size: 100KB
- Caches result for 30 seconds
- Scores file relevance to task (keyword matching)
- Reads snippets with controlled concurrency (max 5 concurrent reads)
- Detects project type (nextjs, vite, react-ts, node, python, rust, go, java)

#### `scoreRelevance(files, task)`
- +10 per keyword match in path
- +5 for package.json, tsconfig.json
- +3 for index/main/app files
- +2 for config/env files
- -2 for test/spec files
- +2 for code file extensions

### Compressor (`src/context/compressor.ts`) — 233 lines

**Purpose:** Ultra-efficient context compression for 100x token savings.

#### Compression Levels
- **Level 0**: Raw code (no compression)
- **Level 1**: Strip comments, whitespace, blank lines (~3x reduction)
- **Level 2**: Extract signatures/key structures (~10x reduction)
- **Level 3**: Symbol-only skeleton (~30x reduction)
- **Level 4**: Semantic hash references (~100x reduction)

#### Key Methods
- `compressCode(code, maxTokens)`: Cascades through levels until under budget
- `compressAgentOutput(output, maxTokens)`: Extracts summary section, bullets, or headings
- `buildWorkspaceContext(structure, files, budget)`: Ultra-compact context within token budget (default 800 tokens)
- `buildPrompt(parts, budget)`: Priority-based prompt construction
  - Higher priority parts included first and in full
  - Lower priority parts compressed or truncated
  - Workspace/agent context gets smart compression; others get hard truncation

#### Token Counting
- 1 token ≈ 4 characters (approximate)

---

## 13. Memory Systems

### Conversation Memory (`src/memory/memory.ts`) — 98 lines

**Purpose:** Persistent conversation history across sessions.

#### Class: `Memory`
- Backed by JSON file in `{globalStoragePath}/memory.json`
- Stores up to 50 conversation entries
- Each entry: task, AgentResult[], summary, tokenUsage, mode, complexity, qualityScore
- Methods: store, getAll, getRecent, getById, search, getStats, clear

### Project Memory (`src/memory/projectMemory.ts`) — 324 lines

**Purpose:** Cross-session project knowledge (conventions, issues, dependencies, preferences).

#### Class: `ProjectMemory`
- Backed by VS Code `globalState` (key: `coTeam.projectProfile`)
- Stores: project name, type, framework, language, conventions, issues, file relations, dependencies, preferences, build count
- Default profile: unknown type, TypeScript language

#### Methods
- `updateBasicInfo(name, type, framework, language)`
- `addConvention(convention)` — deduplicates, boosts confidence on repeat, max 50
- `recordIssue(description, file?)` — max 100 issues
- `resolveIssue(id, resolution)`
- `updateDependencies(deps)`
- `detectConventions()` — scans package.json for next, express, tailwindcss, prisma, jest/vitest; detects file naming (camelCase vs PascalCase)
- `buildContext(maxTokens)` — generates LLM context string with conventions, issues, preferences

---

## 14. Learning Systems

### Learning Engine (`src/learning/learningEngine.ts`) — 652 lines

**Purpose:** Unsupervised learning from every pipeline run.

#### Class: `LearningEngine`
- Backed by `{storagePath}/learning.json`
- Stores: totalRuns, recentMetrics (max 200), modelPerformance, agentValues, errorPatterns, taskTypeFrequency, optimalConfigs
- Uses **Exponential Moving Average (EMA)** with alpha=0.15 for online learning

#### Task Classification (14 types)
web-app, api, cli, library, fullstack, mobile, data, infra, fix, refactor, docs, test, auth, payment

#### `recordRun(metrics: RunMetrics)`
1. Updates task type frequency
2. Updates model performance (EMA of quality, tokens, success rate)
3. Updates agent value scores (quality with vs without agent)
4. Updates error patterns (frequency, associated models/task types)
5. Periodically optimizes configs (every 10 runs)

#### `getRecommendedAgents(taskType, complexity) → AgentRole[]`
Returns agents from optimal config if confidence > 0.6 and sample ≥ 5, else falls back to default.

#### `getRecommendedModel(role, taskType) → string | undefined`
Best performing model for role from last 50 runs (min 3 samples).

#### `getPredictedErrors(taskType) → ErrorPattern[]`
Top 5 error patterns for the task type.

#### `getInsights() → LearningInsight[]`
Quality trends (up/down), token efficiency, common errors, low-value agents.

#### `optimizeConfigs()`
For each task type with ≥3 runs: finds top 30% performing runs, determines recommended agents (present in ≥50% of top runs), recommended models, and most common complexity. Confidence based on sample size and variance.

### Knowledge Store (`src/learning/knowledgeStore.ts`) — 413 lines

**Purpose:** TF-IDF based vector storage for code patterns, solutions, and error fixes.

#### Class: `KnowledgeStore`
- Backed by VS Code `globalState` (key: `coTeam.knowledgeStore`)
- Max 500 entries, 5000 vocabulary words
- No external dependencies (pure TF-IDF implementation)

#### Entry Types
- pattern: Design patterns, architecture decisions
- solution: Successful solutions from builds
- error-fix: Error → fix mappings
- documentation: API docs, guides
- convention: Coding conventions

#### TF-IDF Implementation
- Tokenization: lowercase, strip non-alphanumeric, min 2 chars, stop words filtered
- Term frequency normalized by max TF
- IDF rebuilt every 50 new entries
- Cosine similarity for search

#### Methods
- `search(query, options?) → SearchResult[]`: Cosine similarity search with min score filter
- `findSimilarSolutions(task)`: Find similar past solutions
- `findErrorFixes(error)`: Find relevant error fixes
- `buildContext(task, maxTokens)`: Build context string for LLM injection

### Retrieval Engine (`src/learning/retrievalEngine.ts`) — likely ~100 lines (not read but imported by orchestrator)

Retrieves knowledge from KnowledgeStore and ProjectMemory to augment agent context.

---

### Perception Engine (`src/perception/perceptionEngine.ts`) — 135 lines

Orchestrates the full perception pipeline: context extraction → goal identification → memory retrieval → semantic proxy search → complexity analysis. Returns a complete [`PerceptionResult`](src/types.ts:9) with task decomposition, relevant memories, and suggested parallelism.

#### `perceive(task: string) → Promise<PerceptionResult>`

Runs the pipeline in sequence:
1. [`ContextExtractor.extract(task)`](src/perception/contextExtractor.ts:13) — workspace structure, frameworks, dependencies
2. [`GoalIdentifier.identify(task)`](src/perception/goalIdentifier.ts:22) — goal decomposition + domain detection
3. [`MemoryRetriever.retrieve(task)`](src/perception/memoryRetriever.ts:35) — KnowledgeStore solutions + error fixes (LRU-cached)
4. [`SqliteMemoryProxy.retrieveRelevant(task)`](src/memory/sqliteMemoryProxy.ts:98) — semantic proxy memories
5. Complexity classification + parallel count suggestion

**Error resilience**: If memory retrieval fails, a fallback [`MemoryRetrievalResult`](src/types.ts:90) with empty contexts is used. Errors are captured in the `errors` array on the result.

#### `getBenchmarkStats() → BenchmarkStats`

Returns aggregated percentile statistics (avg/p50/p95/p99/min/max) for perception pipeline execution times.

#### `getWorkspaceArtifacts() → string`

Reads workspace-level artifacts such as `agents.md` for inclusion in the perception result.

---

### Memory Retriever (`src/perception/memoryRetriever.ts`) — 134 lines

Retrieves relevant past solutions and error fixes from [`KnowledgeStore`](src/learning/knowledgeStore.ts:58) with LRU caching and benchmarking.

#### `retrieve(task: string) → Promise<MemoryRetrievalResult>`

1. Checks LRU cache (`memoryCache`) for existing result — cache hit returns immediately
2. Calls [`KnowledgeStore.findSimilarSolutions(task, 5)`](src/learning/knowledgeStore.ts) — synchronous, returns `SearchResult[]`
3. Calls [`KnowledgeStore.findErrorFixes(task, 5)`](src/learning/knowledgeStore.ts) — synchronous, returns `SearchResult[]`
4. Maps both result sets to [`MemoryContext[]`](src/types.ts:44) with source tags (`knowledge-solution` / `knowledge-fix`)
5. Stores in LRU cache, records benchmark, returns combined result

**Cache config**: `max: 200` entries, `ttl: config.cacheTTL` (from [`MemoryRetrieverConfig`](src/types.ts:81)).

#### `getCacheStats()`

Returns `{ size: number, calculatedSize: number }` — current cache occupancy.

#### `getBenchmarkStats() → BenchmarkStats`

Returns aggregated percentile statistics for retrieval execution times.

---

### MemoryRetrievalResult Interface (`src/types.ts:90-104`)

```typescript
interface MemoryRetrievalResult {
    contexts: MemoryContext[];          // Combined solution + fix memories
    sourceStats: {
        solutionsFound: number;        // Count from KnowledgeStore.findSimilarSolutions
        fixesFound: number;            // Count from KnowledgeStore.findErrorFixes
        projectMemoryAvailable: boolean;
    };
    metadata: {
        totalCandidates: number;       // Sum of solutionsFound + fixesFound
        finalCount: number;            // contexts.length (post-filtering)
        cacheHit: boolean;             // Was result served from LRU cache?
        executionTimeMillis: number;
    };
    errors?: string[];                 // Non-fatal errors encountered during retrieval
}
```

---

### MemoryContext Interface (`src/types.ts:44-53`)

```typescript
interface MemoryContext {
    id?: string;                       // Optional unique identifier
    source: string;                    // 'knowledge-solution' | 'knowledge-fix' | 'sqlite-proxy'
    content: string;                   // Formatted memory content
    similarity: number;                // 0-1 similarity score
    relevanceScore?: number;           // Optional relevance score (used by sqlite-proxy)
    quality: number;                   // Quality score of the memory entry
    task: string;                      // Original task the memory was created for
    timestamp?: number;                // Optional epoch timestamp
}
```

---

### Benchmarking (`src/perception/benchmark.ts`) — 71 lines

Lightweight percentile-based performance tracker. Both [`PerceptionEngine`](src/perception/perceptionEngine.ts:16) and [`MemoryRetriever`](src/perception/memoryRetriever.ts:12) expose `getBenchmarkStats()` methods.

#### `BenchmarkStats` Interface

| Field | Type | Description |
|-------|------|-------------|
| `count` | `number` | Total samples recorded |
| `avg` | `number` | Arithmetic mean (ms) |
| `p50` | `number` | 50th percentile / median (ms) |
| `p95` | `number` | 95th percentile (ms) |
| `p99` | `number` | 99th percentile (ms) |
| `min` | `number` | Minimum recorded value (ms) |
| `max` | `number` | Maximum recorded value (ms) |
| `total` | `number` | Sum of all samples (ms) |

#### Methods

| Method | Description |
|--------|-------------|
| `record(durationMs: number)` | Appends a sample (max 1000 retained, oldest evicted) |
| `stats() → BenchmarkStats` | Computes and returns aggregated stats |
| `reset()` | Clears all samples |

---

### Goal Identifier (`src/perception/goalIdentifier.ts`) — 77 lines

Decomposes tasks into granular goals using domain-specific pattern matching. Returns `{ goals: Goal[], requiredDomains: DomainType[] }`.

#### Domain Pattern Scoring

Each domain (frontend, backend, devops, data, mobile, security, testing) is scored via keyword matching against the task string. Domains with score > 0.3 are included in `requiredDomains`.

---

### Context Extractor (`src/perception/contextExtractor.ts`) — 313 lines

Extracts workspace context including framework detection, dependency graphs, monorepo detection, and file change tracking.

---

## 15. Feedback Loop

**Location:** `src/feedback/feedbackLoop.ts` (416 lines)  
**Purpose:** Self-correcting error detection and retry system.

### Class: `FeedbackLoop`

#### `validateAgent(output, role) → { valid, errors }`

Called inside BaseAgent.run() after each LLM response.

**Required sections per role:**
- planner: PLANNER_SUMMARY
- coder: DEV_SUMMARY
- designer: DESIGN_SUMMARY
- docs: DOC_SUMMARY
- business: BIZ_SUMMARY

**Coder-specific checks:**
- No empty/very short output (< 50 chars) → critical
- No deprecated ReactDOM.render → critical
- No deprecated OpenAI Configuration/OpenAIApi → critical
- No TODO/placeholder comments → critical
- No hardcoded secrets → critical

#### `analyze(agentResults, executionResult, executiveOutput, iteration) → FeedbackResult`

1. Validates each agent output
2. Validates executive output (FILES_TO_CREATE present, file blocks exist, package.json when code files exist)
3. Validates executor results (executed successfully, files produced, errors)
4. Cross-validates consistency (planner deps vs coder imports)
5. Calculates quality score (base 100: -25 critical, -10 warning, -2 info; +5 successful execution, +3 per agent with summary)
6. Determines retry needed (critical errors exist AND iteration < 3)
7. Identifies retry agents by error source
8. Builds correction context for retry

#### Error Types
syntax, missing_section, empty_output, invalid_format, missing_import, missing_dependency, broken_reference, executor_failure, quality_low, hallucination

---

## 16. Critic System

**Location:** `src/critics/critic.ts` (372 lines)  
**Purpose:** Three specialized reviewers that evaluate agent outputs before Executive synthesis.

### Class: `CriticSystem`

#### Critics
1. **Code Critic** (critic → coder): Security, error handling, deprecated APIs, missing validation, hardcoded secrets, missing middleware, incomplete implementations, type safety, performance, missing deps
2. **Architecture Critic** (architectureCritic → planner): Technology choices, over/under-engineering, missing components, dependency conflicts, scalability bottlenecks, missing config, unclear structure, circular deps, API versioning
3. **UX Critic** (uxCritic → designer): Missing states, color contrast, keyboard navigation, touch targets, ARIA labels, spacing consistency, responsive breakpoints, reduced motion, form validation, color-only indicators

#### `critique(agentResult, task, modelOverride?) → CritiqueResult`
1. Builds prompt with specific critic instructions
2. Sends to LLM with low temperature (0.3) for analytical review
3. Parses structured response (FLAWS, RISKS, IMPROVEMENTS, VERDICT, SCORE, SUMMARY)

#### `critiqueAll(results, task, modelOverrides?) → CritiqueResult[]`
Runs all applicable critics in parallel.

#### `formatForExecutive(critiques) → string`
Formats critiques for Executive context injection.

---

## 17. Self-Reflection Engine

**Location:** `src/reflection/selfReflectionEngine.ts` (288 lines)  
**Purpose:** Post-build quality analysis that runs after Executive but before file writing.

### Class: `SelfReflectionEngine`

#### `analyze(executiveOutput, task, critiques?) → ReflectionResult`

Checks:
1. **Cross-file consistency**: imports resolve, exports match, component names consistent, file paths correct
2. **Completeness**: deps in package.json, env vars documented, API endpoints exist, no placeholders
3. **Security**: no hardcoded secrets, rate limited auth, validated inputs, proper CORS
4. **Architecture**: no circular deps, error handling chains, consistent API format, proper types
5. **Modern patterns**: createRoot, cors+helmet+rate-limit, no deprecated APIs

#### `detectWeakPatterns(executiveOutput) → ReflectionIssue[]`
Static analysis without LLM:
- Hardcoded secrets, localhost URLs, external URLs
- Deprecated patterns (ReactDOM.render, OpenAIApi, require(), lifecycle methods, var)
- Missing try/catch in async code
- TODO/placeholder comments
- Excessive `any` usage

#### Scoring
Uses QUALITY_SCORE from LLM response (0-100).
Determines SHOULD_PATCH and PATCH_INSTRUCTIONS.

---

## 18. Self-Modification Engine

**Location:** `src/selfmod/selfmod.ts` (185 lines)  
**Purpose:** The AI improving its own source code.

### Class: `SelfModEngine`

#### `canSelfMod() → boolean`
Checks if src directory is writable.

#### `analyze(focus?) → SelfModSuggestion[]`
1. Reads all own .ts source files
2. If focus specified, filters to matching files
3. Analyzes up to 4 files at a time
4. Sends code to LLM for improvement suggestions
5. Extracts explanation and improved code from response
6. Returns suggestions (or skips if "No changes needed")

#### `apply(suggestion) → boolean`
1. Creates .bak backup
2. Writes improved code
3. Marks as applied

#### `revert(suggestion) → boolean`
Restores from .bak backup.

---

## 19. Deployment Engine

**Location:** `src/deployment/deploymentEngine.ts` (375 lines)  
**Purpose:** Auto-generates deployment configuration files.

### Class: `DeploymentEngine`

#### Platforms
- vercel (Next.js, Vite, static)
- docker (any project)
- railway (Node.js, Python)
- github-actions (CI/CD)
- netlify

#### Detection Logic
- nextjs → vercel
- vite without database → vercel
- has database → railway
- python → railway
- fallback → docker

#### Static Config Generation (No LLM needed)
- **Docker**: Multi-stage Dockerfile (node:20-alpine), .dockerignore, docker-compose.yml (PostgreSQL)
- **Vercel**: vercel.json with framework config
- **GitHub Actions**: CI workflow (checkout, setup-node, install, type-check, lint, test, build)

#### `generateWithLLM(info, platform, projectFiles?) → DeploymentConfig`
For complex/uncommon platforms, delegates to LLM with structured prompt.

---

## 20. Webview UI

**Location:** `src/webview/CoTeamViewProvider.ts` (983 lines)  
**Purpose:** Premium sidebar UI with real-time pipeline visualization.

### Class: `CoTeamViewProvider`

Implements `vscode.WebviewViewProvider`.

**UI Features:**
- Top bar with logo, mode selector, token badge
- Model selection panel (per-agent model overrides)
- Task input textarea with Ctrl/Cmd+Enter shortcut
- Pipeline visualization (scanning → planning → coder → designer → docs → business → executive → build files)
- Status messages
- Results section with collapsible agent outputs
- Files created panel (+/~ icons per file)
- Token summary chips (Free/Ollama breakdown)
- Self-modification cards with Apply/Revert buttons
- History panel with timestamps and token counts
- Statistics panel (total conversations, token breakdown)

**Message Types (Webview ↔ Extension):**
- Incoming: runTask, getHistory, clearHistory, setMode, selfMod, applySelfMod, revertSelfMod, getStats, setApiKey, readFile
- Outgoing: status, progress, result, error, history, stats, modeChanged, selfModResults, selfModApplied, selfModReverted

**Design Tokens (CSS Custom Properties):**
- accent: #7c3aed (purple), success: #22c55e, warning: #eab308, danger: #ef4444
- Glass morphism, subtle gradients, micro-animations, pulse animation on active pipeline steps
- Responsive design with VS Code theme integration

---

## 21. Prompt Loading System

**Location:** `src/promptLoader.ts` (61 lines)  
**Purpose:** Runtime loading of agent prompts from agents.md file.

### Function: `loadPrompts(extensionPath) → ParsedPrompts`

- Reads `agents.md` from extension directory
- Caches result (cleared before each run)
- Extracts sections by heading:
  - `## SYSTEM RULES` → systemRules
  - `## 1. PLANNER AGENT` → agents.planner
  - `## 2. CODING AGENT` → agents.coder
  - `## 3. DESIGN / VIBE AGENT` → agents.designer
  - `## 4. DOCUMENTATION AGENT` → agents.docs
  - `## 5. BUSINESS / STRATEGY AGENT` → agents.business
  - `## 6. EXECUTIVE HEAD (FINAL AUTHORITY)` → agents.executive

**Key feature:** Agent prompts are hot-reloadable — editing agents.md takes effect immediately without recompiling the extension.

---

## 22. Runtime Systems

These are instantiated by the Orchestrator but their source files are present in the codebase.

### Git Manager (`src/runtime/gitManager.ts`)
- Creates git snapshots (tags) for rollback points

### Process Manager (`src/runtime/processManager.ts`)
- Long-running process lifecycle management

### MCP Bridge (`src/runtime/mcpBridge.ts`)
- External tool connectivity via MCP protocol

### File System Manager (`src/runtime/fileSystemManager.ts`)
- File system operations

### Sandbox Policy (`src/runtime/sandboxPolicy.ts`)
- Multi-layer command validation

### Tool Registry (`src/tools/toolRegistry.ts`)
- Tool execution layer

### Incremental Builder (`src/executor/incrementalBuilder.ts`)
- Changed-file-only builds (skips unchanged files)

### Auto-Debug Engine (`src/debug/autoDebugEngine.ts`)
- Automated error recovery and debugging

### Prompt Evolution Engine (`src/evolution/promptEvolutionEngine.ts`)
- Evolves agent prompts based on quality scores

### Self-Roadmap Engine (`src/roadmap/selfRoadmapEngine.ts`)
- Generates health reports and roadmap analysis

---

## 23. Configuration & Commands

### VS Code Settings (`coTeam.*`)

| Key | Type | Default | Description |
|-----|------|---------|-------------|
| coTeam.mode | string | "balanced" | turbo/balanced/full/free/local |
| coTeam.openRouterApiKey | string | "" | OpenRouter API key |
| coTeam.ollamaEndpoint | string | "http://localhost:11434" | Ollama endpoint |
| coTeam.ollamaModel | string | "" | Preferred Ollama model |

### Extension Dependencies
- None — works with OpenRouter API key and/or Ollama

### Commands (6 total)
1. `coTeam.start` — Open Panel
2. `coTeam.selfImprove` — Self-Improve (Analyze & Optimize Own Code)
3. `coTeam.setApiKey` — Set OpenRouter API Key
4. `coTeam.systemStatus` — System Status (Super Controller Diagnostics)
5. `coTeam.gitSnapshot` — Create Git Snapshot (Version Rollback Point)

### Views
- Activity Bar: coTeam (with icon)
- Sidebar View: coTeam.sidebar (webview)

---

## 24. Data Flow Summary

### Full Multi-Agent Run

```
User Task
    │
    ▼
[1] Super Controller decide()
    │ Returns: mode, agentModels, enabledSystems, reasoning
    │
    ▼
[2] WorkspaceScanner scan()
    │ Returns: WorkspaceContext (structure + relevant files)
    │
    ▼
[3] Knowledge Retrieval
    │ Augments workspace context with past solutions
    │
    ▼
[4] Agent Pipeline (Parallel)
    ├── Planner → AgentResult (with PLANNER_SUMMARY)
    ├── Coder → AgentResult (with DEV_SUMMARY) [FATAL if fails]
    ├── Designer → AgentResult (with DESIGN_SUMMARY)
    ├── Docs → AgentResult (with DOC_SUMMARY)
    └── Business → AgentResult (with BIZ_SUMMARY)
    │
    ▼
[5] Code Critic analyze(coderOutput)
    │ Returns: CodeCriticResult (pass/fail, score, issues)
    │ If failed: repair instructions injected for coder retry
    │
    ▼
[6] Critic System critiqueAll()
    ├── Code Critic → CritiqueResult (coder review)
    ├── Architecture Critic → CritiqueResult (planner review)
    └── UX Critic → CritiqueResult (designer review)
    │
    ▼
[7] Executive synthesize()
    │ Receives: full coder output + compressed others + critique context
    │ Returns: Build plan with ## FILES_TO_CREATE
    │
    ▼
[8] Self-Reflection analyze()
    │ Returns: ReflectionResult (score, issues, patch instructions)
    │
    ▼
[9] Feedback Loop (up to 3 iterations)
    │ Validates: agent outputs, executive output, executor results
    │ If fails: re-runs failed agents with correction context
    │
    ▼
[10] Executive Audit audit()
    │ 8-point production readiness check
    │ Returns: AuditResult (pass/fail, score, findings)
    │
    ▼
[11] Executor execute()
    │ Parses FILES_TO_CREATE → writes files to workspace
    │ Returns: ExecutionResult (files created, errors)
    │
    ▼
[12] Learning Engine recordRun()
    │ Updates: model performance, agent values, error patterns, optimal configs
    │
    ▼
[13] Memory store()
    │ Persists conversation to memory.json
    │
    ▼
[14] Super Controller recordOutcome()
    │ Triggers: prompt evolution, health reports, roadmap analysis
```

### Token Flow
```
Input Task (raw text)
    │
    ▼
Agent Prompts: systemRules + rolePrompt + task + workspaceContext (800t) + priorAgentSummaries (100-200t each)
    │
    ▼
Agent Outputs: 2k-8k tokens per agent
    │
    ▼
Compressor.compressAgentOutput() → 80-200 token summaries
    │
    ▼
Executive: full coder output + compressed summaries → 8k token output
    │
    ▼
Executor: parses output → writes files (no tokens)
```

### Error Handling Strategy
- **Non-fatal failures**: Workspace scan, knowledge retrieval, critic system, self-reflection, executive audit — all caught and logged, pipeline continues
- **Fatal failures**: Coder agent failure, executive synthesis failure, no providers available — immediately thrown
- **Retry logic**: BaseAgent auto-retry (2x per agent), Feedback Loop (3x per pipeline), Fallback providers (2 attempts per provider)

---

## Key Design Principles

1. **No agent sees another agent's full output** — only compressed summaries flow between agents (except Executive gets full coder output)
2. **No paid API keys required** — only OpenRouter (free tier) and Ollama (local) are used
3. **No file written without explicit ## FILES_TO_CREATE** — Executor returns early if absent
4. **No path traversal** — Executor rejects paths with `..` or starting with `/`
5. **Agent prompts are runtime-loaded** — editing agents.md takes effect without recompiling
6. **All retries are bounded** — max 2 per agent, max 3 feedback-loop iterations
7. **Self-improvement requires explicit user approval** — suggestions are shown as diffs
8. **Everything persists** — memory, learning data, project memory, knowledge store all persist across sessions
9. **Graceful degradation** — all non-critical systems (critics, reflection, audit) are wrapped in try-catch
10. **Modular provider system** — adding a new LLM provider only requires implementing the LLMProvider interface.
