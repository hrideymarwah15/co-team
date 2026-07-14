/**
 * Super Controller — Master Intelligence Coordinator
 *
 * The central brain of Co-Team. Coordinates all subsystems to produce
 * optimal outcomes for each task.
 *
 * Responsibilities:
 *   1. Model Selection — choose best models per agent based on tracked performance
 *   2. Agent Orchestration — decide which agents to run and in what order
 *   3. Quality Gates — enforce minimum quality before shipping
 *   4. Self-Improvement — trigger prompt evolution, debug loops, learning
 *   5. Resource Management — track tokens, latency, cost across runs
 *   6. Decision Engine — autonomously decide when to debug, rebuild, or improve
 *
 * The Super Controller wraps the orchestrator and adds intelligence on top.
 */
import * as fs from 'fs';
import * as path from 'path';
import { AgentRole } from './agents/base';
import { LearningEngine } from './learning/learningEngine';
import { PromptEvolutionEngine } from './evolution/promptEvolutionEngine';
import { SelfRoadmapEngine, SystemHealthReport } from './roadmap/selfRoadmapEngine';
import { ProjectMemory } from './memory/projectMemory';
import { ModelRouter } from './providers/router';
import { AgentModelConfig, ModelMetrics, AVAILABLE_MODELS, ROLE_MODEL_AFFINITY, ModelStrength } from './providers/types';

export interface ControllerDecision {
    mode: 'turbo' | 'simple' | 'medium' | 'complex' | 'full';
    agentModels: AgentModelConfig;
    enabledSystems: {
        critics: boolean;
        selfReflection: boolean;
        autoDebug: boolean;
        executiveAudit: boolean;
        codeCritic: boolean;
        knowledgeRetrieval: boolean;
    };
    reasoning: string;
}

export interface SystemState {
    totalRuns: number;
    avgQuality: number;
    avgLatency: number;
    successRate: number;
    tokensBudget: { copilot: number; free: number; local: number };
    lastHealthReport?: SystemHealthReport;
    modelPerformance: Map<string, ModelMetrics>;
    activeProcesses: number;
}

export interface SuperControllerConfig {
    /** Minimum quality score to pass (0-100) */
    minQualityThreshold: number;
    /** Maximum auto-retry attempts for failed builds */
    maxAutoRetries: number;
    /** Enable autonomous self-improvement */
    enableSelfImprovement: boolean;
    /** Enable automatic model rotation based on performance */
    enableModelOptimization: boolean;
    /** Enable knowledge retrieval augmentation */
    enableKnowledgeAugmentation: boolean;
    /** Maximum tokens per build (all providers combined) */
    maxTokensPerBuild: number;
}

const DEFAULT_CONFIG: SuperControllerConfig = {
    minQualityThreshold: 60,
    maxAutoRetries: 2,
    enableSelfImprovement: true,
    enableModelOptimization: true,
    enableKnowledgeAugmentation: true,
    maxTokensPerBuild: 50_000,
};

export class SuperController {
    private config: SuperControllerConfig;
    private modelMetrics = new Map<string, ModelMetrics>();
    private runHistory: Array<{ task: string; decision: ControllerDecision; quality: number; tokens: number; latencyMs: number; timestamp: number }> = [];
    private context: any;
    private storagePath: string | undefined;

    constructor(
        private learning: LearningEngine,
        private evolution: PromptEvolutionEngine,
        private roadmap: SelfRoadmapEngine,
        private projectMemory: ProjectMemory,
        storagePathOrContext?: any,
        config?: Partial<SuperControllerConfig>,
    ) {
        if (typeof storagePathOrContext === 'string') {
            this.storagePath = path.join(storagePathOrContext, 'model_metrics.json');
        } else if (storagePathOrContext && storagePathOrContext.globalState) {
            this.context = storagePathOrContext;
        } else {
            this.storagePath = path.join(process.cwd(), '.coteam_metrics.json');
        }
        this.config = { ...DEFAULT_CONFIG, ...config };
        this.loadMetrics();
    }

    // ── Decision Engine ──

    /**
     * Make an intelligent decision about how to execute a task.
     * Considers: task complexity, model performance history, token budget, system health.
     */
    decide(task: string, currentMode: string): ControllerDecision {
        const complexity = this.analyzeComplexity(task);
        const agentModels = this.selectOptimalModels(complexity);
        const enabledSystems = this.selectSystems(complexity);

        const reasoning = this.buildReasoning(task, complexity, agentModels, enabledSystems);

        const decision: ControllerDecision = {
            mode: complexity,
            agentModels,
            enabledSystems,
            reasoning,
        };

        return decision;
    }

    /**
     * After a build completes, record outcome and trigger improvements.
     */
    async recordOutcome(
        task: string,
        decision: ControllerDecision,
        quality: number,
        tokens: number,
        latencyMs: number,
        modelsUsed: Array<{ role: string; model: string; provider: string }>,
    ): Promise<{ actions: string[] }> {
        const actions: string[] = [];

        // Record in history
        this.runHistory.push({ task, decision, quality, tokens, latencyMs, timestamp: Date.now() });
        if (this.runHistory.length > 200) {
            this.runHistory = this.runHistory.slice(-200);
        }

        // Update model metrics
        for (const usage of modelsUsed) {
            this.updateModelMetrics(usage.model, usage.provider, usage.role, quality, latencyMs);
        }
        this.saveMetrics();

        // ── Self-Improvement Triggers ──

        if (this.config.enableSelfImprovement) {
            // 1. If quality is low, consider prompt evolution
            if (quality < this.config.minQualityThreshold) {
                const evolvedRoles = await this.evolution.evolve(
                    undefined as unknown as ModelRouter // Will use default router
                );
                if (evolvedRoles.length > 0) {
                    actions.push(`Evolved prompts for: ${evolvedRoles.join(', ')}`);
                }
            }

            // 2. After every 10 runs, generate health report
            if (this.runHistory.length % 10 === 0) {
                const healthReport = this.generateHealthReport();
                actions.push(`Health report generated: score ${healthReport.overallScore}/100`);
            }

            // 3. After every 25 runs, analyze roadmap
            if (this.runHistory.length % 25 === 0) {
                actions.push('Roadmap analysis triggered');
            }
        }

        return { actions };
    }

    // ── Model Optimization ──

    /**
     * Select optimal models for each agent role based on performance data.
     */
    selectOptimalModels(complexity: ControllerDecision['mode']): AgentModelConfig {
        if (!this.config.enableModelOptimization) {
            return {}; // Use defaults
        }

        const config: AgentModelConfig = {};
        const roles: AgentRole[] = ['planner', 'coder', 'designer', 'docs', 'business'];

        for (const role of roles) {
            const bestModel = this.findBestModelForRole(role, complexity);
            if (bestModel) {
                (config as Record<string, string>)[role] = bestModel;
            }
        }

        return config;
    }

    /**
     * Find the best-performing model for a given role.
     */
    private findBestModelForRole(role: AgentRole, complexity: ControllerDecision['mode']): string | undefined {
        const roleAffinities = ROLE_MODEL_AFFINITY[role] || ['general'];

        // Get metrics for each model
        const candidates: Array<{ modelId: string; score: number }> = [];

        for (const modelProfile of AVAILABLE_MODELS) {
            if (modelProfile.id === 'auto') { continue; }

            // Calculate affinity score
            const affinityScore = modelProfile.strengths.filter(
                (s: ModelStrength) => roleAffinities.includes(s)
            ).length / roleAffinities.length;

            // Get historical performance for this model+role
            const metrics = this.modelMetrics.get(modelProfile.id);
            const roleScore = metrics?.roleScores[role] || 0;
            const successRate = metrics?.successRate || 0.5;

            // Weighted score: 40% affinity + 30% historical quality + 20% success rate + 10% latency
            const latencyScore = Math.max(0, 1 - (modelProfile.avgLatencyMs / 30000));
            const overallScore = (affinityScore * 0.4)
                + ((roleScore / 100) * 0.3)
                + (successRate * 0.2)
                + (latencyScore * 0.1);

            // For turbo/simple, prefer faster models
            const speedBonus = (complexity === 'turbo' || complexity === 'simple')
                ? latencyScore * 0.2
                : 0;

            candidates.push({
                modelId: modelProfile.id,
                score: overallScore + speedBonus,
            });
        }

        // Sort by score descending
        candidates.sort((a, b) => b.score - a.score);

        // Return best model if we have enough data and it's better than auto
        if (candidates.length > 0 && candidates[0].score > 0.4) {
            return candidates[0].modelId;
        }

        return undefined; // Let the router decide
    }

    // ── Complexity Analysis ──

    /**
     * Analyze task complexity to determine execution mode.
     */
    private analyzeComplexity(task: string): ControllerDecision['mode'] {
        const lower = task.toLowerCase();
        const wordCount = task.split(/\s+/).length;

        // Quick heuristics
        const turboKeywords = ['fix typo', 'rename', 'update text', 'change color', 'add comment'];
        const simpleKeywords = ['add button', 'fix bug', 'update', 'change', 'remove', 'minor'];
        const complexKeywords = ['build app', 'create project', 'full stack', 'saas', 'platform', 'complete', 'system', 'architecture'];
        const fullKeywords = ['enterprise', 'production', 'deploy', 'scale', 'startup'];

        if (turboKeywords.some(k => lower.includes(k)) && wordCount < 15) {
            return 'turbo';
        }

        if (fullKeywords.some(k => lower.includes(k))) {
            return 'full';
        }

        if (complexKeywords.some(k => lower.includes(k)) || wordCount > 50) {
            return 'complex';
        }

        if (simpleKeywords.some(k => lower.includes(k)) && wordCount < 25) {
            return 'simple';
        }

        // Default to medium
        return 'medium';
    }

    // ── System Selection ──

    /**
     * Decide which subsystems to enable based on complexity.
     */
    private selectSystems(complexity: ControllerDecision['mode']): ControllerDecision['enabledSystems'] {
        switch (complexity) {
            case 'turbo':
                return {
                    critics: false,
                    selfReflection: false,
                    autoDebug: false,
                    executiveAudit: false,
                    codeCritic: false,
                    knowledgeRetrieval: false,
                };
            case 'simple':
                return {
                    critics: false,
                    selfReflection: false,
                    autoDebug: true,
                    executiveAudit: true,
                    codeCritic: true,
                    knowledgeRetrieval: this.config.enableKnowledgeAugmentation,
                };
            case 'medium':
                return {
                    critics: true,
                    selfReflection: true,
                    autoDebug: true,
                    executiveAudit: true,
                    codeCritic: true,
                    knowledgeRetrieval: this.config.enableKnowledgeAugmentation,
                };
            case 'complex':
            case 'full':
                return {
                    critics: true,
                    selfReflection: true,
                    autoDebug: true,
                    executiveAudit: true,
                    codeCritic: true,
                    knowledgeRetrieval: true,
                };
        }
    }

    // ── Health & Reporting ──

    /**
     * Generate a system health report from run history.
     */
    generateHealthReport(): SystemHealthReport {
        const recentRuns = this.runHistory.slice(-20);

        const metrics = {
            qualityScores: recentRuns.map(r => r.quality),
            latencies: recentRuns.map(r => r.latencyMs),
            tokenCounts: recentRuns.map(r => r.tokens),
            successCount: recentRuns.filter(r => r.quality >= this.config.minQualityThreshold).length,
            totalCount: recentRuns.length,
        };

        return this.roadmap.generateHealthReport(metrics);
    }

    /**
     * Get system state summary for diagnostics.
     */
    getSystemState(): SystemState {
        const recentRuns = this.runHistory.slice(-50);
        const avg = (arr: number[]) => arr.length > 0 ? arr.reduce((a, b) => a + b, 0) / arr.length : 0;

        return {
            totalRuns: this.runHistory.length,
            avgQuality: Math.round(avg(recentRuns.map(r => r.quality))),
            avgLatency: Math.round(avg(recentRuns.map(r => r.latencyMs))),
            successRate: recentRuns.length > 0
                ? recentRuns.filter(r => r.quality >= this.config.minQualityThreshold).length / recentRuns.length
                : 0,
            tokensBudget: {
                copilot: recentRuns.reduce((s, r) => s + r.tokens, 0),
                free: 0,
                local: 0,
            },
            lastHealthReport: this.roadmap.getLatestHealth(),
            modelPerformance: this.modelMetrics,
            activeProcesses: 0,
        };
    }

    /**
     * Get a compact summary string for LLM context.
     */
    getContextSummary(): string {
        const state = this.getSystemState();
        const parts: string[] = [
            '--- SUPER CONTROLLER STATUS ---',
            `Total Runs: ${state.totalRuns}`,
            `Avg Quality: ${state.avgQuality}/100`,
            `Success Rate: ${(state.successRate * 100).toFixed(0)}%`,
            `Avg Latency: ${(state.avgLatency / 1000).toFixed(1)}s`,
        ];

        // Model performance highlights
        const bestModels = [...this.modelMetrics.entries()]
            .filter(([, m]) => m.totalCalls > 3)
            .sort((a, b) => b[1].avgQuality - a[1].avgQuality)
            .slice(0, 3);

        if (bestModels.length > 0) {
            parts.push('\nTop Models:');
            for (const [id, m] of bestModels) {
                parts.push(`  ${id}: quality=${Math.round(m.avgQuality)}, calls=${m.totalCalls}`);
            }
        }

        return parts.join('\n');
    }

    /**
     * Should the controller trigger a self-improvement cycle?
     */
    shouldSelfImprove(): { should: boolean; reason: string } {
        if (!this.config.enableSelfImprovement) {
            return { should: false, reason: 'Self-improvement disabled' };
        }

        const recentRuns = this.runHistory.slice(-10);
        if (recentRuns.length < 5) {
            return { should: false, reason: 'Insufficient data (need 5+ runs)' };
        }

        const avgQuality = recentRuns.reduce((s, r) => s + r.quality, 0) / recentRuns.length;

        if (avgQuality < 50) {
            return { should: true, reason: `Quality degraded to ${Math.round(avgQuality)}/100 — prompt evolution needed` };
        }

        // Check for declining quality trend
        const firstHalf = recentRuns.slice(0, 5);
        const secondHalf = recentRuns.slice(5);
        const firstAvg = firstHalf.reduce((s, r) => s + r.quality, 0) / firstHalf.length;
        const secondAvg = secondHalf.reduce((s, r) => s + r.quality, 0) / secondHalf.length;

        if (secondAvg < firstAvg - 15) {
            return { should: true, reason: `Quality declining: ${Math.round(firstAvg)} → ${Math.round(secondAvg)}` };
        }

        return { should: false, reason: 'System performing well' };
    }

    // ── Internal ──

    private buildReasoning(
        task: string,
        complexity: ControllerDecision['mode'],
        models: AgentModelConfig,
        systems: ControllerDecision['enabledSystems'],
    ): string {
        const parts: string[] = [];
        parts.push(`Complexity: ${complexity}`);

        const enabledList = Object.entries(systems)
            .filter(([, v]) => v)
            .map(([k]) => k);
        parts.push(`Systems: ${enabledList.join(', ') || 'none'}`);

        const modelList = Object.entries(models)
            .filter(([, v]) => v)
            .map(([k, v]) => `${k}=${v}`);
        if (modelList.length > 0) {
            parts.push(`Model overrides: ${modelList.join(', ')}`);
        }

        return parts.join(' | ');
    }

    private updateModelMetrics(modelId: string, provider: string, role: string, quality: number, latencyMs: number): void {
        let metrics = this.modelMetrics.get(modelId);
        if (!metrics) {
            metrics = {
                modelId,
                provider,
                totalCalls: 0,
                avgLatencyMs: 0,
                avgQuality: 0,
                successRate: 0,
                tokenEfficiency: 0,
                lastUsed: Date.now(),
                roleScores: {},
            };
            this.modelMetrics.set(modelId, metrics);
        }

        metrics.totalCalls++;
        metrics.avgLatencyMs = this.runningAvg(metrics.avgLatencyMs, latencyMs, metrics.totalCalls);
        metrics.avgQuality = this.runningAvg(metrics.avgQuality, quality, metrics.totalCalls);
        metrics.successRate = this.runningAvg(metrics.successRate, quality >= 60 ? 1 : 0, metrics.totalCalls);
        metrics.lastUsed = Date.now();

        // Track per-role quality
        const prevRoleScore = metrics.roleScores[role] || 0;
        const roleCount = metrics.totalCalls; // Approximation
        metrics.roleScores[role] = this.runningAvg(prevRoleScore, quality, roleCount);
    }

    private runningAvg(current: number, newValue: number, count: number): number {
        return current + (newValue - current) / count;
    }

    private loadMetrics(): void {
        if (this.context) {
            const data = this.context.globalState.get('coTeam.modelMetrics');
            if (data) {
                this.modelMetrics = new Map(Object.entries(data));
            }
        } else if (this.storagePath && fs.existsSync(this.storagePath)) {
            try {
                const data = JSON.parse(fs.readFileSync(this.storagePath, 'utf-8'));
                this.modelMetrics = new Map(Object.entries(data));
            } catch {
                // Return early if file read fails
            }
        }
    }

    private saveMetrics(): void {
        if (this.context) {
            const obj: Record<string, ModelMetrics> = {};
            for (const [k, v] of this.modelMetrics) {
                obj[k] = v;
            }
            this.context.globalState.update('coTeam.modelMetrics', obj);
        } else if (this.storagePath) {
            try {
                const obj: Record<string, ModelMetrics> = {};
                for (const [k, v] of this.modelMetrics) {
                    obj[k] = v;
                }
                const dir = path.dirname(this.storagePath);
                if (!fs.existsSync(dir)) { fs.mkdirSync(dir, { recursive: true }); }
                fs.writeFileSync(this.storagePath, JSON.stringify(obj, null, 2), 'utf-8');
            } catch (err) {
                console.error('[SuperController] Save metrics failed:', err);
            }
        }
    }
}
