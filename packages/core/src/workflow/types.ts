/**
 * GSD-Core Type Definitions
 * Configurable workflow pipeline types for the Co-Team orchestrator.
 */

import { AgentRole } from '../agents/base';

// ─── GSD Phase & State ───

/** The 5-phase GSD lifecycle */
export enum GSDPhase {
    setup = 'setup',
    planning = 'planning',
    execution = 'execution',
    verification = 'verification',
    milestone = 'milestone',
}

/** Snapshot of GSD state carried through the pipeline */
export interface GSDState {
    phase: GSDPhase;
    currentStep: number;
    totalSteps: number;
    lastCommand: string;
    artifacts: Record<string, string>;
    startedAt: string;
    updatedAt: string;
}

// ─── Workflow Step Types ───

/** All possible step types a workflow can contain */
export type WorkflowStepType =
    | 'perception'
    | 'planning'
    | 'coding'
    | 'design'
    | 'review'
    | 'testing'
    | 'documentation'
    | 'deployment'
    | 'commit'
    | 'validation';

/** Condition for skipping a step */
export interface SkipCondition {
    field: string;
    operator: 'eq' | 'neq' | 'gt' | 'lt' | 'contains' | 'empty';
    value?: any;
}

/** Retry strategy for failed steps */
export interface RetryStrategy {
    maxRetries: number;
    backoffMs: number;
    rotateModel: boolean;
    rotateAgent: boolean;
}

/** Types of validation gates */
export type ValidationGateType =
    | 'quality-threshold'
    | 'build-passes'
    | 'typecheck-passes'
    | 'lint-passes'
    | 'test-passes'
    | 'review-approved'
    | 'file-exists'
    | 'git-clean'
    | 'custom';

/** Configuration for a validation gate */
export interface ValidationGateConfig {
    id: string;
    type: ValidationGateType;
    condition: string;
    onFailure: 'retry' | 'skip' | 'abort' | 'warn';
    failureMessage: string;
}

/** Result of evaluating a validation gate */
export interface ValidationResult {
    gateId: string;
    passed: boolean;
    message: string;
    data?: any;
    timestamp: string;
}

// ─── Workflow Definition ───

/** A single step within a workflow definition */
export interface WorkflowStep {
    id: string;
    type: WorkflowStepType;
    description: string;
    agentRole: AgentRole;
    dependsOn: string[];
    validationGate?: ValidationGateConfig;
    retry: RetryStrategy;
    timeoutMs: number;
    skipIf?: SkipCondition;
}

/** A complete workflow definition */
export interface WorkflowDefinition {
    id: string;
    name: string;
    description: string;
    version: string;
    phases: GSDPhase[];
    steps: WorkflowStep[];
    metadata: {
        author?: string;
        tags?: string[];
        complexity?: 'low' | 'medium' | 'high';
    };
}

// ─── Execution State ───

/** Status of a single step execution */
export type StepStatus = 'pending' | 'running' | 'completed' | 'failed' | 'skipped';

/** Result of executing a single workflow step */
export interface StepResult {
    stepId: string;
    status: StepStatus;
    output?: string;
    error?: string;
    durationMs: number;
    modelUsed?: string;
    agentUsed?: string;
}

/** Full execution state of a running workflow */
export interface WorkflowExecutionState {
    workflowId: string;
    gsdState: GSDState;
    currentStepIndex: number;
    /** Record for JSON serializability (Map doesn't serialize well) */
    stepResults: Record<string, StepResult>;
    validationResults: ValidationResult[];
    startedAt: string;
    completedSteps: string[];
    failedSteps: string[];
    /** Record for JSON serializability */
    retryCount: Record<string, number>;
}

// ─── Task Decomposition ───

/** A single micro-task produced by decomposition */
export interface MicroTask {
    id: string;
    description: string;
    dependencies: string[];
    estimatedEffort: 'small' | 'medium' | 'large';
    assignedAgent?: AgentRole;
    /** Execution status for context window tracking */
    status: 'pending' | 'in_progress' | 'completed' | 'compacted';
    /** When compacted, summary replaces full output to save context tokens */
    compactedSummary?: string;
}

/** Result of task decomposition */
export interface TaskDecompositionResult {
    originalTask: string;
    microTasks: MicroTask[];
    executionOrder: string[];
    criticalPath: string[];
    estimatedTotalSteps: number;
}

// ─── Workflow Progress ───

/** Progress snapshot for UI consumption */
export interface WorkflowProgress {
    workflowId: string;
    phase: GSDPhase;
    step: number;
    totalSteps: number;
    percentComplete: number;
    currentActivity: string;
    eta: string;
}

// ─── Workflow Registry ───

/** A registered workflow entry in the registry */
export interface WorkflowRegistryEntry {
    definition: WorkflowDefinition;
    builtIn: boolean;
    source?: string;
}

/** Result of matching a task to workflows */
export interface WorkflowMatchResult {
    workflow: WorkflowDefinition;
    confidence: number;
    reason: string;
}