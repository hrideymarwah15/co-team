/**
 * Perception Engine — Orchestrates all perception sub-systems
 * Produces a unified PerceptionResult for the parallel reasoning layer.
 *
 * Phase 2 enhancement: integrates EnhancedRepoMapGenerator (symbol-level graph + BM25)
 * and VectorMemoryStore (hybrid BM25+embedding code RAG) for competitive advantage
 * over Cursor's cloud-dependent indexing.
 *
 * Phase 4 enhancement: UnifiedRetriever replaces ad-hoc memory assembly with
 * priority-weighted, deduplicated, token-budget-enforced retrieval across all 6 sources.
 */
import { PerceptionResult, MemoryContext, MemoryRetrievalResult, UnifiedMemoryResult } from '../types';
import { ContextExtractor } from './contextExtractor';
import { MemoryRetriever } from './memoryRetriever';
import { GoalIdentifier } from './goalIdentifier';
import { KnowledgeStore } from '../learning/knowledgeStore';
import { ProjectMemory } from '../memory/projectMemory';
import { SqliteMemoryProxy, MemoryRecord } from '../memory/sqliteMemoryProxy';
import { Benchmark, BenchmarkStats } from './benchmark';
import * as fs from 'fs';
import * as path from 'path';
import { RepoMapGenerator } from '../context/repoMap';
import { MemoryBank } from '../memory/memoryBank';
import { EnhancedRepoMapGenerator } from './repoMap';
import { VectorMemoryStore, HybridSearchResult } from '../memory/vectorMemory';
import { Memory } from '../memory/memory';
import { UnifiedRetriever } from '../memory/unifiedRetriever';

export class PerceptionEngine {
    private contextExtractor: ContextExtractor;
    private memoryRetriever: MemoryRetriever;
    private goalIdentifier: GoalIdentifier;
    private sqliteProxy: SqliteMemoryProxy;
    private perceptionBenchmark: Benchmark;
    private memoryBank: MemoryBank;
    private enhancedRepoMap: EnhancedRepoMapGenerator;
    private vectorMemory: VectorMemoryStore;
    private graphInitialized: boolean = false;
    private workspaceIndexed: boolean = false;
    private unifiedRetriever: UnifiedRetriever;

    constructor(
        knowledgeStore: KnowledgeStore,
        projectMemory: ProjectMemory,
        memory?: Memory,
    ) {
        this.contextExtractor = new ContextExtractor();
        this.memoryRetriever = new MemoryRetriever(knowledgeStore, projectMemory);
        this.goalIdentifier = new GoalIdentifier();
        this.perceptionBenchmark = new Benchmark();
        // Use global storage path for DB
        const dbPath = path.join(process.cwd(), '.co-team', 'memory.sqlite');
        this.sqliteProxy = new SqliteMemoryProxy(dbPath);
        this.memoryBank = new MemoryBank(process.cwd());
        // Phase 2: Enhanced symbol-level repo map + vector code RAG
        this.enhancedRepoMap = new EnhancedRepoMapGenerator(process.cwd());
        this.vectorMemory = new VectorMemoryStore(dbPath);
        // Phase 4: Unified memory retriever across all 6 sources
        this.unifiedRetriever = new UnifiedRetriever(
            memory || new Memory(process.cwd()),
            this.memoryBank,
            this.sqliteProxy,
            this.vectorMemory,
            projectMemory,
            knowledgeStore,
        );
    }

    private getWorkspaceArtifacts(): string {
        const artifacts = ['CLAUDE.md', 'AGENTS.md'];
        const rootPath = process.cwd();
        let artifactContext = '';

        for (const file of artifacts) {
            try {
                const fullPath = path.join(rootPath, file);
                if (fs.existsSync(fullPath)) {
                    artifactContext += `\n--- [Workspace Artifact: ${file}] ---\n`;
                    artifactContext += fs.readFileSync(fullPath, 'utf8');
                    artifactContext += `\n----------------------------------\n`;
                }
            } catch (e) {
                console.warn(`[PerceptionEngine] Failed to read ${file}`, e);
            }
        }
        return artifactContext;
    }

    async perceive(task: string): Promise<PerceptionResult> {
        const perceiveStart = Date.now();

        // ── Phase 2: Lazy-init enhanced repo map graph (one-time build) ──
        if (!this.graphInitialized) {
            try {
                await this.enhancedRepoMap.buildGraph(200);
                this.graphInitialized = true;
            } catch (err) {
                console.warn('[PerceptionEngine] EnhancedRepoMap buildGraph failed:', err);
            }
        }

        // ── Phase 2: Lazy-init vector memory workspace index (one-time) ──
        if (!this.workspaceIndexed) {
            try {
                await this.vectorMemory.indexWorkspace(process.cwd(), 200);
                this.workspaceIndexed = true;
            } catch (err) {
                console.warn('[PerceptionEngine] VectorMemory indexWorkspace failed:', err);
            }
        }

        // Generate basic file-level repo map as fallback
        const repoMapGenerator = new RepoMapGenerator(process.cwd());

        // Run all perception sub-systems in parallel
        // Phase 4: Semantic + code RAG queries are now handled by UnifiedRetriever
        const [context, goalResult, basicRepoMap, memoryBankState, enhancedRepoMap, unifiedMemoryResult] = await Promise.all([
            this.contextExtractor.extract(task),
            Promise.resolve(this.goalIdentifier.identify(task)),
            repoMapGenerator.generate().catch(err => {
                console.warn('[PerceptionEngine] Basic repo map failed:', err);
                return undefined;
            }),
            this.memoryBank.read(),
            // Phase 2: Enhanced symbol-level repo map with BM25 query filtering
            this.graphInitialized
                ? this.enhancedRepoMap.generate(task, 1024).catch(err => {
                    console.warn('[PerceptionEngine] Enhanced repo map failed:', err);
                    return undefined;
                })
                : Promise.resolve(undefined as string | undefined),
            // Phase 4: Unified retrieval across all 6 memory sources with dedup + token budget
            this.unifiedRetriever.retrieve({
                task,
                maxTokens: 2000,
                minRelevance: 0.1,
            }).catch(err => {
                console.warn('[PerceptionEngine] UnifiedRetriever failed:', err);
                return { contexts: [], totalTokens: 0, sourceStats: {} as UnifiedMemoryResult['sourceStats'], compactedContent: '' } as UnifiedMemoryResult;
            }),
        ]);

        const memories: MemoryContext[] = unifiedMemoryResult.contexts;

        // Extract workspace artifacts (AGENTS.md, CLAUDE.md) for enriched context
        const artifactContext = this.getWorkspaceArtifacts();

        const complexity = this.determineComplexity(task, goalResult.goals.length);
        const suggestedParallelCount = this.suggestParallelCount(complexity, goalResult.requiredDomains.length);

        // Record perception benchmark
        this.perceptionBenchmark.record(Date.now() - perceiveStart);

        // Use enhanced repo map if available, fall back to basic
        const finalRepoMap = enhancedRepoMap ?? basicRepoMap;

        return {
            task,
            goals: goalResult.goals,
            context,
            memories,
            requiredDomains: goalResult.requiredDomains,
            complexity,
            suggestedParallelCount,
            artifacts: artifactContext || undefined,
            repoMap: finalRepoMap,
            memoryBankState,
        };
    }

    /** Returns aggregated benchmark statistics for the perception pipeline */
    getBenchmarkStats(): BenchmarkStats {
        return this.perceptionBenchmark.stats();
    }

    private determineComplexity(task: string, goalCount: number): PerceptionResult['complexity'] {
        const wordCount = task.split(/\s+/).length;
        if (wordCount < 15 && goalCount <= 2) return 'simple';
        if (wordCount > 50 || goalCount > 4) return 'complex';
        return 'medium';
    }

    private suggestParallelCount(complexity: PerceptionResult['complexity'], domainCount: number): number {
        switch (complexity) {
            case 'simple': return Math.min(3, domainCount + 1);
            case 'medium': return Math.min(5, domainCount + 2);
            case 'complex': return Math.min(6, domainCount + 3);
        }
    }
}