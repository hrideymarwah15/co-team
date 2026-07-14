# Co-Team Architecture Document (Super AI v5)

## Overview

Co-Team is a multi-agent AI coding assistant built as a VS Code Extension. It leverages a parallel reasoning architecture ("Super AI v5 Pipeline") to tackle coding tasks by employing specialized sub-agents working concurrently. The system features autonomous version control, self-modification capabilities, real-time safety scanning, and unsupervised learning loops to improve over time.

## 1. Core Architecture (Super AI v5 Pipeline)

The system operates via an asynchronous, multi-stage pipeline, managed centrally by the **Super Controller** and **Orchestrator**.

### The 5-Stage Pipeline

1. **Perception (`src/perception/perceptionEngine.ts`)**:
   - Parses the user's task and extracts contextual information.
   - Queries `ProjectMemory` and `KnowledgeStore` for relevant historical data.
   - Identifies goals and required domains.
   - Calculates task complexity and determines the optimal degree of parallelism (number of models/agents to invoke).

2. **Parallel Reasoning (`src/orchestrator.ts` & `src/agents/base.ts`)**:
   - Spawns specialized agents (e.g., Planner, Coder, Designer, Docs, Business, Executive) to work on the task simultaneously.
   - Each agent operates within strict token budgets and utilizes the `FeedbackLoop` for self-correction.
   - Incorporates the **Model Router** (`src/providers/router.ts`) to intelligently select between local (Ollama) and cloud (OpenRouter) providers based on availability, context limits, and cost constraints.

3. **Evaluation (`src/evaluation/evaluator.ts`)**:
   - Analyzes candidate outputs using multiple scoring mechanisms:
     - Accuracy
     - Cost
     - Confidence
     - User Preference (alignment with project conventions)
     - Historical Success
   - Combines scores into a unified `EvaluationResult`, ranking candidates and identifying strengths/weaknesses.

4. **Synthesis (`src/synthesis/synthesisEngine.ts`)**:
   - Determines the final output strategy.
   - Can select the single best candidate or intelligently merge top candidates (resolving conflicts by prioritizing higher-ranked sections).

5. **Execution (`src/executor/executor.ts` & `src/executor/commandExecutor.ts`)**:
   - Parses `FILES_TO_CREATE` and `FILES_TO_DELETE` blocks from the synthesized LLM output.
   - Safely executes file system operations.
   - Enforces security via the **SandboxPolicy** (`src/runtime/sandboxPolicy.ts`), checking blocklists, allowlists, and path containment before executing any shell commands.

## 2. Key Sub-Systems

### Executive Audit Engine (`src/executive/executiveAuditEngine.ts`)
The final gatekeeper before code is executed. It scans the synthesized output for:
- **Import/Export Consistency**: Ensures all imports resolve to existing files and all imported symbols are exported.
- **Dependency Completeness**: Verifies all imported packages exist in `package.json`.
- **Security Flaws**: Detects hardcoded secrets, dangerous patterns (e.g., `eval`, `innerHTML`), and unprotected endpoints.
- **Architecture Validation**: Identifies deprecated patterns, circular dependencies, and missing function implementations (TODOs).

### Auto-Debug Engine (`src/debug/autoDebugEngine.ts`)
A self-healing loop invoked after execution.
- Runs build/test commands (e.g., `tsc`, `npm test`).
- Parses standard error formats into `DebugIssue`s.
- Passes errors back to the LLM to generate precise search-and-replace patches (`DebugPatch`).
- Iterates up to 3 times to resolve build failures autonomously.

### Feedback Loop (`src/feedback/feedbackLoop.ts`)
A critical error-correction mechanism embedded within the reasoning phase.
- Validates individual agent outputs against strict rules (e.g., must contain `DEV_SUMMARY`, no `TODO` comments, no deprecated APIs).
- If critical errors are detected, builds a "correction context" and automatically re-runs the offending agent to fix the mistake before proceeding to the Synthesis stage.

### Learning & Memory (`src/learning/learningEngine.ts`, `src/memory/memory.ts`)
Provides the system with continuous unsupervised learning.
- **KnowledgeStore**: Maintains embeddings of past successes and failures.
- **ProjectMemory**: Stores explicit context and rules specific to the current workspace.
- **LearningEngine**: After task completion, it analyzes the outcome, updates model affinity scores (tracking which models perform best on which tasks), and extracts reusable patterns into the `KnowledgeStore`. All learning data is stored locally in global storage (`learning.json`).

### Git Intelligence Manager (`src/runtime/gitManager.ts`)
Autonomous version control functionality.
- Provides smart auto-commits with generated commit messages based on diff analysis.
- Creates version snapshots (tags) before risky operations, enabling automatic rollback if the task fails.
- Feeds git status and diff analysis back into the LLM context.

### MCP Bridge (`src/runtime/mcpBridge.ts`)
Model Context Protocol integration.
- Connects Co-Team to external MCP-compatible servers/tools.
- Handles tool discovery, schema validation, latency tracking, and execution routing (via HTTP or VS Code's built-in MCP support).

### Tool Registry (`src/tools/toolRegistry.ts`)
Provides built-in workspace tools for agents:
- `fileReader`, `codeSearch`, `dependencyScanner`, `projectAnalyzer`, `errorScanner`, `listDirectory`.

### Self-Modification Engine (`src/selfmod/selfmod.ts`)
Allows the extension to improve its own source code.
- Reads its own `.ts` files and prompts the LLM to suggest optimizations (performance, token efficiency).
- Capable of applying patches and creating backups (`.bak`), requiring a manual recompile to take effect.

## 3. User Interface (Webview)

**CoTeamViewProvider** (`src/webview/CoTeamViewProvider.ts`):
- Provides a premium sidebar UI in VS Code.
- Features:
  - Mode selection (Turbo, Balanced, Full, Free, Local).
  - Explicit model overrides per agent role.
  - Real-time token tracking (differentiating free vs local token usage).
  - Live visual pipeline showing active/completed stages.
  - Interactive "Self-Improve" panel to review and apply self-modification suggestions.
  - Detailed task history and execution statistics.

## 4. Conclusion

Co-Team implements a robust, fault-tolerant, multi-agent architecture. By separating concerns across specialized agents and employing rigorous validation (FeedbackLoop, ExecutiveAuditEngine, AutoDebugEngine, SandboxPolicy), it ensures that the generated code is not only functionally correct but also secure, optimized, and aligned with modern best practices.
