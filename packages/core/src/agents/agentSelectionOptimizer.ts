/**
 * Agent Selection Optimizer — Smart Agent Skipping
 *
 * Analyzes the task to determine which specialist agents are actually needed.
 * Skips unnecessary agents to save tokens and latency.
 *
 * Rules:
 *   - "fix bug" / "debug" → skip designer, docs, business
 *   - "add button" / "UI only" → skip business, maybe docs
 *   - "write docs" → skip designer, business, maybe coder
 *   - "API endpoint" → skip designer
 *   - Complex/full-build tasks → run all agents
 *   - Custom persona matching → use persona role affinity
 */
import { AgentRole } from '../agents/base';
import { CustomPersona, CustomPersonaRegistry } from './customPersonaRegistry';
import { PersonaMatchResult } from '../types';

export interface SkipDecision {
    requiredAgents: AgentRole[];
    skippedAgents: AgentRole[];
    reason: string;
    confidence: number;
    matchedPersona?: CustomPersona;
    personaConfidence?: number;
}

interface TaskPattern {
    keywords: string[];
    required: AgentRole[];
    skip: AgentRole[];
    label: string;
}

interface HistoryEntry {
    task: string;
    decision: SkipDecision;
    qualityScore: number;
    matchedPersona?: string;
}

const TASK_PATTERNS: TaskPattern[] = [
    {
        keywords: ['fix bug', 'debug', 'error', 'crash', 'broken', 'not working', 'issue', 'stacktrace', 'exception'],
        required: ['planner', 'coder'],
        skip: ['designer', 'docs', 'business'],
        label: 'bug-fix',
    },
    {
        keywords: ['add button', 'ui change', 'style', 'css', 'color', 'layout', 'responsive', 'animation', 'theme'],
        required: ['planner', 'coder', 'designer'],
        skip: ['docs', 'business'],
        label: 'ui-only',
    },
    {
        keywords: ['api', 'endpoint', 'backend', 'server', 'database', 'migration', 'schema', 'rest', 'graphql'],
        required: ['planner', 'coder'],
        skip: ['designer', 'business'],
        label: 'backend-only',
    },
    {
        keywords: ['readme', 'documentation', 'docs', 'jsdoc', 'comment', 'explain'],
        required: ['planner', 'docs'],
        skip: ['designer', 'business'],
        label: 'docs-only',
    },
    {
        keywords: ['refactor', 'rename', 'reorganize', 'clean up', 'restructure', 'extract', 'simplify'],
        required: ['planner', 'coder'],
        skip: ['designer', 'docs', 'business'],
        label: 'refactor',
    },
    {
        keywords: ['test', 'spec', 'unit test', 'integration test', 'e2e', 'coverage'],
        required: ['planner', 'coder'],
        skip: ['designer', 'docs', 'business'],
        label: 'testing',
    },
    {
        keywords: ['deploy', 'ci/cd', 'docker', 'dockerfile', 'kubernetes', 'vercel', 'railway', 'hosting'],
        required: ['planner', 'coder'],
        skip: ['designer'],
        label: 'devops',
    },
    {
        keywords: ['startup', 'business model', 'monetize', 'revenue', 'pricing', 'market', 'competitor'],
        required: ['planner', 'coder', 'designer', 'docs', 'business'],
        skip: [],
        label: 'business-full',
    },
    {
        keywords: ['landing page', 'website', 'portfolio', 'homepage'],
        required: ['planner', 'coder', 'designer'],
        skip: ['business'],
        label: 'website',
    },
];

const BUILTIN_AGENTS: AgentRole[] = ['planner', 'coder', 'designer', 'docs', 'business'];

export class AgentSelectionOptimizer {
    private history: HistoryEntry[] = [];

    /**
     * Decide which agents to run based on the task description.
     * @param task The user's request
     * @param complexity The analyzed complexity level
     * @param forceAll If true, always run all agents
     * @param personaRegistry Optional custom persona registry for persona-based routing
     */
    decide(task: string, complexity: 'low' | 'medium' | 'high', forceAll?: boolean, personaRegistry?: CustomPersonaRegistry): SkipDecision {
        const allAgents = this.getAllAgents(personaRegistry);

        if (forceAll) {
            return {
                requiredAgents: allAgents,
                skippedAgents: [],
                reason: 'Forced all agents',
                confidence: 1.0,
            };
        }

        if (complexity === 'high') {
            return {
                requiredAgents: allAgents,
                skippedAgents: [],
                reason: 'High complexity task — running full pipeline',
                confidence: 0.9,
            };
        }

        if (personaRegistry) {
            const personaMatch = personaRegistry.matchPersona(task);
            if (personaMatch && personaMatch.confidence > 0.3) {
                const persona = personaMatch.customPersona as CustomPersona;
                const requiredFromPersona = persona.roleAffinity.filter(r => BUILTIN_AGENTS.includes(r as any)) as AgentRole[];
                const skippedFromPersona = BUILTIN_AGENTS.filter(r => !requiredFromPersona.includes(r));

                requiredFromPersona.push(persona.name as AgentRole);

                return {
                    requiredAgents: requiredFromPersona,
                    skippedAgents: skippedFromPersona,
                    reason: `Custom persona "${persona.displayName}" matched (keywords: ${personaMatch.reason}, confidence: ${personaMatch.confidence.toFixed(2)})`,
                    confidence: personaMatch.confidence,
                    matchedPersona: persona,
                    personaConfidence: personaMatch.confidence,
                };
            }
        }

        const taskLower = task.toLowerCase();
        let bestMatch: TaskPattern | undefined;
        let bestScore = 0;

        for (const pattern of TASK_PATTERNS) {
            const matchCount = pattern.keywords.filter(kw => taskLower.includes(kw)).length;
            if (matchCount > bestScore) {
                bestScore = matchCount;
                bestMatch = pattern;
            }
        }

        if (bestMatch && bestScore > 0) {
            const confidence = Math.min(0.95, 0.5 + (bestScore / bestMatch.keywords.length) * 0.45);

            const relevantHistory = this.history.filter(
                h => h.decision.skippedAgents.some(a => bestMatch!.skip.includes(a))
                    && h.qualityScore < 60,
            );
            if (relevantHistory.length >= 2) {
                return {
                    requiredAgents: allAgents,
                    skippedAgents: [],
                    reason: `Pattern matched "${bestMatch.label}" but historical quality was low — running all agents`,
                    confidence: 0.7,
                };
            }

            return {
                requiredAgents: bestMatch.required,
                skippedAgents: bestMatch.skip,
                reason: `Task pattern: ${bestMatch.label} (matched ${bestScore} keyword(s))`,
                confidence,
            };
        }

        if (complexity === 'medium') {
            return {
                requiredAgents: allAgents,
                skippedAgents: [],
                reason: 'No clear pattern match — running all agents for medium complexity',
                confidence: 0.6,
            };
        }

        return {
            requiredAgents: ['planner', 'coder', 'designer', 'docs'],
            skippedAgents: ['business'],
            reason: 'Low complexity with no specific pattern — skipping business agent',
            confidence: 0.65,
        };
    }

    /** Get all agents including active custom persona names */
    private getAllAgents(personaRegistry?: CustomPersonaRegistry): AgentRole[] {
        const agents = [...BUILTIN_AGENTS];
        if (personaRegistry) {
            const activePersonas = personaRegistry.getActivePersonas();
            for (const persona of activePersonas) {
                if (!agents.includes(persona.name as AgentRole)) {
                    agents.push(persona.name as AgentRole);
                }
            }
        }
        return agents;
    }

    /** Record outcome for future optimization */
    recordOutcome(task: string, decision: SkipDecision, qualityScore: number): void {
        this.history.push({
            task,
            decision,
            qualityScore,
            matchedPersona: decision.matchedPersona?.name,
        });
        if (this.history.length > 100) {
            this.history = this.history.slice(-100);
        }
    }

    /** Get skip statistics */
    getStats(): { totalDecisions: number; skipsUsed: number; avgQualityWhenSkipping: number } {
        const total = this.history.length;
        const skipped = this.history.filter(h => h.decision.skippedAgents.length > 0);
        const avgQuality = skipped.length > 0
            ? skipped.reduce((sum, h) => sum + h.qualityScore, 0) / skipped.length
            : 0;
        return { totalDecisions: total, skipsUsed: skipped.length, avgQualityWhenSkipping: Math.round(avgQuality) };
    }
}