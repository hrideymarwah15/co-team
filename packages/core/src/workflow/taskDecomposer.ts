/**
 * GSD-Core Task Decomposer
 * Breaks complex tasks into ordered micro-tasks using topological sort.
 */

import {
    MicroTask,
    TaskDecompositionResult,
} from './types';

// ─── Task Decomposer Class ───

export class TaskDecomposer {
    /**
     * Decompose a task description into an ordered set of micro-tasks.
     * Complexity determines the granularity of decomposition.
     */
    static decompose(
        task: string,
        complexity: 'low' | 'medium' | 'high',
    ): TaskDecompositionResult {
        const microTasks: MicroTask[] = [];
        const criticalPath: string[] = [];
        let taskIndex = 0;

        switch (complexity) {
            case 'low':
                // 2-3 micro-tasks: plan → implement
                microTasks.push({
                    id: `mt-${taskIndex++}`,
                    description: `Plan: Analyze ${task} and define approach`,
                    dependencies: [],
                    estimatedEffort: 'small',
                    status: 'pending',
                });
                microTasks.push({
                    id: `mt-${taskIndex++}`,
                    description: `Implement: Execute implementation for ${task}`,
                    dependencies: [`mt-0`],
                    estimatedEffort: 'medium',
                    status: 'pending',
                });
                criticalPath.push('mt-0', `mt-${taskIndex - 1}`);
                break;

            case 'medium':
                // 4-6 micro-tasks: analyze → plan → implement → test → review
                microTasks.push({
                    id: `mt-${taskIndex++}`,
                    description: `Analyze: Understand requirements and context for ${task}`,
                    dependencies: [],
                    estimatedEffort: 'small',
                    status: 'pending',
                });
                microTasks.push({
                    id: `mt-${taskIndex++}`,
                    description: `Plan: Design solution approach for ${task}`,
                    dependencies: [`mt-0`],
                    estimatedEffort: 'small',
                    status: 'pending',
                });
                microTasks.push({
                    id: `mt-${taskIndex++}`,
                    description: `Implement: Write code for ${task}`,
                    dependencies: [`mt-1`],
                    estimatedEffort: 'medium',
                    status: 'pending',
                });
                microTasks.push({
                    id: `mt-${taskIndex++}`,
                    description: `Test: Verify implementation of ${task}`,
                    dependencies: [`mt-2`],
                    estimatedEffort: 'medium',
                    status: 'pending',
                });
                microTasks.push({
                    id: `mt-${taskIndex++}`,
                    description: `Review: Code review for ${task}`,
                    dependencies: [`mt-3`],
                    estimatedEffort: 'small',
                    status: 'pending',
                });
                criticalPath.push('mt-0', `mt-${taskIndex - 1}`);
                break;

            case 'high':
                // 6-10 micro-tasks: analyze → design → plan → implement-core → implement-tests → review → document → verify
                microTasks.push({
                    id: `mt-${taskIndex++}`,
                    description: `Analyze: Deep analysis of requirements and constraints for ${task}`,
                    dependencies: [],
                    estimatedEffort: 'small',
                    status: 'pending',
                });
                microTasks.push({
                    id: `mt-${taskIndex++}`,
                    description: `Design: Create detailed architecture/design for ${task}`,
                    dependencies: [`mt-0`],
                    estimatedEffort: 'medium',
                    status: 'pending',
                });
                microTasks.push({
                    id: `mt-${taskIndex++}`,
                    description: `Plan: Break down implementation steps for ${task}`,
                    dependencies: [`mt-1`],
                    estimatedEffort: 'small',
                    status: 'pending',
                });
                microTasks.push({
                    id: `mt-${taskIndex++}`,
                    description: `Implement Core: Build core logic for ${task}`,
                    dependencies: [`mt-2`],
                    estimatedEffort: 'large',
                    status: 'pending',
                });
                microTasks.push({
                    id: `mt-${taskIndex++}`,
                    description: `Implement Tests: Write tests for ${task}`,
                    dependencies: [`mt-3`],
                    estimatedEffort: 'medium',
                    status: 'pending',
                });
                microTasks.push({
                    id: `mt-${taskIndex++}`,
                    description: `Review: Comprehensive code review for ${task}`,
                    dependencies: [`mt-4`],
                    estimatedEffort: 'small',
                    status: 'pending',
                });
                microTasks.push({
                    id: `mt-${taskIndex++}`,
                    description: `Document: Write documentation for ${task}`,
                    dependencies: [`mt-5`],
                    estimatedEffort: 'medium',
                    status: 'pending',
                });
                microTasks.push({
                    id: `mt-${taskIndex++}`,
                    description: `Verify: End-to-end verification of ${task}`,
                    dependencies: [`mt-6`],
                    estimatedEffort: 'medium',
                    status: 'pending',
                });
                criticalPath.push('mt-0', `mt-${taskIndex - 1}`);
                break;
        }

        // Build adjacency list for topological sort
        const adjacency: Map<string, string[]> = new Map();
        const inDegree: Map<string, number> = new Map();

        for (const mt of microTasks) {
            adjacency.set(mt.id, []);
            inDegree.set(mt.id, 0);
        }

        for (const mt of microTasks) {
            for (const dep of mt.dependencies) {
                if (!adjacency.has(dep)) {
                    throw new Error(
                        `Micro-task '${mt.id}' depends on unknown task '${dep}'. ` +
                        `Check dependency references for cycles or typos.`,
                    );
                }
                adjacency.get(dep)!.push(mt.id);
                inDegree.set(mt.id, (inDegree.get(mt.id) || 0) + 1);
            }
        }

        // Kahn's algorithm for topological sort
        const queue: string[] = [];
        for (const [id, degree] of inDegree.entries()) {
            if (degree === 0) {
                queue.push(id);
            }
        }

        const executionOrder: string[] = [];
        while (queue.length > 0) {
            const current = queue.shift()!;
            executionOrder.push(current);

            for (const neighbor of adjacency.get(current) || []) {
                const newDegree = (inDegree.get(neighbor) || 1) - 1;
                inDegree.set(neighbor, newDegree);
                if (newDegree === 0) {
                    queue.push(neighbor);
                }
            }
        }

        // Detect cycles
        if (executionOrder.length !== microTasks.length) {
            const remaining = microTasks
                .map((mt) => mt.id)
                .filter((id) => !executionOrder.includes(id));
            throw new Error(
                `Cycle detected in micro-task dependencies. ` +
                `Tasks not reachable: ${remaining.join(', ')}`,
            );
        }

        return {
            originalTask: task,
            microTasks,
            executionOrder,
            criticalPath,
            estimatedTotalSteps: microTasks.length,
        };
    }
}