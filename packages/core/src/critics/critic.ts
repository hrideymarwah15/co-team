/**
 * Critic & Debate System — Internal Review Layer
 * 
 * Three specialized critic agents review specialist outputs before Executive synthesis:
 *   1. Code Critic  — reviews coder output for bugs, security, performance
 *   2. Architecture Critic — reviews planner output for structural flaws
 *   3. UX Critic — reviews designer output for usability issues
 * 
 * Each critic produces a structured CritiqueResult that the Executive uses
 * to resolve conflicts and produce a higher-quality build plan.
 * 
 * The debate pattern: original output + critique → Executive resolves.
 */
import { ModelRouter } from '../providers/router';
import { LLMResponse } from '../providers/types';
import { AgentResult, AgentRole } from '../agents/base';
import { Compressor } from '../context/compressor';

export type CriticRole = 'critic' | 'architectureCritic' | 'uxCritic';

export interface CritiqueFlaw {
    severity: 'critical' | 'major' | 'minor';
    category: string;
    description: string;
    suggestion: string;
    codeSnippet?: string;
}

export interface CritiqueResult {
    criticRole: CriticRole;
    targetRole: AgentRole;
    flaws: CritiqueFlaw[];
    risks: string[];
    improvements: string[];
    verdict: 'approve' | 'revise' | 'reject';
    summary: string;
    score: number; // 0–100
    tokens: { input: number; output: number };
    model: string;
    provider: string;
    latencyMs: number;
}

/** Maps specialist role → critic role */
const CRITIC_MAP: Partial<Record<AgentRole, CriticRole>> = {
    coder: 'critic',
    planner: 'architectureCritic',
    designer: 'uxCritic',
};

const CRITIC_PROMPTS: Record<CriticRole, string> = {
    critic: `You are a SENIOR CODE REVIEWER. Analyze the coder's output with extreme rigor.

Check for:
- Security vulnerabilities (XSS, injection, CSRF, exposed secrets)
- Missing error handling (uncaught promises, missing try/catch)
- Deprecated API usage (ReactDOM.render, OpenAIApi, Charges API, moment.js)
- Missing input validation on API endpoints
- Hardcoded secrets or API keys
- Missing middleware (cors, helmet, rate-limit for Express)
- Incomplete implementations (TODO comments, empty functions, stubs)
- Type safety issues (any usage, missing types)
- Performance issues (N+1 queries, missing indexes, unbounded loops)
- Missing dependency declarations in package.json

Return your review in this EXACT format:

## FLAWS
- [critical|major|minor] <category>: <description> → FIX: <suggestion>

## RISKS
- <risk description>

## IMPROVEMENTS
- <improvement suggestion>

## VERDICT
<approve|revise|reject>

## SCORE
<0-100>

## CRITIC_SUMMARY
<2-3 sentence summary>`,

    architectureCritic: `You are a PRINCIPAL ARCHITECT REVIEWER. Analyze the planner's architectural decisions.

Check for:
- Technology choices that don't fit the task scope
- Over-engineering or under-engineering
- Missing critical components (auth, error handling, logging)
- Dependency conflicts or version incompatibilities  
- Scalability bottlenecks in the proposed architecture
- Missing environment configuration or deployment considerations
- Unclear or incomplete file structure
- Circular dependency risks
- Missing API versioning strategy
- No graceful degradation plan

Return your review in this EXACT format:

## FLAWS
- [critical|major|minor] <category>: <description> → FIX: <suggestion>

## RISKS
- <risk description>

## IMPROVEMENTS
- <improvement suggestion>

## VERDICT
<approve|revise|reject>

## SCORE
<0-100>

## ARCHITECTURE_CRITIC_SUMMARY
<2-3 sentence summary>`,

    uxCritic: `You are a SENIOR UX REVIEWER. Analyze the designer's output for usability issues.

Check for:
- Missing loading, error, and empty states
- Insufficient color contrast (WCAG 2.1 AA minimum 4.5:1)
- Missing keyboard navigation and focus management
- Touch targets below 44x44px on mobile
- Missing ARIA labels on interactive elements
- Inconsistent spacing or typography scale
- Missing responsive breakpoints
- No reduced motion support
- Missing form validation feedback
- Inaccessible color-only indicators

Return your review in this EXACT format:

## FLAWS
- [critical|major|minor] <category>: <description> → FIX: <suggestion>

## RISKS
- <risk description>

## IMPROVEMENTS
- <improvement suggestion>

## VERDICT
<approve|revise|reject>

## SCORE
<0-100>

## UX_CRITIC_SUMMARY
<2-3 sentence summary>`,
};

const CRITIC_TOKEN_BUDGETS: Record<CriticRole, { prompt: number; output: number }> = {
    critic: { prompt: 3000, output: 4096 },
    architectureCritic: { prompt: 2000, output: 2048 },
    uxCritic: { prompt: 2000, output: 2048 },
};

export class CriticSystem {
    constructor(private router: ModelRouter) {}

    /** Get the critic role for a given specialist agent */
    getCriticRole(agentRole: AgentRole): CriticRole | undefined {
        return CRITIC_MAP[agentRole];
    }

    /** Run critic review on a specialist output */
    async critique(
        agentResult: AgentResult,
        task: string,
        modelOverride?: string,
    ): Promise<CritiqueResult | undefined> {
        const criticRole = this.getCriticRole(agentResult.role);
        if (!criticRole) { return undefined; }

        const prompt = this.buildCriticPrompt(criticRole, agentResult, task);
        const budget = CRITIC_TOKEN_BUDGETS[criticRole];

        const sendOpts: { maxTokens: number; preferredModel?: string; temperature?: number } = {
            maxTokens: budget.output,
            temperature: 0.3, // Low temp for analytical review
        };
        if (modelOverride && modelOverride !== 'auto') {
            sendOpts.preferredModel = modelOverride;
        }

        const startMs = Date.now();

        try {
            const response: LLMResponse = await this.router.send(
                [{ role: 'user', content: prompt }],
                criticRole,
                sendOpts,
            );

            return this.parseCritique(criticRole, agentResult.role, response, Date.now() - startMs);
        } catch (err: any) {
            console.error(`[Co-Team ${criticRole}] Critique failed:`, err.message);
            return undefined;
        }
    }

    /** Run all applicable critics on a set of agent results */
    async critiqueAll(
        results: AgentResult[],
        task: string,
        modelOverrides?: Record<string, string>,
    ): Promise<CritiqueResult[]> {
        const critiques: CritiqueResult[] = [];

        // Run critics in parallel for speed
        const promises = results
            .filter(r => CRITIC_MAP[r.role])
            .map(async r => {
                const override = modelOverrides?.[CRITIC_MAP[r.role]!];
                return this.critique(r, task, override);
            });

        const settled = await Promise.allSettled(promises);
        for (const result of settled) {
            if (result.status === 'fulfilled' && result.value) {
                critiques.push(result.value);
            }
        }

        return critiques;
    }

    /** Build the prompt for a critic agent */
    private buildCriticPrompt(criticRole: CriticRole, agentResult: AgentResult, task: string): string {
        const systemPrompt = CRITIC_PROMPTS[criticRole];
        const budget = CRITIC_TOKEN_BUDGETS[criticRole];

        // For code critic, include full output. For others, compress.
        const outputContent = criticRole === 'critic'
            ? agentResult.output
            : Compressor.compressAgentOutput(agentResult.output, budget.prompt - 500);

        return `${systemPrompt}

ORIGINAL TASK: "${task}"

--- ${agentResult.role.toUpperCase()} OUTPUT TO REVIEW ---
${outputContent}

Now provide your structured review. Be specific and actionable.`;
    }

    /** Parse LLM response into structured CritiqueResult */
    private parseCritique(
        criticRole: CriticRole,
        targetRole: AgentRole,
        response: LLMResponse,
        latencyMs: number,
    ): CritiqueResult {
        const text = response.text;

        // Parse flaws
        const flaws: CritiqueFlaw[] = [];
        const flawSection = text.match(/## FLAWS\n([\s\S]*?)(?=\n## )/i);
        if (flawSection) {
            const lines = flawSection[1].split('\n').filter(l => l.trim().startsWith('-'));
            for (const line of lines) {
                const match = line.match(/\[(critical|major|minor)\]\s*([^:]+):\s*(.*?)(?:→\s*FIX:\s*(.*))?$/i);
                if (match) {
                    flaws.push({
                        severity: match[1].toLowerCase() as CritiqueFlaw['severity'],
                        category: match[2].trim(),
                        description: match[3].trim(),
                        suggestion: match[4]?.trim() || '',
                    });
                }
            }
        }

        // Parse risks
        const risks: string[] = [];
        const riskSection = text.match(/## RISKS\n([\s\S]*?)(?=\n## )/i);
        if (riskSection) {
            risks.push(...riskSection[1].split('\n')
                .filter(l => l.trim().startsWith('-'))
                .map(l => l.replace(/^[-*•]\s*/, '').trim())
                .filter(Boolean));
        }

        // Parse improvements
        const improvements: string[] = [];
        const impSection = text.match(/## IMPROVEMENTS\n([\s\S]*?)(?=\n## )/i);
        if (impSection) {
            improvements.push(...impSection[1].split('\n')
                .filter(l => l.trim().startsWith('-'))
                .map(l => l.replace(/^[-*•]\s*/, '').trim())
                .filter(Boolean));
        }

        // Parse verdict
        let verdict: CritiqueResult['verdict'] = 'approve';
        const verdictMatch = text.match(/## VERDICT\s*\n\s*(approve|revise|reject)/i);
        if (verdictMatch) {
            verdict = verdictMatch[1].toLowerCase() as CritiqueResult['verdict'];
        }

        // Parse score
        let score = 70;
        const scoreMatch = text.match(/## SCORE\s*\n\s*(\d+)/i);
        if (scoreMatch) {
            score = Math.max(0, Math.min(100, parseInt(scoreMatch[1], 10)));
        }

        // Parse summary
        let summary = '';
        const summaryMatch = text.match(/## (?:CRITIC|ARCHITECTURE_CRITIC|UX_CRITIC)_SUMMARY\s*\n([\s\S]*?)(?=\n## |$)/i);
        if (summaryMatch) {
            summary = summaryMatch[1].trim();
        } else {
            summary = `Reviewed ${targetRole} output: ${flaws.length} flaws found, verdict: ${verdict}`;
        }

        return {
            criticRole,
            targetRole,
            flaws,
            risks,
            improvements,
            verdict,
            summary,
            score,
            tokens: { input: response.inputTokens, output: response.outputTokens },
            model: response.model,
            provider: response.provider,
            latencyMs,
        };
    }

    /** Format critiques for Executive context injection */
    static formatForExecutive(critiques: CritiqueResult[]): string {
        if (critiques.length === 0) { return ''; }

        const parts: string[] = ['--- CRITIC REVIEWS ---'];

        for (const c of critiques) {
            parts.push(`\n### ${c.criticRole.toUpperCase()} → ${c.targetRole.toUpperCase()} [Score: ${c.score}/100, Verdict: ${c.verdict}]`);

            if (c.flaws.length > 0) {
                const criticalFlaws = c.flaws.filter(f => f.severity === 'critical');
                const majorFlaws = c.flaws.filter(f => f.severity === 'major');
                if (criticalFlaws.length > 0) {
                    parts.push('CRITICAL FLAWS:');
                    for (const f of criticalFlaws) {
                        parts.push(`  - ${f.category}: ${f.description} → FIX: ${f.suggestion}`);
                    }
                }
                if (majorFlaws.length > 0) {
                    parts.push('MAJOR FLAWS:');
                    for (const f of majorFlaws) {
                        parts.push(`  - ${f.category}: ${f.description} → FIX: ${f.suggestion}`);
                    }
                }
            }

            if (c.improvements.length > 0) {
                parts.push('IMPROVEMENTS: ' + c.improvements.slice(0, 3).join(' | '));
            }

            parts.push(`SUMMARY: ${c.summary}`);
        }

        return parts.join('\n');
    }
}
