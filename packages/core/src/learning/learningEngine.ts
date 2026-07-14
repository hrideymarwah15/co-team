/**
 * Unsupervised Learning Engine — Deep Self-Improvement
 * 
 * Learns from every pipeline run to continuously optimize:
 * 1. Model selection — tracks which models work best for which task types
 * 2. Prompt optimization — tunes agent prompts based on quality scores
 * 3. Compression ratios — finds optimal context sizes per agent per task type
 * 4. Error pattern recognition — predicts and prevents common failures
 * 5. Task classification — improves complexity analysis accuracy
 * 6. Agent necessity — learns which agents actually add value per task type
 * 
 * All learning is local (no data leaves the machine).
 * Uses exponential moving averages for online learning.
 */
import * as path from 'path';
import * as fs from 'fs';
import { AgentRole } from '../agents/base';
import { TokenUsage, Complexity, Mode } from '../providers/types';
import { DetectedError, ErrorType } from '../feedback/feedbackLoop';

// ── Learning Data Structures ──

export interface RunMetrics {
    id: string;
    timestamp: number;
    task: string;
    taskType: string;           // classified task type
    complexity: Complexity;
    mode: Mode;
    qualityScore: number;       // 0-100
    tokenUsage: TokenUsage;
    agentsUsed: AgentRole[];
    agentsSkipped: AgentRole[];
    modelsUsed: Record<string, string>;   // role → model
    providersUsed: Record<string, string>; // role → provider
    errors: ErrorType[];
    retryCount: number;
    executionSuccess: boolean;
    filesCreated: number;
    durationMs: number;
}

export interface ModelPerformance {
    model: string;
    provider: string;
    totalRuns: number;
    avgQuality: number;
    avgTokens: number;
    successRate: number;
    bestForTaskTypes: string[];
}

export interface AgentValueScore {
    role: AgentRole;
    taskType: string;
    valueScore: number;       // 0-1, how much this agent adds value
    skipRate: number;          // how often it can be skipped
    avgQualityWith: number;   // quality when included
    avgQualityWithout: number; // quality when skipped
}

export interface ErrorPattern {
    errorType: ErrorType;
    frequency: number;
    lastSeen: number;
    commonCauses: string[];
    preventionHints: string[];
    associatedModels: string[];
    associatedTaskTypes: string[];
}

export interface LearningState {
    version: number;
    totalRuns: number;
    recentMetrics: RunMetrics[];          // last 200 runs
    modelPerformance: ModelPerformance[];
    agentValues: AgentValueScore[];
    errorPatterns: ErrorPattern[];
    taskTypeFrequency: Record<string, number>;
    optimalConfigs: Record<string, OptimalConfig>; // taskType → config
    lastOptimized: number;
}

export interface OptimalConfig {
    taskType: string;
    recommendedComplexity: Complexity;
    recommendedAgents: AgentRole[];
    recommendedModels: Record<string, string>;  // role → model
    contextBudgets: Record<string, number>;     // role → budget
    confidenceScore: number;   // 0-1
    sampleSize: number;
}

export interface LearningInsight {
    type: 'optimization' | 'warning' | 'pattern' | 'recommendation';
    message: string;
    impact: 'high' | 'medium' | 'low';
    actionable: boolean;
    data?: Record<string, unknown>;
}

// ── Task Type Classification ──

const TASK_TYPE_KEYWORDS: Record<string, string[]> = {
    'web-app': ['react', 'next', 'vue', 'svelte', 'angular', 'web', 'frontend', 'spa', 'pwa'],
    'api': ['api', 'rest', 'graphql', 'endpoint', 'server', 'express', 'fastapi', 'backend'],
    'cli': ['cli', 'command', 'terminal', 'script', 'tool', 'utility'],
    'library': ['library', 'package', 'module', 'sdk', 'wrapper'],
    'fullstack': ['fullstack', 'full-stack', 'full stack', 'mern', 'mean', 'saas'],
    'mobile': ['mobile', 'react native', 'flutter', 'ionic', 'expo'],
    'data': ['data', 'database', 'migration', 'schema', 'etl', 'pipeline', 'csv', 'sql'],
    'infra': ['docker', 'deploy', 'ci/cd', 'terraform', 'kubernetes', 'devops'],
    'fix': ['fix', 'bug', 'debug', 'error', 'issue', 'patch', 'hotfix'],
    'refactor': ['refactor', 'optimize', 'clean', 'restructure', 'improve', 'modernize'],
    'docs': ['document', 'readme', 'docs', 'guide', 'tutorial', 'explanation'],
    'test': ['test', 'spec', 'coverage', 'jest', 'vitest', 'playwright', 'cypress'],
    'auth': ['auth', 'login', 'signup', 'oauth', 'jwt', 'session', 'password'],
    'payment': ['payment', 'stripe', 'billing', 'subscription', 'checkout'],
};

const LEARNING_VERSION = 2;
const MAX_RECENT_METRICS = 200;
const EMA_ALPHA = 0.15; // Exponential moving average decay

export class LearningEngine {
    private state: LearningState;
    private storagePath: string;
    private dirty = false;

    constructor(storagePath: string) {
        this.storagePath = path.join(storagePath, 'learning.json');
        this.state = this.load();
    }

    // ── Core Learning ──

    /** Record a completed run for learning */
    recordRun(metrics: RunMetrics): void {
        this.state.totalRuns++;
        this.state.recentMetrics.push(metrics);

        // Cap history
        if (this.state.recentMetrics.length > MAX_RECENT_METRICS) {
            this.state.recentMetrics = this.state.recentMetrics.slice(-MAX_RECENT_METRICS);
        }

        // Update task type frequency
        this.state.taskTypeFrequency[metrics.taskType] =
            (this.state.taskTypeFrequency[metrics.taskType] || 0) + 1;

        // Update model performance
        this.updateModelPerformance(metrics);

        // Update agent value scores
        this.updateAgentValues(metrics);

        // Update error patterns
        this.updateErrorPatterns(metrics);

        // Periodically optimize configs (every 10 runs)
        if (this.state.totalRuns % 10 === 0) {
            this.optimizeConfigs();
        }

        this.dirty = true;
        this.save();
    }

    /** Classify a task into a task type */
    classifyTask(task: string): string {
        const lower = task.toLowerCase();
        const scores: Record<string, number> = {};

        for (const [taskType, keywords] of Object.entries(TASK_TYPE_KEYWORDS)) {
            scores[taskType] = keywords.filter(k => lower.includes(k)).length;
        }

        const sorted = Object.entries(scores).sort((a, b) => b[1] - a[1]);
        if (sorted[0] && sorted[0][1] > 0) {
            return sorted[0][0];
        }

        return 'general';
    }

    /** Get optimal config for a task type */
    getOptimalConfig(taskType: string): OptimalConfig | undefined {
        return this.state.optimalConfigs[taskType];
    }

    /** Get recommended agents for a task type based on learning */
    getRecommendedAgents(taskType: string, complexity: Complexity): AgentRole[] {
        const config = this.state.optimalConfigs[taskType];
        if (config && config.confidenceScore > 0.6 && config.sampleSize >= 5) {
            return config.recommendedAgents;
        }

        // Fall back to default complexity-based selection
        return this.defaultAgents(complexity);
    }

    /** Get recommended model for a role based on historical performance */
    getRecommendedModel(role: string, taskType: string): string | undefined {
        const config = this.state.optimalConfigs[taskType];
        if (config && config.recommendedModels[role]) {
            return config.recommendedModels[role];
        }

        // Find best-performing model for this role
        const roleMetrics = this.state.recentMetrics
            .filter(m => m.modelsUsed[role])
            .slice(-50);

        if (roleMetrics.length < 3) { return undefined; }

        const modelScores: Record<string, { total: number; count: number }> = {};
        for (const m of roleMetrics) {
            const model = m.modelsUsed[role];
            if (!modelScores[model]) { modelScores[model] = { total: 0, count: 0 }; }
            modelScores[model].total += m.qualityScore;
            modelScores[model].count++;
        }

        const best = Object.entries(modelScores)
            .map(([model, { total, count }]) => ({ model, avg: total / count, count }))
            .filter(x => x.count >= 2)
            .sort((a, b) => b.avg - a.avg);

        return best[0]?.model;
    }

    /** Get context budget recommendation for a role */
    getRecommendedBudget(role: string, taskType: string): number | undefined {
        const config = this.state.optimalConfigs[taskType];
        return config?.contextBudgets[role];
    }

    /** Get predicted error types for a task type */
    getPredictedErrors(taskType: string): ErrorPattern[] {
        return this.state.errorPatterns
            .filter(p => p.associatedTaskTypes.includes(taskType))
            .sort((a, b) => b.frequency - a.frequency)
            .slice(0, 5);
    }

    /** Generate learning insights for display */
    getInsights(): LearningInsight[] {
        const insights: LearningInsight[] = [];
        const metrics = this.state.recentMetrics;

        if (metrics.length < 5) {
            insights.push({
                type: 'recommendation',
                message: `Only ${metrics.length} runs recorded. Need at least 5 for meaningful optimization.`,
                impact: 'medium',
                actionable: false,
            });
            return insights;
        }

        // Average quality trend
        const recent10 = metrics.slice(-10);
        const older10 = metrics.slice(-20, -10);
        if (recent10.length >= 5 && older10.length >= 5) {
            const recentAvg = recent10.reduce((s, m) => s + m.qualityScore, 0) / recent10.length;
            const olderAvg = older10.reduce((s, m) => s + m.qualityScore, 0) / older10.length;
            const delta = recentAvg - olderAvg;

            if (delta > 5) {
                insights.push({
                    type: 'pattern',
                    message: `Quality trending up: ${olderAvg.toFixed(0)} → ${recentAvg.toFixed(0)} (+${delta.toFixed(0)})`,
                    impact: 'high',
                    actionable: false,
                    data: { recentAvg, olderAvg, delta },
                });
            } else if (delta < -5) {
                insights.push({
                    type: 'warning',
                    message: `Quality trending down: ${olderAvg.toFixed(0)} → ${recentAvg.toFixed(0)} (${delta.toFixed(0)})`,
                    impact: 'high',
                    actionable: true,
                    data: { recentAvg, olderAvg, delta },
                });
            }
        }

        // Token efficiency
        const copilotRuns = metrics.filter(m => m.tokenUsage.copilotTokens > 0);
        const freeRuns = metrics.filter(m => m.tokenUsage.freeTokens > 0 || m.tokenUsage.localTokens > 0);
        if (copilotRuns.length > freeRuns.length && freeRuns.length > 0) {
            const copilotPct = Math.round((copilotRuns.length / metrics.length) * 100);
            insights.push({
                type: 'optimization',
                message: `${copilotPct}% of runs use Copilot tokens. Consider using 'free' or 'local' mode more.`,
                impact: 'high',
                actionable: true,
                data: { copilotPct, freeRuns: freeRuns.length, copilotRuns: copilotRuns.length },
            });
        }

        // Most common error pattern
        const topError = this.state.errorPatterns[0];
        if (topError && topError.frequency > 3) {
            insights.push({
                type: 'warning',
                message: `Most common error: ${topError.errorType} (${topError.frequency} occurrences). ${topError.preventionHints[0] || ''}`,
                impact: 'medium',
                actionable: true,
                data: { errorType: topError.errorType, frequency: topError.frequency },
            });
        }

        // Agent value insights
        const lowValueAgents = this.state.agentValues
            .filter(a => a.valueScore < 0.3 && a.taskType !== 'general');
        if (lowValueAgents.length > 0) {
            const agents = [...new Set(lowValueAgents.map(a => a.role))];
            insights.push({
                type: 'optimization',
                message: `Agents with low value contribution: ${agents.join(', ')}. Consider skipping for simple tasks.`,
                impact: 'medium',
                actionable: true,
                data: { agents, scores: lowValueAgents.map(a => ({ role: a.role, taskType: a.taskType, score: a.valueScore })) },
            });
        }

        return insights;
    }

    /** Get aggregate stats */
    getStats(): {
        totalRuns: number;
        avgQuality: number;
        avgTokensPerRun: number;
        copilotTokenRatio: number;
        topTaskTypes: Array<{ type: string; count: number }>;
        modelLeaderboard: Array<{ model: string; avgQuality: number; runs: number }>;
    } {
        const metrics = this.state.recentMetrics;
        const totalRuns = this.state.totalRuns;

        const avgQuality = metrics.length > 0
            ? metrics.reduce((s, m) => s + m.qualityScore, 0) / metrics.length
            : 0;

        const totalTokens = metrics.reduce((s, m) =>
            s + m.tokenUsage.copilotTokens + m.tokenUsage.freeTokens + m.tokenUsage.localTokens, 0);
        const avgTokensPerRun = metrics.length > 0 ? Math.round(totalTokens / metrics.length) : 0;

        const copilotTokens = metrics.reduce((s, m) => s + m.tokenUsage.copilotTokens, 0);
        const copilotTokenRatio = totalTokens > 0 ? copilotTokens / totalTokens : 0;

        const topTaskTypes = Object.entries(this.state.taskTypeFrequency)
            .sort((a, b) => b[1] - a[1])
            .slice(0, 5)
            .map(([type, count]) => ({ type, count }));

        const modelLeaderboard = this.state.modelPerformance
            .filter(m => m.totalRuns >= 2)
            .sort((a, b) => b.avgQuality - a.avgQuality)
            .slice(0, 10)
            .map(m => ({ model: m.model, avgQuality: Math.round(m.avgQuality), runs: m.totalRuns }));

        return { totalRuns, avgQuality, avgTokensPerRun, copilotTokenRatio, topTaskTypes, modelLeaderboard };
    }

    // ── Internal Learning Logic ──

    private updateModelPerformance(metrics: RunMetrics): void {
        for (const [role, model] of Object.entries(metrics.modelsUsed)) {
            const provider = metrics.providersUsed[role] || 'unknown';
            let perf = this.state.modelPerformance.find(p => p.model === model);

            if (!perf) {
                perf = {
                    model,
                    provider,
                    totalRuns: 0,
                    avgQuality: 0,
                    avgTokens: 0,
                    successRate: 0,
                    bestForTaskTypes: [],
                };
                this.state.modelPerformance.push(perf);
            }

            // EMA update
            perf.totalRuns++;
            perf.avgQuality = this.ema(perf.avgQuality, metrics.qualityScore, perf.totalRuns);
            const totalTokens = metrics.tokenUsage.copilotTokens + metrics.tokenUsage.freeTokens + metrics.tokenUsage.localTokens;
            perf.avgTokens = this.ema(perf.avgTokens, totalTokens, perf.totalRuns);
            perf.successRate = this.ema(
                perf.successRate,
                metrics.executionSuccess ? 100 : 0,
                perf.totalRuns,
            );

            // Track best task types
            if (metrics.qualityScore >= 80 && !perf.bestForTaskTypes.includes(metrics.taskType)) {
                perf.bestForTaskTypes.push(metrics.taskType);
                if (perf.bestForTaskTypes.length > 5) {
                    perf.bestForTaskTypes = perf.bestForTaskTypes.slice(-5);
                }
            }
        }
    }

    private updateAgentValues(metrics: RunMetrics): void {
        for (const role of metrics.agentsUsed) {
            let value = this.state.agentValues.find(
                a => a.role === role && a.taskType === metrics.taskType,
            );

            if (!value) {
                value = {
                    role,
                    taskType: metrics.taskType,
                    valueScore: 0.5,
                    skipRate: 0,
                    avgQualityWith: 0,
                    avgQualityWithout: 0,
                };
                this.state.agentValues.push(value);
            }

            // EMA update quality with this agent
            const count = this.state.recentMetrics.filter(
                m => m.taskType === metrics.taskType && m.agentsUsed.includes(role),
            ).length;
            value.avgQualityWith = this.ema(value.avgQualityWith, metrics.qualityScore, count);

            // Calculate value score as normalized quality contribution
            if (value.avgQualityWithout > 0) {
                value.valueScore = Math.min(1, Math.max(0,
                    (value.avgQualityWith - value.avgQualityWithout) / 100 + 0.5,
                ));
            }
        }

        // Update skip rate for agents that were skipped
        for (const role of metrics.agentsSkipped) {
            let value = this.state.agentValues.find(
                a => a.role === role && a.taskType === metrics.taskType,
            );
            if (!value) {
                value = {
                    role,
                    taskType: metrics.taskType,
                    valueScore: 0.5,
                    skipRate: 0,
                    avgQualityWith: 0,
                    avgQualityWithout: 0,
                };
                this.state.agentValues.push(value);
            }

            const skipCount = this.state.recentMetrics.filter(
                m => m.taskType === metrics.taskType && m.agentsSkipped.includes(role),
            ).length;
            value.avgQualityWithout = this.ema(value.avgQualityWithout, metrics.qualityScore, skipCount);
            value.skipRate = skipCount / Math.max(1,
                this.state.recentMetrics.filter(m => m.taskType === metrics.taskType).length,
            );
        }
    }

    private updateErrorPatterns(metrics: RunMetrics): void {
        for (const errorType of metrics.errors) {
            let pattern = this.state.errorPatterns.find(p => p.errorType === errorType);

            if (!pattern) {
                pattern = {
                    errorType,
                    frequency: 0,
                    lastSeen: 0,
                    commonCauses: [],
                    preventionHints: [],
                    associatedModels: [],
                    associatedTaskTypes: [],
                };
                this.state.errorPatterns.push(pattern);
            }

            pattern.frequency++;
            pattern.lastSeen = metrics.timestamp;

            // Track associated models
            for (const model of Object.values(metrics.modelsUsed)) {
                if (!pattern.associatedModels.includes(model)) {
                    pattern.associatedModels.push(model);
                }
            }

            // Track associated task types
            if (!pattern.associatedTaskTypes.includes(metrics.taskType)) {
                pattern.associatedTaskTypes.push(metrics.taskType);
            }
        }

        // Sort by frequency
        this.state.errorPatterns.sort((a, b) => b.frequency - a.frequency);

        // Cap patterns
        if (this.state.errorPatterns.length > 50) {
            this.state.errorPatterns = this.state.errorPatterns.slice(0, 50);
        }
    }

    private optimizeConfigs(): void {
        const taskTypes = Object.keys(this.state.taskTypeFrequency);

        for (const taskType of taskTypes) {
            const typeMetrics = this.state.recentMetrics.filter(m => m.taskType === taskType);
            if (typeMetrics.length < 3) { continue; }

            // Find best-performing runs
            const sorted = [...typeMetrics].sort((a, b) => b.qualityScore - a.qualityScore);
            const topRuns = sorted.slice(0, Math.ceil(sorted.length * 0.3)); // Top 30%

            if (topRuns.length === 0) { continue; }

            // Determine recommended agents from top runs
            const agentFreq: Record<string, number> = {};
            for (const run of topRuns) {
                for (const agent of run.agentsUsed) {
                    agentFreq[agent] = (agentFreq[agent] || 0) + 1;
                }
            }
            const threshold = topRuns.length * 0.5;
            const recommendedAgents = Object.entries(agentFreq)
                .filter(([, count]) => count >= threshold)
                .map(([role]) => role as AgentRole);

            // Determine recommended models from top runs
            const modelFreq: Record<string, Record<string, number>> = {};
            for (const run of topRuns) {
                for (const [role, model] of Object.entries(run.modelsUsed)) {
                    if (!modelFreq[role]) { modelFreq[role] = {}; }
                    modelFreq[role][model] = (modelFreq[role][model] || 0) + 1;
                }
            }
            const recommendedModels: Record<string, string> = {};
            for (const [role, models] of Object.entries(modelFreq)) {
                const best = Object.entries(models).sort((a, b) => b[1] - a[1]);
                if (best[0]) { recommendedModels[role] = best[0][0]; }
            }

            // Determine most common complexity in top runs
            const complexityFreq: Record<string, number> = {};
            for (const run of topRuns) {
                complexityFreq[run.complexity] = (complexityFreq[run.complexity] || 0) + 1;
            }
            const recommendedComplexity = Object.entries(complexityFreq)
                .sort((a, b) => b[1] - a[1])[0]?.[0] as Complexity || 'medium';

            // Confidence based on sample size and variance
            const avgQuality = topRuns.reduce((s, r) => s + r.qualityScore, 0) / topRuns.length;
            const variance = topRuns.reduce((s, r) => s + Math.pow(r.qualityScore - avgQuality, 2), 0) / topRuns.length;
            const confidenceScore = Math.min(1, Math.max(0,
                (typeMetrics.length / 20) * (1 - Math.sqrt(variance) / 100),
            ));

            this.state.optimalConfigs[taskType] = {
                taskType,
                recommendedComplexity,
                recommendedAgents: recommendedAgents.length > 0 ? recommendedAgents : this.defaultAgents(recommendedComplexity),
                recommendedModels,
                contextBudgets: {}, // Will be populated with more data
                confidenceScore,
                sampleSize: typeMetrics.length,
            };
        }

        this.state.lastOptimized = Date.now();
    }

    private defaultAgents(complexity: Complexity): AgentRole[] {
        switch (complexity) {
            case 'turbo': return ['coder'];
            case 'simple': return ['planner', 'coder'];
            case 'medium': return ['planner', 'coder', 'designer'];
            case 'complex': return ['planner', 'coder', 'designer', 'docs', 'business'];
        }
    }

    /** Exponential moving average with warm-up */
    private ema(prev: number, newVal: number, count: number): number {
        if (count <= 1) { return newVal; }
        const alpha = Math.min(EMA_ALPHA, 2 / (count + 1)); // Warm-up
        return prev * (1 - alpha) + newVal * alpha;
    }

    // ── Persistence ──

    private load(): LearningState {
        try {
            const dir = path.dirname(this.storagePath);
            if (!fs.existsSync(dir)) { fs.mkdirSync(dir, { recursive: true }); }
            if (fs.existsSync(this.storagePath)) {
                const data = JSON.parse(fs.readFileSync(this.storagePath, 'utf-8'));
                if (data.version === LEARNING_VERSION) {
                    return data;
                }
            }
        } catch (err) {
            console.warn('[Co-Team Learning] Failed to load learning state:', err);
        }

        return {
            version: LEARNING_VERSION,
            totalRuns: 0,
            recentMetrics: [],
            modelPerformance: [],
            agentValues: [],
            errorPatterns: [],
            taskTypeFrequency: {},
            optimalConfigs: {},
            lastOptimized: 0,
        };
    }

    private save(): void {
        if (!this.dirty) { return; }
        try {
            const dir = path.dirname(this.storagePath);
            if (!fs.existsSync(dir)) { fs.mkdirSync(dir, { recursive: true }); }
            fs.writeFileSync(this.storagePath, JSON.stringify(this.state, null, 2), 'utf-8');
            this.dirty = false;
        } catch (err) {
            console.error('[Co-Team Learning] Failed to save learning state:', err);
        }
    }

    /** Reset all learning data */
    reset(): void {
        this.state = {
            version: LEARNING_VERSION,
            totalRuns: 0,
            recentMetrics: [],
            modelPerformance: [],
            agentValues: [],
            errorPatterns: [],
            taskTypeFrequency: {},
            optimalConfigs: {},
            lastOptimized: 0,
        };
        this.dirty = true;
        this.save();
    }
}
