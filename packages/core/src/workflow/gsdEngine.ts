/**
 * GSD-Core Workflow Engine
 * Core orchestrator that executes WorkflowDefinitions step-by-step
 * with validation gates, retry logic, and progress tracking.
 */

import {
    WorkflowDefinition,
    WorkflowExecutionState,
    WorkflowStep,
    StepResult,
    ValidationResult,
    WorkflowProgress,
    ValidationGateConfig,
    GSDPhase,
    RetryStrategy,
    GSDState,
} from './types';
import { ValidationGate, ValidationGateContext } from './validationGate';
import { WorkflowRegistry } from './workflowRegistry';

// ─── Execution Context ───

/** Context provided to callbacks during workflow execution */
export interface GsdExecutionContext {
    workspaceRoot: string;
    onStepStart?: (step: WorkflowStep, state: WorkflowExecutionState) => void;
    onStepComplete?: (result: StepResult, state: WorkflowExecutionState) => void;
    onValidation?: (result: ValidationResult, state: WorkflowExecutionState) => void;
    onProgress?: (progress: WorkflowProgress) => void;
    /**
     * P5: Real step executor injected by the orchestrator.
     * Receives the step + prior artifacts, returns actual output.
     * If not provided, falls back to the default stub.
     */
    executeStep?: (
        step: WorkflowStep,
        priorArtifacts: Record<string, string>,
        task: string,
    ) => Promise<string>;
}

/** Default retry strategy used as fallback */
const DEFAULT_RETRY: RetryStrategy = {
    maxRetries: 1,
    backoffMs: 1000,
    rotateModel: false,
    rotateAgent: false,
};

// ─── GSD Engine ───

export class GsdEngine {
    private registry: WorkflowRegistry;

    constructor(registry: WorkflowRegistry) {
        this.registry = registry;
    }

    /**
     * Auto-select the best workflow for a task based on keyword matching.
     * Falls back to 'fast-feature' if no match is found.
     */
    async selectWorkflow(
        task: string,
        complexity: 'low' | 'medium' | 'high',
    ): Promise<WorkflowDefinition> {
        const matches = this.registry.match(task, complexity);

        if (matches.length > 0 && matches[0].confidence > 0.4) {
            return matches[0].workflow;
        }

        // Default fallback
        const defaultWorkflow = this.registry.get('fast-feature');
        if (defaultWorkflow) {
            return defaultWorkflow;
        }

        // Ultimate fallback: return first available workflow
        const all = this.registry.list();
        if (all.length > 0) {
            return all[0];
        }

        throw new Error(
            '[GsdEngine] No workflows registered. Ensure WorkflowRegistry has at least one preset.',
        );
    }

    /**
     * Execute a workflow definition against a task.
     * This is the main execution loop.
     */
    async execute(
        workflow: WorkflowDefinition,
        task: string,
        context: GsdExecutionContext,
    ): Promise<WorkflowExecutionState> {
        const startedAt = new Date().toISOString();

        // Sort steps by topological order (respecting dependsOn)
        const sortedSteps = this.topologicalSort(workflow.steps);

        // Initialize GSD state
        const gsdState: GSDState = {
            phase: GSDPhase.setup,
            currentStep: 0,
            totalSteps: sortedSteps.length,
            lastCommand: task,
            artifacts: {},
            startedAt,
            updatedAt: startedAt,
        };

        const state: WorkflowExecutionState = {
            workflowId: workflow.id,
            gsdState,
            currentStepIndex: 0,
            stepResults: {},
            validationResults: [],
            startedAt,
            completedSteps: [],
            failedSteps: [],
            retryCount: {},
        };

        // Update phase to planning (we've passed setup)
        this.transitionPhase(state, GSDPhase.planning);

        // Main execution loop
        for (let i = 0; i < sortedSteps.length; i++) {
            const step = sortedSteps[i];
            state.currentStepIndex = i;
            state.gsdState.currentStep = i + 1;
            state.gsdState.updatedAt = new Date().toISOString();

            // Check skipIf condition
            if (step.skipIf && this.evaluateSkipCondition(step.skipIf, state)) {
                const skippedResult: StepResult = {
                    stepId: step.id,
                    status: 'skipped',
                    durationMs: 0,
                };
                state.stepResults[step.id] = skippedResult;
                state.completedSteps.push(step.id);

                if (context.onStepComplete) {
                    context.onStepComplete(skippedResult, state);
                }
                this.emitProgress(context, state);
                continue;
            }

            // Notify step start
            if (context.onStepStart) {
                context.onStepStart(step, state);
            }

            // Transition to execution phase
            this.transitionPhase(state, GSDPhase.execution);

            // Execute step with retry support
            let result: StepResult;
            let lastError: string | undefined;

            const retryStrategy = step.retry || DEFAULT_RETRY;
            const maxAttempts = retryStrategy.maxRetries + 1; // initial attempt + retries

            for (let attempt = 0; attempt < maxAttempts; attempt++) {
                if (attempt > 0) {
                    // Apply backoff before retry
                    const backoff = retryStrategy.backoffMs * Math.pow(2, attempt - 1);
                    await this.sleep(backoff);

                    // Rotate model/agent if configured
                    if (retryStrategy.rotateModel || retryStrategy.rotateAgent) {
                        if (context.onStepStart) {
                            context.onStepStart(step, state);
                        }
                    }
                }

                try {
                    result = await this.executeStep(step, state, context, task);
                    state.stepResults[step.id] = result;
                    state.retryCount[step.id] = attempt;

                    // If step has a validation gate, evaluate it
                    if (step.validationGate) {
                        const validationResult = await this.evaluateGate(
                            step.validationGate,
                            context,
                            step,
                            result,
                        );

                        state.validationResults.push(validationResult);

                        if (context.onValidation) {
                            context.onValidation(validationResult, state);
                        }

                        if (!validationResult.passed) {
                            const action = step.validationGate.onFailure;

                            if (action === 'abort') {
                                result.status = 'failed';
                                result.error = validationResult.message;
                                state.failedSteps.push(step.id);
                                state.stepResults[step.id] = result;
                                return state;
                            }

                            if (action === 'retry') {
                                lastError = validationResult.message;
                                state.retryCount[step.id] = attempt + 1;
                                continue; // retry the step
                            }

                            if (action === 'skip') {
                                result.status = 'skipped';
                                state.stepResults[step.id] = result;
                                state.completedSteps.push(step.id);
                                break; // skip to next step
                            }

                            if (action === 'warn') {
                                // Log warning but continue
                                console.warn(
                                    `[GsdEngine] Validation gate '${step.validationGate.id}' ` +
                                    `failed but continuing: ${validationResult.message}`,
                                );
                                result.status = 'completed';
                                state.stepResults[step.id] = result;
                                state.completedSteps.push(step.id);
                                break;
                            }
                        }
                    }

                    // Step succeeded
                    state.stepResults[step.id] = result;
                    state.completedSteps.push(step.id);

                    if (context.onStepComplete) {
                        context.onStepComplete(result, state);
                    }
                    break;
                } catch (err: any) {
                    lastError = err.message || String(err);

                    if (attempt >= maxAttempts - 1) {
                        // No more retries
                        result = {
                            stepId: step.id,
                            status: 'failed',
                            error: lastError,
                            durationMs: 0,
                        };
                        state.stepResults[step.id] = result;
                        state.failedSteps.push(step.id);
                        break;
                    }

                    // Will retry on next iteration
                    state.retryCount[step.id] = attempt + 1;
                }
            }

            this.emitProgress(context, state);
        }

        // Transition to verification phase
        this.transitionPhase(state, GSDPhase.verification);

        // If no failed steps, mark as milestone (complete)
        if (state.failedSteps.length === 0) {
            this.transitionPhase(state, GSDPhase.milestone);
        }

        state.gsdState.updatedAt = new Date().toISOString();
        return state;
    }

    /**
     * Compute progress details for UI consumption.
     */
    getProgress(state: WorkflowExecutionState): WorkflowProgress {
        const totalSteps = state.gsdState.totalSteps || 1;
        const completed = state.completedSteps.length;
        const percentComplete = Math.round((completed / totalSteps) * 100);

        // Estimate ETA based on completed step durations
        let avgStepMs = 0;
        const completedResults = Object.values(state.stepResults).filter(
            (r) => r.status === 'completed' || r.status === 'failed',
        );
        if (completedResults.length > 0) {
            const totalMs = completedResults.reduce((sum, r) => sum + r.durationMs, 0);
            avgStepMs = totalMs / completedResults.length;
        }

        const remainingSteps = totalSteps - completed;
        const etaMs = remainingSteps * avgStepMs;
        const etaDate = new Date(Date.now() + etaMs);
        const eta = remainingSteps > 0 ? etaDate.toISOString() : 'complete';

        const currentStep = state.completedSteps.length > 0
            ? state.completedSteps[state.completedSteps.length - 1]
            : 'starting';

        return {
            workflowId: state.workflowId,
            phase: state.gsdState.phase,
            step: completed,
            totalSteps,
            percentComplete,
            currentActivity: currentStep,
            eta,
        };
    }

    // ─── Private Methods ───

    /**
     * Sort workflow steps by their dependency graph using Kahn's algorithm.
     * Steps with no dependencies come first.
     */
    private topologicalSort(steps: WorkflowStep[]): WorkflowStep[] {
        const stepMap = new Map<string, WorkflowStep>();
        const inDegree = new Map<string, number>();
        const adjacency = new Map<string, string[]>();

        for (const s of steps) {
            stepMap.set(s.id, s);
            inDegree.set(s.id, 0);
            adjacency.set(s.id, []);
        }

        // Build adjacency and in-degree
        for (const s of steps) {
            for (const dep of s.dependsOn) {
                if (!stepMap.has(dep)) {
                    // Dependency references a step not in this workflow — skip
                    console.warn(
                        `[GsdEngine] Step '${s.id}' depends on unknown step '${dep}'. Skipping dependency.`,
                    );
                    continue;
                }
                adjacency.get(dep)!.push(s.id);
                inDegree.set(s.id, (inDegree.get(s.id) || 0) + 1);
            }
        }

        // Kahn's algorithm
        const queue: string[] = [];
        for (const [id, degree] of inDegree.entries()) {
            if (degree === 0) {
                queue.push(id);
            }
        }

        const sorted: WorkflowStep[] = [];
        while (queue.length > 0) {
            const current = queue.shift()!;
            const step = stepMap.get(current);
            if (step) {
                sorted.push(step);
            }

            for (const neighbor of adjacency.get(current) || []) {
                const newDegree = (inDegree.get(neighbor) || 1) - 1;
                inDegree.set(neighbor, newDegree);
                if (newDegree === 0) {
                    queue.push(neighbor);
                }
            }
        }

        // Append any steps that weren't reachable (shouldn't happen with valid DAG)
        for (const s of steps) {
            if (!sorted.includes(s)) {
                sorted.push(s);
            }
        }

        return sorted;
    }

    /**
     * Execute a single workflow step. Marks timing and status.
     */
    private async executeStep(
        step: WorkflowStep,
        state: WorkflowExecutionState,
        context: GsdExecutionContext,
        task: string,
    ): Promise<StepResult> {
        const startTime = Date.now();

        // Mark as running
        state.stepResults[step.id] = { stepId: step.id, status: 'running', durationMs: 0 };

        // Collect prior step artifacts for chaining
        const priorArtifacts: Record<string, string> = {};
        for (const [stepId, result] of Object.entries(state.stepResults)) {
            if (result.output) {
                priorArtifacts[stepId] = result.output;
            }
        }

        let output: string;
        try {
            if (context.executeStep) {
                // P5: Real orchestrator-injected execution with artifact chaining
                output = await context.executeStep(step, priorArtifacts, task);
            } else {
                // Fallback stub
                output = `Step '${step.id}' (${step.type}) completed.`;
            }
        } catch (err: any) {
            const durationMs = Date.now() - startTime;
            return {
                stepId: step.id,
                status: 'failed',
                output: undefined,
                error: err.message ?? String(err),
                durationMs,
                agentUsed: step.agentRole,
            };
        }

        const durationMs = Date.now() - startTime;
        return {
            stepId: step.id,
            status: 'completed',
            output,
            durationMs,
            agentUsed: step.agentRole,
        };
    }

    /**
     * Evaluate a validation gate for a completed step.
     */
    private async evaluateGate(
        gate: ValidationGateConfig,
        context: GsdExecutionContext,
        step: WorkflowStep,
        result: StepResult,
    ): Promise<ValidationResult> {
        const gateContext: ValidationGateContext = {
            workspaceRoot: context.workspaceRoot,
            lastStepOutput: result.output,
            qualityScore: undefined,
        };

        return ValidationGate.evaluate(gate, gateContext);
    }

    /**
     * Transition the GSD phase and emit progress if applicable.
     */
    private transitionPhase(state: WorkflowExecutionState, newPhase: GSDPhase): void {
        const phaseOrder: GSDPhase[] = [
            GSDPhase.setup,
            GSDPhase.planning,
            GSDPhase.execution,
            GSDPhase.verification,
            GSDPhase.milestone,
        ];

        const currentIndex = phaseOrder.indexOf(state.gsdState.phase);
        const newIndex = phaseOrder.indexOf(newPhase);

        if (newIndex > currentIndex) {
            state.gsdState.phase = newPhase;
        }
    }

    /**
     * Emit a progress event to the context callback.
     */
    private emitProgress(
        context: GsdExecutionContext,
        state: WorkflowExecutionState,
    ): void {
        if (context.onProgress) {
            context.onProgress(this.getProgress(state));
        }
    }

    /**
     * Evaluate a skip condition against the current state.
     */
    private evaluateSkipCondition(
        condition: WorkflowStep['skipIf'],
        state: WorkflowExecutionState,
    ): boolean {
        if (!condition) {
            return false;
        }

        const { field, operator, value } = condition;

        // Resolve field from state
        let fieldValue: any;
        if (field in state.gsdState) {
            fieldValue = (state.gsdState as any)[field];
        } else if (field in state) {
            fieldValue = (state as any)[field];
        } else {
            return false; // unknown field — don't skip
        }

        switch (operator) {
            case 'eq':
                return fieldValue === value;
            case 'neq':
                return fieldValue !== value;
            case 'gt':
                return Number(fieldValue) > Number(value);
            case 'lt':
                return Number(fieldValue) < Number(value);
            case 'contains':
                if (typeof fieldValue === 'string' && typeof value === 'string') {
                    return fieldValue.includes(value);
                }
                if (Array.isArray(fieldValue)) {
                    return fieldValue.includes(value);
                }
                return false;
            case 'empty':
                if (fieldValue === null || fieldValue === undefined) {
                    return true;
                }
                if (typeof fieldValue === 'string') {
                    return fieldValue.trim().length === 0;
                }
                if (Array.isArray(fieldValue)) {
                    return fieldValue.length === 0;
                }
                return false;
            default:
                return false;
        }
    }

    /**
     * Sleep utility for backoff delays.
     */
    private sleep(ms: number): Promise<void> {
        return new Promise((resolve) => setTimeout(resolve, ms));
    }
}