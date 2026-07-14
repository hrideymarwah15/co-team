# Co-Team Architecture Review & Improvement Plan

## Executive Summary

Co-Team has a ambitious multi-agent pipeline architecture (Perception → Reasoning → Evaluation → Synthesis → Execution), but the implementation suffers from **critical architectural issues** that limit reliability, testability, and maintainability. The most severe problems are: a God Object orchestrator with 20+ hardcoded dependencies, fragmented memory systems, dead legacy code from the v4 agent pipeline, and no dependency injection or event system. This plan proposes 15 prioritized improvements organized into 3 phases.

---

## Current Architecture Diagram

```mermaid
flowchart TD
    A[User Task] --> B[Orchestrator.run - 280 lines God Object]
    B --> C[PerceptionEngine]
    B --> D[ModelPlanner]
    B --> E[ParallelEngine]
    B --> F[Evaluator]
    B --> G[SynthesisEngine]
    B --> H[Executor]
    B --> I[AutoDebug]
    B --> J[LearningEngine]
    B --> K[SuperController]
    B --> L[FeedbackLoop - DEAD v4]
    B --> M[SelfModEngine]
    B --> N[MCPClient]
    B --> O[GitManager]
    B --> P[ProcessManager]
    B --> Q[KnowledgeStore]
    B --> R[ProjectMemory]
    B --> S[Memory - JSON]
    B --> T[SqliteMemoryProxy]
    B --> U[MemoryBank]

    C --> Q
    C --> R
    C --> T
    C --> U
    C --> V[ContextExtractor]
    C --> W[MemoryRetriever]
    C --> X[GoalIdentifier]

    E --> Y[ModelRouter]
    Y --> Z[OpenRouterProvider]
    Y --> AA[OllamaProvider]

    style B fill:#ff6b6b,color:#fff
    style L fill:#999,color:#fff
    style S fill:#ffa94d,color:#fff
    style T fill:#ffa94d,color:#fff
    style U fill:#ffa94d,color:#fff
```

**Red** = Critical issue (God Object). **Orange** = Fragmented systems. **Gray** = Dead code.

---

## Issue #1: God Object Orchestrator — CRITICAL

**File:** [`src/orchestrator.ts`](src/orchestrator.ts)

**Problem:** The `Orchestrator` class is a 519-line God Object that:
- Instantiates **20+ subsystems** directly in its constructor (lines 136-215)
- Has a **duplicate fallback constructor** (lines 184-215) that re-creates everything with different params
- The `run()` method is **280+ lines** doing everything from perception through execution, learning, and recording
- Mixes concerns: pipeline orchestration, self-modification, MCP management, learning, memory storage
- No dependency injection — all dependencies are hardcoded `new X()` calls

**Impact:** Cannot test any subsystem independently. Cannot swap providers. Cannot mock for unit tests. Any change to any subsystem requires modifying the Orchestrator.

**Fix:** Split into thin `PipelineCoordinator` + injectable subsystems via DI container.

---

## Issue #2: Duplicate Complexity Analysis — HIGH

**Files:** [`src/providers/router.ts:32-69`](src/providers/router.ts:32), [`src/perception/perceptionEngine.ts:135-140`](src/perception/perceptionEngine.ts:135), [`src/superController.ts`](src/superController.ts)

**Problem:** Three separate systems compute task complexity differently:
1. `ModelRouter.analyzeComplexity()` — heuristic keyword matching + Ollama intent classification
2. `PerceptionEngine.determineComplexity()` — word count + goal count
3. `SuperController.analyzeComplexity()` — its own heuristic logic

These produce **inconsistent results**. A task might be `simple` in Perception but `complex` in the Router, leading to mismatched model selection and agent counts.

**Fix:** Single `ComplexityAnalyzer` service used by all subsystems. Perception produces the canonical complexity; other systems consume it.

---

## Issue #3: Dead v4 Agent Pipeline Code — HIGH

**Files:** [`src/feedback/feedbackLoop.ts`](src/feedback/feedbackLoop.ts), [`src/superController.ts:196-199`](src/superController.ts:196), [`src/providers/router.ts:72-79`](src/providers/router.ts:72), [`src/orchestrator.ts:69-90`](src/orchestrator.ts:69)

**Problem:** The v5 pipeline replaced the sequential agent pipeline (planner→coder→designer→docs→business) with parallel model execution, but legacy code remains:
- `FeedbackLoop` validates `REQUIRED_SECTIONS` for all 5 agent roles (lines 44-50) — never triggered in v5
- `SuperController.selectOptimalModels()` iterates over 5 roles (line 196) — unused in v5
- `ModelRouter.getRequiredAgents()` returns agent arrays — unused in v5
- `OrchestrationResult` has `agentResults: AgentResult[]` and `critiques: CritiqueResult[]` — always empty arrays
- `TokenUsage` still has `copilotTokens` field — Copilot was removed
- `BaseAgent`, `AgentResult`, `AgentRole` types imported but agent pipeline is dead

**Fix:** Remove all v4 agent pipeline code. Update types to reflect v5 architecture only.

---

## Issue #4: No Dependency Injection — HIGH

**File:** [`src/orchestrator.ts:136-215`](src/orchestrator.ts:136)

**Problem:** All 20+ subsystems are instantiated with `new X()` inside the Orchestrator constructor. No interfaces, no factory patterns, no IoC container. The fallback constructor duplicates all creation logic with different parameters.

**Impact:** 
- Cannot unit test any subsystem in isolation
- Cannot swap implementations (e.g., mock provider for testing)
- Cannot configure subsystems independently
- Constructor is 80+ lines of pure object creation

**Fix:** Introduce a lightweight DI container or factory pattern. Define interfaces for each subsystem. Inject dependencies through constructor parameters.

---

## Issue #5: Memory System Fragmentation — HIGH

**Files:** [`src/memory/memory.ts`](src/memory/memory.ts), [`src/memory/projectMemory.ts`](src/memory/projectMemory.ts), [`src/learning/knowledgeStore.ts`](src/learning/knowledgeStore.ts), [`src/memory/sqliteMemoryProxy.ts`](src/memory/sqliteMemoryProxy.ts), [`src/memory/memoryBank.ts`](src/memory/memoryBank.ts)

**Problem:** 5 different memory systems with no unified interface:
1. `Memory` — JSON file, conversation history, keyword search only
2. `ProjectMemory` — VS Code globalState, project context/rules
3. `KnowledgeStore` — JSON file, TF-IDF vector search, patterns/solutions
4. `SqliteMemoryProxy` — SQLite + Ollama embeddings, semantic cosine search
5. `MemoryBank` — file-based, structured memory bank state

Each has its own storage format, query mechanism, and persistence strategy. The `PerceptionEngine` must query all 5 separately and manually merge results.

**Fix:** Create a unified `MemoryProvider` interface with composite `MemoryManager` that delegates to backends. Single query API: `memoryManager.query(task, options)`.

---

## Issue #6: vscode Module Import Hack — MEDIUM

**Files:** [`src/orchestrator.ts:49-52`](src/orchestrator.ts:49), [`src/executor.ts:5-10`](src/executor.ts:5), [`src/superController.ts:27-32`](src/superController.ts:27)

**Problem:** Multiple files use `eval('require')('vscode')` to import the VS Code API. This:
- Is a **security risk** (eval executes arbitrary code)
- Makes **testing impossible** (cannot mock vscode)
- Is **fragile** (depends on runtime environment)
- Violates VS Code extension best practices

**Fix:** Pass `vscode` API as a dependency through the DI container. Use proper module imports where possible. For webview-only code, use the standard `import * as vscode from 'vscode'`.

---

## Issue #7: No Event Bus / Observer Pattern — MEDIUM

**File:** [`src/orchestrator.ts:218-494`](src/orchestrator.ts:218)

**Problem:** Progress reporting uses callback functions (`ProgressCallback`) passed through the pipeline. No centralized event system. This makes it hard to:
- Add new listeners (logging, metrics, UI updates) without modifying pipeline code
- Decouple subsystems from progress reporting
- Support multiple simultaneous consumers of events

**Fix:** Introduce an `EventBus` with typed events. Subsystems emit events; consumers subscribe independently.

---

## Issue #8: Naive Synthesis Engine — MEDIUM

**File:** [`src/synthesis/synthesisEngine.ts`](src/synthesis/synthesisEngine.ts)

**Problem:** The merge strategy concatenates markdown sections by header (`## ...` blocks). This:
- Cannot merge code intelligently (needs AST-level merging)
- No conflict resolution for overlapping code blocks
- Quality score is just `overallScore * 100` — not a real quality assessment
- Falls back to raw concatenation with HTML comment header

**Fix:** Implement section-aware merging with code block detection. Add LLM-based quality verification. Support structured output formats (FILES_TO_CREATE blocks).

---

## Issue #9: Heuristic-only Evaluation — MEDIUM

**File:** [`src/evaluation/evaluator.ts`](src/evaluation/evaluator.ts)

**Problem:** All 5 scorers use heuristics (keyword matching, length checks, etc.). No LLM-based evaluation. This means:
- Accuracy scorer likely just checks for required sections/keywords
- No actual code quality analysis (linting, type checking, etc.)
- Cannot distinguish between good and bad code structurally
- Historical success scorer has limited data for new models

**Fix:** Add optional LLM-based evaluation pass using a fast/cheap model. Integrate static analysis (TypeScript compiler API) for code quality checks.

---

## Issue #10: No Streaming / Progressive Output — MEDIUM

**Files:** [`src/providers/openrouter.ts`](src/providers/openrouter.ts), [`src/providers/ollama.ts`](src/providers/ollama.ts)

**Problem:** LLM calls wait for full completion before returning. No streaming support. Users see nothing until the entire pipeline completes (potentially 2+ minutes for complex tasks).

**Fix:** Add streaming support to `LLMProvider` interface. Stream partial results to webview. Show progressive output as models generate.

---

## Issue #11: No Structured Error Types — MEDIUM

**Files:** Throughout the codebase

**Problem:** Errors are strings or generic `Error` objects. No error codes, no error hierarchy, no structured error data. Many `try/catch` blocks swallow errors with `console.warn` and continue.

**Fix:** Create `CoTeamError` hierarchy with codes (e.g., `PERCEPTION_FAILED`, `PROVIDER_TIMEOUT`, `EXECUTION_ERROR`). Replace swallowed errors with proper error boundaries.

---

## Issue #12: API Key Security — LOW

**File:** [`package.json:43-47`](package.json:43), [`src/extension.ts:49-59`](src/extension.ts:49)

**Problem:** OpenRouter API key stored in VS Code settings (`coTeam.openRouterApiKey`) which is persisted in plain text `settings.json`. VS Code provides a `SecretStorage` API for sensitive data.

**Fix:** Use `vscode.ExtensionContext.secrets` for API key storage instead of settings.

---

## Issue #13: Self-Modification Safety — LOW

**File:** [`src/selfmod/selfmod.ts`](src/selfmod/selfmod.ts)

**Problem:** Self-modification can alter extension source code with only `.bak` file backups. No git integration for safety. No validation of generated patches before applying.

**Fix:** Require git snapshot before self-mod. Validate patches with TypeScript compiler before applying. Add dry-run mode.

---

## Issue #14: Provider Abstraction Too Thin — LOW

**File:** [`src/providers/types.ts:30-34`](src/providers/types.ts:30)

**Problem:** `LLMProvider` interface has only `send()` and `available()`. No support for:
- Streaming responses
- Function/tool calling
- Structured output enforcement (JSON mode)
- Cancellation/abort
- Retry with backoff

**Fix:** Expand `LLMProvider` interface with streaming, cancellation, and retry capabilities.

---

## Issue #15: Test Coverage Gap — LOW

**Files:** [`src/__tests__/`](src/__tests__/)

**Problem:** Only 5 test files exist. No tests for: providers, evaluation, synthesis, execution, orchestrator pipeline, feedback loop, learning engine. The VS Code mock is basic.

**Fix:** Add comprehensive test suite. Start with provider mocks, then evaluation, synthesis, and pipeline integration tests.

---

## Proposed Architecture (After Improvements)

```mermaid
flowchart TD
    A[User Task] --> B[PipelineCoordinator - thin 50 lines]
    B --> C[EventBus]
    C --> D[Webview UI]
    C --> E[Metrics Logger]
    C --> F[Learning Engine]

    B --> G[PerceptionEngine]
    G --> H[ComplexityAnalyzer - single source]
    G --> I[MemoryManager - unified interface]
    I --> I1[JsonMemoryBackend]
    I --> I2[SqliteBackend]
    I --> I3[KnowledgeStoreBackend]
    I --> I4[ProjectMemoryBackend]
    I --> I5[MemoryBankBackend]

    B --> J[ParallelEngine]
    J --> K[ModelRouter]
    K --> K1[OpenRouterProvider]
    K --> K2[OllamaProvider]

    B --> L[Evaluator]
    L --> L1[Heuristic Scorers]
    L --> L2[LLM Evaluation Pass - optional]
    L --> L3[Static Analysis - optional]

    B --> M[SynthesisEngine]
    M --> M1[Code-aware Merge]
    M --> M2[Quality Verification]

    B --> N[Executor]
    N --> O[AutoDebugEngine]

    P[DIContainer] --> B
    P --> G
    P --> J
    P --> L
    P --> M
    P --> N
    P --> K
    P --> I

    Q[SecretStorage] --> K1

    style B fill:#51cf66,color:#fff
    style I fill:#51cf66,color:#fff
    style H fill:#51cf66,color:#fff
    style P fill:#51cf66,color:#fff
    style C fill:#51cf66,color:#fff
```

**Green** = Improved/new components.

---

## Implementation Phases

### Phase 1: Critical Fixes (Foundation)

These are prerequisites for all other improvements. Must be done first.

| # | Task | Files Affected | Description |
|---|------|---------------|-------------|
| 1.1 | Create DI Container | New: `src/core/di.ts` | Lightweight service container with `register()` and `resolve()`. Define interfaces for each subsystem. |
| 1.2 | Refactor Orchestrator to PipelineCoordinator | `src/orchestrator.ts` → `src/pipelineCoordinator.ts` | Extract thin coordinator (~50 lines). Move subsystem creation to DI container. Remove duplicate fallback constructor. |
| 1.3 | Remove Dead v4 Code | `src/feedback/feedbackLoop.ts`, `src/superController.ts`, `src/providers/router.ts`, `src/types.ts`, `src/agents/base.ts` | Remove `FeedbackLoop` agent-section validation, `getRequiredAgents()`, `AgentResult`/`CriticResult` from `OrchestrationResult`, `copilotTokens` from `TokenUsage`. Update `OrchestrationResult` to v5-only fields. |
| 1.4 | Unify Complexity Analysis | New: `src/perception/complexityAnalyzer.ts` | Single `ComplexityAnalyzer` service. Remove duplicate logic from `ModelRouter`, `PerceptionEngine`, `SuperController`. All consume canonical complexity from Perception. |
| 1.5 | Fix vscode Import Hack | `src/orchestrator.ts`, `src/executor.ts`, `src/superController.ts` | Remove `eval('require')` hacks. Pass vscode API through DI container. Use proper imports where possible. |

### Phase 2: Structural Improvements (Core Quality)

| # | Task | Files Affected | Description |
|---|------|---------------|-------------|
| 2.1 | Unified Memory Interface | New: `src/memory/memoryManager.ts`, `src/memory/memoryProvider.ts` | `MemoryProvider` interface with `query()`, `store()`, `delete()`. `MemoryManager` composite that delegates to backends. Refactor `PerceptionEngine` to use single query API. |
| 2.2 | Event Bus System | New: `src/core/eventBus.ts` | Typed event emitter with `emit()` / `on()`. Replace `ProgressCallback` pattern. Webview, metrics, and learning subscribe independently. |
| 2.3 | Structured Error Types | New: `src/core/errors.ts` | `CoTeamError` base class with code, severity, context. Specific subclasses: `PerceptionError`, `ProviderError`, `ExecutionError`. Replace swallowed errors. |
| 2.4 | API Key Secret Storage | `src/extension.ts`, `src/providers/openrouter.ts`, `src/core/config.ts` | Use `context.secrets` instead of VS Code settings for API keys. Add `SecretStorage` adapter in DI container. |
| 2.5 | Expand Provider Interface | `src/providers/types.ts`, `src/providers/openrouter.ts`, `src/providers/ollama.ts` | Add `stream()`, `abort()`, `retryWithBackoff()` to `LLMProvider`. Add `StreamingCallback` type. |

### Phase 3: Enhancement (Quality & UX)

| # | Task | Files Affected | Description |
|---|------|---------------|-------------|
| 3.1 | Improve Synthesis Engine | `src/synthesis/synthesisEngine.ts` | Code-aware section merging. Detect `FILES_TO_CREATE` blocks and merge at file level. Add LLM quality verification pass. |
| 3.2 | Add LLM Evaluation Pass | `src/evaluation/evaluator.ts`, New: `src/evaluation/llmScorer.ts` | Optional fast-model evaluation for accuracy scoring. Static analysis integration using TypeScript compiler API. |
| 3.3 | Streaming Output to Webview | `src/webview/CoTeamViewProvider.ts`, `src/providers/*` | Stream partial LLM output to webview via EventBus. Show progressive generation in UI. |
| 3.4 | Self-Mod Safety | `src/selfmod/selfmod.ts` | Require git snapshot before applying. Validate patches with tsc. Add dry-run mode. |
| 3.5 | Test Suite | `src/__tests__/` | Provider mocks, evaluation tests, synthesis tests, pipeline integration tests, memory manager tests. |

---

## Risk Assessment

| Risk | Likelihood | Impact | Mitigation |
|------|-----------|--------|------------|
| Refactoring Orchestrator breaks existing functionality | Medium | High | Incremental refactoring: first add DI, then extract coordinator, then remove dead code. Keep old Orchestrator working until new one is verified. |
| Memory unification loses data | Low | High | Backends remain unchanged; only the query interface is unified. Existing data files are preserved. |
| Removing v4 code breaks something unexpected | Medium | Medium | Thorough search for all references to agent roles, FeedbackLoop, AgentResult before removal. |
| DI container over-engineering | Low | Medium | Keep it simple: just a Map of factories. No proxy, no lifecycle, no scope. Just register + resolve. |
| Streaming support requires provider API changes | Medium | Low | Make streaming optional. Providers that dont support it return full responses. |

---

## Scalability Score: 4/10

**Current:** The God Object orchestrator and fragmented memory make it hard to add new providers, new evaluation scorers, or new pipeline stages without modifying the central orchestrator file. No plugin/extension points exist.

**After improvements:** DI container + EventBus + unified memory interface = 8/10. New providers, scorers, and memory backends can be added by registering with the container, without touching pipeline code.

---

## PLANNER_SUMMARY

Co-Team has an ambitious v5 parallel pipeline architecture but is hamstrung by a 519-line God Object orchestrator, 5 fragmented memory systems, dead v4 code throughout, and no dependency injection. The highest-priority fix is splitting the Orchestrator into a thin PipelineCoordinator backed by a DI container, removing all v4 remnants, and unifying complexity analysis. Phase 2 adds a unified memory interface, event bus, structured errors, and secret storage. Phase 3 enhances synthesis, evaluation, streaming, and test coverage.