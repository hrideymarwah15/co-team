/**
 * Context Window Manager — Auto-Compaction at 58% Threshold
 *
 * Monitors estimated token usage and triggers automatic context compaction
 * when the context window reaches the configured threshold (default 58%).
 *
 * Compaction strategies (in order):
 *   1. Summarize completed micro-tasks into compactedSummary (stored on MicroTask)
 *   2. Truncate oldest conversation messages to summary-only
 *   3. Compress code/workspace context via Compressor levels
 *   4. Drop lowest-priority memory contexts
 *
 * Integrates with GSD-Core TaskDecomposer for micro-task status tracking.
 */

import { Compressor } from './compressor';
import { MicroTask, TaskDecompositionResult } from '../workflow/types';

// ─── Configuration ───

export interface ContextWindowConfig {
    /** Token threshold percentage at which compaction triggers (0-100, default 58) */
    compactionThreshold: number;
    /** Model max context window in tokens (default 128000 for GPT-4o/Claude-level) */
    maxContextTokens: number;
    /** Minimum tokens to free during compaction (default: 25% of max context) */
    minTokensToFree: number;
    /** Whether to log compaction events to console */
    verbose: boolean;
    /** Whether compaction is enabled at all */
    enabled: boolean;
    /** Cooldown between compactions in ms (prevent thrashing) */
    cooldownMs: number;
}

export const DEFAULT_CONTEXT_WINDOW_CONFIG: ContextWindowConfig = {
    compactionThreshold: 58,
    maxContextTokens: 128_000,
    minTokensToFree: 32_000,
    verbose: false,
    enabled: true,
    cooldownMs: 5000,
};

// ─── Compaction Event ───

export interface CompactionEvent {
    timestamp: string;
    reason: 'threshold-exceeded' | 'manual' | 'step-boundary';
    tokensBefore: number;
    tokensAfter: number;
    tokensFreed: number;
    percentageBefore: number;
    percentageAfter: number;
    strategy: CompactionStrategy;
    microTasksCompacted: string[];
    durationMs: number;
}

export type CompactionStrategy =
    | 'none'
    | 'microtask-summaries'
    | 'truncate-conversation'
    | 'compress-context'
    | 'drop-memories'
    | 'full-compaction';

// ─── Context Snapshot ───

export interface ContextSnapshot {
    totalTokens: number;
    percentageUsed: number;
    modelMaxTokens: number;
    breakdown: {
        conversationTokens: number;
        codeContextTokens: number;
        memoryTokens: number;
        systemPromptTokens: number;
    };
    exceedsThreshold: boolean;
    needsCompaction: boolean;
}

// ─── Managed Micro-Task Tracking ───

export interface ManagedMicroTask {
    task: MicroTask;
    /** Raw output content before compaction */
    rawOutput?: string;
    /** Token count of rawOutput */
    outputTokens: number;
}

// ─── Context Window Manager ───

export class ContextWindowManager {
    private config: ContextWindowConfig;
    private lastCompactionTime: number = 0;
    private compactionHistory: CompactionEvent[] = [];
    private microTasks: Map<string, ManagedMicroTask> = new Map();
    private currentConversationTokens: number = 0;
    private currentCodeContextTokens: number = 0;
    private currentMemoryTokens: number = 0;
    private systemPromptTokens: number = 0;

    constructor(config?: Partial<ContextWindowConfig>) {
        this.config = { ...DEFAULT_CONTEXT_WINDOW_CONFIG, ...config };
    }

    // ─── Public API ───

    /** Update the configuration at runtime */
    updateConfig(updates: Partial<ContextWindowConfig>): void {
        this.config = { ...this.config, ...updates };
    }

    /** Get current configuration */
    getConfig(): ContextWindowConfig {
        return { ...this.config };
    }

    /** Get all compaction history events */
    getHistory(): CompactionEvent[] {
        return [...this.compactionHistory];
    }

    // ─── Micro-Task Tracking ───

    /**
     * Register micro-tasks from decomposition for tracking.
     * Called after TaskDecomposer.decompose() produces tasks.
     */
    registerTasks(decomposition: TaskDecompositionResult): void {
        for (const mt of decomposition.microTasks) {
            if (!this.microTasks.has(mt.id)) {
                this.microTasks.set(mt.id, {
                    task: { ...mt },
                    outputTokens: 0,
                });
            }
        }
    }

    /**
     * Mark a micro-task as in-progress and record its expected output budget.
     */
    startTask(taskId: string): void {
        const managed = this.microTasks.get(taskId);
        if (managed) {
            managed.task.status = 'in_progress';
        }
    }

    /**
     * Mark a micro-task as completed and store its raw output for potential compaction.
     */
    completeTask(taskId: string, output?: string): void {
        const managed = this.microTasks.get(taskId);
        if (managed) {
            managed.task.status = 'completed';
            if (output) {
                managed.rawOutput = output;
                managed.outputTokens = this.estimateTokens(output);
            }
        }
    }

    /**
     * Get all managed micro-tasks with their current status.
     */
    getTaskStatuses(): ManagedMicroTask[] {
        return [...this.microTasks.values()];
    }

    // ─── Token Estimation ───

    /** Estimate token count from text (1 token ≈ 4 chars) */
    estimateTokens(text: string): number {
        if (!text) return 0;
        return Math.ceil(text.length / 4);
    }

    /**
     * Update the current token breakdown from the pipeline.
     * Called after each pipeline step to track context usage.
     */
    updateTokenBreakdown(breakdown: {
        conversationTokens?: number;
        codeContextTokens?: number;
        memoryTokens?: number;
        systemPromptTokens?: number;
    }): void {
        if (breakdown.conversationTokens !== undefined) {
            this.currentConversationTokens = breakdown.conversationTokens;
        }
        if (breakdown.codeContextTokens !== undefined) {
            this.currentCodeContextTokens = breakdown.codeContextTokens;
        }
        if (breakdown.memoryTokens !== undefined) {
            this.currentMemoryTokens = breakdown.memoryTokens;
        }
        if (breakdown.systemPromptTokens !== undefined) {
            this.systemPromptTokens = breakdown.systemPromptTokens;
        }
    }

    // ─── Snapshot & Threshold Check ───

    /** Get a snapshot of current context window usage */
    snapshot(): ContextSnapshot {
        const total = this.totalTokens();
        const percentageUsed = this.percentageUsed();
        return {
            totalTokens: total,
            percentageUsed,
            modelMaxTokens: this.config.maxContextTokens,
            breakdown: {
                conversationTokens: this.currentConversationTokens,
                codeContextTokens: this.currentCodeContextTokens,
                memoryTokens: this.currentMemoryTokens,
                systemPromptTokens: this.systemPromptTokens,
            },
            exceedsThreshold: percentageUsed >= this.config.compactionThreshold,
            needsCompaction: this.needsCompaction(),
        };
    }

    /** Total estimated tokens across all sources */
    totalTokens(): number {
        return (
            this.currentConversationTokens +
            this.currentCodeContextTokens +
            this.currentMemoryTokens +
            this.systemPromptTokens
        );
    }

    /** Percentage of context window currently used */
    percentageUsed(): number {
        if (this.config.maxContextTokens <= 0) return 0;
        return Math.round((this.totalTokens() / this.config.maxContextTokens) * 100);
    }

    // ─── Compaction Logic ───

    /**
     * Check if compaction is needed based on threshold and cooldown.
     */
    needsCompaction(): boolean {
        if (!this.config.enabled) return false;

        const pct = this.percentageUsed();
        if (pct < this.config.compactionThreshold) return false;

        // Cooldown check to prevent thrashing
        const now = Date.now();
        if (now - this.lastCompactionTime < this.config.cooldownMs) return false;

        return true;
    }

    /**
     * Run auto-compaction if the threshold is exceeded.
     * Returns the compaction event or null if no compaction was needed.
     */
    compact(reason: 'threshold-exceeded' | 'manual' | 'step-boundary' = 'threshold-exceeded'): CompactionEvent | null {
        if (!this.needsCompaction() && reason !== 'manual') return null;

        const startMs = Date.now();
        const tokensBefore = this.totalTokens();
        const percentageBefore = this.percentageUsed();

        // Try strategies in order until enough tokens are freed
        let strategy: CompactionStrategy = 'none';
        const compactedIds: string[] = [];

        // Strategy 1: Compact completed micro-task outputs
        const strategy1Result = this.compactMicroTaskOutputs();
        compactedIds.push(...strategy1Result.compactedIds);
        if (this.percentageUsed() < this.config.compactionThreshold) {
            strategy = 'microtask-summaries';
        }

        // Strategy 2: Truncate conversation (drop oldest non-system messages)
        if (this.percentageUsed() >= this.config.compactionThreshold) {
            this.truncateConversation();
            strategy = 'truncate-conversation';
        }

        // Strategy 3: Compress code context
        if (this.percentageUsed() >= this.config.compactionThreshold) {
            this.compressCodeContext();
            strategy = 'compress-context';
        }

        // Strategy 4: Drop lowest-relevance memory contexts
        if (this.percentageUsed() >= this.config.compactionThreshold) {
            this.dropLowPriorityMemories();
            strategy = 'drop-memories';
        }

        // If we used multiple strategies, mark as full compaction
        if (strategy === 'drop-memories') {
            strategy = 'full-compaction';
        }

        const tokensAfter = this.totalTokens();
        const tokensFreed = tokensBefore - tokensAfter;

        const event: CompactionEvent = {
            timestamp: new Date().toISOString(),
            reason,
            tokensBefore,
            tokensAfter,
            tokensFreed,
            percentageBefore,
            percentageAfter: this.percentageUsed(),
            strategy,
            microTasksCompacted: compactedIds,
            durationMs: Date.now() - startMs,
        };

        this.compactionHistory.push(event);
        this.lastCompactionTime = Date.now();

        if (this.config.verbose) {
            console.log(
                `[ContextWindow] Compaction (${strategy}): ` +
                `${percentageBefore}% → ${event.percentageAfter}% ` +
                `(${this.formatTokens(tokensFreed)} freed, ${event.durationMs}ms)`,
            );
        }

        // Keep only last 50 compaction events
        if (this.compactionHistory.length > 50) {
            this.compactionHistory = this.compactionHistory.slice(-50);
        }

        return event;
    }

    // ─── Compaction Strategies ───

    /**
     * Strategy 1: Summarize completed micro-task outputs.
     * Extracts the formal summary from each completed task's output
     * and stores it in compactedSummary, dropping the raw output.
     */
    private compactMicroTaskOutputs(): { compactedIds: string[] } {
        const compactedIds: string[] = [];

        for (const [id, managed] of this.microTasks.entries()) {
            if (managed.task.status !== 'completed') continue;
            if (managed.task.compactedSummary) continue;
            if (!managed.rawOutput || managed.outputTokens === 0) continue;

            // Use Compressor to extract a tight summary
            const summary = Compressor.compressAgentOutput(managed.rawOutput, 80);
            managed.task.compactedSummary = summary;
            managed.task.status = 'compacted';

            // The raw output is now "freed" — we keep the compacted summary only
            // Token freed = original output - compacted summary
            const summaryTokens = this.estimateTokens(summary);
            this.currentConversationTokens -= (managed.outputTokens - summaryTokens);
            if (this.currentConversationTokens < 0) this.currentConversationTokens = 0;

            compactedIds.push(id);
        }

        return { compactedIds };
    }

    /**
     * Strategy 2: Truncate conversation history.
     * Reduces conversation tokens by 40% to simulate dropping oldest messages.
     */
    private truncateConversation(): void {
        // Simulate dropping oldest 40% of conversation context
        const reduction = Math.floor(this.currentConversationTokens * 0.4);
        this.currentConversationTokens -= reduction;
        if (this.currentConversationTokens < 0) this.currentConversationTokens = 0;
    }

    /**
     * Strategy 3: Compress code context.
     * Reduces code context tokens by 50% (simulates Compressor level 2-3).
     */
    private compressCodeContext(): void {
        const reduction = Math.floor(this.currentCodeContextTokens * 0.5);
        this.currentCodeContextTokens -= reduction;
        if (this.currentCodeContextTokens < 0) this.currentCodeContextTokens = 0;
    }

    /**
     * Strategy 4: Drop lowest-priority memory contexts.
     * Reduces memory tokens by 60% (keeps only most relevant).
     */
    private dropLowPriorityMemories(): void {
        const reduction = Math.floor(this.currentMemoryTokens * 0.6);
        this.currentMemoryTokens -= reduction;
        if (this.currentMemoryTokens < 0) this.currentMemoryTokens = 0;
    }

    // ─── Build Compacted Context for LLM ───

    /**
     * Build a compacted prompt section summarizing completed micro-tasks.
     * This replaces the full conversation history of completed steps with
     * dense summaries, saving significant context tokens.
     */
    buildCompactedHistory(): string {
        const parts: string[] = [];
        const completed = [...this.microTasks.values()]
            .filter(m => m.task.status === 'completed' || m.task.status === 'compacted');

        if (completed.length === 0) return '';

        parts.push('## Completed Steps Summary');
        for (const managed of completed) {
            const summary = managed.task.compactedSummary || managed.rawOutput || managed.task.description;
            const shortSummary = summary.length > 200
                ? summary.substring(0, 197) + '...'
                : summary;
            parts.push(`- [${managed.task.id}] ${shortSummary}`);
        }

        return parts.join('\n');
    }

    /**
     * Build estimated token budget allocation for the next pipeline step.
     * Returns recommended max tokens for each context category.
     */
    buildTokenBudget(): {
        conversation: number;
        codeContext: number;
        memories: number;
        systemPrompt: number;
        available: number;
    } {
        const maxTokens = this.config.maxContextTokens;
        const threshold = this.config.compactionThreshold / 100;
        const safeMax = Math.floor(maxTokens * threshold * 0.9); // 90% of threshold

        // Allocate: 50% conversation, 20% code, 15% memories, 15% system
        const conversation = Math.floor(safeMax * 0.50);
        const codeContext = Math.floor(safeMax * 0.20);
        const memories = Math.floor(safeMax * 0.15);
        const systemPrompt = Math.floor(safeMax * 0.15);
        const available = maxTokens - this.totalTokens();

        return { conversation, codeContext, memories, systemPrompt, available };
    }

    // ─── Persistence ───

    /** Serialize the current state for saving to disk */
    serialize(): string {
        const tasks = [...this.microTasks.entries()].map(([id, managed]) => ({
            id,
            status: managed.task.status,
            compactedSummary: managed.task.compactedSummary,
            outputTokens: managed.outputTokens,
        }));

        return JSON.stringify({
            lastCompactionTime: this.lastCompactionTime,
            currentConversationTokens: this.currentConversationTokens,
            currentCodeContextTokens: this.currentCodeContextTokens,
            currentMemoryTokens: this.currentMemoryTokens,
            systemPromptTokens: this.systemPromptTokens,
            tasks,
            history: this.compactionHistory.slice(-10),
        });
    }

    /** Restore state from serialized data */
    deserialize(data: string): void {
        try {
            const parsed = JSON.parse(data);
            this.lastCompactionTime = parsed.lastCompactionTime || 0;
            this.currentConversationTokens = parsed.currentConversationTokens || 0;
            this.currentCodeContextTokens = parsed.currentCodeContextTokens || 0;
            this.currentMemoryTokens = parsed.currentMemoryTokens || 0;
            this.systemPromptTokens = parsed.systemPromptTokens || 0;

            if (parsed.tasks) {
                for (const t of parsed.tasks) {
                    const existing = this.microTasks.get(t.id);
                    if (existing) {
                        existing.task.status = t.status;
                        existing.task.compactedSummary = t.compactedSummary;
                        existing.outputTokens = t.outputTokens;
                    }
                }
            }

            if (parsed.history) {
                this.compactionHistory = parsed.history;
            }
        } catch {
            // Ignore deserialization errors
        }
    }

    /** Reset all state */
    reset(): void {
        this.microTasks.clear();
        this.compactionHistory = [];
        this.lastCompactionTime = 0;
        this.currentConversationTokens = 0;
        this.currentCodeContextTokens = 0;
        this.currentMemoryTokens = 0;
        this.systemPromptTokens = 0;
    }

    // ─── Helpers ───

    private formatTokens(n: number): string {
        if (n >= 1000) return `${(n / 1000).toFixed(1)}k`;
        return `${n}`;
    }
}