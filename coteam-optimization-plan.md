# Co-Team: Platform-Agnostic Agent Core — World-Class Optimization Plan

> **Vision**: Transform Co-Team into the definitive open-source agentic engineering harness — platform-agnostic, adversarially robust, self-improving, and provably more capable than LangChain, AutoGen, CrewAI, LangGraph, and Devin in the autonomous coding task domain.
>
> **Last Updated**: 2026-07-01  
> **Baseline**: Co-Team v0.5.0 — Super AI v5 pipeline, 52 source files, 5 fragmented memory systems, known security gaps

---

## Executive Summary

Co-Team already has a strong v5 parallel reasoning architecture. This plan closes the 12 remaining gaps that prevent it from being production-grade and best-in-class. The work is organized into 5 phases ordered by risk/dependency:

| Phase | Focus | Effort | Impact |
|-------|-------|--------|--------|
| P1 | Security Hardening (MCP + Sandbox) | 3–4 days | Eliminates critical attack vectors |
| P2 | Platform Completion (CLI + Server adapters) | 2–3 days | True platform-agnosticism unlocked |
| P3 | Memory Unification + Prompt Budgeting | 4–5 days | 40–60% reduction in wasted context tokens |
| P4 | Adversarial Parallelism (Thesis-Antithesis-Judge) | 5–6 days | 20–35% quality score lift |
| P5 | Metacognitive Evolution + GSD Deepening | 4–5 days | Self-improving system that compounds over time |

**Total estimated effort**: 18–23 focused developer-days  
**Target version**: Co-Team v1.0.0

---

## Phase 1: Security Hardening — MCP Zero-Trust + Unified Sandbox
> **Priority**: DO THIS FIRST — all other phases assume a secure foundation  
> **Effort**: 3–4 days

### 1.1 Create `src/mcp/mcpSanitizer.ts` (NEW FILE)

This is the single most impactful security fix. All MCP data from external servers must pass through sanitization before touching the LLM.

```typescript
// src/mcp/mcpSanitizer.ts
export interface MCPSanitizerConfig {
  maxDescriptionLength: number;       // default: 500 chars
  maxResultLength: number;            // default: 8000 chars
  maxResultItems: number;             // default: 20
  blockedPatterns: RegExp[];          // instruction injection patterns
  stripMarkdownCommands: boolean;     // strip ``` code blocks from descriptions
}

export class MCPSanitizer {
  sanitizeToolDescription(description: string): string { ... }
  sanitizeToolResult(result: any): any { ... }
  detectPromptInjection(text: string): { detected: boolean; patterns: string[] } { ... }
  sanitizeArguments(args: Record<string, any>, schema: object): Record<string, any> { ... }
}
```

**Implementation details**:
- `blockedPatterns`: regex list for `ignore previous`, `disregard`, `system:`, `<|im_start|>`, `###INST`, `[INST]`, shell command patterns (`rm -rf`, `sudo`, `curl|bash`)
- `sanitizeToolDescription()`: truncate to 500 chars, strip dangerous patterns, escape markdown
- `sanitizeToolResult()`: size-limit, JSON-schema-validate against tool's declared output schema, strip any text that matches `blockedPatterns`
- Use in `mcpClient.ts` at `getToolDescriptionsForLLM()` (line 425) and `callTool()` (line 324)
- Use in `mcpBridge.ts` at `getToolDescriptionsForLLM()` (line 249) and `callTool()` (line 149)

### 1.2 Deprecate `MCPBridge` — Migrate to `MCPClient`

**Problem**: Two parallel MCP code paths with diverging security profiles.

**Action**:
1. Add `@deprecated` JSDoc to all public methods of `MCPBridge`
2. Add deprecation warning on `new MCPBridge()` construction
3. In `orchestrator.ts`: Remove `this.mcpBridge` instantiation (line 190); expose `this.mcpClient` for all consumers
4. Migrate any remaining `mcpBridge.*` call sites to `mcpClient.*`
5. Keep file for 1 release cycle, then delete in v1.1

### 1.3 Replace `parseToolCalls()` Regex with Proper JSON Schema Validation

**Current code** (`mcpClient.ts:530-534`):
```typescript
.replace(/'/g, '"')
.replace(/(\w+)\s*:/g, '"$1":')
```
This is a sanitization bypass — it mangles the data.

**Replacement**: Implement `parseToolCallsStrict()` that:
1. Extracts JSON using a proper state machine parser (not regex)
2. Validates extracted args against the tool's declared `inputSchema`
3. Rejects malformed calls with a structured error (never silently drops)
4. Uses `ajv` for schema validation (add to core deps)

### 1.4 Consolidate `CommandExecutor` into `SandboxPolicy`

**Current**: `CommandExecutor` maintains its own `COMMAND_ALLOWLIST` (11 patterns, prefix-based) separate from `SandboxPolicy` (22 patterns, regex).

**Action** (`src/executor/commandExecutor.ts`):
```typescript
// REMOVE: COMMAND_ALLOWLIST, BLOCKED_PATTERNS, isAllowed()
// ADD:
import { SandboxPolicy } from '../runtime/sandboxPolicy';
private sandbox = new SandboxPolicy(workspaceRoot);

async execute(command: string, args: string[], cwd?: string): Promise<CommandResult> {
  const validation = this.sandbox.validate(command, args.join(' '));
  if (!validation.allowed) {
    throw new SecurityError(`Command blocked: ${validation.reason}`);
  }
  // ... rest of execution
}
```

### 1.5 Fix `../` Path Traversal in SandboxPolicy

**File**: `src/runtime/sandboxPolicy.ts`, lines 256–278

**Action**: Remove the special exception at line 272 that allows `../` for `git`, `find`, `grep`, `ls`. Replace with workspace-relative path normalization:
```typescript
// After removing exception — add workspace-relative allowance:
function isWorkspaceRelative(path: string, workspaceRoot: string): boolean {
  const normalized = resolve(workspaceRoot, path);
  return normalized.startsWith(workspaceRoot);
}
```

### 1.6 Create `src/runtime/fileWritePolicy.ts` (NEW FILE)

**Purpose**: Gate all file writes from executor against sensitive file patterns.

```typescript
export class FileWritePolicy {
  private readonly BLOCKED_PATHS = [
    /\.env$/, /\.env\..+/, /\.pem$/, /\.key$/, /id_rsa/, /id_ed25519/,
    /\.pfx$/, /\.p12$/, /secret/i, /credential/i, /password/i, /token/i
  ];
  
  private readonly DANGEROUS_CONTENT_PATTERNS = [
    /eval\s*\(.*process\.env/,           // env variable extraction
    /child_process.*exec.*\$\{/,          // shell injection
    /require\(['"]child_process['"]\)/,   // subprocess spawn
    /(curl|wget).*\|.*(bash|sh|zsh)/,    // pipe to shell
    /fetch\(.*process\.env\./,            // env exfiltration
  ];

  validate(filePath: string, content: string): FileWriteValidationResult;
  sanitize(content: string): string; // strip detected secrets before write
}
```

**Wire into** `src/executor/executor.ts` at file write step (before `fs.writeFileSync`).

### 1.7 Fix SelfMod Unsafe Execution

**File**: `src/selfmod/selfmod.ts:59`

**Before**: `require('child_process').execSync(buildCommand)`  
**After**: `await this.processManager.execute('npm', ['run', 'build'], { cwd: workspaceRoot })`

Also add `typeCheckBeforeApply` gate in `apply()`:
```typescript
async apply(suggestion: SelfModSuggestion): Promise<void> {
  // NEW: type-check before writing
  const check = await this.processManager.execute('npx', ['tsc', '--noEmit'], { cwd: this.workspaceRoot });
  if (check.exitCode !== 0) {
    throw new Error(`Type check failed before self-mod apply: ${check.stderr}`);
  }
  // Write .bak, then write improved code
  // NEW: run type check again after write — revert on failure
  const postCheck = await this.processManager.execute('npx', ['tsc', '--noEmit'], { cwd: this.workspaceRoot });
  if (postCheck.exitCode !== 0) {
    // Restore .bak
    fs.copyFileSync(bakPath, fullPath);
    throw new Error(`Self-mod reverted: post-write type check failed`);
  }
}
```

---

## Phase 2: Platform Completion — True Platform-Agnosticism
> **Effort**: 2–3 days  
> **Unlocks**: Running Co-Team in any environment without VS Code dependency

### 2.1 Implement `NodePlatformAdapter` for CLI and Server

**New file**: `packages/core/src/platform/nodeAdapter.ts`

```typescript
import { PlatformContext, IWorkspace, IConfigProvider, IFileSystem, IProcessManager, IGitManager, IMCPBridge, IDiagnosticsProvider } from './index';

export function createNodePlatformContext(workspaceRoot: string, config: CoTeamConfig): PlatformContext {
  return {
    workspace: new NodeWorkspace(workspaceRoot),
    config: new NodeConfigProvider(config),
    fs: new NodeFileSystem(workspaceRoot),
    process: new NodeProcessManager(workspaceRoot),
    git: new NodeGitManager(workspaceRoot),
    mcp: new NodeMCPBridge(),
    diagnostics: new NodeDiagnosticsProvider(workspaceRoot),
    // window and statusBar are undefined — non-interactive context
  };
}
```

**Why**: Currently CLI (`packages/cli/src/index.ts`) and server (`packages/server/src/index.ts`) create `Orchestrator` without calling `setPlatformContext()`. This means all platform operations fall back to `process.cwd()` and `console.log` — brittle and untestable.

### 2.2 Wire Platform Context in CLI and Server Entry Points

**`packages/cli/src/index.ts` (case 'run'):**
```typescript
import { createNodePlatformContext, setPlatformContext } from '@co-team/core';

const platformCtx = createNodePlatformContext(process.cwd(), ConfigManager.load(process.cwd()));
setPlatformContext(platformCtx);
const orchestrator = new Orchestrator(memory, extensionPath);
```

**`packages/server/src/index.ts` (inside `/api/run` handler):**
```typescript
const platformCtx = createNodePlatformContext(workspaceRoot, ConfigManager.load(workspaceRoot));
setPlatformContext(platformCtx);
```

### 2.3 Remove All Deprecated `getWorkspaceRoot()` Call Sites

Run a codebase-wide replacement of all calls to the deprecated `getWorkspaceRoot()`, `showInfo()`, `showWarning()`, `showError()` with platform-abstracted equivalents:
```bash
grep -rn "getWorkspaceRoot()\|showInfo(\|showWarning(\|showError(" packages/core/src/ --include="*.ts"
```

Replace with:
- `getWorkspaceRoot()` → `getPlatformContext()?.workspace.getRootPath() ?? process.cwd()`
- `showInfo(msg)` → `getPlatformContext()?.window?.showInformationMessage(msg) ?? console.log(msg)`

### 2.4 Fix ConfigManager Static Singleton

**Current issue**: `ConfigManager.cachedConfig` never clears between instances → breaks tests and multi-workspace scenarios.

**Fix**:
```typescript
export class ConfigManager {
  // Change from static cached field to instance-based with optional workspace key
  private static cache = new Map<string, CoTeamConfig>(); // keyed by workspaceRoot
  
  static load(workspaceRoot?: string): CoTeamConfig {
    const key = workspaceRoot ?? 'global';
    if (this.cache.has(key)) return this.cache.get(key)!;
    // ... rest of loading logic
    this.cache.set(key, config);
    return config;
  }

  static invalidate(workspaceRoot?: string): void {
    const key = workspaceRoot ?? 'global';
    this.cache.delete(key);
  }

  static invalidateAll(): void {
    this.cache.clear();
  }
}
```

---

## Phase 3: Memory Unification + Prompt Budget Enforcement
> **Effort**: 4–5 days  
> **Impact**: Eliminates context bloat — removes single largest source of quality degradation

### 3.1 Create Shared Memory Utilities

**New file**: `src/memory/utils.ts` (partially exists already)

Consolidate duplicated code:
```typescript
// Move FROM: sqliteMemoryProxy.ts lines 65-76 AND vectorMemory.ts lines 356-367
export function cosineSimilarity(a: number[], b: number[]): number {
  const dotProduct = a.reduce((sum, ai, i) => sum + ai * b[i], 0);
  const magnitudeA = Math.sqrt(a.reduce((sum, ai) => sum + ai * ai, 0));
  const magnitudeB = Math.sqrt(b.reduce((sum, bi) => sum + bi * bi, 0));
  return magnitudeA && magnitudeB ? dotProduct / (magnitudeA * magnitudeB) : 0;
}

// Move FROM: sqliteMemoryProxy.ts AND vectorMemory.ts — identical Ollama API calls
export async function getEmbedding(text: string, ollamaEndpoint: string, model: string): Promise<number[]> { ... }
```

Then update both files to import from `utils.ts`.

### 3.2 Create `UnifiedMemoryStore` 

**New file**: `src/memory/unifiedRetriever.ts` (partially stubbed, needs full implementation)

```typescript
export class UnifiedRetriever {
  constructor(
    private conversation: Memory,
    private memoryBank: MemoryBank,
    private sqlite: SqliteMemoryProxy,
    private vector: VectorMemoryStore,
    private project: ProjectMemory,
  ) {}

  async query(request: UnifiedMemoryQuery): Promise<UnifiedMemoryResult> {
    // 1. Fan out to all requested sources in parallel
    const [convResults, bankResults, sqliteResults, vectorResults, projectResults] =
      await Promise.allSettled([
        this.queryConversation(request),
        this.queryMemoryBank(request),
        this.querySqlite(request),
        this.queryVector(request),
        this.queryProject(request),
      ]);
    
    // 2. Merge, score by relevance + source priority
    const merged = this.mergeAndRank(results, request.priorities);
    
    // 3. Budget-aware compaction
    return this.compactToTokenBudget(merged, request.maxTokens);
  }

  private compactToTokenBudget(contexts: MemoryContext[], maxTokens: number): UnifiedMemoryResult {
    // Sort by relevanceScore DESC, fill budget greedily, compact overflowing items
    ...
  }
}
```

**Wire into** `PerceptionEngine` constructor (replace 5 individual system references with one `UnifiedRetriever`).

### 3.3 Fix `SystemPromptBuilder` — Enforce Token Budget

**Current problem** (`src/reasoning/systemPromptBuilder.ts:71-101`): ALL 6 memory bank files injected verbatim with no token limit.

**Fix**: Replace the manual assembly with budget-aware injection:
```typescript
// BEFORE (lines 71-101): 
if (bank) {
  prompt += `\n---\n## PROJECT MEMORY\n...${bank.projectBrief}\n${bank.productContext}...`;
}

// AFTER:
if (bank) {
  const bankText = this.buildBankSummary(bank);
  const allowed = Math.max(0, PROMPT_BUDGET_TOKENS - this.estimateTokens(prompt));
  const truncated = bankText.length > allowed * 4 
    ? bankText.slice(0, allowed * 4) + '\n[...truncated for context budget]'
    : bankText;
  prompt += `\n---\n## PROJECT MEMORY\n${truncated}`;
}
```

Also fix lines 61-68 (top-3 memories at 500 chars each) by using `Compressor.buildPrompt()` with the unified memory result.

**Target**: System prompts must not exceed `AGENT_PROMPT_BUDGET_TOKENS` (default: `contextWindowMaxTokens * 0.30`).

### 3.4 Add Compaction at Perception-Reasoning Boundary

**In `perceptionEngine.ts` after memory assembly (lines 141-163)**:
```typescript
// NEW: Compact perception memories before returning
const memoryResult = await this.unifiedRetriever.query({
  task,
  maxTokens: config.perceptionMemoryBudget ?? 4000,
  sources: ['conversation', 'memoryBank', 'semantic', 'codeRAG', 'projectProfile'],
  minRelevance: 0.3,
  priorities: { memoryBank: 1.5, codeRAG: 1.2, semantic: 1.0, conversation: 0.8, projectProfile: 0.6 }
});

return {
  ...perceptionResult,
  memories: memoryResult.contexts,
  // compactedMemoryContent is passed to SystemPromptBuilder
  _compactedMemory: memoryResult.compactedContent,
};
```

---

## Phase 4: Adversarial Parallelism — Thesis-Antithesis-Judge
> **Effort**: 5–6 days  
> **Expected quality lift**: +20–35% on complex tasks  
> **This is Co-Team's #1 technical differentiator vs LangChain/CrewAI**

### 4.1 Overview

The current pipeline evaluates candidates mechanically. The missing layer is **adversarial challenge** — forcing the best candidate to defend itself against an agent designed to find its flaws, then having a neutral judge rule on the debate. This mirrors how human engineering peer review works and dramatically improves output quality.

```
Current:  Candidates → Evaluation → Synthesis
New:      Candidates → Evaluation → [ANTITHESIS] → [JUDGE] → Synthesis
```

### 4.2 Add `antithesis` and `judge` to `ModelPlanner`

**File**: `src/reasoning/modelPlanner.ts`

After the 6 existing model configs are assigned, add:
```typescript
// Only add adversarial layer for complex/medium tasks (not turbo)
if (perception.complexity !== 'simple') {
  configs.push({
    id: 'antithesis_1',
    modelId: 'deepseek/deepseek-r1:free',  // Best at critique/reasoning
    provider: 'openrouter',
    role: 'antithesis',
    systemPrompt: await systemPromptBuilder.buildAntithesisPrompt(perception),
    temperature: 0.7,  // Higher temperature to find novel attack angles
    maxTokens: 3000,
    priority: 9,
  });

  configs.push({
    id: 'judge_1',
    modelId: 'google/gemini-2.5-pro:free',  // Best at synthesis/judgment
    provider: 'openrouter',
    role: 'judge',
    systemPrompt: await systemPromptBuilder.buildJudgePrompt(perception),
    temperature: 0.3,  // Lower temperature — needs deterministic, fair judgment
    maxTokens: 2000,
    priority: 10,
  });
}
```

### 4.3 Implement `AntithesisAgent` Logic

**In `parallelEngine.ts` — add adversarial post-processing**:
```typescript
async executeAdversarial(
  thesisCandidates: CandidateOutput[],
  antithesisConfig: ModelTaskConfig,
  judgeConfig: ModelTaskConfig,
  perception: PerceptionResult,
): Promise<{ challenges: AntithesisChallenge[]; verdict: JudgeVerdict }> {
  
  // 1. Select top-2 thesis candidates
  const topCandidates = thesisCandidates.slice(0, 2);
  
  // 2. Run antithesis agent against each thesis
  const challenges = await Promise.all(topCandidates.map(async thesis => {
    const antithesisPrompt = this.buildAntithesisPrompt(thesis, perception);
    const response = await this.router.send([{ role: 'user', content: antithesisPrompt }], 'antithesis');
    return this.parseAntithesisResponse(thesis.id, response.text);
  }));
  
  // 3. Run judge agent with thesis + all challenges
  const judgePrompt = this.buildJudgePrompt(topCandidates, challenges, perception);
  const judgeResponse = await this.router.send([{ role: 'user', content: judgePrompt }], 'judge');
  const verdict = this.parseJudgeVerdict(judgeResponse.text);
  
  return { challenges, verdict };
}
```

### 4.4 Update `Evaluator` to Incorporate Antithesis Results

**In `evaluator.ts`**:
```typescript
evaluateWithAdversarial(
  candidates: CandidateOutput[],
  challenges: AntithesisChallenge[],
  perception: PerceptionResult,
): EvaluationResult[] {
  const baseResults = this.evaluateAll(candidates, perception);
  
  // Penalize scores for candidates with high-severity antithesis challenges
  return baseResults.map(result => {
    const challenge = challenges.find(c => c.targetCandidateId === result.candidateId);
    if (!challenge) return result;
    
    const adversarialPenalty = challenge.confidenceScore * 0.15; // max 15% penalty
    return {
      ...result,
      overallScore: Math.max(0, result.overallScore - adversarialPenalty),
      challengeResults: [challenge],
      weaknesses: [...result.weaknesses, ...challenge.identifiedWeaknesses],
    };
  });
}
```

### 4.5 Add `adversarialSynthesize()` to `SynthesisEngine`

```typescript
adversarialSynthesize(
  candidates: CandidateOutput[],
  evaluations: EvaluationResult[],
  verdict: JudgeVerdict,
): SynthesisResult {
  if (verdict.verdict === 'affirm') {
    // Use thesis as-is (antithesis failed to find fatal flaws)
    return this.selectBest(candidates, evaluations);
  }
  
  if (verdict.verdict === 'revise' && verdict.revisedOutput) {
    // Judge produced a revised output resolving thesis/antithesis conflict
    return {
      method: 'adversarial',
      output: verdict.revisedOutput,
      candidatesUsed: [verdict.thesisId, verdict.antithesisId],
      reasoning: `Judge verdict: ${verdict.reasoning}`,
      scores: evaluations.map(e => ({ candidateId: e.candidateId, overallScore: e.overallScore })),
      qualityScore: verdict.combinedScore * 100,
      judgeVerdict: verdict,
    };
  }
  
  if (verdict.verdict === 'synthesize') {
    // Merge thesis with antithesis's best counterproposals
    return this.mergeWithCounterproposals(candidates, verdict);
  }
  
  // reject: fall back to next best candidate
  const ranked = evaluations.sort((a, b) => b.overallScore - a.overallScore);
  const fallback = candidates.find(c => c.id !== verdict.thesisId && !c.error);
  return this.selectSpecific(fallback || candidates[0], evaluations);
}
```

### 4.6 Wire Adversarial Step in `Orchestrator`

**In `orchestrator.ts`, between STEP 3 (Evaluation) and STEP 4 (Synthesis)**:
```typescript
// ════════════════════════════════════════════════════════════════
// STEP 3.5: ADVERSARIAL CHALLENGE (if complexity >= medium)
// ════════════════════════════════════════════════════════════════
let adversarialResult: { challenges: AntithesisChallenge[]; verdict: JudgeVerdict } | undefined;
if (perception.complexity !== 'simple' && modelConfigs.some(m => m.role === 'antithesis')) {
  try {
    const antithesisConfig = modelConfigs.find(m => m.role === 'antithesis')!;
    const judgeConfig = modelConfigs.find(m => m.role === 'judge')!;
    adversarialResult = await this.parallelEngine.executeAdversarial(
      successfulCandidates, antithesisConfig, judgeConfig, perception
    );
    evaluations = this.evaluator.evaluateWithAdversarial(candidates, adversarialResult.challenges, perception);
  } catch (err) {
    console.warn('[Co-Team] Adversarial step failed (non-fatal):', err);
  }
}
```

### 4.7 Add Role Instructions for `antithesis` and `judge`

**In `src/reasoning/systemPromptBuilder.ts`**:

```typescript
getRoleInstructions(role: string): string {
  switch (role) {
    case 'antithesis':
      return `You are a senior adversarial engineering reviewer.
Your job is to find FATAL FLAWS in the proposed solution.
Look for: security vulnerabilities, architectural mistakes, missing edge cases,
performance issues, incorrect assumptions about requirements.
Be aggressive but evidence-based. For each flaw, explain WHY it is a flaw
and provide a concrete alternative approach.
Format your response as JSON: { counterArguments, identifiedWeaknesses, proposedAlternatives, confidenceScore }`;

    case 'judge':
      return `You are an impartial engineering judge settling a technical debate.
You will be given:
1. A proposed solution (thesis)
2. Adversarial critiques of that solution (antithesis)
Consider all arguments objectively. Your verdict options:
- "affirm": thesis is sound, critiques are nitpicks
- "revise": incorporate specific antithesis insights into the thesis output  
- "synthesize": merge the best elements of both approaches
- "reject": thesis has fatal flaws; recommend the antithesis alternative
Output JSON: { verdict, reasoning, revisedOutput (if revise/synthesize), combinedScore }`;

    // ... existing role instructions
  }
}
```

---

## Phase 5: Metacognitive Evolution + GSD Engine Deepening
> **Effort**: 4–5 days  
> **Impact**: Creates a compounding self-improvement loop; makes GSD workflows actually drive output

### 5.1 Externalize All Hardcoded Prompts to `.coteam/prompts/`

Create a prompts directory structure loaded at runtime:

```
.coteam/
└── prompts/
    ├── selfmod-analysis.md       ← selfmod.ts lines 121-139
    ├── evolution.md              ← promptEvolutionEngine.ts lines 45-62
    ├── critic-coder.md           ← critics/critic.ts lines 51-70
    ├── critic-planner.md         ← critics/critic.ts lines 71-100
    ├── critic-designer.md        ← critics/critic.ts lines 101-130
    ├── role-antithesis.md        ← NEW
    ├── role-judge.md             ← NEW
    ├── role-coder.md             ← systemPromptBuilder.ts
    ├── role-planner.md
    ├── role-designer.md
    └── role-docs.md
```

**Update `promptLoader.ts`** (already exists) to load from these paths, with in-memory fallbacks for each prompt if file doesn't exist.

**Update `CoTeamConfig`** to add:
```typescript
interface CoTeamConfig {
  // ... existing
  promptsDir?: string;  // default: .coteam/prompts/
}
```

### 5.2 Create `src/evolution/evolutionConfig.ts`

Externalize all hardcoded evolution constants:
```typescript
// INSTEAD of constants in promptEvolutionEngine.ts:
export interface EvolutionConfig {
  minRunsBeforeEvolution: number;    // was: 5
  scoreThreshold: number;            // was: 70
  cooldownMs: number;                // was: 3600000
  rubricTargets: Array<'agentPrompts' | 'evaluationWeights' | 'criticPrompts' | 'sandboxRules'>;
  issueCategories: Record<string, string[]>; // derived from actual LearningEngine failure data
}
```

Load from `.coteam/evolution-config.json`; fall back to defaults.

### 5.3 Fix Evolution Issue Categories — Derive from Actual Failure Data

**Current** (`promptEvolutionEngine.ts:234-238`): Hardcoded strings `['missing error handling', 'inefficient code'...]`

**Fix**: Pull actual failure patterns from `LearningEngine`:
```typescript
generateVariant(role: string, currentPrompt: string): string | null {
  // NEW: derive issues from actual run failures, not hardcoded strings
  const failures = this.learningEngine.getErrorPatterns(role);
  const issues = failures.slice(0, 5).map(f => `- ${f.pattern}: ${f.frequency} occurrences, avg quality ${f.avgQuality}`);
  
  const evolutionPrompt = this.loadPromptTemplate('evolution').replace(
    '{issues}', issues.join('\n') || 'No recurring failures detected'
  );
  // ... rest of generation
}
```

### 5.4 Make GSD Workflows Actually Drive Output

**Current gap**: `orchestrator.runWithGSD()` calls `gsdEngine.execute()` for step orchestration, then immediately calls `this.run()` again — GSD state is decorative.

**Fix**: Make each GSD step's `output` feed into the next step's context:

```typescript
// In GsdEngine.execute() — return output per step, not just state
async executeStep(step: WorkflowStep, context: GSDContext): Promise<StepResult> {
  // Each step type maps to a specific Orchestrator operation:
  switch (step.type) {
    case 'perception':
      const perception = await context.orchestrator.perceptionEngine.perceive(context.task);
      context.artifacts['perception'] = JSON.stringify(perception);
      return { stepId: step.id, status: 'completed', output: context.artifacts['perception'], ... };
      
    case 'coding':
      // Pull perception from artifacts if available
      const priorPerception = context.artifacts['perception'] 
        ? JSON.parse(context.artifacts['perception']) 
        : await context.orchestrator.perceptionEngine.perceive(context.task);
      const candidates = await context.orchestrator.parallelEngine.executeAll(
        context.orchestrator.modelPlanner.planForStep(step, priorPerception),
        priorPerception
      );
      context.artifacts['coding_candidates'] = JSON.stringify(candidates);
      return { stepId: step.id, status: 'completed', output: JSON.stringify(candidates), ... };
      
    // ... per step type
  }
}
```

### 5.5 Add `SelfRoadmapEngine` Feedback Loop to `SuperController`

Currently `SelfRoadmapEngine` generates roadmap items but they don't automatically trigger `PromptEvolutionEngine`. Wire them:

```typescript
// In SuperController.decide() — check if evolution is due
async decide(task: string, mode: Mode): Promise<ControllerDecision> {
  const systemHealth = await this.selfRoadmap.assessHealth();
  
  // If health score is low AND evolution cooldown has passed → trigger evolution
  if (systemHealth.score < 70 && this.promptEvolution.isEvolutionDue()) {
    this.promptEvolution.scheduleEvolution(systemHealth.topWeaknesses);
  }
  
  // Return decision as before
  return { ... };
}
```

---

## Phase 6: Test Coverage & CI/CD Infrastructure
> **Effort**: 3–4 days (can run in parallel with P4/P5)  
> **Current coverage**: 5 test files, ~15% of critical paths uncovered

### 6.1 Priority Test Files to Create

```
packages/core/src/__tests__/
├── evaluation/
│   └── evaluator.test.ts          ← Test weighted scoring, adversarial penalty
├── synthesis/
│   └── synthesisEngine.test.ts    ← Test select-best, merge, adversarial methods
├── reasoning/
│   ├── parallelEngine.test.ts     ← Test Promise.allSettled semantics, error isolation
│   └── modelPlanner.test.ts       ← Test role assignments per complexity level
├── security/
│   ├── sandboxPolicy.test.ts      ← Critical: test all blocklist patterns
│   ├── fileWritePolicy.test.ts    ← Test sensitive file detection
│   └── mcpSanitizer.test.ts       ← Test prompt injection detection
├── mcp/
│   └── mcpClient.test.ts          ← Test tool call parsing, result sanitization
├── selfmod/
│   └── selfmod.test.ts            ← Test apply/revert, type-check gate
└── feedback/
    └── feedbackLoop.test.ts       ← Test correction context generation
```

### 6.2 Add Pre-commit Hooks

Add to `package.json`:
```json
"scripts": {
  "precommit": "npm run lint && npm run typecheck && npm run test:core"
}
```

Install `husky` + `lint-staged` in devDependencies.

### 6.3 Add GitHub Actions CI Workflow

```yaml
# .github/workflows/ci.yml
name: Co-Team CI
on: [push, pull_request]
jobs:
  test:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with: { node-version: '20', cache: 'npm' }
      - run: npm ci
      - run: npm run build
      - run: npm run lint
      - run: npm run test
      - run: npm run typecheck
```

---

## Performance Optimization Targets

Beyond correctness, these optimizations reduce latency and token cost:

### PO-1: Availability Cache Warm-Up
**Current**: `ModelRouter.checkAvailability()` probes Ollama + OpenRouter on first request (adds 500–2000ms to first run).  
**Fix**: Warm the cache on `Orchestrator` construction (fire-and-forget):
```typescript
// In constructor:
this.router.checkAvailability().catch(() => {}); // Warm cache async, no-await
```

### PO-2: Perception Parallelism
**Current**: 7 context sources are called sequentially (lines 73-189 in perceptionEngine.ts).  
**Fix**: They're already using `Promise.allSettled` — verify all 7 are truly parallel and no hidden `await` sequentializes them.

### PO-3: Agent Token Budget Tuning
**Current**: Coder gets 8192 output tokens even for simple tasks.  
**Fix**: Scale output budget by complexity:
```typescript
const budget = getTokenBudget(role);
const complexityMultiplier = { simple: 0.4, medium: 0.7, complex: 1.0, turbo: 0.2 };
const scaledBudget = { ...budget, output: Math.round(budget.output * complexityMultiplier[complexity]) };
```

### PO-4: Incremental Repo Map
**Current**: `RepoMapGenerator.generate()` re-scans entire workspace on every perception call.  
**Fix**: Cache the repo map for 30s, invalidating only when file watcher detects changes.

### PO-5: Context Window Compressor Integration
**Current**: `Compressor.buildPrompt()` exists with priority-based budget enforcement but is NOT used in `SystemPromptBuilder`.  
**Fix**: Replace manual prompt assembly in `SystemPromptBuilder.build()` with `Compressor.buildPrompt(sections, budgetTokens)`.

---

## Target Metrics (Before vs After)

| Metric | Current (v0.5) | Target (v1.0) |
|--------|---------------|---------------|
| Avg quality score (complex tasks) | ~55-65/100 | ~75-85/100 |
| Critical security vulnerabilities | 10+ | 0 |
| Context token waste (memory bloat) | Uncontrolled | < 30% of prompt budget |
| First-run latency overhead | 500–2000ms | < 200ms |
| Test coverage (critical paths) | ~15% | ≥ 80% |
| Platform support | VS Code + partial CLI | VS Code + CLI + Server + any Node.js host |
| GSD workflow integration depth | Decorative | Full step-by-step output accumulation |
| Self-mod safety | ❌ Unsandboxed | ✅ Type-checked + sandboxed + reversible |

---

## Implementation Order (Dependency Graph)

```
Phase 1 (Security) ──────────────────────────────────────────── MUST BE FIRST
    │
    ├──→ Phase 2 (Platform) ────────────────────────────────── Can start in parallel
    │        │
    │        └──→ Phase 3 (Memory) ───── After P2 (uses platform FS)
    │                  │
    └──→ Phase 3 (Memory) ─────────────────────────────────── Depends on P1 (sandbox gates)
              │
              └──→ Phase 4 (Adversarial) ─── After P3 (needs compacted context for judge)
                        │
                        └──→ Phase 5 (Evolution) ── After P4 (evolved prompts use judge feedback)
                                  │
                                  └── Phase 6 (Tests) ── Can run throughout, prioritize P1 tests first
```

### Sprint Plan (Suggested 4-Week Schedule)

| Week | Focus | Deliverables |
|------|-------|-------------|
| Week 1 | P1 Security | `mcpSanitizer.ts`, `fileWritePolicy.ts`, CommandExecutor→SandboxPolicy consolidation, SelfMod safety gates |
| Week 2 | P2 Platform + P3 Memory start | `nodeAdapter.ts`, ConfigManager fix, `memoryUtils.ts` dedup, `UnifiedRetriever` |
| Week 3 | P3 Memory finish + P4 Adversarial start | `SystemPromptBuilder` budget fix, antithesis/judge agent types + model configs |
| Week 4 | P4 finish + P5 + P6 | Full adversarial pipeline wiring, prompt externalization, evolution fix, test coverage |

---

## Why This Beats the Competition

| Platform | Co-Team v1.0 Advantage |
|----------|------------------------|
| **LangChain** | LangChain is a toolkit, not an agent. Co-Team is an autonomous loop with perception→adversarial-reasoning→synthesis — no prompt template assembly required |
| **AutoGen** | AutoGen's multi-agent is conversational (agents talk to each other in text). Co-Team's adversarial parallelism runs structured thesis-antithesis-judge with typed verdicts and scored synthesis |
| **CrewAI** | CrewAI requires manual role definition per task. Co-Team's ModelPlanner auto-assigns roles based on perceived task complexity and domain |
| **LangGraph** | LangGraph is a graph execution engine — developer must define all nodes/edges. Co-Team's GSD workflows auto-select the right workflow for the task and execute step-by-step |
| **Devin** | Devin is a black-box SaaS. Co-Team is fully local/free-first — runs on Ollama with zero cloud spend, full auditability, and self-modification |
| **Cursor/Copilot** | Reactive single-turn tools. Co-Team is a proactive, iterative loop with memory, learning, and autonomous debugging |

**The decisive advantage**: Co-Team is the only system that combines:
1. ✅ Free-first (OpenRouter free tier + Ollama) — zero cost baseline
2. ✅ Adversarial self-verification (thesis-antithesis-judge)  
3. ✅ Continuous unsupervised learning (LearningEngine → PromptEvolution)
4. ✅ Platform-agnostic core (runs in VS Code, CLI, server, any Node.js host)
5. ✅ Autonomous version control with git checkpoints + semantic commits
6. ✅ MCP tool integration for extensibility

---

## Appendix A: File Change Summary

| Phase | Files Changed/Created | Net Lines |
|-------|-----------------------|-----------|
| P1 | `mcpSanitizer.ts` (new), `fileWritePolicy.ts` (new), `commandExecutor.ts` (refactor), `sandboxPolicy.ts` (patch), `executor.ts` (add validation), `selfmod.ts` (safety gate) | +450, -80 |
| P2 | `nodeAdapter.ts` (new), `cli/index.ts` (wire), `server/index.ts` (wire), `config.ts` (singleton fix) | +350, -20 |
| P3 | `memory/utils.ts` (expand), `memory/unifiedRetriever.ts` (implement), `perceptionEngine.ts` (wire), `systemPromptBuilder.ts` (budget fix) | +600, -120 |
| P4 | `types.ts` (extend interfaces), `modelPlanner.ts` (add roles), `parallelEngine.ts` (adversarial method), `evaluator.ts` (adversarial scoring), `synthesisEngine.ts` (adversarial synth), `orchestrator.ts` (step 3.5), `systemPromptBuilder.ts` (new role instructions) | +900, -50 |
| P5 | `evolution/evolutionConfig.ts` (new), `promptEvolutionEngine.ts` (derive from failures), `selfmod.ts` (externalize prompts), `gsdEngine.ts` (step-driven output) | +400, -200 |
| P6 | 12 new test files | +2000, 0 |

**Total**: ~4700 lines added, ~470 lines removed → net +4230 lines  
**Target release**: v1.0.0

---

*Generated by Co-Team deep scan · 2026-07-01 · Session memory: `coteam-memory.json`*
