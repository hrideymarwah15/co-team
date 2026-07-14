# GSD-Core Architecture Design Document

> **Status:** Draft for Review
> **Version:** 1.0.0
> **Last Updated:** 2026-06-09
> **Target:** Co-Team v6 — Configurable Workflow Pipeline

---

## Table of Contents

1. [Overview & Goals](#1-overview--goals)
2. [Architecture Diagram](#2-architecture-diagram)
3. [Type System — `src/workflow/types.ts`](#3-type-system--srcworkflowtypests)
4. [File Structure & Responsibilities](#4-file-structure--responsibilities)
5. [Workflow Registry — `src/workflow/workflowRegistry.ts`](#5-workflow-registry--srcworkflowworkflowregistryts)
6. [Built-in Workflow Presets](#6-built-in-workflow-presets)
7. [Validation Gate System — `src/workflow/validationGate.ts`](#7-validation-gate-system--srcworkflowvalidationgatets)
8. [Task Decomposer — `src/workflow/taskDecomposer.ts`](#8-task-decomposer--srcworkflowtaskdecomposerts)
9. [GSD Engine — `src/workflow/gsdEngine.ts`](#9-gsd-engine--srcworkflowgsdenginets)
10. [Orchestrator Integration Points](#10-orchestrator-integration-points)
11. [GSD State Machine Mapping](#11-gsd-state-machine-mapping)
12. [Config Loading Strategy](#12-config-loading-strategy)
13. [Anti-Spin Detection & Retry Strategy](#13-anti-spin-detection--retry-strategy)
14. [OrchestrationResult Extensions](#14-orchestrationresult-extensions)
15. [Backward Compatibility Guarantee](#15-backward-compatibility-guarantee)
16. [Edge Cases & Error Handling](#16-edge-cases--error-handling)
17. [Open Questions](#17-open-questions)

---

## 1. Overview & Goals

GSD-Core (`Get Stuff Done`) is a configurable workflow engine that replaces the hardcoded `Perception → Parallel Reasoning → Evaluation → Synthesis → Execution → Auto-Debug` pipeline in [`src/orchestrator.ts`](src/orchestrator.ts) with a dynamic, user-extensible workflow system.

### Goals

| # | Goal | Measured By |
|---|------|-------------|
| G1 | Make pipeline configurable per task type/complexity | Workflow selection via `TaskPattern` matching |
| G2 | Allow users to define custom workflows | `.coteam/workflows.json` loaded by `WorkflowRegistry` |
| G3 | Preserve full backward compatibility | Existing `Orchestrator.run()` maps to `full-review` preset |
| G4 | Add validation gates between pipeline steps | `ValidationGate` conditions evaluated before each step proceeds |
| G5 | Decompose complex tasks into micro-tasks | `TaskDecomposer` produces ordered `MicroTask[]` with dependencies |
| G6 | Integrate with GSD 5-phase lifecycle | State machine mapping: Planning → Execution → Verification → Complete Milestone |
| G7 | Zero new npm dependencies | Pure TypeScript on existing `src/` codebase |
| G8 | Pass `tsc --noEmit` with strict mode | All interfaces fully typed, no `any` except where unavoidable |

### Design Principles

1. **JSON-serializable workflow definitions** — Workflows can be stored, shared, and version-controlled
2. **Composition over inheritance** — Each pipeline step is a self-contained function with clear input/output contracts
3. **Validation gates are declarative** — Conditions expressed as data, not code, enabling user customization
4. **Fail-safe by default** — Any step failure produces a structured error rather than crashing the pipeline
5. **Observable** — Every step transition emits a `ProgressEvent` for UI consumption

---

## 2. Architecture Diagram

```mermaid
flowchart TD
    subgraph User_Interface
        CMD[Roo Code Slash Commands]
        VSC[VS Code Extension]
    end

    subgraph Orchestrator_Layer
        ORCH[Orchestrator.run]
        ORCH --> |selects workflow| WR[WorkflowRegistry]
        ORCH --> |delegates to| GE[GsdEngine]
    end

    subgraph GSD_Core
        GE --> |step 1| TD[TaskDecomposer]
        GE --> |step 2| WF[Workflow Executor]
        WF --> |between steps| VG[ValidationGate]
        WF --> |pipeline steps| PE[PerceptionEngine]
        WF --> |pipeline steps| PR[ParallelEngine]
        WF --> |pipeline steps| EV[Evaluator]
        WF --> |pipeline steps| SY[SynthesisEngine]
        WF --> |pipeline steps| EX[Executor]
        WF --> |pipeline steps| AD[AutoDebugEngine]
        WF --> |pipeline steps| FL[FeedbackLoop]
        WF --> |pipeline steps| LE[LearningEngine]
    end

    subgraph Runtime_Services
        GM[GitManager]
        MC[MCPClient]
        PM[ProcessManager]
    end

    subgraph Config_Layer
        CC[ConfigManager]
        WFJ[.coteam/workflows.json]
        AGJ[.coteam/agents.json]
    end

    subgraph GSD_Planning_Files
        STATE[.planning/STATE.md]
        TASKS[.planning/TASKS.md]
        REQ[.planning/REQUIREMENTS.md]
        MEM[.coteam/memory/]
    end

    CMD --> ORCH
    VSC --> ORCH
    CC --> WR
    WFJ --> WR
    AGJ --> CC
    GM --> ORCH
    MC --> ORCH
    PM --> ORCH
    GE --> STATE
    GE --> TASKS
    GE --> REQ
    GE --> MEM

    style GE fill:#4ecdc4,color:#000
    style WR fill:#4ecdc4,color:#000
    style VG fill:#ffe66d,color:#000
    style TD fill:#ffe66d,color:#000
```

---

## 3. Type System — `src/workflow/types.ts`

All GSD-specific types are defined in a single file to avoid circular imports. Types that overlap with the existing `src/types.ts` are re-exported or extended.

### 3.1 Core Workflow Types

```typescript
/**
 * GSD-Core Type Definitions
 * All workflow, validation, and decomposition types.
 */

import {
    PerceptionResult,
    CandidateOutput,
    EvaluationResult,
    SynthesisResult,
    Goal,
    DomainType,
    PipelineProgress,
} from '../types';

import { ExecutionResult } from '../executor/executor';
import { AutoDebugResult } from '../debug/autoDebugEngine';
import { FeedbackResult } from '../feedback/feedbackLoop';
import { RunMetrics } from '../learning/learningEngine';
import { SkipDecision } from '../agents/agentSelectionOptimizer';
import {
    PreExecutionCheckpointResult,
    PostExecutionCommitResult,
} from '../runtime/gitManager';

// ─── Workflow Step Types ───

/** All possible step types a workflow can contain */
export type GsdStepType =
    | 'perception'
    | 'reasoning'
    | 'evaluation'
    | 'synthesis'
    | 'execution'
    | 'autodebug'
    | 'feedback'
    | 'learning'
    | 'git-checkpoint'
    | 'git-commit'
    | 'mcp-connect'
    | 'custom';

/** Unique identifier for a step within a workflow definition */
export type StepId = string;

/** A single step in a workflow definition */
export interface WorkflowStep {
    /** Unique ID within the workflow (e.g., 'perception-1', 'eval-primary') */
    id: StepId;
    /** What kind of step this is */
    type: GsdStepType;
    /** Human-readable label for progress reporting */
    label: string;
    /** Optional config overrides for this specific step */
    config?: Record<string, unknown>;
    /** If true, step failure is non-fatal and pipeline continues */
    continueOnError?: boolean;
    /** Maximum retry attempts for this step (default: 1) */
    maxRetries?: number;
    /** Timeout in milliseconds for this step (default: 300000 = 5min) */
    timeoutMs?: number;
    /** Validation gates to evaluate AFTER this step completes but BEFORE the next step */
    gates?: ValidationGate[];
}

/** A complete workflow definition */
export interface WorkflowDefinition {
    /** Unique name (e.g., 'full-review', 'quick-code') */
    name: string;
    /** Human-readable description */
    description: string;
    /** Semantic version for tracking changes */
    version: string;
    /** Ordered sequence of steps */
    steps: WorkflowStep[];
    /** Global validation gates checked after every step */
    globalGates?: ValidationGate[];
    /** Maximum total iterations for the workflow (default: 3) */
    maxIterations?: number;
    /** Task patterns that auto-select this workflow */
    autoSelect?: WorkflowAutoSelect;
    /** Metadata for UI display */
    metadata?: {
        icon?: string;
        category?: 'build' | 'debug' | 'plan' | 'review' | 'docs' | 'custom';
        tags?: string[];
    };
}

/** Criteria for automatic workflow selection */
export interface WorkflowAutoSelect {
    /** Keywords in the task description that trigger this workflow */
    keywords: string[];
    /** Required complexity level */
    complexity?: Array<'simple' | 'medium' | 'complex'>;
    /** Required domains detected by perception */
    domains?: DomainType[];
    /** Minimum confidence score for auto-selection (0-1) */
    minConfidence?: number;
}
```

### 3.2 Validation Gate Types

```typescript
/** Logical operator for combining multiple conditions */
export type GateOperator = 'and' | 'or';

/** Types of conditions a validation gate can check */
export type GateConditionType =
    | 'quality-threshold'
    | 'build-passes'
    | 'no-critical-errors'
    | 'files-changed'
    | 'token-budget-remaining'
    | 'max-iterations-not-exceeded'
    | 'synthesis-output-not-empty'
    | 'candidates-count-minimum'
    | 'evaluation-rank-minimum'
    | 'custom';

/** A single condition within a validation gate */
export interface GateCondition {
    /** Type of condition to evaluate */
    type: GateConditionType;
    /** Parameters for the condition evaluation */
    params?: Record<string, unknown>;
    /** Human-readable description of what this checks */
    description: string;
}

/** A validation gate: one or more conditions combined with an operator */
export interface ValidationGate {
    /** Unique ID for tracking */
    id: string;
    /** How to combine multiple conditions */
    operator: GateOperator;
    /** The conditions to evaluate */
    conditions: GateCondition[];
    /** What to do if the gate fails */
    onFailure: GateFailureAction;
    /** Human-readable message on failure */
    failureMessage?: string;
}

/** Actions taken when a validation gate fails */
export type GateFailureAction =
    | 'abort'            // Stop the pipeline immediately
    | 'retry-step'       // Re-run the current step
    | 'skip-step'        // Skip the next step and continue
    | 'retry-with-rotation'  // Re-run with different model/agent
    | 'decompose'        // Break task into micro-tasks and restart
    | 'warn';            // Log warning but continue

/** Result of evaluating a validation gate */
export interface GateEvaluationResult {
    gateId: string;
    passed: boolean;
    failedConditions: GateCondition[];
    actualValues: Record<string, unknown>;
    action: GateFailureAction;
    message: string;
    timestamp: number;
}
```

### 3.3 Task Decomposition Types

```typescript
/** A single micro-task produced by decomposition */
export interface MicroTask {
    /** Unique task ID (e.g., 'task-001', 'task-002') */
    id: string;
    /** Human-readable description */
    description: string;
    /** Domain this task belongs to */
    domain: DomainType;
    /** IDs of tasks that must complete before this one */
    dependsOn: string[];
    /** Estimated complexity */
    complexity: 'simple' | 'medium' | 'complex';
    /** Priority within the batch (1 = highest) */
    priority: number;
    /** Specific agent persona best suited for this task */
    suggestedPersona?: string;
    /** File paths this task is expected to touch */
    expectedFiles: string[];
    /** Acceptance criteria for determining completion */
    acceptanceCriteria: string[];
    /** Current status */
    status: MicroTaskStatus;
    /** The workflow preset to use for this micro-task */
    workflowPreset?: string;
}

/** Lifecycle status of a micro-task */
export type MicroTaskStatus =
    | 'pending'
    | 'ready'         // Dependencies satisfied
    | 'in-progress'
    | 'completed'
    | 'failed'
    | 'skipped';

/** Result of task decomposition */
export interface DecompositionResult {
    /** The original task text */
    originalTask: string;
    /** Ordered list of micro-tasks (topological sort) */
    tasks: MicroTask[];
    /** Dependency graph as adjacency list */
    dependencyGraph: Record<string, string[]>;
    /** Total estimated complexity */
    totalComplexity: 'simple' | 'medium' | 'complex';
    /** Rationale for the decomposition */
    reasoning: string;
    /** Tasks that have no dependencies and can start immediately */
    entryTasks: string[];
}

/** Current batch execution state */
export interface BatchExecutionState {
    decomposition: DecompositionResult;
    currentTaskId: string | null;
    completedTaskIds: string[];
    failedTaskIds: string[];
    /** Tasks currently ready to execute (dependencies satisfied) */
    readyTaskIds: string[];
    startTime: number;
    overallQualityScore: number;
}
```

### 3.4 GSD Engine Types

```typescript
/** The state snapshot carried through the pipeline */
export interface WorkflowContext {
    /** Unique run ID */
    runId: string;
    /** The workflow definition being executed */
    workflow: WorkflowDefinition;
    /** The original task text */
    task: string;
    /** Current task (may be modified by feedback loops) */
    currentTask: string;
    /** Current iteration number (1-based) */
    iteration: number;
    /** Current step index in the workflow */
    currentStepIndex: number;
    /** Whether the overall workflow has completed successfully */
    isComplete: boolean;
    /** Accumulated results from each step */
    stepResults: Map<StepId, StepResult>;
    /** Gate evaluation history */
    gateHistory: GateEvaluationResult[];
    /** Accumulated token usage */
    tokenUsage: { input: number; output: number };
    /** Start timestamp */
    startTime: number;
    /** Mode being used (turbo, balanced, full, etc.) */
    mode: string;
}

/** Result of executing a single workflow step */
export interface StepResult {
    stepId: StepId;
    stepType: GsdStepType;
    status: 'success' | 'failed' | 'skipped' | 'timeout';
    perception?: PerceptionResult;
    candidates?: CandidateOutput[];
    evaluations?: EvaluationResult[];
    synthesis?: SynthesisResult;
    execution?: ExecutionResult;
    debugResult?: AutoDebugResult;
    feedback?: FeedbackResult;
    gitCheckpoint?: PreExecutionCheckpointResult;
    gitCommit?: PostExecutionCommitResult;
    error?: string;
    durationMs: number;
    retryCount: number;
}

/** Overall result from GsdEngine.execute() */
export interface GsdExecutionResult {
    runId: string;
    workflowName: string;
    task: string;
    status: 'completed' | 'failed' | 'partial' | 'decomposed';
    iterations: number;
    totalDurationMs: number;
    qualityScore: number;
    stepResults: StepResult[];
    gateHistory: GateEvaluationResult[];
    tokenUsage: { input: number; output: number };
    /** If task was decomposed, the batch execution state */
    batchState?: BatchExecutionState;
    /** Learning metrics for the knowledge store */
    metrics: RunMetrics;
    /** Files created/modified */
    filesChanged: string[];
    /** Summary of what happened */
    summary: string;
}
```

### 3.5 Config Integration Types

```typescript
/** Extension to CoTeamConfig for workflow support */
export interface WorkflowConfig {
    /** Path to custom workflows file, relative to workspace root */
    workflowsPath: string;
    /** Whether to auto-select workflows based on task patterns */
    autoSelectWorkflow: boolean;
    /** Default workflow to use when no auto-match is found */
    defaultWorkflow: string;
    /** Whether to decompose complex tasks automatically */
    autoDecompose: boolean;
    /** Complexity threshold for auto-decomposition */
    decomposeThreshold: 'medium' | 'complex';
    /** Maximum micro-tasks per decomposition batch */
    maxMicroTasks: number;
    /** Anti-spin: max iterations before forced rotation */
    maxIterationsBeforeRotation: number;
    /** Anti-spin: models/agents to rotate through */
    rotationPool: string[];
}

export const DEFAULT_WORKFLOW_CONFIG: WorkflowConfig = {
    workflowsPath: '.coteam/workflows.json',
    autoSelectWorkflow: true,
    defaultWorkflow: 'full-review',
    autoDecompose: true,
    decomposeThreshold: 'complex',
    maxMicroTasks: 20,
    maxIterationsBeforeRotation: 3,
    rotationPool: [],
};
```

### 3.6 Workflow Registry Types

```typescript
/** A registered workflow with metadata */
export interface RegisteredWorkflow {
    definition: WorkflowDefinition;
    /** Source: 'builtin' | 'workspace' | 'user' */
    source: 'builtin' | 'workspace' | 'user';
    /** When the workflow was loaded */
    loadedAt: number;
    /** Whether the workflow is currently active */
    enabled: boolean;
}

/** Result of workflow selection */
export interface WorkflowSelectionResult {
    workflow: WorkflowDefinition;
    matchReason: string;
    confidence: number;
    /** Whether this was an automatic or explicit selection */
    selectionMethod: 'auto' | 'explicit' | 'default';
}
```

---

## 4. File Structure & Responsibilities

```
src/workflow/
├── types.ts                  # All GSD interfaces and types (Section 3)
├── gsdEngine.ts              # Core GSD workflow orchestrator (Section 9)
├── workflowRegistry.ts       # Registry with built-in presets + custom workflow loading (Section 5)
├── taskDecomposer.ts         # Atomic micro-task decomposition (Section 8)
└── validationGate.ts         # Step validation conditions (Section 7)
```

### Responsibility Matrix

| File | Primary Responsibility | Dependencies |
|------|----------------------|--------------|
| [`types.ts`](src/workflow/types.ts) | Define all interfaces, types, and constants. Zero runtime code. | `src/types.ts`, `src/executor/executor.ts`, `src/debug/autoDebugEngine.ts`, `src/feedback/feedbackLoop.ts`, `src/learning/learningEngine.ts`, `src/runtime/gitManager.ts`, `src/agents/agentSelectionOptimizer.ts` |
| [`gsdEngine.ts`](src/workflow/gsdEngine.ts) | Execute a `WorkflowDefinition` step-by-step with validation gates, retry logic, anti-spin detection. Produces `GsdExecutionResult`. | `WorkflowRegistry`, `TaskDecomposer`, `ValidationGate`, `PerceptionEngine`, `ParallelEngine`, `Evaluator`, `SynthesisEngine`, `Executor`, `AutoDebugEngine`, `FeedbackLoop`, `LearningEngine`, `GitManager`, `ConfigManager` |
| [`workflowRegistry.ts`](src/workflow/workflowRegistry.ts) | Load built-in presets, merge with `.coteam/workflows.json`, provide `selectWorkflow(task, complexity, domains)` method. | `ConfigManager`, `types.ts` |
| [`taskDecomposer.ts`](src/workflow/taskDecomposer.ts) | Parse synthesis output for `FILES_TO_CREATE` blocks, build dependency graph from imports, topological sort, produce `MicroTask[]`. | `types.ts` |
| [`validationGate.ts`](src/workflow/validationGate.ts) | Evaluate `GateCondition` against current `WorkflowContext` + `StepResult`. Return `GateEvaluationResult` with `GateFailureAction`. | `types.ts` |

### Integration Point: Orchestrator Changes

The existing [`src/orchestrator.ts`](src/orchestrator.ts) will receive minimal changes:

1. **Add a `GsdEngine` instance** as a new private field
2. **Modify `run()` method** to:
   - Call `WorkflowRegistry.selectWorkflow()` to pick a workflow
   - If the workflow has `autoSelect`, use the matched workflow; otherwise use `defaultWorkflow`
   - Delegate to `GsdEngine.execute(workflow, task, context)`
   - Map `GsdExecutionResult` to the existing `OrchestrationResult` return type
3. **Preserve the existing `run()` behavior** via the `full-review` built-in preset

```typescript
// Pseudocode for Orchestrator.run() modification:
async run(task: string, onProgress?: ProgressCallback, modeOverride?: Mode): Promise<OrchestrationResult> {
    // ... existing setup (router reset, MCP connect, learning, etc.) ...

    // NEW: Select workflow
    const selection = this.workflowRegistry.selectWorkflow(task, perception.complexity, perception.requiredDomains);

    // NEW: Execute via GSD engine
    const gsdResult = await this.gsdEngine.execute(selection.workflow, task, {
        mode,
        onProgress,
        perception,
        workspaceRoot,
    });

    // Map GsdExecutionResult → OrchestrationResult (backward compatible)
    return this.mapToOrchestrationResult(gsdResult);
}
```

---

## 5. Workflow Registry — `src/workflow/workflowRegistry.ts`

### 5.1 Class Design

```typescript
export class WorkflowRegistry {
    private builtins: Map<string, RegisteredWorkflow>;
    private customs: Map<string, RegisteredWorkflow>;
    private config: WorkflowConfig;

    constructor(config?: Partial<WorkflowConfig>);

    /** Load built-in presets (hardcoded in this class) */
    private loadBuiltins(): void;

    /** Load custom workflows from .coteam/workflows.json */
    loadCustomWorkflows(workspaceRoot: string): void;

    /** Reload all workflows (builtins + customs) */
    reload(workspaceRoot: string): void;

    /** Get a specific workflow by name */
    getWorkflow(name: string): WorkflowDefinition | undefined;

    /** List all available workflow names */
    listWorkflows(): string[];

    /** Select the best workflow for a given task */
    selectWorkflow(
        task: string,
        complexity: 'simple' | 'medium' | 'complex',
        domains: string[],
        explicitName?: string,
    ): WorkflowSelectionResult;

    /** Register a programmatic workflow at runtime */
    registerWorkflow(definition: WorkflowDefinition, source: 'workspace' | 'user'): void;

    /** Remove a custom workflow */
    unregisterWorkflow(name: string): boolean;
}
```

### 5.2 Selection Algorithm

```
selectWorkflow(task, complexity, domains, explicitName?):
    1. If explicitName is provided:
       a. Look up by name in customs, then builtins
       b. Return match or fall back to default
    2. Score all auto-selectable workflows:
       a. +10 for each keyword match in task
       b. +5 if complexity matches workflow's complexity filter
       c. +3 for each domain match
       d. Multiply by source weight: builtin=0.8, workspace=1.0
    3. If highest score > minConfidence threshold, return it
    4. Otherwise, return defaultWorkflow from config
```

### 5.3 Custom Workflow File Format

File: `.coteam/workflows.json`

```json
{
  "version": "1.0",
  "workflows": [
    {
      "name": "my-custom-review",
      "description": "My team's review workflow with extra linting step",
      "version": "1.0.0",
      "steps": [
        { "id": "perc", "type": "perception", "label": "Analyze task" },
        { "id": "reason", "type": "reasoning", "label": "Generate solutions" },
        { "id": "eval", "type": "evaluation", "label": "Score candidates",
          "gates": [
            {
              "id": "quality-check",
              "operator": "and",
              "conditions": [
                { "type": "quality-threshold", "params": { "minScore": 70 }, "description": "Quality >= 70" }
              ],
              "onFailure": "retry-step",
              "failureMessage": "Quality too low, retrying"
            }
          ]
        },
        { "id": "synth", "type": "synthesis", "label": "Merge results" },
        { "id": "exec", "type": "execution", "label": "Write files" }
      ],
      "maxIterations": 5,
      "autoSelect": {
        "keywords": ["review", "audit", "check"],
        "complexity": ["medium", "complex"]
      }
    }
  ]
}
```

### 5.4 Merge Strategy

Custom workflows with the same `name` as a built-in **override** the built-in entirely (not merged). This allows users to completely replace default behavior. Different names coexist.

If a custom workflow has `"extends": "full-review"`, it inherits all steps from the parent and can insert/replace steps. (Phase 2 feature; initial release supports only full override.)

---

## 6. Built-in Workflow Presets

### 6.1 `full-review` (Default — Backward Compatible)

The existing hardcoded pipeline, expressed as a workflow definition:

```typescript
{
    name: 'full-review',
    description: 'Complete pipeline: Perception → Parallel Reasoning → Evaluation → Synthesis → Execution → Auto-Debug',
    version: '1.0.0',
    maxIterations: 3,
    steps: [
        {
            id: 'mcp-connect',
            type: 'mcp-connect',
            label: 'Connect MCP servers',
            continueOnError: true,
        },
        {
            id: 'perception',
            type: 'perception',
            label: 'Extract context, memories, goals',
        },
        {
            id: 'reasoning',
            type: 'reasoning',
            label: 'Run models in parallel',
            maxRetries: 2,
        },
        {
            id: 'evaluation',
            type: 'evaluation',
            label: 'Score all candidates',
            continueOnError: true,
        },
        {
            id: 'synthesis',
            type: 'synthesis',
            label: 'Select or merge best outputs',
            gates: [{
                id: 'min-quality',
                operator: 'and',
                conditions: [
                    { type: 'quality-threshold', params: { minScore: 50 }, description: 'Quality >= 50' },
                    { type: 'synthesis-output-not-empty', params: {}, description: 'Output is not empty' },
                ],
                onFailure: 'retry-with-rotation',
                failureMessage: 'Synthesis quality too low or empty output',
            }],
        },
        {
            id: 'git-checkpoint',
            type: 'git-checkpoint',
            label: 'Create safety snapshot',
            continueOnError: true,
        },
        {
            id: 'execution',
            type: 'execution',
            label: 'Write files to workspace',
            gates: [{
                id: 'files-exist',
                operator: 'and',
                conditions: [
                    { type: 'files-changed', params: { minFiles: 1 }, description: 'At least 1 file changed' },
                ],
                onFailure: 'abort',
                failureMessage: 'No files were created or modified',
            }],
        },
        {
            id: 'git-commit',
            type: 'git-commit',
            label: 'Semantic commit changes',
            continueOnError: true,
        },
        {
            id: 'autodebug',
            type: 'autodebug',
            label: 'Verify build and tests',
            gates: [{
                id: 'build-ok',
                operator: 'and',
                conditions: [
                    { type: 'build-passes', params: {}, description: 'Build and tests pass' },
                    { type: 'no-critical-errors', params: {}, description: 'No critical errors' },
                ],
                onFailure: 'retry-with-rotation',
                failureMessage: 'Build or tests failed, retrying with rotation',
            }],
        },
        {
            id: 'learning',
            type: 'learning',
            label: 'Record metrics for optimization',
            continueOnError: true,
        },
    ],
    globalGates: [
        {
            id: 'max-iterations',
            operator: 'and',
            conditions: [
                { type: 'max-iterations-not-exceeded', params: { max: 3 }, description: 'Under iteration limit' },
                { type: 'token-budget-remaining', params: { minRemaining: 1000 }, description: 'Token budget not exhausted' },
            ],
            onFailure: 'abort',
            failureMessage: 'Max iterations or token budget exceeded',
        },
    ],
    autoSelect: {
        keywords: ['build', 'create', 'implement', 'generate', 'app', 'feature', 'api'],
        complexity: ['medium', 'complex'],
    },
    metadata: {
        icon: 'checklist',
        category: 'build',
        tags: ['default', 'comprehensive', 'full-pipeline'],
    },
}
```

### 6.2 `quick-code`

Minimal pipeline for simple, well-understood tasks:

```typescript
{
    name: 'quick-code',
    description: 'Fast path: Perception → Single model → Direct execution. Skips evaluation/synthesis for simple tasks.',
    version: '1.0.0',
    maxIterations: 1,
    steps: [
        { id: 'perception', type: 'perception', label: 'Quick analysis' },
        { id: 'reasoning', type: 'reasoning', label: 'Generate solution',
          config: { parallelCount: 1, skipEvaluation: true } },
        { id: 'execution', type: 'execution', label: 'Write files' },
    ],
    autoSelect: {
        keywords: ['fix typo', 'rename', 'add comment', 'format', 'lint fix'],
        complexity: ['simple'],
        minConfidence: 0.7,
    },
    metadata: { icon: 'zap', category: 'build', tags: ['fast', 'simple'] },
}
```

### 6.3 `debug-only`

For bug fixes and error resolution:

```typescript
{
    name: 'debug-only',
    description: 'Debug workflow: Perception → Focused reasoning → Execution → Auto-debug → Feedback loop',
    version: '1.0.0',
    maxIterations: 5,
    steps: [
        { id: 'perception', type: 'perception', label: 'Analyze error context' },
        { id: 'reasoning', type: 'reasoning', label: 'Generate fix',
          config: { roleFilter: ['coder'] } },
        { id: 'execution', type: 'execution', label: 'Apply fix' },
        { id: 'autodebug', type: 'autodebug', label: 'Verify fix',
          gates: [{
            id: 'verify-fix',
            operator: 'and',
            conditions: [
              { type: 'build-passes', params: {}, description: 'Build passes' },
              { type: 'no-critical-errors', params: {}, description: 'No critical errors' },
            ],
            onFailure: 'retry-with-rotation',
            failureMessage: 'Fix did not resolve issues',
          }],
        },
        { id: 'feedback', type: 'feedback', label: 'Self-correct if needed',
          continueOnError: true },
    ],
    autoSelect: {
        keywords: ['fix bug', 'debug', 'error', 'crash', 'broken', 'not working', 'stacktrace', 'exception'],
        complexity: ['simple', 'medium'],
        minConfidence: 0.6,
    },
    metadata: { icon: 'bug', category: 'debug', tags: ['debug', 'fix'] },
}
```

### 6.4 `plan-only`

Planning without execution:

```typescript
{
    name: 'plan-only',
    description: 'Planning workflow: Perception → Reasoning → Synthesis. No file execution.',
    version: '1.0.0',
    maxIterations: 2,
    steps: [
        { id: 'perception', type: 'perception', label: 'Deep context analysis' },
        { id: 'reasoning', type: 'reasoning', label: 'Generate plans',
          config: { roleFilter: ['planner', 'architect'] } },
        { id: 'evaluation', type: 'evaluation', label: 'Score plans' },
        { id: 'synthesis', type: 'synthesis', label: 'Merge best plan',
          config: { method: 'merge', mergeCount: 2 } },
    ],
    autoSelect: {
        keywords: ['plan', 'design', 'architecture', 'how to', 'should i', 'recommend'],
        complexity: ['medium', 'complex'],
    },
    metadata: { icon: 'map', category: 'plan', tags: ['planning', 'no-execute'] },
}
```

### 6.5 `docs-only`

Documentation generation:

```typescript
{
    name: 'docs-only',
    description: 'Documentation workflow: Perception → Reasoning → Synthesis. Outputs markdown docs.',
    version: '1.0.0',
    maxIterations: 2,
    steps: [
        { id: 'perception', type: 'perception', label: 'Analyze codebase for docs' },
        { id: 'reasoning', type: 'reasoning', label: 'Generate documentation',
          config: { roleFilter: ['docs'] } },
        { id: 'evaluation', type: 'evaluation', label: 'Check doc quality' },
        { id: 'synthesis', type: 'synthesis', label: 'Finalize documentation' },
        { id: 'execution', type: 'execution', label: 'Write doc files' },
    ],
    autoSelect: {
        keywords: ['readme', 'documentation', 'docs', 'jsdoc', 'comment', 'explain'],
        domains: ['docs'],
        minConfidence: 0.5,
    },
    metadata: { icon: 'book', category: 'docs', tags: ['documentation'] },
}
```

---

## 7. Validation Gate System — `src/workflow/validationGate.ts`

### 7.1 Class Design

```typescript
export class ValidationGateEvaluator {
    /**
     * Evaluate a single gate against the current workflow context and step result.
     * Returns the evaluation result with pass/fail status and recommended action.
     */
    evaluateGate(
        gate: ValidationGate,
        context: WorkflowContext,
        stepResult: StepResult,
    ): GateEvaluationResult;

    /**
     * Evaluate all gates in a list. Returns results in order, stopping at
     * the first failure if stopOnFirstFailure is true.
     */
    evaluateAll(
        gates: ValidationGate[],
        context: WorkflowContext,
        stepResult: StepResult,
        stopOnFirstFailure?: boolean,
    ): GateEvaluationResult[];

    /**
     * Evaluate a single condition by type.
     * Each condition type has a dedicated evaluation function.
     */
    private evaluateCondition(
        condition: GateCondition,
        context: WorkflowContext,
        stepResult: StepResult,
    ): { passed: boolean; actualValue: unknown };
}
```

### 7.2 Condition Evaluation Logic

| Condition Type | Parameters | Evaluation Logic |
|---------------|------------|------------------|
| `quality-threshold` | `{ minScore: number }` | `stepResult.synthesis?.qualityScore >= params.minScore` |
| `build-passes` | `{}` | `stepResult.debugResult?.allFixed === true` |
| `no-critical-errors` | `{}` | No errors with severity `'critical'` in feedback or debug results |
| `files-changed` | `{ minFiles?: number }` | `(stepResult.execution?.files.length ?? 0) >= (params.minFiles ?? 1)` |
| `token-budget-remaining` | `{ minRemaining?: number }` | Context token budget minus used > minRemaining |
| `max-iterations-not-exceeded` | `{ max: number }` | `context.iteration < params.max` |
| `synthesis-output-not-empty` | `{ minLength?: number }` | `(stepResult.synthesis?.output.length ?? 0) > (params.minLength ?? 0)` |
| `candidates-count-minimum` | `{ minCount: number }` | `(stepResult.candidates?.filter(c => !c.error).length ?? 0) >= params.minCount` |
| `evaluation-rank-minimum` | `{ minRank: number }` | At least one evaluation with `rank <= params.minRank` and `recommendation !== 'reject'` |
| `custom` | `{ evaluator: string }` | Reserved for user-defined conditions (Phase 2) |

### 7.3 Gate Failure Action Execution

```typescript
function executeFailureAction(
    action: GateFailureAction,
    context: WorkflowContext,
): WorkflowContext {
    switch (action) {
        case 'abort':
            context.isComplete = true;
            // Set status to 'failed' in final result
            break;
        case 'retry-step':
            context.currentStepIndex--; // Re-run current step
            break;
        case 'skip-step':
            context.currentStepIndex++; // Skip the next step
            break;
        case 'retry-with-rotation':
            context.currentStepIndex--; // Re-run
            // Flag for model/agent rotation on next attempt
            context.stepResults.get(currentStepId)!.retryCount++;
            break;
        case 'decompose':
            // Trigger task decomposer to break into micro-tasks
            // The engine checks this flag and calls TaskDecomposer
            break;
        case 'warn':
            // Log only, continue normally
            break;
    }
    return context;
}
```

---

## 8. Task Decomposer — `src/workflow/taskDecomposer.ts`

### 8.1 When Decomposition Triggers

1. **Auto-decomposition**: When `WorkflowConfig.autoDecompose` is `true` AND `perception.complexity === 'complex'` (or threshold met)
2. **Gate-triggered**: When a validation gate fails with `onFailure: 'decompose'`
3. **Explicit command**: Via `/execute-phase` GSD command which reads `.planning/TASKS.md`

### 8.2 Decomposition Algorithm

```
decompose(synthesisOutput: string, perception: PerceptionResult): DecompositionResult

1. PARSE FILES_TO_CREATE blocks from synthesis output:
   - Regex: /\[([^\]]+\.(ts|tsx|js|jsx|py|md|json|yaml|yml|css|html))\]\s*\n([\s\S]*?)(?=\n\[|\n*$)/
   - Each match produces: { filePath, content }

2. BUILD DEPENDENCY GRAPH from imports:
   - For each file, extract import statements
   - Match imports against other files in the set
   - Create directed edges: file A depends on file B if A imports from B
   - Detect circular dependencies and flag them

3. TOPOLOGICAL SORT:
   - Use Kahn's algorithm (BFS-based)
   - Files with no dependencies → entryTasks
   - Ordered from leaves to roots

4. CREATE MICRO-TASKS:
   - Each file or related file group becomes a MicroTask
   - Assign domain based on file type:
     - .ts/.tsx/.js/.jsx with component patterns → 'coding'
     - .css/.html → 'design'
     - .md → 'docs'
     - .json/.yaml/.yml → 'coding' (config)
   - Assign complexity based on file size + import count
   - Set dependsOn from dependency graph edges
   - Assign suggestedPersona based on domain + existing persona registry

5. ASSIGN PRIORITIES:
   - Entry tasks: priority 1
   - Each level deeper: priority += 1
   - Same-level tasks sorted by dependency count (most-depended-upon first)

6. RETURN DecompositionResult with:
   - tasks: MicroTask[] (topologically sorted)
   - dependencyGraph: adjacency list
   - entryTasks: IDs of tasks with no dependencies
   - totalComplexity: aggregate
   - reasoning: string explaining the decomposition
```

### 8.3 Topological Sort (Kahn's Algorithm)

```typescript
function topologicalSort(tasks: MicroTask[]): MicroTask[] {
    const inDegree = new Map<string, number>();
    const adjacency = new Map<string, string[]>();

    // Initialize
    for (const task of tasks) {
        inDegree.set(task.id, task.dependsOn.length);
        adjacency.set(task.id, []);
    }

    // Build reverse edges (who depends on me?)
    for (const task of tasks) {
        for (const dep of task.dependsOn) {
            adjacency.get(dep)!.push(task.id);
        }
    }

    // BFS starting from nodes with in-degree 0
    const queue: string[] = [];
    for (const [id, degree] of inDegree) {
        if (degree === 0) queue.push(id);
    }

    const sorted: MicroTask[] = [];
    const taskMap = new Map(tasks.map(t => [t.id, t]));

    while (queue.length > 0) {
        const current = queue.shift()!;
        sorted.push(taskMap.get(current)!);

        for (const neighbor of adjacency.get(current)!) {
            const newDegree = inDegree.get(neighbor)! - 1;
            inDegree.set(neighbor, newDegree);
            if (newDegree === 0) queue.push(neighbor);
        }
    }

    // If sorted.length < tasks.length, there's a cycle
    if (sorted.length < tasks.length) {
        // Break cycles by removing lowest-priority edges and retry
        // (fallback: return tasks in original order with cycle warnings)
    }

    return sorted;
}
```

### 8.4 Batch Execution Flow

When decomposition is triggered, the GSD engine switches from single-task mode to batch mode:

```
1. Decompose task → DecompositionResult
2. Write decomposition to .planning/TASKS.md (update task list)
3. Update STATE.md → phase: 'Execution'
4. For each ready task (dependencies satisfied):
   a. Select workflow for this micro-task (simpler workflow for simple tasks)
   b. Execute workflow for micro-task
   c. On success: mark task completed, update TASKS.md
   d. On failure: mark task failed, try alternative approach
   e. Recalculate ready tasks
5. When all tasks complete or fail → return aggregated GsdExecutionResult
```

---

## 9. GSD Engine — `src/workflow/gsdEngine.ts`

### 9.1 Class Design

```typescript
export class GsdEngine {
    private registry: WorkflowRegistry;
    private decomposer: TaskDecomposer;
    private gateEvaluator: ValidationGateEvaluator;

    // Existing Co-Team subsystems (injected, not instantiated)
    private perceptionEngine: PerceptionEngine;
    private parallelEngine: ParallelEngine;
    private evaluator: Evaluator;
    private synthesisEngine: SynthesisEngine;
    private executor: Executor;
    private autoDebug: AutoDebugEngine;
    private feedbackLoop: FeedbackLoop;
    private learningEngine: LearningEngine;
    private gitManager: GitManager;
    private modelRouter: ModelRouter;

    constructor(deps: GsdEngineDependencies);

    /**
     * Execute a workflow definition for a given task.
     * This is the main entry point replacing the hardcoded pipeline.
     */
    async execute(
        workflow: WorkflowDefinition,
        task: string,
        options: GsdExecuteOptions,
    ): Promise<GsdExecutionResult>;

    /**
     * Execute a single step within the workflow.
     */
    private async executeStep(
        step: WorkflowStep,
        context: WorkflowContext,
    ): Promise<StepResult>;

    /**
     * Check if the task should be decomposed based on complexity/perception.
     */
    private shouldDecompose(
        perception: PerceptionResult,
        workflow: WorkflowDefinition,
    ): boolean;

    /**
     * Run a decomposed batch of micro-tasks.
     */
    private async executeBatch(
        decomposition: DecompositionResult,
        options: GsdExecuteOptions,
    ): Promise<GsdExecutionResult>;

    /**
     * Handle gate failure based on the action type.
     */
    private handleGateFailure(
        result: GateEvaluationResult,
        context: WorkflowContext,
    ): Promise<void>;
}

export interface GsdEngineDependencies {
    perceptionEngine: PerceptionEngine;
    parallelEngine: ParallelEngine;
    evaluator: Evaluator;
    synthesisEngine: SynthesisEngine;
    executor: Executor;
    autoDebug: AutoDebugEngine;
    feedbackLoop: FeedbackLoop;
    learningEngine: LearningEngine;
    gitManager: GitManager;
    modelRouter: ModelRouter;
    knowledgeStore: KnowledgeStore;
    projectMemory: ProjectMemory;
}

export interface GsdExecuteOptions {
    mode: string;
    onProgress?: (event: ProgressEvent) => void;
    workspaceRoot: string;
    perception?: PerceptionResult; // Pre-computed perception (optional)
    autoDecompose?: boolean;       // Override config setting
    dryRun?: boolean;              // Plan but don't execute files
}
```

### 9.2 Main Execution Loop

```
async execute(workflow, task, options):
    1. Initialize WorkflowContext:
       - runId = 'gsd_' + Date.now()
       - workflow, task, currentTask = task
       - iteration = 1, currentStepIndex = 0
       - isComplete = false
       - stepResults = new Map()
       - startTime = Date.now()
       - mode = options.mode

    2. Run perception if not provided:
       perception = await perceptionEngine.perceive(task)
       context.stepResults.set('initial-perception', perceptionResult)

    3. Check decomposition:
       if shouldDecompose(perception, workflow):
           decomposition = decomposer.decompose(synthesis?.output, perception)
           return executeBatch(decomposition, options)

    4. MAIN LOOP:
       while !context.isComplete && context.iteration <= workflow.maxIterations:
           for step in workflow.steps:
               if context.isComplete: break

               a. Emit progress: { step: step.id, message: step.label }

               b. Execute step:
                  stepResult = await executeStep(step, context)
                  context.stepResults.set(step.id, stepResult)

               c. Check per-step gates:
                  if step.gates:
                      gateResults = gateEvaluator.evaluateAll(step.gates, context, stepResult)
                      context.gateHistory.push(...gateResults)
                      for gateResult in gateResults:
                          if !gateResult.passed:
                              await handleGateFailure(gateResult, context)
                              if context.isComplete: break

               d. Check global gates:
                  if workflow.globalGates:
                      globalResults = gateEvaluator.evaluateAll(workflow.globalGates, context, stepResult)
                      for result in globalResults:
                          if !result.passed:
                              await handleGateFailure(result, context)

               e. Advance: context.currentStepIndex++

           if anti-spin detected: rotate agent/model
           context.iteration++

    5. Build and return GsdExecutionResult
```

### 9.3 Step Execution by Type

| Step Type | What Happens | Input | Output |
|-----------|-------------|-------|--------|
| `perception` | Call `perceptionEngine.perceive(context.currentTask)` | `currentTask` | `PerceptionResult` |
| `reasoning` | Call `modelPlanner.plan()` → `parallelEngine.executeAll()` | `PerceptionResult`, step config | `CandidateOutput[]` |
| `evaluation` | Call `evaluator.evaluateAll(candidates, perception)` | `CandidateOutput[]`, `PerceptionResult` | `EvaluationResult[]` |
| `synthesis` | Call `synthesisEngine.synthesize(candidates, evaluations)` | `CandidateOutput[]`, `EvaluationResult[]` | `SynthesisResult` |
| `execution` | Call `executor.execute(synthesis.output)` | `SynthesisResult.output` | `ExecutionResult` |
| `autodebug` | Call `autoDebug.debug(buildCmd, testCmd)` | None (uses workspace) | `AutoDebugResult` |
| `feedback` | Call `feedbackLoop.analyze(stepResults)` | All step results | `FeedbackResult` |
| `learning` | Call `learningEngine.recordRun(metrics)` | Accumulated metrics | void |
| `git-checkpoint` | Call `gitManager.preExecutionCheckpoint(task)` | task string | `PreExecutionCheckpointResult` |
| `git-commit` | Call `gitManager.postExecutionCommit(task, files)` | task, changed files | `PostExecutionCommitResult` |
| `mcp-connect` | Call `mcpClient.connectAll(workspaceRoot)` | workspaceRoot | void |
| `custom` | Reserved; dispatched via config-provided handler | config | unknown |

---

## 10. Orchestrator Integration Points

### 10.1 Changes to `src/orchestrator.ts`

The `Orchestrator` class requires these specific changes:

#### A. New imports

```typescript
import { GsdEngine, GsdEngineDependencies } from './workflow/gsdEngine';
import { WorkflowRegistry } from './workflow/workflowRegistry';
import { TaskDecomposer } from './workflow/taskDecomposer';
import { ValidationGateEvaluator } from './workflow/validationGate';
import { GsdExecutionResult, WorkflowDefinition } from './workflow/types';
```

#### B. New private fields

```typescript
private gsdEngine: GsdEngine;
private workflowRegistry: WorkflowRegistry;
```

#### C. Constructor additions (after existing v5 init, around line 203)

```typescript
// ── Initialize GSD-Core Workflow System ──
this.workflowRegistry = new WorkflowRegistry();
this.workflowRegistry.loadCustomWorkflows(workspaceRoot);

const gsdDeps: GsdEngineDependencies = {
    perceptionEngine: this.perceptionEngine,
    parallelEngine: this.parallelEngine,
    evaluator: this.evaluator,
    synthesisEngine: this.synthesisEngine,
    executor: this.executor,
    autoDebug: this.autoDebug,
    feedbackLoop: new FeedbackLoop(),
    learningEngine: this.learningEngine,
    gitManager: this.gitManager,
    modelRouter: this.router,
    knowledgeStore: this.knowledgeStore,
    projectMemory: this.projectMemory,
};
this.gsdEngine = new GsdEngine(gsdDeps);
```

#### D. Modified `run()` method

The loop at lines 302-491 (perception → reasoning → evaluation → synthesis → execution → autodebug → learning) is replaced with:

```typescript
// Select workflow based on task
const selection = this.workflowRegistry.selectWorkflow(
    task,
    finalPerception?.complexity || 'medium',
    finalPerception?.requiredDomains || [],
);

// Execute via GSD engine
const gsdResult = await this.gsdEngine.execute(selection.workflow, task, {
    mode,
    onProgress,
    workspaceRoot,
    perception: finalPerception,
});

// Map back to OrchestrationResult
return this.mapGsdToOrchestrationResult(gsdResult);
```

#### E. New mapping method

```typescript
private mapGsdToOrchestrationResult(gsd: GsdExecutionResult): OrchestrationResult {
    const lastSynth = [...gsd.stepResults.values()]
        .reverse()
        .find(r => r.synthesis);

    const lastExec = [...gsd.stepResults.values()]
        .reverse()
        .find(r => r.execution);

    const lastPerception = [...gsd.stepResults.values()]
        .reverse()
        .find(r => r.perception);

    return {
        task: gsd.task,
        agentResults: [],
        critiques: [],
        summary: lastSynth?.synthesis?.output || gsd.summary,
        execution: lastExec?.execution || { executed: false, files: [], errors: [], deleted: [] },
        tokenUsage: gsd.tokenUsage,
        mode: gsd.stepResults.values().next().value?.stepType || 'balanced',
        complexity: lastPerception?.perception?.complexity || 'medium',
        qualityScore: gsd.qualityScore,
        reflectionScore: gsd.qualityScore,
        feedbackIterations: gsd.iterations - 1,
        debugIterations: gsd.stepResults.values()
            .filter(r => r.stepType === 'autodebug').length,
        learningInsights: [],
        gitCheckpoint: [...gsd.stepResults.values()]
            .reverse().find(r => r.gitCheckpoint)?.gitCheckpoint,
        gitCommitResult: [...gsd.stepResults.values()]
            .reverse().find(r => r.gitCommit)?.gitCommit,
        perception: lastPerception?.perception,
        candidates: [...gsd.stepResults.values()]
            .reverse().find(r => r.candidates)?.candidates,
        evaluations: [...gsd.stepResults.values()]
            .reverse().find(r => r.evaluations)?.evaluations,
        synthesis: lastSynth?.synthesis,
        // GSD extensions (added to OrchestrationResult)
        gsdRunId: gsd.runId,
        gsdWorkflowName: gsd.workflowName,
        gsdBatchState: gsd.batchState,
    } as OrchestrationResult & GsdOrchestrationExtensions;
}
```

### 10.2 Files Modified

| File | Change Type | Lines Changed |
|------|------------|---------------|
| [`src/orchestrator.ts`](src/orchestrator.ts) | Modify | ~50 lines changed; ~200 lines removed (hardcoded loop), ~80 lines added (GSD delegation + mapping) |
| [`src/types.ts`](src/types.ts) | Extend (optional) | Add `GsdOrchestrationExtensions` to `OrchestrationResult` (or keep as intersection type) |
| [`src/core/config.ts`](src/core/config.ts) | Extend | Add `WorkflowConfig` fields to `CoTeamConfig` (or a separate config section) |

### 10.3 Files Created

| File | Purpose |
|------|---------|
| [`src/workflow/types.ts`](src/workflow/types.ts) | All GSD type definitions |
| [`src/workflow/gsdEngine.ts`](src/workflow/gsdEngine.ts) | Core workflow execution engine |
| [`src/workflow/workflowRegistry.ts`](src/workflow/workflowRegistry.ts) | Built-in presets + custom loading |
| [`src/workflow/taskDecomposer.ts`](src/workflow/taskDecomposer.ts) | Micro-task decomposition |
| [`src/workflow/validationGate.ts`](src/workflow/validationGate.ts) | Gate condition evaluation |

---

## 11. GSD State Machine Mapping

### 11.1 The 5-Phase Lifecycle

```
┌────────────────┐
│ Setup Complete │ ← /new-project
└───────┬────────┘
        │ /plan-phase
        ▼
┌────────────────┐
│   Planning     │ ← TaskDecomposer writes .planning/TASKS.md
└───────┬────────┘
        │ /execute-phase
        ▼
┌────────────────┐
│   Execution    │ ← GsdEngine.executeBatch() processes micro-tasks
└───────┬────────┘
        │ /verify-phase
        ▼
┌────────────────┐
│  Verification  │ ← ValidationGate checks + AutoDebug
└───────┬────────┘
        │ /complete-milestone
        ▼
┌────────────────┐
│    Complete     │ ← Archive artifacts, update ROADMAP.md
│   Milestone     │
└────────────────┘

Any phase ── /resume-work ──→ Restore state from .planning/STATE.md
```

### 11.2 How the Runtime Engine Maps to Phases

| GSD Phase | Trigger | Runtime Action | Files Updated |
|-----------|---------|----------------|---------------|
| Setup Complete | `/new-project` | `ConfigManager` loads config; `WorkflowRegistry` loads workflows | `.planning/STATE.md` → phase: "Setup Complete" |
| Planning | `/plan-phase` | User task → `plan-only` workflow → `TaskDecomposer.decompose()` → `MicroTask[]` | `.planning/TASKS.md`, `.planning/ROADMAP.md` |
| Execution | `/execute-phase` | Read `.planning/TASKS.md` → `GsdEngine.executeBatch()` → process ready tasks in order | `.planning/TASKS.md` (status updates), `.planning/STATE.md` |
| Verification | `/verify-phase` | `ValidationGate.evaluateAll()` on batch results → run `debug-only` or `quick-code` workflow on failed tasks | `.planning/TASKS.md` (verification notes) |
| Complete Milestone | `/complete-milestone` | Archive `.planning/*` to `.planning/archive/YYYY-MM-DD/`, update ROADMAP status | `.planning/ROADMAP.md`, `.planning/STATE.md` |
| Resume | `/resume-work` | Read `.planning/STATE.md` → determine current phase → load relevant planning files → determine next action | None (reads only) |

### 11.3 State File Format

`.planning/STATE.md`:

```markdown
# State

## Current Phase
- **Phase**: Execution
- **Last Executed Command**: execute-phase
- **Workflow**: full-review
- **GsdRunId**: gsd_1717800000000

## Batch Progress
- Total Tasks: 12
- Completed: 5
- Failed: 1
- In Progress: task-006
- Pending: 6

## Current Task
- **Task ID**: task-006
- **Description**: Create src/workflow/validationGate.ts
- **Depends On**: task-001, task-002
- **Started At**: 2026-06-09T11:00:00Z
```

---

## 12. Config Loading Strategy

### 12.1 Configuration Hierarchy (Highest to Lowest Priority)

```
1. Environment variables (COteam_WORKFLOW_*)
2. VS Code workspace settings (coTeam.workflows.*)
3. Workspace file: .coteam/workflows.json
4. User global file: ~/.coteam.json (extended with workflowConfig)
5. Built-in defaults (DEFAULT_WORKFLOW_CONFIG)
```

### 12.2 Extension to `CoTeamConfig`

Add to the existing `CoTeamConfig` interface in [`src/core/config.ts`](src/core/config.ts):

```typescript
export interface CoTeamConfig {
    // ... existing fields ...
    mode: 'turbo' | 'balanced' | 'full' | 'free' | 'local';
    openRouterApiKey: string;
    ollamaEndpoint: string;
    ollamaModel: string;
    customModes: CustomPersona[];
    autoGitCheckpoint: boolean;
    // NEW: Workflow configuration
    workflowConfig?: WorkflowConfig;
}
```

### 12.3 Loading `.coteam/workflows.json`

```typescript
// In WorkflowRegistry.loadCustomWorkflows():
loadCustomWorkflows(workspaceRoot: string): void {
    const workflowsPath = path.join(workspaceRoot, this.config.workflowsPath);

    if (!fs.existsSync(workflowsPath)) {
        console.log('[WorkflowRegistry] No custom workflows file found');
        return;
    }

    try {
        const raw = JSON.parse(fs.readFileSync(workflowsPath, 'utf-8'));
        this.validateWorkflowFile(raw);

        for (const wf of raw.workflows) {
            this.registerWorkflow(wf, 'workspace');
        }

        console.log(`[WorkflowRegistry] Loaded ${raw.workflows.length} custom workflow(s)`);
    } catch (err) {
        console.error('[WorkflowRegistry] Failed to load custom workflows:', err);
    }
}
```

### 12.4 Workflow File Validation

```typescript
private validateWorkflowFile(raw: unknown): asserts raw is { version: string; workflows: WorkflowDefinition[] } {
    if (!raw || typeof raw !== 'object') throw new Error('Invalid workflows.json: not an object');
    const obj = raw as Record<string, unknown>;
    if (!Array.isArray(obj.workflows)) throw new Error('Invalid workflows.json: missing "workflows" array');

    for (const wf of obj.workflows) {
        if (!wf.name || typeof wf.name !== 'string') throw new Error('Workflow missing "name"');
        if (!Array.isArray(wf.steps)) throw new Error(`Workflow "${wf.name}" missing "steps" array`);
        for (const step of wf.steps) {
            if (!step.id || !step.type) throw new Error(`Step in "${wf.name}" missing "id" or "type"`);
            const validTypes: GsdStepType[] = ['perception', 'reasoning', 'evaluation', 'synthesis',
                'execution', 'autodebug', 'feedback', 'learning', 'git-checkpoint', 'git-commit',
                'mcp-connect', 'custom'];
            if (!validTypes.includes(step.type)) {
                throw new Error(`Invalid step type "${step.type}" in workflow "${wf.name}"`);
            }
        }
    }
}
```

---

## 13. Anti-Spin Detection & Retry Strategy

### 13.1 Problem Statement

The existing orchestrator has a fixed `MAX_ITERATIONS = 3` with no mechanism to prevent spinning on the same failing approach. If an error repeats identically across iterations, the system wastes tokens without progress.

### 13.2 Detection Algorithm

```typescript
interface SpinDetector {
    /** Track error patterns across iterations */
    errorHistory: Array<{
        iteration: number;
        errorMessage: string;
        stepId: string;
        timestamp: number;
        hash: string; // hash of error message for comparison
    }>;

    /**
     * Check if the system is in a spin state.
     * Returns true if the same error pattern has appeared
     * in the last N consecutive iterations.
     */
    isSpinning(): boolean;

    /**
     * Record an error for tracking.
     */
    recordError(stepId: string, errorMessage: string, iteration: number): void;

    /**
     * Get the next rotation target for model/agent switching.
     */
    getRotationTarget(currentModel: string, currentProvider: string): { model: string; provider: string };
}
```

### 13.3 Spin Detection Rules

| Rule | Condition | Threshold |
|------|-----------|-----------|
| **Identical errors** | Same error hash appears in consecutive iterations | 2 consecutive |
| **Same step failing** | Same step ID fails with any error | 3 consecutive |
| **No progress** | Quality score doesn't improve across iterations | 3 iterations with score delta < 5 |
| **Token exhaustion** | Token usage per iteration keeps increasing without quality gain | 2x token growth with < 10% quality improvement |

### 13.4 Rotation Strategy

When spin is detected:

```
1. Identify the failing step from context.currentStepIndex
2. If step is 'reasoning':
   a. Switch provider: openrouter → ollama (or vice versa)
   b. Switch model within provider: e.g., gpt-4o → claude-sonnet
   c. Use rotationPool from WorkflowConfig if defined
3. If step is 'evaluation':
   a. Adjust evaluation weights to prioritize different criteria
4. If step is 'synthesis':
   a. Toggle synthesis method: 'select-best' ↔ 'merge'
   b. Change mergeCount
5. If step is 'execution':
   a. Try incremental execution instead of full rewrite
6. Log rotation decision for learning engine
```

### 13.5 Retry Configuration

```typescript
export const DEFAULT_RETRY_CONFIG = {
    maxTotalIterations: 5,
    maxStepRetries: 3,
    maxSpinDetections: 2,       // After 2 spin detections, abort
    backoffMultiplier: 1.5,     // Exponential backoff between retries
    baseBackoffMs: 1000,
    maxBackoffMs: 30000,
    rotationPool: [
        { provider: 'openrouter', model: 'openai/gpt-4o' },
        { provider: 'openrouter', model: 'anthropic/claude-sonnet' },
        { provider: 'ollama', model: 'llama3' },
    ],
};
```

---

## 14. OrchestrationResult Extensions

### 14.1 GSD Metadata Fields

The existing [`OrchestrationResult`](src/orchestrator.ts:72-95) interface gains optional GSD-specific fields:

```typescript
// Add to OrchestrationResult in src/orchestrator.ts:
export interface OrchestrationResult {
    // ... existing fields (unchanged) ...

    // ── GSD-Core Extensions (v6) ──
    /** GSD run identifier for traceability */
    gsdRunId?: string;
    /** Name of the workflow that was executed */
    gsdWorkflowName?: string;
    /** If task was decomposed, batch execution state */
    gsdBatchState?: BatchExecutionState;
    /** Workflow selection metadata */
    gsdWorkflowSelection?: WorkflowSelectionResult;
    /** Gate evaluation history for audit */
    gsdGateHistory?: GateEvaluationResult[];
    /** Whether anti-spin rotation was triggered */
    gsdRotationTriggered?: boolean;
    /** Number of rotation events during this run */
    gsdRotationCount?: number;
}
```

Or, alternatively, define as a separate intersection type to avoid modifying the existing interface:

```typescript
export type ExtendedOrchestrationResult = OrchestrationResult & {
    gsdRunId: string;
    gsdWorkflowName: string;
    gsdBatchState?: BatchExecutionState;
    gsdWorkflowSelection?: WorkflowSelectionResult;
    gsdGateHistory?: GateEvaluationResult[];
    gsdRotationTriggered?: boolean;
    gsdRotationCount?: number;
};
```

Recommendation: **Add optional fields** to `OrchestrationResult` directly. All new fields are optional (`?`) so existing code that constructs `OrchestrationResult` objects won't break.

### 14.2 Learning Integration

`GsdExecutionResult.metrics` is already typed as `RunMetrics` (the existing learning type), ensuring seamless integration with [`LearningEngine.recordRun()`](src/learning/learningEngine.ts). Additional GSD metadata (workflow name, batch state, gate history) can be stored in `RunMetrics` as optional fields or in a separate metadata field.

---

## 15. Backward Compatibility Guarantee

### 15.1 What Doesn't Change

| Component | Guarantee |
|-----------|-----------|
| `Orchestrator.run()` signature | Unchanged: `(task, onProgress?, modeOverride?, agentModels?)` |
| `OrchestrationResult` type | All existing fields preserved; new fields are optional |
| `ProgressCallback` / `ProgressEvent` | Unchanged signatures |
| `ConfigManager.load()` | Unchanged; `workflowConfig` is an optional extension |
| `PerceptionEngine.perceive()` | Unchanged |
| `ParallelEngine.executeAll()` | Unchanged |
| `Evaluator.evaluateAll()` | Unchanged |
| `SynthesisEngine.synthesize()` | Unchanged |
| `Executor.execute()` | Unchanged |
| `AutoDebugEngine.debug()` | Unchanged |
| `GitManager` methods | Unchanged |
| `LearningEngine.recordRun()` | Unchanged |
| `FeedbackLoop.analyze()` | Unchanged |

### 15.2 Behavior Equivalence

When no custom workflows are defined and `autoSelectWorkflow` resolves to `full-review`:

```
Old behavior (hardcoded):           New behavior (full-review preset):
─────────────────────────           ────────────────────────────────
Perception                          Perception (step type: perception)
Parallel Reasoning                  Parallel Reasoning (step type: reasoning)
Evaluation                          Evaluation (step type: evaluation)
Synthesis                           Synthesis (step type: synthesis)
  (quality gate: qualityScore)        (validation gate: min-quality)
Git Checkpoint                      Git Checkpoint (step type: git-checkpoint)
Execution                           Execution (step type: execution)
  (files changed check)               (validation gate: files-exist)
Git Commit                          Git Commit (step type: git-commit)
Auto-Debug                          Auto-Debug (step type: autodebug)
  (build verification)                (validation gate: build-ok)
Learning                            Learning (step type: learning)
Max 3 iterations                    maxIterations: 3 (global gate)
```

The `full-review` preset produces **identical** outputs to the current hardcoded pipeline. The only difference is that the pipeline is expressed declaratively rather than procedurally.

### 15.3 Migration Path

```
Week 1: GSD-Core runs alongside existing pipeline (feature flag)
Week 2: Default switched to GSD-Core; old code paths preserved
Week 3: Old code paths removed; cleanup
```

No user action required. Existing `.coteam/*` configurations continue to work.

---

## 16. Edge Cases & Error Handling

### 16.1 Edge Case Matrix

| Scenario | Handling |
|----------|----------|
| Empty task string | `PerceptionEngine` returns error; gate `synthesis-output-not-empty` catches it; workflow aborts |
| All candidates fail (all have `.error`) | `Evaluator` assigns default scores; `SynthesisEngine` returns empty; gate `quality-threshold` fails; `retry-with-rotation` triggers |
| Execution produces zero files | Gate `files-changed` fails with `onFailure: 'abort'` |
| Auto-debug can't find build script | `AutoDebugEngine` returns `allFixed: true` with summary message; gate `build-passes` passes (no build = no failures) |
| `.coteam/workflows.json` is malformed | `WorkflowRegistry` logs error, falls back to built-ins only |
| Custom workflow has circular step references | Detected at load time by `validateWorkflowFile()`; rejected with error |
| Task decomposition produces 0 micro-tasks | `DecompositionResult.tasks` is empty; engine returns `status: 'failed'` with explanation |
| Token budget exhausted mid-pipeline | Global gate `token-budget-remaining` fails; `onFailure: 'abort'` |
| Git not available / not a repo | `git-checkpoint` and `git-commit` steps have `continueOnError: true`; pipeline continues |
| MCP connection fails | `mcp-connect` step has `continueOnError: true`; warning logged |
| Anti-spin rotation pool exhausted | After `maxSpinDetections` (2), workflow aborts with diagnostic message |
| Concurrent batch tasks conflict on same file | Micro-task dependencies prevent this; if it occurs, last write wins (git commit captures both) |
| Step timeout | `executeStep()` wraps in `Promise.race` with timeout; returns `StepResult { status: 'timeout' }` |
| Progress callback throws | Wrapped in try/catch; callback errors never fail the pipeline |

### 16.2 Error Result Structure

All errors produce structured results, never thrown exceptions:

```typescript
// Never: throw new Error('...')
// Always:
return {
    status: 'failed',
    stepResults: [...],
    summary: 'Workflow failed at step "exec": No files were created',
    qualityScore: 0,
    // ...
} as GsdExecutionResult;
```

---

## 17. Open Questions

These items need stakeholder decision before implementation:

| # | Question | Options | Impact |
|---|----------|---------|--------|
| Q1 | Should custom workflows support `"extends"` (inheritance) in v1, or defer to v2? | **v1**: full override only; **v2**: extends + step insertion | Affects `workflowRegistry.ts` merge logic |
| Q2 | Should the `OrchestrationResult` type be modified directly or via intersection? | **Direct**: add optional fields; **Intersection**: separate type | Affects backward compatibility and type ergonomics |
| Q3 | Should workflow execution be interruptible (cancellable) mid-step? | **Yes**: AbortSignal; **No**: only between steps | Affects `gsdEngine.ts` execution loop |
| Q4 | Should batch micro-task execution support parallelism? | **Serial only**: one task at a time; **Parallel**: independent tasks concurrently | Affects file conflict risk and execution speed |
| Q5 | Where should `WorkflowConfig` live: in `CoTeamConfig` or a separate config file? | **Inline**: add to `CoTeamConfig`; **Separate**: `.coteam/workflow-config.json` | Affects `ConfigManager` complexity |
| Q6 | Validation gate `custom` condition type: should users be able to define custom evaluator functions? | **JSON only**: predefined conditions; **Scripted**: allow JS evaluation | Security risk if scripts are allowed |
| Q7 | Should the task decomposer also decompose based on `Goal[]` from perception (not just FILES_TO_CREATE)? | **Goal-based**: use perception Goals; **Output-based**: parse synthesis output | Affects when decomposition triggers |

---

## Appendix A: Type Dependency Graph

```mermaid
flowchart LR
    subgraph src/types.ts
        PR[PerceptionResult]
        GL[Goal]
        CO[CandidateOutput]
        ER[EvaluationResult]
        SR[SynthesisResult]
        PS[PipelineStep]
    end

    subgraph src/workflow/types.ts
        WS[WorkflowStep]
        WD[WorkflowDefinition]
        VG[ValidationGate]
        GC[GateCondition]
        GER[GateEvaluationResult]
        MT[MicroTask]
        DR[DecompositionResult]
        WC[WorkflowContext]
        STR[StepResult]
        GsR[GsdExecutionResult]
    end

    PR --> WC
    CO --> STR
    ER --> STR
    SR --> STR
    GL --> MT
    WS --> WD
    VG --> WS
    GC --> VG
    GER --> WC
    MT --> DR
    DR --> WC
    STR --> WC
    WC --> GsR
```

## Appendix B: Built-in Workflow Quick Reference

| Workflow | Steps | Max Iter | Auto-Select Keywords |
|----------|-------|----------|---------------------|
| `full-review` | mcp→perc→reason→eval→synth→git→exec→git→debug→learn | 3 | build, create, implement, generate, app, feature |
| `quick-code` | perc→reason→exec | 1 | fix typo, rename, add comment, format, lint fix |
| `debug-only` | perc→reason→exec→debug→feedback | 5 | fix bug, debug, error, crash, broken, stacktrace |
| `plan-only` | perc→reason→eval→synth | 2 | plan, design, architecture, how to, recommend |
| `docs-only` | perc→reason→eval→synth→exec | 2 | readme, documentation, docs, jsdoc, explain |

## Appendix C: File Change Summary

### New Files (5)
- [`src/workflow/types.ts`](src/workflow/types.ts) — ~250 lines
- [`src/workflow/gsdEngine.ts`](src/workflow/gsdEngine.ts) — ~350 lines
- [`src/workflow/workflowRegistry.ts`](src/workflow/workflowRegistry.ts) — ~200 lines
- [`src/workflow/taskDecomposer.ts`](src/workflow/taskDecomposer.ts) — ~180 lines
- [`src/workflow/validationGate.ts`](src/workflow/validationGate.ts) — ~150 lines

### Modified Files (2)
- [`src/orchestrator.ts`](src/orchestrator.ts) — ~200 lines removed, ~80 lines added
- [`src/core/config.ts`](src/core/config.ts) — ~20 lines added (WorkflowConfig extension)

### New Optional Config File
- `.coteam/workflows.json` — User-defined custom workflows (not created by default)

---

> **Document Maintainer:** Architect Agent
> **Review Cadence:** Updated with each GSD-Core milestone
> **Next Review:** After Q1-Q7 resolution