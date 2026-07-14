# Co-Team Session Memory
> Human-readable companion to `coteam-memory.json` · Last updated: 2026-07-01
> **Protocol**: Read this file at the start of every session. Update `coteam-memory.json` immediately after any sub-task, tool call, or file modification.

---

## 📂 Repository
- **Root**: `/Users/hridey/Desktop/01_Active_Projects/extension`
- **Package**: `co-team@0.5.0` — npm workspaces + Turborepo
- **Packages**: `@co-team/core` · `@co-team/cli` · `@co-team/server` · `@co-team/vscode-extension`
- **Language**: TypeScript 5.9 · Node ≥20 · Vitest 2.1

---

## 🏗️ Architecture at a Glance

```
packages/
├── core/                    ← Heart of everything — platform-agnostic engine
│   └── src/
│       ├── orchestrator.ts  ← Master controller — wires the 5-stage pipeline
│       ├── platform/        ← Abstraction interfaces (IWorkspace, IFileSystem …)
│       ├── providers/       ← ModelRouter → OpenRouter / Ollama
│       ├── perception/      ← Stage 1: context + goal extraction
│       ├── reasoning/       ← Stage 2: parallel model execution
│       ├── evaluation/      ← Stage 3: multi-scorer candidate ranking
│       ├── synthesis/       ← Stage 4: select-best or merge
│       ├── executor/        ← Stage 5: file write + command execution
│       ├── memory/          ← 5 fragmented memory systems (see below)
│       ├── agents/          ← BaseAgent + roles + personas
│       ├── mcp/             ← MCP client (SDK) — primary
│       ├── runtime/         ← GitManager, ProcessManager, MCPBridge (legacy), SandboxPolicy
│       ├── workflow/        ← GSD-Core: WorkflowRegistry, GsdEngine, ValidationGate
│       └── context/         ← WorkspaceScanner, Compressor, ContextWindowManager
├── cli/                     ← `coteam init | run | server`
├── server/                  ← Express + SSE streaming + web dashboard
└── vscode-extension/        ← VS Code sidebar + 9 commands
```

---

## 🔄 The v5 Pipeline (Cognitive Loop, max 3 iterations)

```
User Task
    │
    ▼
1. PERCEPTION ─────────────── perceptionEngine.ts
   • 7 parallel context sources (SQLite, VectorRAG, MemoryBank, RepoMap…)
   • Output: goals[], memories[], complexity, suggestedParallelCount
   ⚠ BUG: memory concatenation without token budget (lines 141-163)
    │
    ▼
2. PARALLEL REASONING ──────── modelPlanner.ts + parallelEngine.ts
   • Spawns N models concurrently (Promise.allSettled)
   • 6 hardcoded roles: coder, planner, coder2, executive, designer, docs
   • Output: CandidateOutput[]
   ⚠ Missing: antithesis + judge roles for adversarial challenge
    │
    ▼
3. EVALUATION ──────────────── evaluator.ts
   • 5 scorers: accuracy(0.35) cost(0.15) confidence(0.20) pref(0.10) history(0.20)
   • Output: EvaluationResult[] with rank + recommendation
   ⚠ Mechanical scoring only — no dialectical challenge layer
    │
    ▼
4. SYNTHESIS ───────────────── synthesisEngine.ts
   • Methods: select-best | merge (adversarial planned but not implemented)
   • merge() = naive section-based concatenation, no conflict resolution
   • Output: SynthesisResult
    │
    ▼
5. EXECUTION ───────────────── executor.ts + commandExecutor.ts
   • Parses FILES_TO_CREATE / FILES_TO_DELETE from LLM output
   • Git checkpoint before + semantic commit after
   ⚠ No SandboxPolicy integration on file writes
   ⚠ CommandExecutor uses weaker prefix-based allowlist (not SandboxPolicy)
    │
    ▼
6. AUTO-DEBUG ──────────────── autoDebugEngine.ts
   • Runs `npm run build` + `npm test`, parses errors → retry loop
   • If allFixed=false → re-enters pipeline with error context
```

---

## 🔌 Provider System

| Mode | Primary | Fallback | Use Case |
|------|---------|----------|----------|
| `turbo` | Ollama (local) | OpenRouter | Fastest response |
| `balanced` | Ollama | OpenRouter | **Default** |
| `full` | Ollama | OpenRouter | Best quality |
| `free` | OpenRouter | Ollama | No local model |
| `local` | Ollama only | OpenRouter (warn) | Air-gapped |

**Available free models** (OpenRouter): Gemini 2.5 Flash/Pro, DeepSeek R1/V3, Qwen 2.5 72B, Llama 4 Maverick, Mistral Small 3.1, Nemotron 70B  
**Local Ollama**: Kimi K2.5 Thinking, DeepSeek Coder V2, Qwen 2.5 Coder 14B/7B, CodeLlama 13B

---

## 🧠 Memory Systems (5, Fragmented)

| System | Storage | Purpose |
|--------|---------|---------|
| `Memory` | JSON file | Conversation history (last 50), token stats |
| `MemoryBank` | 6 Markdown files in `.coteam/memory/` | Long-horizon project state |
| `SqliteMemoryProxy` | SQLite | Facts/rules/decisions with embeddings |
| `VectorMemoryStore` | SQLite | Code chunks, BM25+embedding hybrid search |
| `ProjectMemory` | JSON / vscode globalState | Conventions, issues, project profile |

**Key problems**: `cosineSimilarity()` and `getEmbedding()` are **duplicated** across SQLite and Vector systems. No unified query interface. No token budget across systems.

---

## 🔒 Security Issues (Priority Ordered)

### 🔴 CRITICAL
1. **SelfMod unsandboxed** (`selfmod.ts:59`): `execSync(buildCommand)` — bypasses ALL sandboxing
2. **SelfMod writes LLM code to disk** (`selfmod.ts:172-181`): No AST/type validation before write
3. **MCP prompt injection** (`mcpClient.ts:425-443`): Tool descriptions from external servers injected verbatim into LLM prompts

### 🟠 HIGH
4. **Dual MCP systems** (`orchestrator.ts:190-191`): Both `MCPBridge` and `MCPClient` active — two security profiles, diverging code paths
5. **CommandExecutor bypasses SandboxPolicy**: 11 vs 22 blocklist patterns, prefix vs regex matching, no path containment, no audit trail
6. **Evolved prompt injection** (`promptEvolutionEngine.ts:240-250`): LLM-generated prompts accepted if `length >= 100` — no semantic validation
7. **`../` allowed for read commands** (`sandboxPolicy.ts:272`): git/find/grep/ls can read outside workspace (e.g., `/etc/passwd`)

### 🟡 MEDIUM
8. **No file write policy**: Executor can write `.env`, `*.pem`, `id_rsa` from LLM output
9. **No MCP result sanitization**: Raw external server output stored and re-injected into LLM context
10. **evolveCoreLogic() modifies orchestrator.ts** (`selfmod.ts:87-90`): One corrupted evolution breaks entire pipeline

---

## 🧩 Key Architectural Gaps

### 1. Missing Adversarial Parallelism (Thesis-Antithesis-Judge)
- No adversarial critique between Evaluation and Synthesis
- Types defined in `types.ts` (`AntithesisChallenge`, `JudgeVerdict`) — interfaces exist, wiring does not
- `modelPlanner.ts` assigns 6 hardcoded roles, no `antithesis` or `judge`

### 2. Platform Abstraction Incomplete
- `PlatformContext` interface exists in `src/platform/index.ts`
- VS Code adapter exists: `packages/vscode-extension/src/platform/vscodeAdapter.ts`
- **Missing**: CLI adapter (Node.js), Server adapter (Express)
- Many files still call deprecated `getWorkspaceRoot()` instead of `platform.workspace.getRootPath()`

### 3. Config Manager is a Static Singleton
- `ConfigManager.cachedConfig` never clears → no hot-reload
- No config schema validation
- Config can't differ per workspace instance

### 4. GSD Workflow Only Orchestrates Steps — Doesn't Produce Output
- `orchestrator.ts:710-749`: `gsdEngine.execute()` runs step orchestration, then calls `this.run()` again
- GSD state is decorative — the actual output still comes from the raw `run()` pipeline

### 5. ContextWindowManager Not Wired to SystemPromptBuilder
- `SystemPromptBuilder.build()` still injects all memory bank files verbatim (lines 71-101)
- ContextWindowManager compacts at step boundaries in `orchestrator.ts` but doesn't prevent oversized prompts from being built

---

## 📋 Planning State

- **Milestones**: M1–M7 all ✅ Complete (GSD-Core workflow system foundation done)
- **Next action** (per STATE.md): Run `/plan-phase` to break roadmap into detailed tasks
- **Open concerns audit**: `.planning/codebase/CONCERNS.md` (2026-06-13) — 5 concern areas, implementation order defined

---

## 🔗 Key File Reference

| File | Purpose |
|------|---------|
| `packages/core/src/orchestrator.ts` | Master wiring of all pipeline stages |
| `packages/core/src/types.ts` | All v5 type definitions |
| `packages/core/src/platform/index.ts` | Platform abstraction interfaces |
| `packages/core/src/core/config.ts` | Config loading (env → file → vscode) |
| `packages/core/src/providers/router.ts` | ModelRouter — availability cache, mode routing |
| `packages/core/src/providers/types.ts` | LLMProvider interface, AVAILABLE_MODELS, ROLE_MODEL_AFFINITY |
| `packages/core/src/agents/base.ts` | BaseAgent, token budgets, summary keys |
| `.planning/codebase/CONCERNS.md` | Architectural gap analysis with exact file:line change points |
| `coteam-memory.json` | Machine-readable session memory (sync after every task) |
| `coteam-optimization-plan.md` | World-class modification plan |
