/**
 * Self-Roadmap Engine — Autonomous Planning of Improvements
 *
 * Analyzes system performance data and generates a prioritized roadmap
 * of self-improvement tasks. Can propose and execute improvements
 * to the Co-Team system itself.
 *
 * Inputs:
 *   - Learning engine metrics (run outcomes, error patterns)
 *   - Prompt evolution data (agent scores)
 *   - User feedback patterns
 *   - System performance (latency, cost, token usage)
 *
 * Outputs:
 *   - Prioritized improvement tasks
 *   - Concrete implementation suggestions
 *   - Risk assessment for each change
 */
import * as fs from 'fs';
import * as path from 'path';
import { ModelRouter } from '../providers/router';
import { LLMResponse } from '../providers/types';
import { getWorkspaceRoot } from '../platform';

export interface RoadmapItem {
    id: string;
    title: string;
    description: string;
    category: 'performance' | 'quality' | 'capability' | 'efficiency' | 'reliability';
    priority: 'critical' | 'high' | 'medium' | 'low';
    effort: 'small' | 'medium' | 'large';
    expectedImpact: string;
    implementation: string;
    risk: string;
    status: 'proposed' | 'accepted' | 'in-progress' | 'completed' | 'rejected';
    createdAt: number;
    completedAt?: number;
}

export interface SystemHealthReport {
    overallScore: number; // 0–100
    strengths: string[];
    weaknesses: string[];
    metrics: {
        avgQualityScore: number;
        avgLatencyMs: number;
        avgTokensPerBuild: number;
        successRate: number;
        totalBuilds: number;
    };
}

export interface RoadmapState {
    items: RoadmapItem[];
    healthHistory: SystemHealthReport[];
    lastAnalysis: number;
}

const ROADMAP_PROMPT = `You are a SYSTEM ARCHITECT analyzing an AI-powered coding assistant called Co-Team. 
Based on the performance data below, generate a prioritized improvement roadmap.

System Health Report:
{healthReport}

Return improvements in this EXACT format:

## ROADMAP_ITEM
Title: <concise title>
Category: <performance|quality|capability|efficiency|reliability>
Priority: <critical|high|medium|low>
Effort: <small|medium|large>
Description: <what needs to change>
Expected Impact: <quantifiable improvement>
Implementation: <specific technical steps>
Risk: <what could go wrong>

Generate 3-5 improvement items, ordered by expected impact.`;

const ANALYSIS_COOLDOWN_MS = 7200000; // 2 hours between analyses

export class SelfRoadmapEngine {
    private state: RoadmapState;
    private context: any;
    private storagePath: string | undefined;

    constructor(storagePathOrContext?: any) {
        if (typeof storagePathOrContext === 'string') {
            this.storagePath = path.join(storagePathOrContext, 'roadmap.json');
        } else if (storagePathOrContext && storagePathOrContext.globalState) {
            this.context = storagePathOrContext;
        } else {
            const workspaceRoot = getWorkspaceRoot();
            this.storagePath = path.join(workspaceRoot || process.cwd(), '.coteam_roadmap.json');
        }
        this.state = this.loadState();
    }

    /**
     * Generate a system health report from available metrics.
     */
    generateHealthReport(metrics: {
        qualityScores: number[];
        latencies: number[];
        tokenCounts: number[];
        successCount: number;
        totalCount: number;
    }): SystemHealthReport {
        const avg = (arr: number[]) => arr.length > 0 ? arr.reduce((a, b) => a + b, 0) / arr.length : 0;

        const avgQualityScore = Math.round(avg(metrics.qualityScores));
        const avgLatencyMs = Math.round(avg(metrics.latencies));
        const avgTokensPerBuild = Math.round(avg(metrics.tokenCounts));
        const successRate = metrics.totalCount > 0 ? metrics.successCount / metrics.totalCount : 0;

        const strengths: string[] = [];
        const weaknesses: string[] = [];

        if (avgQualityScore >= 80) { strengths.push('High output quality'); }
        else if (avgQualityScore < 60) { weaknesses.push(`Low quality scores (avg ${avgQualityScore})`); }

        if (avgLatencyMs < 30000) { strengths.push('Fast response times'); }
        else if (avgLatencyMs > 60000) { weaknesses.push(`High latency (avg ${(avgLatencyMs / 1000).toFixed(0)}s)`); }

        if (successRate >= 0.9) { strengths.push('High success rate'); }
        else if (successRate < 0.7) { weaknesses.push(`Low success rate (${(successRate * 100).toFixed(0)}%)`); }

        if (avgTokensPerBuild < 5000) { strengths.push('Token efficient'); }
        else if (avgTokensPerBuild > 15000) { weaknesses.push(`High token usage (avg ${avgTokensPerBuild})`); }

        const overallScore = Math.round(
            (avgQualityScore * 0.4) +
            (Math.min(100, Math.max(0, 100 - avgLatencyMs / 1000)) * 0.2) +
            (successRate * 100 * 0.3) +
            (Math.min(100, Math.max(0, 100 - avgTokensPerBuild / 200)) * 0.1),
        );

        const report: SystemHealthReport = {
            overallScore,
            strengths,
            weaknesses,
            metrics: { avgQualityScore, avgLatencyMs, avgTokensPerBuild, successRate, totalBuilds: metrics.totalCount },
        };

        // Store in history
        this.state.healthHistory.push(report);
        if (this.state.healthHistory.length > 50) {
            this.state.healthHistory = this.state.healthHistory.slice(-50);
        }
        this.saveState();

        return report;
    }

    /**
     * Analyze system health and generate roadmap improvements.
     */
    async analyze(router: ModelRouter, healthReport: SystemHealthReport): Promise<RoadmapItem[]> {
        const now = Date.now();
        if (now - this.state.lastAnalysis < ANALYSIS_COOLDOWN_MS) {
            return this.state.items.filter(i => i.status === 'proposed' || i.status === 'accepted');
        }

        const reportStr = [
            `Overall Score: ${healthReport.overallScore}/100`,
            `Strengths: ${healthReport.strengths.join(', ') || 'None identified'}`,
            `Weaknesses: ${healthReport.weaknesses.join(', ') || 'None identified'}`,
            `Quality: ${healthReport.metrics.avgQualityScore}/100`,
            `Latency: ${(healthReport.metrics.avgLatencyMs / 1000).toFixed(1)}s avg`,
            `Tokens: ${healthReport.metrics.avgTokensPerBuild} avg per build`,
            `Success Rate: ${(healthReport.metrics.successRate * 100).toFixed(0)}%`,
            `Total Builds: ${healthReport.metrics.totalBuilds}`,
        ].join('\n');

        const prompt = ROADMAP_PROMPT.replace('{healthReport}', reportStr);

        try {
            const response: LLMResponse = await router.send(
                [{ role: 'user', content: prompt }],
                'planner',
                { maxTokens: 4096, temperature: 0.4 },
            );

            const newItems = this.parseRoadmapItems(response.text);

            // Merge with existing items (don't duplicate)
            for (const item of newItems) {
                const existing = this.state.items.find(
                    i => i.title.toLowerCase() === item.title.toLowerCase() && i.status !== 'completed',
                );
                if (!existing) {
                    this.state.items.push(item);
                }
            }

            // Keep max 50 items
            if (this.state.items.length > 50) {
                const completed = this.state.items.filter(i => i.status === 'completed');
                const active = this.state.items.filter(i => i.status !== 'completed');
                this.state.items = [...active, ...completed.slice(-10)];
            }

            this.state.lastAnalysis = now;
            this.saveState();

            return newItems;
        } catch (err) {
            console.error('[SelfRoadmap] Analysis failed:', err);
            return [];
        }
    }

    /**
     * Accept or reject a roadmap item.
     */
    updateStatus(itemId: string, status: RoadmapItem['status']): void {
        const item = this.state.items.find(i => i.id === itemId);
        if (item) {
            item.status = status;
            if (status === 'completed') {
                item.completedAt = Date.now();
            }
            this.saveState();
        }
    }

    /**
     * Get the current roadmap.
     */
    getRoadmap(filter?: RoadmapItem['status']): RoadmapItem[] {
        let items = this.state.items;
        if (filter) {
            items = items.filter(i => i.status === filter);
        }
        // Sort: critical first, then by priority
        const priorityOrder = { critical: 0, high: 1, medium: 2, low: 3 };
        return items.sort((a, b) => priorityOrder[a.priority] - priorityOrder[b.priority]);
    }

    /**
     * Get the latest health report.
     */
    getLatestHealth(): SystemHealthReport | undefined {
        return this.state.healthHistory[this.state.healthHistory.length - 1];
    }

    /** Clear roadmap state */
    clear(): void {
        this.state = { items: [], healthHistory: [], lastAnalysis: 0 };
        this.saveState();
    }

    private parseRoadmapItems(text: string): RoadmapItem[] {
        const items: RoadmapItem[] = [];
        const itemBlocks = text.split(/## ROADMAP_ITEM/i).filter(Boolean);

        for (const block of itemBlocks) {
            const get = (key: string): string => {
                const match = block.match(new RegExp(`${key}:\\s*(.+)`, 'i'));
                return match ? match[1].trim() : '';
            };

            const title = get('Title');
            if (!title) { continue; }

            const category = get('Category').toLowerCase() as RoadmapItem['category'] || 'quality';
            const priority = get('Priority').toLowerCase() as RoadmapItem['priority'] || 'medium';
            const effort = get('Effort').toLowerCase() as RoadmapItem['effort'] || 'medium';

            items.push({
                id: `roadmap_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
                title,
                description: get('Description'),
                category: ['performance', 'quality', 'capability', 'efficiency', 'reliability'].includes(category)
                    ? category as RoadmapItem['category'] : 'quality',
                priority: ['critical', 'high', 'medium', 'low'].includes(priority)
                    ? priority as RoadmapItem['priority'] : 'medium',
                effort: ['small', 'medium', 'large'].includes(effort)
                    ? effort as RoadmapItem['effort'] : 'medium',
                expectedImpact: get('Expected Impact'),
                implementation: get('Implementation'),
                risk: get('Risk'),
                status: 'proposed',
                createdAt: Date.now(),
            });
        }

        return items;
    }

    private loadState(): RoadmapState {
        if (this.context) {
            const data = this.context.globalState.get('coTeam.selfRoadmap') as RoadmapState;
            return data || { items: [], healthHistory: [], lastAnalysis: 0 };
        } else if (this.storagePath && fs.existsSync(this.storagePath)) {
            try {
                return JSON.parse(fs.readFileSync(this.storagePath, 'utf-8'));
            } catch {
                return { items: [], healthHistory: [], lastAnalysis: 0 };
            }
        }
        return { items: [], healthHistory: [], lastAnalysis: 0 };
    }

    private saveState(): void {
        if (this.context) {
            this.context.globalState.update('coTeam.selfRoadmap', this.state);
        } else if (this.storagePath) {
            try {
                const dir = path.dirname(this.storagePath);
                if (!fs.existsSync(dir)) { fs.mkdirSync(dir, { recursive: true }); }
                fs.writeFileSync(this.storagePath, JSON.stringify(this.state, null, 2), 'utf-8');
            } catch (err) {
                console.error('[SelfRoadmap] Save failed:', err);
            }
        }
    }
}
