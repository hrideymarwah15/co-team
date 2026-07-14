/**
 * GSD-Core Workflow Registry
 * Manages built-in presets and custom workflow loading from .coteam/workflows.json
 */

import { readFile } from 'fs/promises';
import { existsSync } from 'fs';
import { join } from 'path';
import {
    WorkflowDefinition,
    WorkflowRegistryEntry,
    WorkflowMatchResult,
    WorkflowStep,
    GSDPhase,
} from './types';
import { AgentRole } from '../agents/base';

// ─── Helper: Create a retry strategy ───

function retry(maxRetries: number, backoffMs: number, rotateModel: boolean, rotateAgent: boolean) {
    return { maxRetries, backoffMs, rotateModel, rotateAgent };
}

// ─── Helper: Create a step (no dependsOn, no gate, default timeout) ───

function step(
    id: string,
    type: WorkflowStep['type'],
    description: string,
    agentRole: AgentRole,
    retryStrategy: ReturnType<typeof retry>,
    overrides?: Partial<WorkflowStep>,
): WorkflowStep {
    return {
        id,
        type,
        description,
        agentRole,
        dependsOn: [],
        retry: retryStrategy,
        timeoutMs: 300000,
        ...overrides,
    };
}

// ─── Built-in Workflow Presets ───

function createFastFeature(): WorkflowDefinition {
    const r = retry(2, 1000, true, false);
    return {
        id: 'fast-feature',
        name: 'Fast Feature',
        description: 'Fast pipeline for simple feature additions: perception → planning → coding → quality check → commit',
        version: '1.0.0',
        phases: [GSDPhase.setup, GSDPhase.planning, GSDPhase.execution, GSDPhase.verification],
        steps: [
            step('perception', 'perception', 'Analyze task context and extract requirements', 'planner', r, { dependsOn: [] }),
            step('planning', 'planning', 'Create implementation plan', 'planner', r, { dependsOn: ['perception'] }),
            step('coding', 'coding', 'Write implementation code', 'coder', r, {
                dependsOn: ['planning'],
                validationGate: {
                    id: 'quality-check',
                    type: 'quality-threshold',
                    condition: '0.7',
                    onFailure: 'retry',
                    failureMessage: 'Quality score below 0.7 threshold — retrying',
                },
            }),
            step('commit', 'commit', 'Commit changes to version control', 'planner', r, { dependsOn: ['coding'] }),
        ],
        metadata: { tags: ['fast', 'feature', 'simple'], complexity: 'low' },
    };
}

function createFullReview(): WorkflowDefinition {
    const r = retry(3, 2000, true, true);
    return {
        id: 'full-review',
        name: 'Full Review',
        description: 'Comprehensive pipeline for high-complexity tasks: perception → planning → design → coding → review → testing → validation → documentation → commit',
        version: '1.0.0',
        phases: [GSDPhase.setup, GSDPhase.planning, GSDPhase.execution, GSDPhase.verification, GSDPhase.milestone],
        steps: [
            step('perception', 'perception', 'Deep context analysis and requirement extraction', 'planner', r, { dependsOn: [] }),
            step('planning', 'planning', 'Architecture and implementation planning', 'planner', r, { dependsOn: ['perception'] }),
            step('design', 'design', 'Design system components and UI', 'designer', r, { dependsOn: ['planning'] }),
            step('coding', 'coding', 'Write production implementation', 'coder', r, { dependsOn: ['design'] }),
            step('review', 'review', 'Code review and quality assessment', 'planner', r, { dependsOn: ['coding'] }),
            step('testing', 'testing', 'Write and run tests', 'coder', r, { dependsOn: ['review'] }),
            step('validation-build', 'validation', 'Verify build passes', 'planner', r, {
                dependsOn: ['testing'],
                validationGate: {
                    id: 'build-check',
                    type: 'build-passes',
                    condition: '',
                    onFailure: 'retry',
                    failureMessage: 'TypeScript build failed — retrying with rotation',
                },
            }),
            step('validation-test', 'validation', 'Verify tests pass', 'planner', r, {
                dependsOn: ['validation-build'],
                validationGate: {
                    id: 'test-check',
                    type: 'test-passes',
                    condition: '',
                    onFailure: 'retry',
                    failureMessage: 'Tests failed — retrying with rotation',
                },
            }),
            step('documentation', 'documentation', 'Generate comprehensive documentation', 'docs', r, { dependsOn: ['validation-test'] }),
            step('commit', 'commit', 'Semantic commit with full changelog', 'planner', r, { dependsOn: ['documentation'] }),
        ],
        metadata: { tags: ['full', 'review', 'comprehensive'], complexity: 'high' },
    };
}

function createDebugFix(): WorkflowDefinition {
    const r = retry(3, 1500, true, true);
    return {
        id: 'debug-fix',
        name: 'Debug Fix',
        description: 'Targeted debugging pipeline: perception(diagnose) → planning → coding(fix) → typecheck → testing → commit',
        version: '1.0.0',
        phases: [GSDPhase.setup, GSDPhase.planning, GSDPhase.execution, GSDPhase.verification],
        steps: [
            step('perception', 'perception', 'Diagnose error context and identify root cause', 'planner', r, { dependsOn: [] }),
            step('planning', 'planning', 'Design fix strategy and approach', 'planner', r, { dependsOn: ['perception'] }),
            step('coding', 'coding', 'Implement the fix', 'coder', r, { dependsOn: ['planning'] }),
            step('validation', 'validation', 'Type-check the fix', 'planner', r, {
                dependsOn: ['coding'],
                validationGate: {
                    id: 'typecheck',
                    type: 'typecheck-passes',
                    condition: '',
                    onFailure: 'retry',
                    failureMessage: 'TypeScript compilation failed — retrying fix',
                },
            }),
            step('testing', 'testing', 'Verify fix with tests', 'coder', r, { dependsOn: ['validation'] }),
            step('commit', 'commit', 'Commit the fix', 'planner', r, { dependsOn: ['testing'] }),
        ],
        metadata: { tags: ['debug', 'fix', 'bug'], complexity: 'medium' },
    };
}

function createRefactorSafe(): WorkflowDefinition {
    const r = retry(2, 2000, true, false);
    return {
        id: 'refactor-safe',
        name: 'Refactor Safe',
        description: 'Safe refactoring pipeline with pre-check: perception → planning → git-clean check → coding → review → build → test → commit',
        version: '1.0.0',
        phases: [GSDPhase.setup, GSDPhase.planning, GSDPhase.execution, GSDPhase.verification, GSDPhase.milestone],
        steps: [
            step('perception', 'perception', 'Analyze codebase for refactoring targets', 'planner', r, { dependsOn: [] }),
            step('planning', 'planning', 'Design refactoring strategy', 'planner', r, { dependsOn: ['perception'] }),
            step('validation-git', 'validation', 'Ensure clean git working tree before changes', 'planner', r, {
                dependsOn: ['planning'],
                validationGate: {
                    id: 'git-clean-pre',
                    type: 'git-clean',
                    condition: '',
                    onFailure: 'abort',
                    failureMessage: 'Git working tree is dirty — commit or stash changes before refactoring',
                },
            }),
            step('coding', 'coding', 'Apply refactoring changes', 'coder', r, { dependsOn: ['validation-git'] }),
            step('review', 'review', 'Review refactoring quality', 'planner', r, { dependsOn: ['coding'] }),
            step('validation-build', 'validation', 'Verify build passes after refactor', 'planner', r, {
                dependsOn: ['review'],
                validationGate: {
                    id: 'build-check',
                    type: 'build-passes',
                    condition: '',
                    onFailure: 'retry',
                    failureMessage: 'Build failed after refactoring — retrying',
                },
            }),
            step('validation-test', 'validation', 'Verify tests pass after refactor', 'planner', r, {
                dependsOn: ['validation-build'],
                validationGate: {
                    id: 'test-check',
                    type: 'test-passes',
                    condition: '',
                    onFailure: 'retry',
                    failureMessage: 'Tests failed after refactoring — retrying',
                },
            }),
            step('commit', 'commit', 'Commit refactoring changes', 'planner', r, { dependsOn: ['validation-test'] }),
        ],
        metadata: { tags: ['refactor', 'safe', 'clean'], complexity: 'high' },
    };
}

// ─── Workflow Registry Class ───

export class WorkflowRegistry {
    private workflows: Map<string, WorkflowRegistryEntry>;

    constructor() {
        this.workflows = new Map();
        this.registerBuiltInPresets();
    }

    /** Register the 4 built-in preset workflows */
    private registerBuiltInPresets(): void {
        const presets: WorkflowDefinition[] = [
            createFastFeature(),
            createFullReview(),
            createDebugFix(),
            createRefactorSafe(),
        ];

        for (const def of presets) {
            this.register(def, true);
        }
    }

    /**
     * Register a workflow definition in the registry.
     * Built-in workflows cannot be overwritten by custom ones with the same ID.
     */
    register(definition: WorkflowDefinition, builtIn: boolean = false, source?: string): void {
        const existing = this.workflows.get(definition.id);
        if (existing && existing.builtIn && !builtIn) {
            // Don't allow custom to override built-in
            console.warn(
                `[WorkflowRegistry] Cannot override built-in workflow '${definition.id}' with custom. ` +
                `Use a different ID.`,
            );
            return;
        }

        this.workflows.set(definition.id, {
            definition,
            builtIn,
            source,
        });
    }

    /** Get a workflow by ID */
    get(id: string): WorkflowDefinition | undefined {
        return this.workflows.get(id)?.definition;
    }

    /** List all registered workflows */
    list(): WorkflowDefinition[] {
        return Array.from(this.workflows.values()).map((entry) => entry.definition);
    }

    /** List only built-in workflows */
    listBuiltIn(): WorkflowDefinition[] {
        return Array.from(this.workflows.values())
            .filter((entry) => entry.builtIn)
            .map((entry) => entry.definition);
    }

    /** List only custom (user-loaded) workflows */
    listCustom(): WorkflowDefinition[] {
        return Array.from(this.workflows.values())
            .filter((entry) => !entry.builtIn)
            .map((entry) => entry.definition);
    }

    /**
     * Match a task description against registered workflows using keyword analysis.
     * Returns all matches sorted by confidence (highest first).
     */
    match(task: string, complexity: 'low' | 'medium' | 'high'): WorkflowMatchResult[] {
        const lowerTask = task.toLowerCase();
        const results: WorkflowMatchResult[] = [];

        // Keyword → workflow ID mapping
        const keywordMap: Array<{ keywords: string[]; workflowId: string; reason: string }> = [
            { keywords: ['feature', 'add', 'implement', 'build', 'create', 'new'], workflowId: 'fast-feature', reason: 'Feature/implementation keywords detected' },
            { keywords: ['bug', 'fix', 'debug', 'error', 'issue', 'broken', 'crash', 'exception', 'stacktrace'], workflowId: 'debug-fix', reason: 'Bug/debug keywords detected' },
            { keywords: ['refactor', 'clean', 'improve', 'optimize', 'reorganize', 'restructure'], workflowId: 'refactor-safe', reason: 'Refactor/cleanup keywords detected' },
            { keywords: ['review', 'audit', 'full', 'comprehensive', 'inspect', 'evaluate'], workflowId: 'full-review', reason: 'Review/audit keywords detected' },
        ];

        for (const { keywords, workflowId, reason } of keywordMap) {
            let matchCount = 0;
            for (const kw of keywords) {
                if (lowerTask.includes(kw)) {
                    matchCount++;
                }
            }
            if (matchCount > 0) {
                const definition = this.workflows.get(workflowId)?.definition;
                if (definition) {
                    // Confidence: base 0.5 + 0.1 per keyword match, capped at 1.0
                    const confidence = Math.min(0.5 + matchCount * 0.1, 1.0);
                    results.push({ workflow: definition, confidence, reason });
                }
            }
        }

        // Sort by confidence descending
        results.sort((a, b) => b.confidence - a.confidence);
        return results;
    }

    /**
     * Load custom workflows from a config object containing workflow definitions.
     */
    loadFromConfig(config: { workflows?: WorkflowDefinition[] }): void {
        if (!config.workflows || !Array.isArray(config.workflows)) {
            return;
        }

        for (const def of config.workflows) {
            if (!def.id || !def.name || !def.steps) {
                console.warn(`[WorkflowRegistry] Skipping invalid workflow definition in config: missing id/name/steps`);
                continue;
            }
            this.register(def, false, 'config');
        }
    }

    /**
     * Load custom workflows from .coteam/workflows.json in the workspace.
     */
    async loadFromWorkspace(workspaceRoot: string): Promise<void> {
        const workflowsPath = join(workspaceRoot, '.coteam', 'workflows.json');

        if (!existsSync(workflowsPath)) {
            return;
        }

        try {
            const raw = await readFile(workflowsPath, 'utf-8');
            const config = JSON.parse(raw);

            if (config.workflows && Array.isArray(config.workflows)) {
                for (const def of config.workflows) {
                    if (!def.id || !def.name || !def.steps) {
                        console.warn(
                            `[WorkflowRegistry] Skipping invalid workflow in ${workflowsPath}: ` +
                            `missing id/name/steps`,
                        );
                        continue;
                    }
                    this.register(def, false, workflowsPath);
                }
            }
        } catch (err: any) {
            console.error(`[WorkflowRegistry] Failed to load workflows from ${workflowsPath}:`, err.message);
        }
    }
}