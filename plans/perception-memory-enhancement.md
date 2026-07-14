# Co-Team — Perception + Memory Retriever Enhancement Plan

> **Date:** 2026-06-02  
> **Architect:** Co-Team Architect Mode  
> **Target:** Verify, fix, test, benchmark, and document the perception/memory-retrieval subsystem

---

## Codebase Analysis Findings

### Bug: MemoryContext Type Mismatch

[`src/types.ts`](src/types.ts:43) defines `MemoryContext` with 5 fields:

```typescript
export interface MemoryContext {
    source: string;
    content: string;
    similarity: number;
    quality: number;
    task: string;
}
```

But [`perceptionEngine.ts`](src/perception/perceptionEngine.ts:65) assigns 3 additional fields that don't exist on the interface:

```typescript
const semanticMemories: MemoryContext[] = proxyMemories.map(m => ({
    id: m.id,                                           // ❌ not on MemoryContext
    content: `[${m.type.toUpperCase()}] ${m.content}`,
    relevanceScore: (m as any).score || 0.8,            // ❌ not on MemoryContext
    timestamp: m.timestamp                              // ❌ not on MemoryContext
}));
```

This is missing `source`, `similarity`, `quality`, and `task` — so the object doesn't conform to `MemoryContext` at all. The `id` field is used by `MemoryRecord` from [`sqliteMemoryProxy.ts`](src/memory/sqliteMemoryProxy.ts:6). The fix is to add optional `id`, `relevanceScore`, and `timestamp` to `MemoryContext`, and populate the required fields properly.

### Import/Export Verification

| File | Imports | Status |
|------|---------|--------|
| `memoryRetriever.ts` | `MemoryContext`, `MemoryRetrieverConfig`, `MemoryRetrievalResult` from `../types` | ✅ All present in `types.ts` |
| `memoryRetriever.ts` | `KnowledgeStore` from `../learning/knowledgeStore` | ✅ Class exported |
| `memoryRetriever.ts` | `ProjectMemory` from `../memory/projectMemory` | ✅ Class exported |
| `perceptionEngine.ts` | `PerceptionResult`, `MemoryContext`, `MemoryRetrievalResult` from `../types` | ✅ All present |
| `perceptionEngine.ts` | `ContextExtractor` from `./contextExtractor` | ✅ Class exported |
| `perceptionEngine.ts` | `MemoryRetriever` from `./memoryRetriever` | ✅ Class exported |
| `perceptionEngine.ts` | `GoalIdentifier` from `./goalIdentifier` | ✅ Class exported |
| `perceptionEngine.ts` | `SqliteMemoryProxy`, `MemoryRecord` from `../memory/sqliteMemoryProxy` | ✅ Both exported |

### Test Infrastructure

- **No `__tests__` directory** exists anywhere in `src/`
- **No test framework** in `package.json` devDependencies
- **No test scripts** in `package.json` scripts

### Documentation Baseline

[`docs/COMPLETE_CODEBASE_KNOWLEDGE.md`](docs/COMPLETE_CODEBASE_KNOWLEDGE.md) (1102 lines) covers:
- Project overview, architecture, pipeline, all agents, providers, executive, executor, context, memory, learning, feedback, critics, reflection, self-modification, deployment, webview, prompts, runtime

**Missing:** No dedicated section for the new v5 Perception layer (ContextExtractor, GoalIdentifier, MemoryRetriever, PerceptionEngine, MemoryRetrievalResult, MemoryRetrieverConfig).

---

## Execution Plan

```mermaid
flowchart TD
    A[Fix MemoryContext type] --> B[Fix perceptionEngine.ts mapping]
    B --> C[Add vitest infrastructure]
    C --> D[Unit tests: memoryRetriever]
    C --> E[Unit tests: perceptionEngine]
    D --> F[Create benchmark.ts utility]
    E --> F
    F --> G[Integrate benchmarking]
    G --> H[Update docs/COMPLETE_CODEBASE_KNOWLEDGE.md]
    H --> I[tsc --noEmit validation]
```

---

## Step 1: Fix `MemoryContext` Interface — [`src/types.ts`](src/types.ts:43)

Add optional fields `id`, `relevanceScore`, and `timestamp` to support the SQLite proxy memory path:

```typescript
export interface MemoryContext {
    id?: string;
    source: string;
    content: string;
    similarity: number;
    relevanceScore?: number;
    quality: number;
    task: string;
    timestamp?: number;
}
```

This is backward-compatible — all existing code in `memoryRetriever.ts` continues to work since it only assigns the required fields.

---

## Step 2: Fix [`perceptionEngine.ts`](src/perception/perceptionEngine.ts:65) Mapping

Update the `semanticMemories` mapping to populate all required fields, not just the optional ones:

```typescript
const semanticMemories: MemoryContext[] = proxyMemories.map(m => ({
    id: m.id,
    source: 'sqlite-proxy',
    content: `[${m.type.toUpperCase()}] ${m.content}`,
    similarity: (m as any).score || 0.8,
    relevanceScore: (m as any).score || 0.8,
    quality: 0.7,
    task: task,
    timestamp: m.timestamp,
}));
```

Also add error handling around the `memoryRetriever.retrieve()` call (currently at line 62) — wrap in try/catch to gracefully handle failures and log errors without breaking the pipeline.

---

## Step 3: Add vitest Test Infrastructure

### 3a. Add devDependencies to [`package.json`](package.json:105)

```json
"devDependencies": {
    "@types/better-sqlite3": "^7.6.13",
    "@types/node": "^25.2.3",
    "@types/vscode": "^1.109.0",
    "typescript": "^5.9.3",
    "vitest": "^2.1.0"
}
```

### 3b. Add test scripts to [`package.json`](package.json:98)

```json
"scripts": {
    "compile": "tsc -p ./",
    "watch": "tsc -watch -p ./",
    "lint": "tsc --noEmit",
    "test": "vitest run",
    "test:watch": "vitest"
}
```

### 3c. Create `vitest.config.ts` at project root

```typescript
import { defineConfig } from 'vitest/config';

export default defineConfig({
    test: {
        include: ['src/__tests__/**/*.test.ts'],
        environment: 'node',
    },
});
```

---

## Step 4: Unit Tests for `memoryRetriever.ts`

Create [`src/__tests__/perception/memoryRetriever.test.ts`](src/__tests__/perception/memoryRetriever.test.ts) with tests:

1. **`retrieve()` returns cached result on cache hit** — set up cache, verify cacheHit=true
2. **`retrieve()` returns combined contexts from solutions and fixes** — mock KnowledgeStore, verify contexts and sourceStats
3. **`retrieve()` filters fixes below minSimilarity** — verify fix filtering
4. **`retrieve()` returns error result on KnowledgeStore failure** — verify graceful degradation
5. **`getCacheStats()` returns cache size** — basic stats check

Mock strategy: `KnowledgeStore` and `ProjectMemory` are mocked. `LRUCache` is real (pure JS, no external deps).

---

## Step 5: Unit Tests for `perceptionEngine.ts`

Create [`src/__tests__/perception/perceptionEngine.test.ts`](src/__tests__/perception/perceptionEngine.test.ts) with tests:

1. **`perceive()` merges SQLite proxy memories with retriever contexts** — verify both sources in result.memories
2. **`perceive()` handles memoryRetriever.retrieve() failure gracefully** — mock retriever to throw, verify pipeline continues
3. **`perceive()` correctly determines complexity** — simple task → 'simple', long task → 'complex'
4. **`perceive()` reads workspace artifacts (AGENTS.md)** — verify artifact injection
5. **`perceive()` returns correct requiredDomains** — verify goal identification

Mock strategy: `ContextExtractor`, `MemoryRetriever`, `GoalIdentifier`, `SqliteMemoryProxy` all mocked. `fs` functions mocked.

---

## Step 6: Create Benchmarking Utility

Create [`src/perception/benchmark.ts`](src/perception/benchmark.ts):

```typescript
export interface BenchmarkStats {
    count: number;
    avg: number;
    p50: number;
    p95: number;
    p99: number;
    min: number;
    max: number;
    total: number;
}

export class Benchmark {
    private samples: number[] = [];
    private maxSamples: number;

    constructor(maxSamples = 1000) { ... }

    record(durationMs: number): void { ... }
    stats(): BenchmarkStats { ... }
    reset(): void { ... }
}
```

- `record()`: appends sample, trims to `maxSamples`
- `stats()`: computes avg, median (p50), p95, p99, min, max, total
- `reset()`: clears all samples

---

## Step 7: Integrate Benchmarking

### 7a. In [`memoryRetriever.ts`](src/perception/memoryRetriever.ts)

Add `private benchmark = new Benchmark()` field. In `retrieve()`, after computing `executionTimeMillis`, call `this.benchmark.record(executionTimeMillis)`. Add `getBenchmarkStats(): BenchmarkStats` method.

### 7b. In [`perceptionEngine.ts`](src/perception/perceptionEngine.ts)

Add `private benchmark = new Benchmark()` field. In `perceive()`, measure total time from start to `return` and call `this.benchmark.record(totalTime)`. Add `getBenchmarkStats(): BenchmarkStats` method.

---

## Step 8: Update Documentation

Add to [`docs/COMPLETE_CODEBASE_KNOWLEDGE.md`](docs/COMPLETE_CODEBASE_KNOWLEDGE.md) (after existing Section 13 or as new Section 12.5):

### New Section: "Perception Layer (v5): Context, Goals, Memory Retrieval"

**Subsections:**
- **ContextExtractor** — workspace scanning, file relevance scoring
- **GoalIdentifier** — keyword-based domain detection, goal generation
- **MemoryRetriever** — dual-source retrieval (KnowledgeStore + ProjectMemory), LRU caching, error resilience
- **PerceptionEngine** — orchestrator, SQLite proxy integration, artifact injection, complexity detection
- **MemoryRetrieverConfig** — all config fields with defaults
- **MemoryRetrievalResult** — full API reference with field descriptions

---

## Step 9: TypeScript Validation

Run `npx tsc --noEmit` to verify zero type errors after all changes. Fix any issues found.

---

## Files Changed Summary

| File | Action | Description |
|------|--------|-------------|
| `src/types.ts` | Modify | Add optional `id`, `relevanceScore`, `timestamp` to `MemoryContext` |
| `src/perception/perceptionEngine.ts` | Modify | Fix semanticMemories mapping, add error handling around retriever, add benchmarking |
| `src/perception/memoryRetriever.ts` | Modify | Add benchmarking integration |
| `src/perception/benchmark.ts` | **Create** | New benchmarking utility (avg/p50/p95/p99) |
| `src/__tests__/perception/memoryRetriever.test.ts` | **Create** | Unit tests for MemoryRetriever |
| `src/__tests__/perception/perceptionEngine.test.ts` | **Create** | Unit tests for PerceptionEngine |
| `vitest.config.ts` | **Create** | Vitest configuration |
| `package.json` | Modify | Add vitest devDep, test scripts |
| `docs/COMPLETE_CODEBASE_KNOWLEDGE.md` | Modify | Add Perception layer section |

---

## Risk Assessment

| Risk | Likelihood | Impact | Mitigation |
|------|-----------|--------|------------|
| `MemoryContext` optional fields break downstream consumers | Low | Low | All extra fields are optional; existing code uses only required fields |
| Vitest incompatible with VS Code extension project | Low | Medium | Vitest works with Node.js; tests target pure logic modules, not VS Code API |
| `lru-cache` ESM-only in newer versions | Low | Medium | `lru-cache@10.x` supports CommonJS; project uses `"type": "commonjs"` |
| `better-sqlite3` native module issues in tests | Medium | Low | Tests mock `SqliteMemoryProxy` entirely; no native module needed |