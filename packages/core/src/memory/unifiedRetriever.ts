/**
 * Unified Retriever — Deep Cognition Memory Unification
 *
 * Merges all 6 memory sources into a single, priority-weighted, deduplicated,
 * token-budget-enforced retrieval pipeline. This is the central nervous system
 * of the Co-Team memory architecture.
 *
 * Memory Sources:
 *   1. conversation   — recent conversation history (keyword search)
 *   2. memoryBank     — 6-file persistent hierarchy (projectBrief, productContext, etc.)
 *   3. semantic       — embedding-based general memories (facts, rules, decisions)
 *   4. codeRAG        — hybrid BM25+vector code chunk retrieval
 *   5. projectProfile — project conventions, issues, file relations, preferences
 *   6. knowledgeStore — TF-IDF indexed solutions, error-fixes, patterns, docs
 *
 * Features:
 *   - Parallel source querying with configurable timeout
 *   - Priority-weighted scoring per source
 *   - Content-hash deduplication (avoids redundant context)
 *   - Token budget enforcement via Compressor.buildPrompt()
 *   - Graceful degradation: individual source failures don't block others
 *   - Source-level statistics for observability
 */

import { MemorySource, MemoryContext, UnifiedMemoryQuery, UnifiedMemoryResult } from '../types';
import { Memory } from './memory';
import { MemoryBank, MemoryBankState } from './memoryBank';
import { SqliteMemoryProxy } from './sqliteMemoryProxy';
import { VectorMemoryStore, HybridSearchResult } from './vectorMemory';
import { ProjectMemory } from './projectMemory';
import { KnowledgeStore } from '../learning/knowledgeStore';
import { Compressor } from '../context/compressor';

// ── Configuration ──

export interface UnifiedRetrieverConfig {
    /** Default priority weights per source (higher = more important, 0-1) */
    defaultPriorities: Record<MemorySource, number>;
    /** Minimum relevance score to include a result (0-1) */
    minRelevance: number;
    /** Maximum results per source before dedup */
    maxPerSource: number;
    /** Timeout per source query in ms */
    sourceTimeoutMs: number;
    /** Whether to enable verbose logging */
    verbose: boolean;
}

const DEFAULT_CONFIG: UnifiedRetrieverConfig = {
    defaultPriorities: {
        conversation: 0.90,
        memoryBank: 0.80,
        semantic: 0.70,
        codeRAG: 0.85,
        projectProfile: 0.75,
        knowledgeStore: 0.65,
    },
    minRelevance: 0.1,
    maxPerSource: 10,
    sourceTimeoutMs: 5000,
    verbose: false,
};

// ── Internal Types ──

interface ScoredContext {
    context: MemoryContext;
    sourcePriority: number;
    combinedScore: number;
}

// ── UnifiedRetriever ──

export class UnifiedRetriever {
    private config: UnifiedRetrieverConfig;

    constructor(
        private memory: Memory,
        private memoryBank: MemoryBank,
        private sqliteProxy: SqliteMemoryProxy,
        private vectorMemory: VectorMemoryStore,
        private projectMemory: ProjectMemory,
        private knowledgeStore: KnowledgeStore,
        config?: Partial<UnifiedRetrieverConfig>,
    ) {
        this.config = { ...DEFAULT_CONFIG, ...config };
    }

    /**
     * Retrieve unified memory context across all 6 sources.
     *
     * @param query — The task/query to retrieve memories for
     * @returns UnifiedMemoryResult with deduplicated, budget-enforced contexts
     */
    async retrieve(query: UnifiedMemoryQuery): Promise<UnifiedMemoryResult> {
        const sources = query.sources || (Object.keys(this.config.defaultPriorities) as MemorySource[]);
        const priorities = query.priorities || this.config.defaultPriorities;
        const maxTokens = query.maxTokens || 2000;
        const minRelevance = query.minRelevance ?? this.config.minRelevance;

        // ── Phase 1: Query all sources in parallel ──
        const sourceResults = await Promise.all(
            sources.map(source => this.querySource(source, query.task, priorities[source] || 0.5)),
        );

        // ── Phase 2: Flatten, deduplicate, score ──
        const allContexts: ScoredContext[] = [];
        const sourceStats: UnifiedMemoryResult['sourceStats'] = {} as UnifiedMemoryResult['sourceStats'];

        for (let i = 0; i < sources.length; i++) {
            const source = sources[i];
            const results = sourceResults[i];
            sourceStats[source] = {
                count: results.length,
                tokens: results.reduce((sum, c) => sum + Compressor.tokens(c.content), 0),
            };

            for (const ctx of results) {
                const sourcePriority = priorities[source] || 0.5;
                const relevance = ctx.relevanceScore ?? ctx.similarity;
                const combinedScore = (relevance * 0.6) + (sourcePriority * 0.4);

                allContexts.push({
                    context: { ...ctx, source },
                    sourcePriority,
                    combinedScore,
                });
            }
        }

        // ── Phase 3: Deduplicate by content hash ──
        const deduped = this.deduplicate(allContexts);

        // ── Phase 4: Filter by minimum relevance, sort by combined score ──
        const filtered = deduped
            .filter(s => s.combinedScore >= minRelevance)
            .sort((a, b) => b.combinedScore - a.combinedScore);

        // ── Phase 5: Apply token budget via Compressor.buildPrompt() ──
        const parts: { label: string; content: string; priority: number }[] = filtered.map(s => ({
            label: `[${s.context.source}] ${s.context.task || 'memory'}`.substring(0, 80),
            content: s.context.content,
            priority: s.combinedScore,
        }));

        const compactedContent = Compressor.buildPrompt(parts, maxTokens);

        // ── Phase 6: Count tokens in final result ──
        const totalTokens = Compressor.tokens(compactedContent);

        // Update sourceStats with deduped counts
        const dedupedSources = new Map<MemorySource, number>();
        for (const s of filtered) {
            const src = s.context.source as MemorySource;
            dedupedSources.set(src, (dedupedSources.get(src) || 0) + 1);
        }
        for (const [src, count] of dedupedSources) {
            if (sourceStats[src]) {
                sourceStats[src].count = count;
            }
        }

        return {
            contexts: filtered.map(s => s.context),
            totalTokens,
            sourceStats,
            compactedContent,
        };
    }

    /**
     * Convenience method: retrieve and return only the compacted content string.
     * Useful for direct prompt injection.
     */
    async retrieveCompact(task: string, maxTokens: number = 2000): Promise<string> {
        const result = await this.retrieve({
            task,
            maxTokens,
            minRelevance: 0.1,
        });
        return result.compactedContent;
    }

    /**
     * Build a memory-augmented prompt by prepending compacted memory context
     * to the given base prompt, respecting a total token budget.
     */
    async augmentPrompt(
        task: string,
        basePrompt: string,
        totalBudget: number = 4000,
        memoryBudgetRatio: number = 0.3,
    ): Promise<string> {
        const memoryBudget = Math.floor(totalBudget * memoryBudgetRatio);
        const result = await this.retrieve({
            task,
            maxTokens: memoryBudget,
            minRelevance: 0.1,
        });

        if (!result.compactedContent) {
            return basePrompt;
        }

        const memoryTokens = result.totalTokens;
        const promptTokens = Compressor.tokens(basePrompt);
        const available = totalBudget - memoryTokens;

        if (available <= 0) {
            // Memory alone fills budget — truncate base prompt
            const truncated = basePrompt.slice(0, totalBudget * 4);
            return `${result.compactedContent}\n\n--- TASK ---\n${truncated}`;
        }

        if (promptTokens > available) {
            // Truncate base prompt to fit
            const truncated = basePrompt.slice(0, available * 4);
            return `${result.compactedContent}\n\n--- TASK ---\n${truncated}`;
        }

        return `${result.compactedContent}\n\n--- TASK ---\n${basePrompt}`;
    }

    /**
     * Get statistics about all memory sources.
     */
    getStats(): {
        conversationCount: number;
        memoryBankLoaded: boolean;
        semanticCount: number;
        codeChunkCount: number;
        codeFileCount: number;
        projectConventions: number;
        knowledgeEntries: number;
    } {
        const memStats = this.memory.getStats();
        const ksStats = this.knowledgeStore.getStats();
        const profile = this.projectMemory.getProfile();

        return {
            conversationCount: memStats.totalConversations,
            memoryBankLoaded: true,
            semanticCount: 0, // SqliteMemoryProxy doesn't expose count easily
            codeChunkCount: this.vectorMemory.getChunkCount(),
            codeFileCount: this.vectorMemory.getFileCount(),
            projectConventions: profile.conventions.length,
            knowledgeEntries: ksStats.totalEntries,
        };
    }

    // ────────────────────────────────────────────────────────
    //  Private: Source Querying
    // ────────────────────────────────────────────────────────

    private async querySource(
        source: MemorySource,
        task: string,
        priority: number,
    ): Promise<MemoryContext[]> {
        try {
            const result = await this.withTimeout(
                this.querySourceInternal(source, task),
                this.config.sourceTimeoutMs,
                `[UnifiedRetriever] ${source} query timed out`,
            );
            return result;
        } catch (err: unknown) {
            const msg = err instanceof Error ? err.message : String(err);
            if (this.config.verbose) {
                console.warn(`[UnifiedRetriever] Source '${source}' failed:`, msg);
            }
            return [];
        }
    }

    private async querySourceInternal(source: MemorySource, task: string): Promise<MemoryContext[]> {
        switch (source) {
            case 'conversation':
                return this.queryConversation(task);
            case 'memoryBank':
                return this.queryMemoryBank(task);
            case 'semantic':
                return this.querySemantic(task);
            case 'codeRAG':
                return this.queryCodeRAG(task);
            case 'projectProfile':
                return this.queryProjectProfile(task);
            case 'knowledgeStore':
                return this.queryKnowledgeStore(task);
            default:
                return [];
        }
    }

    // ── Source: Conversation History ──

    private queryConversation(task: string): MemoryContext[] {
        const results = this.memory.search(task);
        if (results.length === 0) {
            return [];
        }

        return results.slice(0, this.config.maxPerSource).map(entry => ({
            source: 'conversation' as MemorySource,
            content: `Task: ${entry.task}\nSummary: ${entry.summary}\nQuality: ${entry.qualityScore}/100`,
            similarity: this.textSimilarity(task, entry.task + ' ' + entry.summary),
            relevanceScore: this.textSimilarity(task, entry.task + ' ' + entry.summary),
            quality: entry.qualityScore / 100,
            task: entry.task,
            timestamp: entry.createdAt,
        }));
    }

    // ── Source: MemoryBank (6-File Hierarchy) ──

    private async queryMemoryBank(task: string): Promise<MemoryContext[]> {
        try {
            const state: MemoryBankState = await this.memoryBank.read();
            const contexts: MemoryContext[] = [];

            const fields: Array<{ key: keyof MemoryBankState; label: string; priority: number }> = [
                { key: 'projectBrief', label: 'Project Brief', priority: 0.9 },
                { key: 'activeContext', label: 'Active Context', priority: 0.85 },
                { key: 'systemPatterns', label: 'System Patterns', priority: 0.8 },
                { key: 'techContext', label: 'Tech Context', priority: 0.75 },
                { key: 'productContext', label: 'Product Context', priority: 0.7 },
                { key: 'progress', label: 'Progress', priority: 0.65 },
            ];

            for (const { key, label, priority: fieldPriority } of fields) {
                const content = state[key];
                if (!content || content.trim().length === 0) {
                    continue;
                }

                // Skip template content (first-line check)
                const firstLine = content.trim().split('\n')[0] || '';
                if (firstLine.startsWith('# ') && (
                    firstLine.includes('Define the') ||
                    firstLine.includes('Explain the') ||
                    firstLine.includes('Detail the') ||
                    firstLine.includes('Outline the') ||
                    firstLine.includes('Track current') ||
                    firstLine.includes('Log what')
                )) {
                    continue; // Template placeholder — skip
                }

                const similarity = this.textSimilarity(task, content);
                contexts.push({
                    source: 'memoryBank' as MemorySource,
                    content: `[${label}]\n${content.substring(0, 2000)}`,
                    similarity,
                    relevanceScore: similarity * fieldPriority,
                    quality: 0.8,
                    task: label,
                });
            }

            return contexts;
        } catch {
            return [];
        }
    }

    // ── Source: Semantic (SqliteMemoryProxy) ──

    private async querySemantic(task: string): Promise<MemoryContext[]> {
        try {
            const records = await this.sqliteProxy.retrieveRelevant(task, this.config.maxPerSource);
            return records.map(r => ({
                source: 'semantic' as MemorySource,
                content: `[${r.type.toUpperCase()}] ${r.content}`,
                similarity: (r as any).score || 0.5,
                relevanceScore: (r as any).score || 0.5,
                quality: 0.7,
                task,
                timestamp: r.timestamp,
            }));
        } catch {
            return [];
        }
    }

    // ── Source: Code RAG (VectorMemoryStore) ──

    private async queryCodeRAG(task: string): Promise<MemoryContext[]> {
        try {
            const results: HybridSearchResult[] = await this.vectorMemory.hybridSearch(
                task,
                this.config.maxPerSource,
            );
            return results.map(r => ({
                source: 'codeRAG' as MemorySource,
                content: `[${r.chunk.kind.toUpperCase()} ${r.chunk.filePath}:${r.chunk.symbolName}]\n${r.chunk.content}`,
                similarity: r.combinedScore,
                relevanceScore: r.combinedScore,
                quality: Math.min(r.combinedScore, 0.95),
                task,
            }));
        } catch {
            // Fallback to BM25-only keyword search
            try {
                const results = this.vectorMemory.keywordSearch(task, this.config.maxPerSource);
                return results.map(r => ({
                    source: 'codeRAG' as MemorySource,
                    content: `[${r.chunk.kind.toUpperCase()} ${r.chunk.filePath}:${r.chunk.symbolName}]\n${r.chunk.content}`,
                    similarity: r.combinedScore,
                    relevanceScore: r.combinedScore,
                    quality: Math.min(r.combinedScore, 0.9),
                    task,
                }));
            } catch {
                return [];
            }
        }
    }

    // ── Source: Project Profile ──

    private queryProjectProfile(task: string): MemoryContext[] {
        try {
            const profile = this.projectMemory.getProfile();
            const contexts: MemoryContext[] = [];

            // High-confidence conventions
            const topConventions = profile.conventions
                .filter(c => c.confidence >= 0.7)
                .slice(0, 5);

            if (topConventions.length > 0) {
                const convText = topConventions
                    .map(c => `- [${c.category}] ${c.rule} (${(c.confidence * 100).toFixed(0)}%)`)
                    .join('\n');
                contexts.push({
                    source: 'projectProfile' as MemorySource,
                    content: `Project: ${profile.name} (${profile.type}, ${profile.framework})\nConventions:\n${convText}`,
                    similarity: this.textSimilarity(task, convText),
                    relevanceScore: 0.7,
                    quality: 0.8,
                    task: 'project-conventions',
                });
            }

            // Open issues
            const openIssues = profile.issues.filter(i => !i.resolvedAt).slice(0, 3);
            if (openIssues.length > 0) {
                const issueText = openIssues.map(i => `- ${i.description}`).join('\n');
                const similarity = this.textSimilarity(task, issueText);
                if (similarity > 0.05) {
                    contexts.push({
                        source: 'projectProfile' as MemorySource,
                        content: `Known Issues:\n${issueText}`,
                        similarity,
                        relevanceScore: similarity * 0.8,
                        quality: 0.6,
                        task: 'known-issues',
                    });
                }
            }

            // Preferences
            const prefEntries = Object.entries(profile.preferences).slice(0, 5);
            if (prefEntries.length > 0) {
                const prefText = prefEntries.map(([k, v]) => `- ${k}: ${v}`).join('\n');
                contexts.push({
                    source: 'projectProfile' as MemorySource,
                    content: `Preferences:\n${prefText}`,
                    similarity: 0.5,
                    relevanceScore: 0.6,
                    quality: 0.7,
                    task: 'preferences',
                });
            }

            return contexts;
        } catch {
            return [];
        }
    }

    // ── Source: KnowledgeStore (TF-IDF) ──

    private queryKnowledgeStore(task: string): MemoryContext[] {
        try {
            const results = this.knowledgeStore.search(task, {
                maxResults: this.config.maxPerSource,
                minScore: 0.1,
            });

            return results.map(r => ({
                source: 'knowledgeStore' as MemorySource,
                content: `[${r.entry.type}] ${r.entry.title}\n${r.entry.content}`,
                similarity: r.score,
                relevanceScore: r.score,
                quality: r.entry.quality / 100,
                task: r.entry.title,
                timestamp: r.entry.createdAt,
            }));
        } catch {
            return [];
        }
    }

    // ────────────────────────────────────────────────────────
    //  Private: Utilities
    // ────────────────────────────────────────────────────────

    /**
     * Deduplicate contexts by normalized content hash.
     * Keeps the entry with the highest combined score when duplicates are found.
     */
    private deduplicate(scored: ScoredContext[]): ScoredContext[] {
        const seen = new Map<string, ScoredContext>();

        for (const item of scored) {
            const hash = this.contentHash(item.context.content);
            const existing = seen.get(hash);
            if (!existing || item.combinedScore > existing.combinedScore) {
                seen.set(hash, item);
            }
        }

        return [...seen.values()];
    }

    /**
     * Generate a simple content hash for deduplication.
     * Normalizes whitespace, lowercases, and takes first 200 chars.
     */
    private contentHash(content: string): string {
        const normalized = content
            .replace(/\s+/g, ' ')
            .toLowerCase()
            .trim()
            .substring(0, 200);
        return this.djb2(normalized);
    }

    /**
     * djb2 hash algorithm — fast, simple, good distribution.
     */
    private djb2(str: string): string {
        let hash = 5381;
        for (let i = 0; i < str.length; i++) {
            hash = ((hash << 5) + hash) + str.charCodeAt(i);
            hash = hash & hash; // Convert to 32-bit integer
        }
        return hash.toString(36);
    }

    /**
     * Simple text similarity using Jaccard-like word overlap.
     * Fast approximation for sorting/ranking.
     */
    private textSimilarity(a: string, b: string): number {
        const wordsA = new Set(a.toLowerCase().split(/\s+/).filter(w => w.length > 2));
        const wordsB = new Set(b.toLowerCase().split(/\s+/).filter(w => w.length > 2));

        if (wordsA.size === 0 || wordsB.size === 0) {
            return 0;
        }

        let intersection = 0;
        for (const w of wordsA) {
            if (wordsB.has(w)) {
                intersection++;
            }
        }

        const union = wordsA.size + wordsB.size - intersection;
        return union > 0 ? intersection / union : 0;
    }

    /**
     * Execute a promise with a timeout. If it exceeds the timeout,
     * reject with the given message.
     */
    private withTimeout<T>(
        promise: Promise<T>,
        timeoutMs: number,
        timeoutMessage: string,
    ): Promise<T> {
        return Promise.race([
            promise,
            new Promise<T>((_, reject) => {
                setTimeout(() => reject(new Error(timeoutMessage)), timeoutMs);
            }),
        ]);
    }
}