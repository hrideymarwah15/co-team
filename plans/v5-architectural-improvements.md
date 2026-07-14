# Co-Team v5+ Architectural Improvements — Implementation Plan & Status

> Generated 2026-06-12 | Based on NotebookLM academic research backed architecture review

---

## Execution Strategy

**Priority order per dependency graph:**
1. **MCP Zero-Trust Validation** (independent — no upstream deps)
2. **Enhanced Sandboxing — Core** (independent — no upstream deps)
3. **Metacognitive Self-Modification Externalization** (depends on sandboxing)
4. **Deep Cognition — Memory Unification** (independent, but benefits from MCP sanitization)
5. **Adversarial Parallelism (Thesis-Antithesis-Judge)** — **HIGHEST ROI** but depends on foundations 1-4

The document's recommendation:
> The transition from passive synthesis to the **Adversarial Parallelism (Thesis-Antithesis-Judge)** protocol provides the highest immediate ROI. By forcing logic to survive active adversarial critique before compilation, the success rate of autonomous task execution and self-modification will dramatically increase.

---

## Files Created (Phase 1-2 Complete)

### `src/mcp/mcpSanitizer.ts` — ✅ DONE
Zero-trust input validation for all MCP payloads.
- Sanitizes tool descriptions (strips prompt injection patterns, enforces length limits)
- Sanitizes tool results (redacts secrets, blocks instruction injection)
- Validates tool argument schemas
- Rate limit enforcement per server
- Configurable via `MCPValidationConfig`

### `src/runtime/fileWritePolicy.ts` — ✅ DONE
Security validation for LLM-generated file writes.
- Blocks sensitive file patterns (.env, *.pem, id_rsa, credentials, AWS config)
- Scans file content for hardcoded secrets (API keys, passwords, tokens, private keys)
- Detects dangerous code patterns (eval, Function constructor, innerHTML, execSync)
- Configurable via `FileWritePolicyConfig`
- Supports sanitization (redacted secrets replace original content)

### `src/memory/utils.ts` — ✅ DONE
Deduplicated shared memory utilities.
- `getEmbedding()` — cached Ollama embeddings (deduplicates SqliteMemoryProxy + VectorMemoryStore)
- `cosineSimilarity()` — vector similarity calculation
- `jaccardSimilarity()` — set-based similarity
- `textSimilarity()` — token-based text similarity
- `normalizeVector()`, `vectorDotProduct()` — vector math
- `isOllamaAvailable()` — health check

## Files Modified (Phase 1-2 Complete)

### `src/mcp/mcpClient.ts` — ✅ DONE
- Added `MCPSanitizer` field + constructor param `MCPValidationConfig`
- `listTools()`: sanitizes tool names and descriptions with `MCPSanitizer`
- `callTool()`: adds rate limiting + sanitizes tool results before returning
- `getToolDescriptionsForLLM()`: sanitizes descriptions before LLM context injection
- `parseToolCalls()`: hardened argument parsing (validates JSON shape, rejects unsafe values)
- Added `getSanitizer()` accessor

### `src/runtime/sandboxPolicy.ts` — ✅ DONE
- Added 7 new blocklist patterns: `passwd`, `crontab`, `wget`, SSH directory access, parent traversal, env injection
- Removed `../` exception for read commands (git, find, grep, ls) — all traversal now blocked

### `src/executor/commandExecutor.ts` — ✅ DONE
- Replaced duplicate `COMMAND_ALLOWLIST` + `BLOCKED_PATTERNS` with delegation to `SandboxPolicy`
- `isAllowed()` now calls `SandboxPolicy.validate()`
- `execute()` uses `SandboxPolicy.getLimits()` for timeout/maxOutput
- `getAllowedCommandsDescription()` delegates to `SandboxPolicy.getAllowedCommandsSummary()`

### `src/executor/executor.ts` — ✅ DONE
- Added `FileWritePolicy` field
- File writes now validated through `FileWritePolicy.validate()` before disk write
- `isBlockedPath()` check integrated into path sanitization
- Sensitive content is redacted before writing

### `src/memory/sqliteMemoryProxy.ts` — ✅ DONE
- Removed redundant `OllamaProvider` import and field
- `getEmbedding()` now delegates to shared `memory/utils.ts`
- `cosineSimilarity()` now uses shared utility

### `src/selfmod/selfmod.ts` — ✅ DONE
- Added `SelfModConfig` interface with externalizable fields:
  - `focusAreas`, `preferredModel`, `maxTargets`, `sandboxEnabled`, `typeCheckBeforeApply`, `analysisPromptTemplate`
- `SelfModEngine` now accepts optional `SelfModConfig` in constructor
- Analysis prompt template is now configurable (not hardcoded)
- `runKarpathyLoop()`: validates build command through `SandboxPolicy` before execution
- `apply()`: runs `tsc --noEmit` type-check before writing (when `typeCheckBeforeApply` enabled)
- `evolveCoreLogic()`: validates build command through sandbox before executing
- Added `getConfig()` / `updateConfig()` methods

### `src/types.ts` — ✅ DONE
Added interfaces for adversarial parallelism and deep cognition:

```typescript
// Adversarial Parallelism
interface AntithesisChallenge { targetCandidateId; counterArguments[]; identifiedWeaknesses[]; severityScores; proposedAlternatives[]; confidenceScore }
interface DebateRound { round; thesisId; antithesisId; thesisResponse; antithesisCritique; timestamp }
interface JudgeVerdict { thesisId; antithesisId; verdict: 'affirm'|'revise'|'reject'|'synthesize'; reasoning; revisedOutput?; combinedScore; decisions[] }

// Deep Cognition
type MemorySource = 'conversation' | 'memoryBank' | 'semantic' | 'codeRAG' | 'projectProfile'
interface UnifiedMemoryQuery { task; maxTokens; sources?; minRelevance; priorities? }
interface UnifiedMemoryResult { contexts[]; totalTokens; sourceStats; compactedContent }

// Extended existing types
DomainType: added 'antithesis' | 'judge'
EvaluationResult: added challengeResults?: AntithesisChallenge[]
SynthesisMethod: added 'adversarial'
SynthesisResult: added judgeVerdict?: JudgeVerdict
```

---

## Files Pending (Phase 3 — Adversarial Parallelism)

### `src/evaluation/antithesisAgent.ts` — 📋 PENDING
Antithesis challenge generation agent.
- Receives `CandidateOutput[]` + `PerceptionResult`
- For each candidate (or top N), generates adversarial critique:
  - Security flaws, missing error handling, incorrect logic, regression risks
  - Counter-arguments, alternative approaches
  - Severity scoring across 4 dimensions: security, correctness, completeness, performance
- Returns `AntithesisChallenge[]`
- System prompt template: "You are an ADVERSARIAL CODE REVIEWER. Your job is to find every flaw, edge case, and security vulnerability..."

### `src/evaluation/judgeAgent.ts` — 📋 PENDING
Debate resolution agent.
- Receives original candidate (Thesis) + adversarial critique (Antithesis)
- Evaluates whether critiques are valid, determines what needs to be fixed
- Returns `JudgeVerdict` with:
  - `verdict`: 'affirm' (thesis stands) | 'revise' (apply specific fixes) | 'reject' (discard) | 'synthesize' (merge best parts)
  - `revisedOutput`: corrected code when verdict is 'revise'
  - `combinedScore`: 0-100 quality after debate
  - `decisions`: per-category decisions with rationale
- System prompt template: "You are a JUDGE AGENT. Given a thesis (original output) and antithesis (critique), resolve..."

### `src/evaluation/adversarialDebate.ts` — 📋 PENDING
3-turn debate orchestrator.
- Orchestrates: Thesis (original) → Antithesis (critique) → Thesis Defense → Antithesis Rebuttal → Judge Resolution
- Configurable debate rounds (default: 2-3)
- Integrates with `ParallelEngine` for concurrent execution
- Returns `DebateRound[]` + final `JudgeVerdict`
- Debate flow:
  ```
  Round 1: AntithesisAttack → analyzes candidate output for flaws
  Round 2: ThesisDefense → defends original approach, addresses specific critiques
  Round 3: JudgeResolve → evaluates complete debate, delivers final verdict
  ```

### Pipe-line Integration in `src/orchestrator.ts` — 📋 PENDING
Insert adversarial debate phase between evaluation (step 3) and synthesis (step 4):
```
Current: Perception → ParallelReasoning → Evaluation → Synthesis → Execution
New:     Perception → ParallelReasoning → Evaluation → AdversarialDebate → Synthesis → Execution
```
Changes needed:
- After `evaluator.evaluateAll()` produces `EvaluationResult[]`, select top N candidates
- For each top candidate, run `AdversarialDebateEngine.debate(candidate, perception)`
- Pass `AntithesisChallenge[]` into `EvaluationResult.challengeResults`
- Pass `JudgeVerdict` into `SynthesisResult.judgeVerdict`
- Modify `SynthesisEngine.synthesize()` to handle `method: 'adversarial'`

### `src/reasoning/modelPlanner.ts` — 📋 PENDING
Add `antithesis` and `judge` role configurations alongside existing 6 roles:
- `role: 'antithesis'`: dedicated to adversarial code review
- `role: 'judge'`: dedicated to debate resolution
- Model assignment: prefer gpt-4o-mini for antithesis (fast, sharp), claude-3.5-sonnet for judge (thorough, analytical)

### `src/reasoning/systemPromptBuilder.ts` — 📋 PENDING
Add role instructions for antithesis and judge:
- Antithesis prompt: adversarial code reviewer persona
- Judge prompt: impartial debate resolution persona

---

## Files Pending (Process Enhancement)

### `src/memory/vectorMemory.ts` — 📋 PENDING
- Replace inline `getEmbedding()` with shared `memory/utils.ts`
- Replace inline `cosineSimilarity()` with shared `memory/utils.ts`

### `src/memory/unifiedMemoryStore.ts` — 📋 PENDING
Unified memory query interface across all 5 memory systems.
- Single `query(UnifiedMemoryQuery)` method delegates to all backends
- Token budget enforcement via `Compressor.buildPrompt()`
- Results merged, prioritized, and compacted
- Backend: delegates to Memory, MemoryBank, SqliteMemoryProxy, VectorMemoryStore, ProjectMemory

### `src/evolution/promptEvolutionEngine.ts` — 📋 PENDING
Externalize hardcoded configs:
- `MIN_RUNS_BEFORE_EVOLUTION`, `SCORE_THRESHOLD`, `EVOLUTION_COOLDOWN_MS` → configurable
- `EVOLUTION_PROMPT` → loadable from `.coteam/prompts/evolution.md`
- Issue categories → derived from actual failure data, not hardcoded strings
- Rubric targets → extensible: agentPrompts, evaluationWeights, criticPrompts, sandboxRules

### `src/runtime/mcpBridge.ts` — 📋 PENDING
- Add MCPSanitizer integration for getToolDescriptionsForLLM()
- Add response validation: content-type check, size limits, schema validation
- Deprecate in favor of MCPClient (dual system creates inconsistency)

### `src/perception/perceptionEngine.ts` — 📋 PENDING
- Replace manual memory assembly with `UnifiedMemoryStore.query()` call
- Apply token budget enforcement with `Compressor.buildPrompt()`

### `src/reasoning/systemPromptBuilder.ts` — 📋 PENDING
- Add overall prompt budget enforcement using `Compressor`
- Apply memory bank token budget (currently injected verbatim, unlimited)
- Use pre-compacted `UnifiedMemoryResult.compactedContent` instead of raw memory concatenation

### `.planning/` — 📋 PENDING
Update planning documents:
- `STATE.md`: update current phase to "Architectural Improvement - In Progress"
- `TASKS.md`: add new tasks for each pending item
- `DECISIONS.md`: add ADRs for each architectural decision
- `ROADMAP.md`: add new milestone for v5+ improvements

---

## Dependency Order for Pending Work

```
Phase 3 (Adversarial Parallelism):
  1. src/evaluation/antithesisAgent.ts        ← No deps, creates standalone agent
  2. src/evaluation/judgeAgent.ts              ← No deps, creates standalone agent
  3. src/evaluation/adversarialDebate.ts       ← Depends on 1, 2
  4. src/reasoning/systemPromptBuilder.ts      ← Add antithesis/judge role prompts
  5. src/reasoning/modelPlanner.ts             ← Add antithesis/judge model configs
  6. src/evaluation/evaluator.ts              ← Inject AntithesisChallenge
  7. src/synthesis/synthesisEngine.ts          ← Add adversarial synthesize method
  8. src/orchestrator.ts                      ← Wire debate into pipeline

Remaining Phase 2 cleanup:
  9.  src/memory/vectorMemory.ts              ← Deduplicate with utils.ts
  10. src/memory/unifiedMemoryStore.ts         ← Unified memory interface
  11. src/evolution/promptEvolutionEngine.ts   ← Externalize configs
  12. src/runtime/mcpBridge.ts                 ← Sanitize + deprecate
  13. src/perception/perceptionEngine.ts       ← Unified memory integration
```

---

## Key Design Decisions

1. **MCPSanitizer is a standalone class** (not middleware) — allows both MCPClient and MCPBridge to share the same sanitizer instance
2. **FileWritePolicy blocks .env AND scans content** — two-layer defense: pattern-based path blocking + regex-based content scanning
3. **SandboxPolicy consolidation** — CommandExecutor no longer has its own duplicate allowlist; delegates to a single source of truth
4. **Self-modification type-check** — `tsc --noEmit` runs before patches are applied (with automatic rollback on failure)
5. **Memory deduplication** — shared `getEmbedding()` and `cosineSimilarity()` in `memory/utils.ts` eliminates duplicate Ollama API calls
6. **Adversarial debate as a pipeline phase** — not a separate agent pipeline; sits between evaluation and synthesis for seamless integration
7. **Config externalization via config files** — not runtime, to avoid coupling execution to file I/O during every call

---

## Status Summary

| Improvement | New Files | Modified Files | Status |
|---|---|---|---|
| MCP Zero-Trust Validation | `src/mcp/mcpSanitizer.ts` | `src/mcp/mcpClient.ts` | ✅ DONE |
| Enhanced Sandboxing | `src/runtime/fileWritePolicy.ts` | `src/runtime/sandboxPolicy.ts`, `src/executor/commandExecutor.ts`, `src/executor/executor.ts` | ✅ DONE |
| Memory Deduplication | `src/memory/utils.ts` | `src/memory/sqliteMemoryProxy.ts` | ✅ DONE |
| Self-Mod Externalization | — | `src/selfmod/selfmod.ts` | ✅ DONE |
| Type System Extension | — | `src/types.ts` | ✅ DONE |
| Adversarial Parallelism | 3 files pending | 5 files pending | 📋 PENDING |
| Memory Unification | 1 file pending | 3 files pending | 📋 PENDING |
| Evolution Externalization | — | 1 file pending | 📋 PENDING |
| MCP Bridge Sanitization | — | 1 file pending | 📋 PENDING |
| Planning Docs Update | — | 4 files pending | 📋 PENDING |