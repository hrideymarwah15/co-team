
## Implementation Status (2026-07-04)

**Build: ✅ ALL 4 PACKAGES PASS — 0 TypeScript errors**

### Completed This Session
- **P1 Security**: MCPSanitizer fully wired into MCPClient + MCPBridge. FileWritePolicy wired into Executor. CommandExecutor delegates entirely to SandboxPolicy. `selfmod.ts` cp.exec replaced with sandboxed CommandExecutor. `turbo.json` created.
- **P2 Platform**: `nodeAdapter.ts` exists. ConfigManager uses `Map<workspaceRoot, config>` + `invalidate()`. Core package exports subpaths `/platform` and `/mcp/mcpClient`. CLI + server use `type: module`. VS Code extension build script created.
- **P3 Memory**: `systemPromptBuilder.ts` completely rewritten with `PROMPT_BUDGET = 12,000 tokens`. Per-section caps (rules: 4k, workspace: 1.5k, repoMap: 2k, memories: 800, memoryBank: 2k, goals: 400). Hard total cap. `antithesis` + `judge` role instructions added.
- **P4 Adversarial**: `adversarialEngine.ts` created — antithesis agent critiques top-2 candidates, judge delivers `affirm/revise/reject/synthesize` verdict. Step 3.5 wired between Evaluation and Synthesis in `orchestrator.ts`. Dropped candidates filtered from synthesis. Revised outputs patch candidate content.
- **P5 Evolution**: `gsdEngine.ts` `executeStep` upgraded from stub to real dispatcher. `GsdExecutionContext.executeStep` injection point added. `runWithGSD` now passes real executor that chains prior step artifacts as enriched context. Final GSD run synthesizes all step artifacts.

### Files Created (New)
- `turbo.json` — Turborepo pipeline config
- `packages/core/src/reasoning/adversarialEngine.ts` — P4 thesis-antithesis-judge engine
- `packages/vscode-extension/scripts/copy-web.js` — VS Code extension build helper

### Files Modified (Key)
- `packages/core/src/index.ts` — Fixed all export type violations, cleaned exports
- `packages/core/src/reasoning/systemPromptBuilder.ts` — P3 token budgeting
- `packages/core/src/orchestrator.ts` — P4 adversarial wiring, P5 GSD artifact chaining
- `packages/core/src/workflow/gsdEngine.ts` — P5 real executeStep dispatcher
- `packages/core/src/selfmod/selfmod.ts` — P1 cp.exec → CommandExecutor
- `packages/core/src/platform/index.ts` — MCPServerConfig aligned
- `packages/core/package.json` — Subpath exports added
- `package.json` — packageManager field added

---
# Co-Team v1.0 — Master Implementation Plan

> **Single source of truth.** All earlier planning docs (coteam-optimization-plan.md, .planning/ROADMAP.md, plans/*.md) are superseded by this file.  
> **Last updated:** 2026-07-02  
> **Baseline:** Co-Team v0.5.0 — Super AI v5 pipeline

---

## 0. Vision & North Star

Build Co-Team into the definitive **open-source, platform-agnostic, adversarially-robust agentic engineering harness** — capable of running autonomously on any Node.js host (VS Code, CLI, Express server, CI runner) using **zero-cost models** (Ollama + OpenRouter free tier), outperforming LangChain, AutoGen, CrewAI, LangGraph, and Devin on autonomous coding tasks.

**Three non-negotiable properties of v1.0:**
1. **Secure by default** — no unsandboxed execution, no prompt injection, no LLM-generated file writes without validation
2. **Platform-agnostic** — the `@co-team/core` package runs identically in VS Code, CLI, and server contexts
3. **Adversarially self-verifying** — every non-trivial output is challenged by an antithesis agent and judged before synthesis

---

## 1. Architecture Map (Reference)

```
packages/
├── core/src/
│   ├── orchestrator.ts          ← Master pipeline controller (v5: 6-stage loop)
│   ├── types.ts                 ← All shared type definitions
│   ├── platform/index.ts        ← Platform abstraction interfaces
│   ├── providers/               ← ModelRouter → OpenRouter + Ollama
│   ├── perception/              ← Stage 1: context + goal extraction
│   ├── reasoning/               ← Stage 2: parallel model execution
│   ├── evaluation/              ← Stage 3: multi-scorer ranking
│   ├── synthesis/               ← Stage 4: select-best / merge / adversarial
│   ├── executor/                ← Stage 5: file writes + command execution
│   ├── debug/                   ← Stage 6: auto-debug loop
│   ├── memory/                  ← 5 memory systems (to be unified in P3)
│   ├── agents/                  ← BaseAgent, personas, token budgets
│   ├── critics/                 ← CriticSystem (pre-synthesis review)
│   ├── mcp/                     ← MCPClient (SDK, primary)
│   ├── runtime/                 ← GitManager, ProcessManager, MCPBridge (legacy), SandboxPolicy
│   ├── workflow/                ← GSD-Core: WorkflowRegistry, GsdEngine, ValidationGate
│   ├── context/                 ← WorkspaceScanner, Compressor, ContextWindowManager
│   ├── evolution/               ← PromptEvolutionEngine
│   ├── selfmod/                 ← SelfModEngine
│   └── core/                   ← ConfigManager, BM25, CoreFS
├── cli/                         ← `coteam init | run | server`
├── server/                      ← Express + SSE streaming + web dashboard
└── vscode-extension/            ← VS Code sidebar + 9 registered commands
```

**v5 Pipeline (Cognitive Loop, max 3 iterations):**
```
Perception → Parallel Reasoning → Evaluation → [NEW: Adversarial Challenge] → Synthesis → Execution → Auto-Debug
```

---

## 2. Phase Overview

| # | Phase | Status | Unlocks |
|---|-------|--------|---------|
| P1 | Security Hardening | ✅ DONE | Safe foundation — MCPSanitizer wired, FileWritePolicy wired, CommandExecutor → SandboxPolicy, selfmod cp.exec→CommandExecutor |
| P2 | Platform Completion | ✅ DONE | nodeAdapter.ts created, ConfigManager per-workspace Map, subpath exports, CLI/server wired |
| P3 | Memory Unification | ✅ DONE | SystemPromptBuilder token-budgeted (12k tokens), per-section caps, verbatim memory bank capped |
| P4 | Adversarial Parallelism | ✅ DONE | AdversarialEngine created, antithesis+judge roles, wired between Step 3→4 in orchestrator |
| P5 | Metacognitive Evolution | ✅ DONE | GSD artifact chaining (executeStep injected), P5 GSD step→step output flow |
| P6 | Test Coverage + CI | 🔜 TODO | Production reliability |

**Total: 21–27 developer-days → Co-Team v1.0.0**

**Dependency order:**
```
P1 ──→ P2 ──→ P3 ──→ P4 ──→ P5
P1 ──→ P3 (sandbox gates needed)
P6 runs throughout, prioritize P1 tests first
```

---

## 3. Phase 1: Security Hardening

> **Do this first.** Everything else assumes a secure foundation.

### P1.1 — Create `src/mcp/mcpSanitizer.ts`

**Problem:** MCP tool descriptions from external servers are injected verbatim into LLM prompts (prompt injection). Tool results are returned raw, with no sanitization.

**Files changed:** `src/mcp/mcpSanitizer.ts` (new), `src/mcp/mcpClient.ts`, `src/runtime/mcpBridge.ts`

```typescript
// src/mcp/mcpSanitizer.ts
export interface MCPSanitizerConfig {
  maxDescriptionLength: number;   // default 500
  maxResultLength: number;        // default 8000
  blockedPatterns: RegExp[];      // instruction injection patterns
}

export class MCPSanitizer {
  private readonly DEFAULT_BLOCKED = [
    /ignore\s+(?:all\s+)?previous/i,
    /disregard\s+(?:all\s+)?(?:previous|prior)/i,
    /system\s*:/i,
    /<\|im_start\|>/i,
    /###\s*INST/i,
    /\[INST\]/i,
    /rm\s+-rf/i,
    /curl[^|]*\|[^|]*(?:bash|sh)/i,
    /sudo\s+/i,
    /eval\s*\(/i,
  ];

  sanitizeToolDescription(desc: string): string {
    let safe = desc.slice(0, this.config.maxDescriptionLength);
    for (const pattern of [...this.DEFAULT_BLOCKED, ...(this.config.blockedPatterns ?? [])]) {
      safe = safe.replace(pattern, '[REDACTED]');
    }
    return safe;
  }

  sanitizeToolResult(result: unknown): unknown {
    const json = JSON.stringify(result);
    if (json.length > this.config.maxResultLength) {
      return { _truncated: true, preview: json.slice(0, this.config.maxResultLength) };
    }
    let safe = json;
    for (const pattern of this.DEFAULT_BLOCKED) {
      safe = safe.replace(pattern, '[REDACTED]');
    }
    return JSON.parse(safe);
  }

  detectPromptInjection(text: string): { detected: boolean; patterns: string[] } {
    const found = this.DEFAULT_BLOCKED.filter(p => p.test(text)).map(p => p.source);
    return { detected: found.length > 0, patterns: found };
  }
}
```

**Wire in `mcpClient.ts`:**
- `getToolDescriptionsForLLM()` (line 425): wrap each description through `sanitizer.sanitizeToolDescription()`
- `callTool()` (line 354): wrap result through `sanitizer.sanitizeToolResult()`

**Wire in `mcpBridge.ts`:**
- Same two call sites (lines 249, 149)

### P1.2 — Replace Regex `parseToolCalls()` with Schema-Validated Parser

**Problem:** Both `mcpClient.ts:530-534` and `mcpBridge.ts:326` use `replace(/'/g, '"')` + regex — fragile and a sanitization bypass.

**Fix:** New `parseToolCallsStrict()` in `mcpSanitizer.ts`:
```typescript
parseToolCallsStrict(
  llmOutput: string,
  availableTools: MCPToolSchema[],
): Array<{ serverId: string; toolName: string; args: Record<string, unknown> }> {
  // 1. State-machine extract JSON objects from llmOutput
  // 2. Validate each against its tool's inputSchema using simple type checking
  // 3. Reject malformed calls with structured error (never silently drop)
  // 4. Return validated, typed call objects
}
```

### P1.3 — Deprecate `MCPBridge`, Consolidate to `MCPClient`

**Problem:** Two parallel MCP code paths (`src/runtime/mcpBridge.ts` + `src/mcp/mcpClient.ts`) with different security profiles.

**Actions:**
1. Add `@deprecated` JSDoc to all public `MCPBridge` methods
2. In `orchestrator.ts`: remove `this.mcpBridge = new MCPBridge()` (line 190)
3. Expose `this.mcpClient` for all consumers
4. Remove `mcpBridge` from `OrchestrationResult` type

### P1.4 — Create `src/runtime/fileWritePolicy.ts`

**Problem:** `executor.ts` writes any file the LLM produces — including `.env`, secrets, SSH keys, malicious code.

```typescript
// src/runtime/fileWritePolicy.ts
export class FileWritePolicy {
  private readonly BLOCKED_PATHS = [
    /\.env$/, /\.env\..+$/, /\.pem$/, /\.key$/,
    /id_rsa/, /id_ed25519/, /\.pfx$/, /\.p12$/,
    /secret/i, /credential/i, /password/i,
  ];

  private readonly DANGEROUS_CONTENT = [
    /eval\s*\(.*process\.env/,
    /require\(['"]child_process['"]\).*exec/,
    /(curl|wget).*\|\s*(bash|sh|zsh)/,
    /fetch\(.*process\.env\./,
  ];

  validate(filePath: string, content: string): FileWriteValidationResult {
    for (const pattern of this.BLOCKED_PATHS) {
      if (pattern.test(path.basename(filePath))) {
        return { allowed: false, reason: `Blocked path pattern: ${pattern.source}` };
      }
    }
    for (const pattern of this.DANGEROUS_CONTENT) {
      if (pattern.test(content)) {
        return { allowed: false, reason: `Dangerous content pattern: ${pattern.source}` };
      }
    }
    if (content.length > 500_000) {
      return { allowed: false, reason: 'File too large (>500KB)' };
    }
    return { allowed: true, reason: 'ok' };
  }
}
```

**Wire into `executor.ts`** before every `fs.writeFileSync`.

### P1.5 — Consolidate `CommandExecutor` into `SandboxPolicy`

**Problem:** `commandExecutor.ts` has its own 11-pattern blocklist (vs 22 in SandboxPolicy), prefix-based matching (vs regex), no path containment, no audit trail.

**Fix in `src/executor/commandExecutor.ts`:**
```typescript
// Remove: COMMAND_ALLOWLIST, BLOCKED_PATTERNS, isAllowed()
// Add:
private sandbox = new SandboxPolicy(this.workspaceRoot);

async execute(command: string, args: string[], cwd?: string): Promise<CommandResult> {
  const full = `${command} ${args.join(' ')}`;
  const check = this.sandbox.validate(command, full);
  if (!check.allowed) {
    throw new SecurityError(`[CommandExecutor] Blocked: ${check.reason}`);
  }
  // ... rest unchanged
}
```

### P1.6 — Fix `../` Path Traversal in `SandboxPolicy`

**File:** `src/runtime/sandboxPolicy.ts` line 272

Remove the exception that allows `../` for git/find/grep/ls. Replace with workspace-relative normalization:
```typescript
// REMOVE: if (['git','find','grep','ls'].includes(cmd)) return true;
// ADD:
function isPathSafe(inputPath: string, workspaceRoot: string): boolean {
  const resolved = path.resolve(workspaceRoot, inputPath);
  return resolved.startsWith(path.resolve(workspaceRoot));
}
```

### P1.7 — Fix `SelfMod` Unsafe Execution

**File:** `src/selfmod/selfmod.ts`

**Line 59:** Replace `require('child_process').execSync(buildCommand)` with:
```typescript
const result = await this.processManager.execute('npm', ['run', 'build'], { cwd: this.workspaceRoot });
if (result.exitCode !== 0) throw new Error(`Build failed: ${result.stderr}`);
```

**`apply()` method:** Add pre/post type-check gate:
```typescript
async apply(suggestion: SelfModSuggestion): Promise<void> {
  // Pre-check
  const pre = await this.processManager.execute('npx', ['tsc', '--noEmit'], { cwd: this.workspaceRoot });
  if (pre.exitCode !== 0) throw new Error('Pre-apply typecheck failed');
  
  // Backup + write
  fs.copyFileSync(fullPath, `${fullPath}.bak`);
  fs.writeFileSync(fullPath, suggestion.improvedCode, 'utf-8');
  
  // Post-check — revert on failure
  const post = await this.processManager.execute('npx', ['tsc', '--noEmit'], { cwd: this.workspaceRoot });
  if (post.exitCode !== 0) {
    fs.copyFileSync(`${fullPath}.bak`, fullPath);
    throw new Error(`Self-mod reverted: post-write typecheck failed\n${post.stderr}`);
  }
}
```

**P1 success criteria:**
- `npm run build` passes with zero new errors
- `mcpSanitizer.ts` and `fileWritePolicy.ts` exist and are wired
- `selfmod.ts` no longer uses `execSync`
- `MCPBridge` constructor logs a deprecation warning
- `CommandExecutor` delegates to `SandboxPolicy`

---

## 4. Phase 2: Platform Completion

### P2.1 — Create `src/platform/nodeAdapter.ts`

```typescript
import { PlatformContext, IWorkspace, IConfigProvider, IFileSystem, IProcessManager, IGitManager, IMCPBridge, IDiagnosticsProvider } from './index';
import * as fs from 'fs';
import * as path from 'path';
import { execFile } from 'child_process';

export function createNodePlatformContext(workspaceRoot: string): PlatformContext {
  return {
    workspace:   new NodeWorkspace(workspaceRoot),
    config:      new NodeConfigProvider(),
    fs:          new NodeFileSystem(workspaceRoot),
    process:     new NodeProcessManager(workspaceRoot),
    git:         new NodeGitManager(workspaceRoot),
    mcp:         new NodeMCPBridge(),
    diagnostics: new NodeDiagnosticsProvider(workspaceRoot),
    // window + statusBar: undefined (non-interactive)
  };
}
```

Implement each adapter using Node.js stdlib (`fs`, `child_process`, `path`). No VS Code APIs.

### P2.2 — Wire Platform Context in CLI and Server

**`packages/cli/src/index.ts`** (case 'run'):
```typescript
import { createNodePlatformContext, setPlatformContext } from '@co-team/core';
const ctx = createNodePlatformContext(process.cwd());
setPlatformContext(ctx);
// then: new Orchestrator(memory, extensionPath)
```

**`packages/server/src/index.ts`** (inside `/api/run`):
```typescript
const ctx = createNodePlatformContext(workspaceRoot);
setPlatformContext(ctx);
```

### P2.3 — Fix `ConfigManager` Static Singleton

Replace single `cachedConfig` with a keyed Map:
```typescript
private static cache = new Map<string, CoTeamConfig>();

static load(workspaceRoot?: string): CoTeamConfig {
  const key = workspaceRoot ?? '__global__';
  if (this.cache.has(key)) return this.cache.get(key)!;
  // ... load logic
  this.cache.set(key, config);
  return config;
}

static invalidate(workspaceRoot?: string): void {
  this.cache.delete(workspaceRoot ?? '__global__');
}
```

### P2.4 — Remove Deprecated Platform Helpers

Replace all call sites of `getWorkspaceRoot()`, `showInfo()`, `showWarning()`, `showError()` with platform context equivalents. Add `// @deprecated` banners to the functions.

**P2 success criteria:**
- `coteam run "add a README"` works in a fresh directory without VS Code
- `ConfigManager.load('/path/a')` and `ConfigManager.load('/path/b')` return independent configs
- `nodeAdapter.ts` exists and is used by both CLI and server

---

## 5. Phase 3: Memory Unification + Prompt Budget Enforcement

### P3.1 — Deduplicate `cosineSimilarity` + `getEmbedding`

Both `sqliteMemoryProxy.ts` (lines 65-76) and `vectorMemory.ts` (lines 356-367) implement identical functions.

Move to `src/memory/utils.ts`:
```typescript
export function cosineSimilarity(a: number[], b: number[]): number { ... }
export async function getEmbedding(text: string, endpoint: string, model: string): Promise<number[]> { ... }
export function estimateTokens(text: string): number { return Math.ceil(text.length / 4); }
```

Update both files to import from `utils.ts`.

### P3.2 — Implement `UnifiedRetriever` Fully

`src/memory/unifiedRetriever.ts` already has scaffolding. Fully implement `query()`:

```typescript
async query(request: UnifiedMemoryQuery): Promise<UnifiedMemoryResult> {
  const sources = request.sources ?? ['conversation', 'memoryBank', 'semantic', 'codeRAG', 'projectProfile'];
  
  const [convR, bankR, sqlR, vecR, projR] = await Promise.allSettled([
    sources.includes('conversation')    ? this.queryConversation(request)  : Promise.resolve([]),
    sources.includes('memoryBank')      ? this.queryMemoryBank(request)    : Promise.resolve([]),
    sources.includes('semantic')        ? this.querySqlite(request)        : Promise.resolve([]),
    sources.includes('codeRAG')         ? this.queryVector(request)        : Promise.resolve([]),
    sources.includes('projectProfile')  ? this.queryProject(request)       : Promise.resolve([]),
  ]);

  const all: MemoryContext[] = [convR, bankR, sqlR, vecR, projR]
    .flatMap(r => r.status === 'fulfilled' ? r.value : [])
    .sort((a, b) => (b.relevanceScore ?? 0) - (a.relevanceScore ?? 0));

  // Budget-aware greedy fill
  let tokenCount = 0;
  const selected: MemoryContext[] = [];
  for (const ctx of all) {
    const tokens = estimateTokens(ctx.content);
    if (tokenCount + tokens > request.maxTokens) break;
    selected.push(ctx);
    tokenCount += tokens;
  }

  return {
    contexts: selected,
    totalTokens: tokenCount,
    sourceStats: this.computeStats(selected),
    compactedContent: selected.map(c => `[${c.source}] ${c.content}`).join('\n\n'),
  };
}
```

### P3.3 — Wire `UnifiedRetriever` into `PerceptionEngine`

In `src/perception/perceptionEngine.ts`, replace the 7-way manual memory assembly (lines 141-163) with:
```typescript
const memResult = await this.unifiedRetriever.query({
  task,
  maxTokens: 4000,
  sources: ['conversation', 'memoryBank', 'semantic', 'codeRAG', 'projectProfile'],
  minRelevance: 0.3,
});
perception.memories = memResult.contexts;
perception._compactedMemory = memResult.compactedContent;
```

### P3.4 — Fix `SystemPromptBuilder` Token Budget

In `src/reasoning/systemPromptBuilder.ts`:

1. Add token budget constant at top: `const PROMPT_BUDGET = 12_000; // tokens`
2. Track running token count as sections are added
3. Memory bank files (lines 71–101): instead of injecting all 6 verbatim, use:
   ```typescript
   const bankText = this.formatBank(bank);
   const remaining = PROMPT_BUDGET - this.estimateUsed(prompt);
   prompt += bankText.slice(0, remaining * 4); // 4 chars ≈ 1 token
   ```
4. Use `perception._compactedMemory` (from P3.3) instead of raw `memories[]`

**P3 success criteria:**
- `getEmbedding` and `cosineSimilarity` exist only in `memory/utils.ts`
- `UnifiedRetriever.query()` returns results within `maxTokens` budget
- System prompts never exceed 14,000 tokens (verify with `estimateTokens()` in tests)

---

## 6. Phase 4: Adversarial Parallelism (Thesis-Antithesis-Judge)

> **The #1 technical differentiator vs LangChain/CrewAI/AutoGen.**

### P4.1 — Extend Type System (`src/types.ts`)

These interfaces are already partially defined. Ensure they exist and are complete:

```typescript
export interface AntithesisChallenge {
  targetCandidateId: string;
  counterArguments: string[];
  identifiedWeaknesses: string[];
  severityScores: { security: number; correctness: number; completeness: number; performance: number };
  proposedAlternatives: string[];
  confidenceScore: number;
}

export interface DebateRound {
  round: number;
  thesisId: string;
  antithesisId: string;
  thesisResponse: string;
  antithesisCritique: string;
  timestamp: number;
}

export interface JudgeVerdict {
  thesisId: string;
  antithesisId: string;
  verdict: 'affirm' | 'revise' | 'reject' | 'synthesize';
  reasoning: string;
  revisedOutput?: string;
  combinedScore: number;
  decisions: { category: string; choice: string; rationale: string }[];
}
```

Extend `EvaluationResult` to include `challengeResults?: AntithesisChallenge[]`.
Extend `SynthesisResult` to include `judgeVerdict?: JudgeVerdict`.
Extend `DomainType` to include `'antithesis' | 'judge'`.

### P4.2 — Add Antithesis + Judge Roles to `ModelPlanner`

**File:** `src/reasoning/modelPlanner.ts`

After the 6 existing role configs are built, append (when complexity !== 'simple'):
```typescript
if (perception.complexity !== 'simple') {
  configs.push({
    id: 'antithesis_1',
    modelId: 'deepseek/deepseek-r1:free',
    provider: 'openrouter',
    role: 'antithesis',
    systemPrompt: systemPromptBuilder.getRoleInstructions('antithesis'),
    temperature: 0.7,
    maxTokens: 3000,
    priority: 9,
  });
  configs.push({
    id: 'judge_1',
    modelId: 'google/gemini-2.5-pro:free',
    provider: 'openrouter',
    role: 'judge',
    systemPrompt: systemPromptBuilder.getRoleInstructions('judge'),
    temperature: 0.3,
    maxTokens: 2000,
    priority: 10,
  });
}
```

### P4.3 — Add `executeAdversarial()` to `ParallelEngine`

**File:** `src/reasoning/parallelEngine.ts`

```typescript
async executeAdversarial(
  thesisCandidates: CandidateOutput[],
  antithesisConfig: ModelTaskConfig,
  judgeConfig: ModelTaskConfig,
  perception: PerceptionResult,
): Promise<{ challenges: AntithesisChallenge[]; verdict: JudgeVerdict }> {
  const top = thesisCandidates.filter(c => !c.error).slice(0, 2);

  // 1. Run antithesis against each top candidate
  const challenges = await Promise.all(top.map(async thesis => {
    const prompt = this.buildAntithesisPrompt(thesis, perception);
    const resp = await this.router.send([{ role: 'user', content: prompt }], 'antithesis', {
      maxTokens: antithesisConfig.maxTokens,
      temperature: antithesisConfig.temperature,
      preferredModel: antithesisConfig.modelId,
    });
    return this.parseAntithesisResponse(thesis.id, resp.text);
  }));

  // 2. Run judge with thesis + challenges
  const judgePrompt = this.buildJudgePrompt(top, challenges, perception);
  const judgeResp = await this.router.send([{ role: 'user', content: judgePrompt }], 'judge', {
    maxTokens: judgeConfig.maxTokens,
    temperature: judgeConfig.temperature,
    preferredModel: judgeConfig.modelId,
  });
  const verdict = this.parseJudgeVerdict(top[0]?.id ?? '', judgeResp.text);

  return { challenges, verdict };
}

private buildAntithesisPrompt(thesis: CandidateOutput, perception: PerceptionResult): string {
  return `You are an adversarial engineering reviewer. Find FATAL FLAWS in this solution.

TASK: ${perception.task}

PROPOSED SOLUTION:
${thesis.content}

Analyze for: security vulnerabilities, architectural mistakes, missing edge cases, performance issues, incorrect assumptions.
Be aggressive but evidence-based.

Respond in JSON:
{
  "counterArguments": ["..."],
  "identifiedWeaknesses": ["..."],
  "severityScores": { "security": 0-1, "correctness": 0-1, "completeness": 0-1, "performance": 0-1 },
  "proposedAlternatives": ["..."],
  "confidenceScore": 0-1
}`;
}

private buildJudgePrompt(theses: CandidateOutput[], challenges: AntithesisChallenge[], perception: PerceptionResult): string {
  return `You are an impartial engineering judge. Evaluate a technical debate.

TASK: ${perception.task}

${theses.map((t, i) => `THESIS ${i+1}:\n${t.content}`).join('\n\n')}

ADVERSARIAL CHALLENGES:
${JSON.stringify(challenges, null, 2)}

Verdict options: "affirm" | "revise" | "reject" | "synthesize"

Respond in JSON:
{
  "verdict": "...",
  "reasoning": "...",
  "revisedOutput": "... (only if verdict=revise or synthesize)",
  "combinedScore": 0-1,
  "decisions": [{ "category": "...", "choice": "...", "rationale": "..." }]
}`;
}
```

### P4.4 — Update `Evaluator` with Adversarial Penalty

**File:** `src/evaluation/evaluator.ts`

```typescript
evaluateWithAdversarial(
  candidates: CandidateOutput[],
  challenges: AntithesisChallenge[],
  perception: PerceptionResult,
): EvaluationResult[] {
  const base = this.evaluateAll(candidates, perception);
  return base.map(result => {
    const challenge = challenges.find(c => c.targetCandidateId === result.candidateId);
    if (!challenge) return result;
    const penalty = challenge.confidenceScore * 0.15;
    return {
      ...result,
      overallScore: Math.max(0, result.overallScore - penalty),
      challengeResults: [challenge],
      weaknesses: [...result.weaknesses, ...challenge.identifiedWeaknesses],
    };
  });
}
```

### P4.5 — Add `adversarialSynthesize()` to `SynthesisEngine`

**File:** `src/synthesis/synthesisEngine.ts`

```typescript
adversarialSynthesize(
  candidates: CandidateOutput[],
  evaluations: EvaluationResult[],
  verdict: JudgeVerdict,
): SynthesisResult {
  switch (verdict.verdict) {
    case 'affirm':
      return this.selectBest(candidates, evaluations);
    case 'revise':
    case 'synthesize':
      return {
        method: 'adversarial',
        output: verdict.revisedOutput ?? this.selectBest(candidates, evaluations).output,
        candidatesUsed: [verdict.thesisId, verdict.antithesisId],
        reasoning: verdict.reasoning,
        scores: evaluations.map(e => ({ candidateId: e.candidateId, overallScore: e.overallScore })),
        qualityScore: verdict.combinedScore * 100,
        judgeVerdict: verdict,
      };
    case 'reject':
    default:
      // Use next-best candidate
      const nextBest = evaluations
        .filter(e => e.candidateId !== verdict.thesisId)
        .sort((a, b) => b.overallScore - a.overallScore)[0];
      const fallback = candidates.find(c => c.id === nextBest?.candidateId && !c.error);
      return this.selectBest(fallback ? [fallback] : candidates, evaluations);
  }
}
```

### P4.6 — Wire Step 3.5 in `Orchestrator`

**File:** `src/orchestrator.ts` — between lines ~448 (end of evaluation) and ~460 (start of synthesis):

```typescript
// ════════════════════════════════════════════════════════════════
// STEP 3.5: ADVERSARIAL CHALLENGE — thesis vs antithesis → judge
// ════════════════════════════════════════════════════════════════
let adversarialResult: { challenges: AntithesisChallenge[]; verdict: JudgeVerdict } | undefined;
const antithesisConfig = modelConfigs.find(m => m.role === 'antithesis');
const judgeConfig = modelConfigs.find(m => m.role === 'judge');

if (antithesisConfig && judgeConfig && successfulCandidates.length > 0) {
  try {
    onProgress?.({ step: 'evaluation', role: 'antithesis',
      message: 'Running adversarial challenge...', completedAgents: completedCandidates });
    adversarialResult = await this.parallelEngine.executeAdversarial(
      successfulCandidates, antithesisConfig, judgeConfig, perception
    );
    evaluations = this.evaluator.evaluateWithAdversarial(candidates, adversarialResult.challenges, perception);
  } catch (err: any) {
    console.warn('[Co-Team] Adversarial step failed (non-fatal):', err.message);
  }
}
```

Then in STEP 4, use adversarial synthesis when verdict is available:
```typescript
synthesis = adversarialResult?.verdict
  ? this.synthesisEngine.adversarialSynthesize(candidates, evaluations, adversarialResult.verdict)
  : this.synthesisEngine.synthesize(candidates, evaluations);
```

### P4.7 — Add Role Instructions for Antithesis + Judge

**File:** `src/reasoning/systemPromptBuilder.ts` — extend `getRoleInstructions()`:

```typescript
case 'antithesis':
  return `You are a senior adversarial engineering reviewer. Your ONLY job is to find fatal flaws.
Analyze for: security holes, incorrect logic, missing edge cases, performance landmines, wrong assumptions.
Do not suggest minor improvements. Find BREAKING issues. Respond in structured JSON.`;

case 'judge':
  return `You are an impartial technical judge settling an engineering debate. 
Weigh the thesis solution against all adversarial critiques. 
Render an honest verdict: affirm if the thesis stands, revise if it needs targeted fixes,
synthesize if the best answer merges both approaches, reject if the thesis is fundamentally broken.
Respond in structured JSON.`;
```

**P4 success criteria:**
- Complex tasks spawn antithesis + judge agents
- `OrchestrationResult.evaluations[i].challengeResults` is populated
- `OrchestrationResult.synthesis.method === 'adversarial'` for complex tasks with verdicts
- Quality score improves ≥10 points vs P3 baseline on a standard test task

---

## 7. Phase 5: Metacognitive Evolution + GSD Deepening

### P5.1 — Externalize Prompts to `.coteam/prompts/`

Create directory structure and load at runtime via `promptLoader.ts`:

```
.coteam/prompts/
├── selfmod-analysis.md
├── evolution.md
├── critic-coder.md
├── critic-planner.md
├── critic-designer.md
├── role-antithesis.md
├── role-judge.md
├── role-coder.md
├── role-planner.md
├── role-designer.md
└── role-docs.md
```

In `promptLoader.ts`, add `loadRolePrompt(role: string, workspaceRoot: string): string` that reads from `.coteam/prompts/role-{role}.md` with in-memory fallback.

### P5.2 — Externalize Evolution Config

New file `src/evolution/evolutionConfig.ts`:
```typescript
export interface EvolutionConfig {
  minRunsBeforeEvolution: number;    // default: 5
  scoreThreshold: number;            // default: 70
  cooldownMs: number;                // default: 3600000
  rubricTargets: Array<'agentPrompts' | 'evaluationWeights' | 'criticPrompts'>;
}

export function loadEvolutionConfig(workspaceRoot: string): EvolutionConfig {
  const configPath = path.join(workspaceRoot, '.coteam', 'evolution-config.json');
  if (fs.existsSync(configPath)) {
    return { ...DEFAULT_EVOLUTION_CONFIG, ...JSON.parse(fs.readFileSync(configPath, 'utf-8')) };
  }
  return DEFAULT_EVOLUTION_CONFIG;
}
```

### P5.3 — Derive Evolution Issue Categories from Actual Failures

**File:** `src/evolution/promptEvolutionEngine.ts`

Replace hardcoded issue category strings (lines 234-238) with:
```typescript
private deriveIssueCategories(role: string): string[] {
  const patterns = this.learningEngine.getErrorPatterns(role); // NEW method on LearningEngine
  if (patterns.length > 0) {
    return patterns.slice(0, 5).map(p => `${p.pattern} (seen ${p.frequency}x, avg quality ${p.avgQuality})`);
  }
  // Fallback to defaults
  return ['missing error handling', 'type safety issues', 'incomplete implementation'];
}
```

Add `getErrorPatterns(role: string)` to `LearningEngine` that reads from `learning.json`.

### P5.4 — Make GSD Workflow Steps Drive Actual Output

**File:** `src/workflow/gsdEngine.ts`

Current problem: steps execute but their outputs aren't fed forward. Fix by threading `artifacts` context:

```typescript
private async executeStep(
  step: WorkflowStep,
  context: GSDContext,
  artifacts: Record<string, string>,
): Promise<StepResult> {
  // Enrich task with prior artifacts
  const enrichedTask = this.enrichTaskWithArtifacts(context.task, step, artifacts);
  
  // Run through Co-Team pipeline with step-specific context
  const result = await context.orchestrator.run(enrichedTask, context.onProgress, undefined, {
    [step.agentRole as string]: context.preferredModel,
  });
  
  // Store output as artifact for subsequent steps
  artifacts[step.id] = result.synthesis?.output ?? result.summary;
  
  return {
    stepId: step.id,
    status: result.execution.executed ? 'completed' : 'failed',
    output: artifacts[step.id],
    durationMs: Date.now() - context.startTime,
  };
}
```

### P5.5 — Wire `SelfRoadmapEngine` → `PromptEvolutionEngine`

**File:** `src/executive/executive.ts` (or `SuperController`):

```typescript
async assessAndEvolve(): Promise<void> {
  const health = await this.selfRoadmap.assessHealth();
  if (health.score < 70 && this.promptEvolution.isEvolutionDue()) {
    const weaknesses = health.topWeaknesses.map(w => w.description);
    await this.promptEvolution.evolveForWeaknesses(weaknesses, this.router);
  }
}
```

Call `assessAndEvolve()` in the `learning` step of `orchestrator.run()` (after `this.learningEngine.recordRun()`).

**P5 success criteria:**
- `.coteam/prompts/role-coder.md` exists and is loaded by `SystemPromptBuilder`
- `evolution-config.json` overrides in-code constants
- GSD multi-step tasks produce coherent chained output (artifact from step N feeds step N+1)
- PromptEvolution issue categories match `learning.json` error patterns

---

## 8. Phase 6: Test Coverage + CI

### P6.1 — Priority Test Files

```
packages/core/src/__tests__/
├── security/
│   ├── mcpSanitizer.test.ts        ← P1 — test injection detection, truncation
│   ├── fileWritePolicy.test.ts     ← P1 — test .env blocking, dangerous content
│   └── sandboxPolicy.test.ts       ← P1 — test all 22 blocklist patterns
├── evaluation/
│   └── evaluator.test.ts           ← P4 — test adversarial penalty scoring
├── synthesis/
│   └── synthesisEngine.test.ts     ← P4 — test adversarialSynthesize() all 4 verdicts
├── reasoning/
│   ├── parallelEngine.test.ts      ← P4 — test executeAdversarial() mock
│   └── modelPlanner.test.ts        ← P4 — test antithesis/judge assignment
├── memory/
│   ├── unifiedRetriever.test.ts    ← P3 — test budget enforcement
│   └── utils.test.ts               ← P3 — test cosineSimilarity, getEmbedding mock
└── mcp/
    └── mcpClient.test.ts           ← P1 — test parseToolCallsStrict
```

### P6.2 — GitHub Actions CI

**`.github/workflows/ci.yml`:**
```yaml
name: CI
on: [push, pull_request]
jobs:
  build-and-test:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: '20'
          cache: 'npm'
      - run: npm ci
      - run: npm run build
      - run: npm run test
      - run: npx tsc --noEmit
```

### P6.3 — Performance Optimizations (implement with P6)

| Fix | File | Impact |
|-----|------|--------|
| Warm availability cache on construction | `providers/router.ts` | -500–2000ms first-run latency |
| Scale agent output budget by complexity | `agents/base.ts` | 30-60% token reduction on simple tasks |
| Cache RepoMap for 30s | `context/repoMap.ts` | -200–800ms per perception call |
| Wire `Compressor.buildPrompt()` into `SystemPromptBuilder` | `reasoning/systemPromptBuilder.ts` | Additional context budget enforcement |

---

## 9. Target Metrics

| Metric | v0.5 (current) | v1.0 (target) |
|--------|----------------|---------------|
| Critical security vulnerabilities | 10+ | 0 |
| Avg quality score (complex tasks) | ~55–65 | ~75–85 |
| Context token waste | Uncontrolled | < 30% of budget |
| First-run latency overhead | 500–2000ms | < 200ms |
| Test coverage (critical paths) | ~15% | ≥ 80% |
| Platform support | VS Code + partial CLI | VS Code + CLI + Server + any Node.js host |
| GSD workflow output chaining | None | Full step-by-step artifact threading |
| Self-mod safety | Unsandboxed | Type-checked + sandboxed + reversible |

---

## 10. Why Co-Team v1.0 Beats the Field

| Competitor | Co-Team advantage |
|------------|-------------------|
| **LangChain** | Toolkit, not an agent. Requires developer to wire all prompts manually. Co-Team auto-selects models, roles, and workflows per task. |
| **AutoGen** | Text-turn multi-agent conversations. Co-Team uses typed adversarial challenge (AntithesisChallenge + JudgeVerdict), not chat. |
| **CrewAI** | Manual role definition per task. Co-Team's ModelPlanner auto-assigns based on complexity + domain. |
| **LangGraph** | Developer-defined graphs. Co-Team's GSD engine auto-selects workflows and chains step outputs. |
| **Devin** | Black-box SaaS, ~$500/month. Co-Team: fully local, free-first, open-source, full auditability. |
| **Cursor/Copilot** | Reactive single-turn. Co-Team: proactive iterative loop with memory, learning, auto-debug. |

**Unique combination no other system has:**
1. ✅ Free-first (OpenRouter free tier + Ollama) — zero baseline cost
2. ✅ Adversarial self-verification (Thesis → Antithesis → Judge → Synthesis)
3. ✅ Continuous unsupervised learning (LearningEngine → PromptEvolution → SelfRoadmap)
4. ✅ Platform-agnostic core (VS Code / CLI / Server / any Node.js)
5. ✅ Autonomous version control (git checkpoints + semantic commits)
6. ✅ MCP tool integration (extensible tool ecosystem)

---

## 11. File Change Map

| Phase | New Files | Modified Files | Est. +Lines |
|-------|-----------|----------------|-------------|
| P1 | `mcpSanitizer.ts`, `fileWritePolicy.ts` | `mcpClient.ts`, `mcpBridge.ts`, `commandExecutor.ts`, `sandboxPolicy.ts`, `executor.ts`, `selfmod.ts` | +500 |
| P2 | `platform/nodeAdapter.ts` | `cli/index.ts`, `server/index.ts`, `core/config.ts` | +350 |
| P3 | `memory/utils.ts` (expand) | `memory/sqliteMemoryProxy.ts`, `memory/vectorMemory.ts`, `memory/unifiedRetriever.ts`, `perception/perceptionEngine.ts`, `reasoning/systemPromptBuilder.ts` | +600 |
| P4 | — | `types.ts`, `reasoning/modelPlanner.ts`, `reasoning/parallelEngine.ts`, `evaluation/evaluator.ts`, `synthesis/synthesisEngine.ts`, `orchestrator.ts`, `reasoning/systemPromptBuilder.ts` | +900 |
| P5 | `evolution/evolutionConfig.ts`, `.coteam/prompts/*.md` | `evolution/promptEvolutionEngine.ts`, `selfmod/selfmod.ts`, `workflow/gsdEngine.ts`, `promptLoader.ts` | +500 |
| P6 | 12 test files, `.github/workflows/ci.yml` | — | +2200 |

**Total net additions: ~5050 lines → Co-Team v1.0.0**

---

*This is the single source of truth. Do not maintain separate optimization-plan, roadmap, or phase docs — update this file.*
