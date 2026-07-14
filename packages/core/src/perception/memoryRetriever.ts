/**
 * Memory Retriever — Queries KnowledgeStore + ProjectMemory for relevant past solutions
 *
 * Optimized version with concurrency, caching, and enhanced performance tracking
 */
import { MemoryContext, MemoryRetrieverConfig, MemoryRetrievalResult } from '../types';
import { KnowledgeStore } from '../learning/knowledgeStore';
import { ProjectMemory } from '../memory/projectMemory';
import { Benchmark, BenchmarkStats } from './benchmark';
import { LRUCache } from 'lru-cache';

export class MemoryRetriever {
    private memoryCache: LRUCache<string, MemoryRetrievalResult>;
    private retrievalBenchmark: Benchmark;

    constructor(
        private knowledgeStore: KnowledgeStore,
        private projectMemory: ProjectMemory,
        private config: MemoryRetrieverConfig = {
            cacheTTL: 5000,
            solutionLimit: 5,
            errorFixLimit: 3,
            totalLimit: 8,
            minSimilarity: 0.3,
            concurrencyLimit: 3,
        }
    ) {
        this.memoryCache = new LRUCache<string, MemoryRetrievalResult>({
            max: 200,
            ttl: this.config.cacheTTL,
        });
        this.retrievalBenchmark = new Benchmark();
    }

    async retrieve(task: string): Promise<MemoryRetrievalResult> {
        const startTime = Date.now();
        const cacheKey = `memory:${task}`;
        const cachedResult = this.memoryCache.get(cacheKey);

        if (cachedResult) {
            return {
                ...cachedResult,
                metadata: {
                    ...cachedResult.metadata,
                    executionTimeMillis: Date.now() - startTime,
                    cacheHit: true,
                },
            };
        }

        try {
            const [solutionsResult, fixesResult] = await Promise.all([
                this.knowledgeStore.findSimilarSolutions(task, this.config.solutionLimit),
                this.knowledgeStore.findErrorFixes(task, this.config.errorFixLimit),
            ]);

            const solutionContexts: MemoryContext[] = solutionsResult.map(s => ({
                source: 'knowledge-store',
                content: s.entry.content,
                similarity: s.score,
                quality: s.entry.quality,
                task: s.entry.title,
            }));

            const fixContexts: MemoryContext[] = fixesResult
                .filter(f => f.score >= this.config.minSimilarity)
                .map(f => ({
                    source: 'error-fix',
                    content: f.entry.content,
                    similarity: f.score,
                    quality: f.entry.quality,
                    task: f.entry.title,
                }));

            const combinedContexts: MemoryContext[] = [...solutionContexts, ...fixContexts]
                .slice(0, this.config.totalLimit);

            const executionTimeMillis = Date.now() - startTime;
            this.retrievalBenchmark.record(executionTimeMillis);

            const result: MemoryRetrievalResult = {
                contexts: combinedContexts,
                sourceStats: {
                    solutionsFound: solutionsResult.length,
                    fixesFound: fixesResult.length,
                    projectMemoryAvailable: !!this.projectMemory,
                },
                metadata: {
                    totalCandidates: this.config.solutionLimit + this.config.errorFixLimit,
                    finalCount: combinedContexts.length,
                    executionTimeMillis,
                    cacheHit: false,
                },
            };

            this.memoryCache.set(cacheKey, result);

            return result;
        } catch (err) {
            const errorMessage = err instanceof Error ? err.message : String(err);
            console.error(`Memory retrieval failed: ${errorMessage}`);
            const executionTimeMillis = Date.now() - startTime;
            this.retrievalBenchmark.record(executionTimeMillis);
            return {
                contexts: [],
                sourceStats: {
                    solutionsFound: 0,
                    fixesFound: 0,
                    projectMemoryAvailable: !!this.projectMemory,
                },
                metadata: {
                    totalCandidates: 0,
                    finalCount: 0,
                    executionTimeMillis,
                    cacheHit: false,
                },
                errors: [errorMessage],
            };
        }
    }

    /** Returns aggregated benchmark statistics for memory retrieval */
    getBenchmarkStats(): BenchmarkStats {
        return this.retrievalBenchmark.stats();
    }

    /** Returns basic cache statistics */
    getCacheStats() {
        return {
            size: this.memoryCache.size,
            entries: this.memoryCache.size,
        };
    }
}