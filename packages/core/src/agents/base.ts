/**
 * Base Agent — Token-Efficient Multi-Provider Agent
 * Uses compressed context, smart summaries, provider routing.
 * Each agent gets only the context it needs — no bloat.
 * Includes output validation and auto-retry with error feedback.
 */
import { ModelRouter } from '../providers/router';
import { LLMResponse } from '../providers/types';
import { Compressor } from '../context/compressor';
import { FeedbackLoop } from '../feedback/feedbackLoop';

export type BuiltinAgentRole = 'planner' | 'coder' | 'designer' | 'docs' | 'business';
export type AgentRole = BuiltinAgentRole | string;

const BUILTIN_SUMMARY_KEYS: Record<BuiltinAgentRole, string> = {
    planner: 'PLANNER_SUMMARY',
    coder: 'DEV_SUMMARY',
    designer: 'DESIGN_SUMMARY',
    docs: 'DOC_SUMMARY',
    business: 'BIZ_SUMMARY',
};

export const SUMMARY_KEYS: Record<string, string> = { ...BUILTIN_SUMMARY_KEYS };

const BUILTIN_ROLE_TOKEN_BUDGETS: Record<BuiltinAgentRole, { prompt: number; output: number; contextPerAgent: number }> = {
    planner:  { prompt: 2000, output: 4096, contextPerAgent: 100 },
    coder:    { prompt: 3500, output: 8192, contextPerAgent: 200 },
    designer: { prompt: 2000, output: 4096, contextPerAgent: 100 },
    docs:     { prompt: 2000, output: 4096, contextPerAgent: 100 },
    business: { prompt: 1500, output: 2048, contextPerAgent: 80 },
};

const CUSTOM_TOKEN_BUDGET_DEFAULT = { prompt: 2000, output: 4096, contextPerAgent: 100 };

const ROLE_TOKEN_BUDGETS: Record<string, { prompt: number; output: number; contextPerAgent: number }> = { ...BUILTIN_ROLE_TOKEN_BUDGETS };

export function isBuiltinRole(role: string): boolean {
    return (Object.keys(BUILTIN_SUMMARY_KEYS) as BuiltinAgentRole[]).includes(role as BuiltinAgentRole);
}

export function registerSummaryKey(role: string, key: string): void {
    SUMMARY_KEYS[role] = key;
}

export function registerTokenBudget(role: string, budget: { prompt: number; output: number; contextPerAgent: number }): void {
    ROLE_TOKEN_BUDGETS[role] = budget;
}

export function getTokenBudget(role: string): { prompt: number; output: number; contextPerAgent: number } {
    return ROLE_TOKEN_BUDGETS[role] ?? CUSTOM_TOKEN_BUDGET_DEFAULT;
}

export function getSummaryKey(role: string): string {
    return SUMMARY_KEYS[role] ?? `${role.toUpperCase()}_SUMMARY`;
}

export interface AgentResult {
    role: AgentRole;
    output: string;
    keyInsights: string[];
    executiveSummary: string;
    summaryKey: string;
    timestamp: number;
    tokens: { input: number; output: number };
    model: string;
    provider: string;
    retryCount: number;
    validationErrors: number;
}

export interface TaskContext {
    task: string;
    conversationHistory: AgentResult[];
    workspaceContext?: string;
}

export class BaseAgent {
    public readonly summaryKey: string;
    private readonly budget: { prompt: number; output: number; contextPerAgent: number };

    constructor(
        public readonly role: AgentRole,
        private readonly agentPrompt: string,
        private readonly systemRules: string,
        private readonly router: ModelRouter,
        private readonly modelOverride?: string,
    ) {
        this.summaryKey = getSummaryKey(role);
        this.budget = getTokenBudget(role);
    }

    async run(task: string, context: TaskContext): Promise<AgentResult> {
        const MAX_RETRIES = 2;
        let lastOutput = '';
        let correctionContext = '';
        let retryCount = 0;

        for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
            const prompt = this.buildPrompt(task, context, correctionContext);

            const sendOpts: { maxTokens: number; preferredModel?: string } = {
                maxTokens: this.budget.output,
            };
            if (this.modelOverride && this.modelOverride !== 'auto') {
                sendOpts.preferredModel = this.modelOverride;
            }

            const response: LLMResponse = await this.router.send(
                [{ role: 'user', content: prompt }],
                this.role,
                sendOpts,
            );

            lastOutput = response.text;

            // Validate output quality
            const validation = FeedbackLoop.validateAgent(lastOutput, this.role);
            const criticalErrors = validation.errors.filter(e => e.severity === 'critical');

            if (criticalErrors.length === 0) {
                // Output is good — return it
                return {
                    role: this.role,
                    output: lastOutput,
                    keyInsights: this.extractInsights(lastOutput),
                    executiveSummary: this.extractSummary(lastOutput),
                    summaryKey: this.summaryKey,
                    timestamp: Date.now(),
                    tokens: { input: response.inputTokens, output: response.outputTokens },
                    model: response.model,
                    provider: response.provider,
                    retryCount,
                    validationErrors: validation.errors.length,
                };
            }

            // Build correction context for retry
            retryCount++;
            correctionContext = `\n⚠️ PREVIOUS ATTEMPT HAD ERRORS (retry ${retryCount}/${MAX_RETRIES}):\n` +
                criticalErrors.map(e => `- [${e.type}] ${e.message}${e.fixHint ? ` → FIX: ${e.fixHint}` : ''}`).join('\n') +
                '\n\nFix ALL errors above in this attempt. Do NOT repeat the same mistakes.\n';

            console.warn(`[Co-Team ${this.role}] Retry ${retryCount}: ${criticalErrors.length} critical errors found`);
        }

        // Exhausted retries — return best effort
        console.warn(`[Co-Team ${this.role}] Max retries reached, returning best effort output`);
        return {
            role: this.role,
            output: lastOutput,
            keyInsights: this.extractInsights(lastOutput),
            executiveSummary: this.extractSummary(lastOutput),
            summaryKey: this.summaryKey,
            timestamp: Date.now(),
            tokens: { input: 0, output: 0 },
            model: 'unknown',
            provider: 'unknown',
            retryCount,
            validationErrors: -1, // indicates max retries hit
        };
    }

    private buildPrompt(task: string, context: TaskContext, correctionContext = ''): string {
        const parts: { label: string; content: string; priority: number }[] = [];

        // Correction context from previous failed attempt (highest priority)
        if (correctionContext) {
            parts.push({
                label: 'CORRECTIONS',
                content: correctionContext,
                priority: 95,
            });
        }

        // Role and rules (always included, highest priority)
        parts.push({
            label: 'ROLE',
            content: `ROLE: ${this.role.toUpperCase()} AGENT\n\nSYSTEM RULES:\n${this.systemRules}\n\n${this.agentPrompt}`,
            priority: 100,
        });

        // Task (highest priority)
        parts.push({
            label: 'TASK',
            content: task,
            priority: 90,
        });

        // Output format instruction with quality reminders
        const qualityReminder = this.role === 'coder'
            ? `\nREMINDER: Use latest APIs only. createRoot not ReactDOM.render. new OpenAI() not OpenAIApi. Express needs cors+helmet. Include ALL deps in package.json.`
            : '';
        parts.push({
            label: 'FORMAT',
            content: `Return structured markdown. End with:\n## ${this.summaryKey}\n<2-3 sentence summary for the executive>${qualityReminder}`,
            priority: 80,
        });

        // Previous agent outputs — compressed with role-appropriate budget
        if (context.conversationHistory.length > 0) {
            const summaries = context.conversationHistory.map(r => {
                const budget = (this.role === 'coder' && r.role === 'planner')
                    ? this.budget.contextPerAgent * 2
                    : this.budget.contextPerAgent;
                return `[${r.role.toUpperCase()}] ${r.summaryKey}: ${Compressor.compressAgentOutput(r.output, budget)}`;
            }).join('\n');
            parts.push({
                label: 'PREVIOUS_AGENTS',
                content: `PREVIOUS AGENTS (summaries only):\n${summaries}`,
                priority: 60,
            });
        }

        // Workspace context (if available, lower priority but more space for coder)
        if (context.workspaceContext) {
            parts.push({
                label: 'WORKSPACE',
                content: `WORKSPACE:\n${context.workspaceContext}`,
                priority: 50,
            });
        }

        // Build within token budget
        return Compressor.buildPrompt(parts, this.budget.prompt);
    }

    private extractInsights(output: string): string[] {
        const section = output.match(/##\s*(?:Key Insights|Key Tasks|Insights|Technical Solution|Key Decisions)\n([\s\S]*?)(?=\n## |$)/i);
        if (section) {
            return section[1]
                .split('\n')
                .reduce<string[]>((insights, line) => {
                    const cleanedLine = line.replace(/^[-*•]\s*/, '').trim();
                    if (cleanedLine.length > 0 && insights.length < 8) {
                        insights.push(cleanedLine);
                    }
                    return insights;
                }, []);
        }
        return output.match(/^[-*•]\s+.+$/gm)?.map(b => b.replace(/^[-*•]\s*/, '').trim()).slice(0, 8) || [];
    }

    private extractSummary(output: string): string {
        const pattern = new RegExp(`## ${this.summaryKey}\\s*\\n([\\s\\S]*?)(?=\\n## |$)`, 'i');
        const match = output.match(pattern);
        if (match) {
            return match[1].trim();
        }

        const fallback = output.match(/## (?:Executive Summary|Summary)\n([\s\S]*?)(?=\n## |$)/i);
        if (fallback) {
            return fallback[1].trim();
        }

        // Last resort: first 300 chars
        return output.slice(0, 300).trim();
    }
}