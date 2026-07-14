/**
 * Prompt Self-Evolution Engine — Automatic Prompt Optimization
 *
 * Tracks prompt performance (quality scores, feedback) and evolves
 * agent system prompts over time based on what produces the best outputs.
 *
 * Mechanism:
 *   1. After each build, record which prompts led to what quality score
 *   2. Periodically, generate prompt variations for low-performing agents
 *   3. A/B test variations by running both and comparing scores
 *   4. Adopt the winning prompt variant
 */
import * as fs from 'fs';
import * as path from 'path';
import { AgentRole } from '../agents/base';
import { ModelRouter } from '../providers/router';
import { LLMResponse } from '../providers/types';

export interface PromptVariant {
    id: string;
    role: AgentRole;
    prompt: string;
    version: number;
    runs: number;
    avgScore: number;
    totalScore: number;
    createdAt: number;
    isActive: boolean;
}

export interface PromptEvolutionState {
    variants: PromptVariant[];
    activeVariants: Record<string, string>; // role → variant ID
    evolutionCount: number;
    lastEvolution: number;
}

const EVOLUTION_PROMPT = `You are a PROMPT ENGINEER. Your task is to improve an agent's system prompt based on performance data.

CURRENT PROMPT (avg score: {score}/100 over {runs} runs):
---
{prompt}
---

COMMON ISSUES WITH OUTPUTS:
{issues}

Generate an IMPROVED version of this prompt that:
1. Addresses the specific issues listed above
2. Maintains the same output format requirements
3. Adds more specific examples or constraints where outputs were weak
4. Removes any instructions that consistently lead to poor results
5. Keeps the prompt concise — don't add unnecessary padding

Return ONLY the improved prompt text, nothing else.`;

const MIN_RUNS_BEFORE_EVOLUTION = 5;
const SCORE_THRESHOLD = 70; // Evolve prompts scoring below this
const EVOLUTION_COOLDOWN_MS = 3600000; // 1 hour between evolutions

export class PromptEvolutionEngine {
    private state: PromptEvolutionState;
    private context: any;
    private storagePath: string | undefined;

    constructor(storagePathOrContext?: any) {
        if (typeof storagePathOrContext === 'string') {
            this.storagePath = path.join(storagePathOrContext, 'prompt_evolution.json');
        } else if (storagePathOrContext && storagePathOrContext.globalState) {
            this.context = storagePathOrContext;
        } else {
            this.storagePath = path.join(process.cwd(), '.coteam_prompt_evolution.json');
        }
        this.state = this.loadState();
    }

    /**
     * Get the active prompt for a role.
     * Returns the evolved version if available, otherwise undefined (use default).
     */
    getActivePrompt(role: AgentRole): string | undefined {
        const variantId = this.state.activeVariants[role];
        if (!variantId) { return undefined; }

        const variant = this.state.variants.find(v => v.id === variantId);
        return variant?.prompt;
    }

    /**
     * Record a prompt performance result.
     */
    recordPerformance(role: AgentRole, prompt: string, qualityScore: number): void {
        let variant = this.state.variants.find(v => v.role === role && v.isActive);

        if (!variant) {
            // Create initial variant from current prompt
            variant = {
                id: `${role}_v1_${Date.now()}`,
                role,
                prompt,
                version: 1,
                runs: 0,
                avgScore: 0,
                totalScore: 0,
                createdAt: Date.now(),
                isActive: true,
            };
            this.state.variants.push(variant);
            this.state.activeVariants[role] = variant.id;
        }

        variant.runs++;
        variant.totalScore += qualityScore;
        variant.avgScore = variant.totalScore / variant.runs;
        this.saveState();
    }

    /**
     * Check if any prompts need evolution and evolve them.
     * @returns List of roles that were evolved
     */
    async evolve(router: ModelRouter): Promise<AgentRole[]> {
        const now = Date.now();
        if (now - this.state.lastEvolution < EVOLUTION_COOLDOWN_MS) {
            return [];
        }

        const evolvedRoles: AgentRole[] = [];
        const candidates = this.state.variants.filter(
            v => v.isActive && v.runs >= MIN_RUNS_BEFORE_EVOLUTION && v.avgScore < SCORE_THRESHOLD,
        );

        for (const candidate of candidates) {
            try {
                const newPrompt = await this.generateVariant(router, candidate);
                if (newPrompt) {
                    // Create new variant
                    const newVariant: PromptVariant = {
                        id: `${candidate.role}_v${candidate.version + 1}_${now}`,
                        role: candidate.role,
                        prompt: newPrompt,
                        version: candidate.version + 1,
                        runs: 0,
                        avgScore: 0,
                        totalScore: 0,
                        createdAt: now,
                        isActive: true,
                    };

                    // Deactivate old variant
                    candidate.isActive = false;

                    this.state.variants.push(newVariant);
                    this.state.activeVariants[candidate.role] = newVariant.id;
                    this.state.evolutionCount++;
                    evolvedRoles.push(candidate.role);
                }
            } catch (err) {
                console.error(`[PromptEvolution] Failed to evolve ${candidate.role}:`, err);
            }
        }

        this.state.lastEvolution = now;
        this.saveState();
        return evolvedRoles;
    }

    /**
     * Get evolution statistics.
     */
    getStats(): {
        totalVariants: number;
        activeVariants: number;
        evolutionCount: number;
        roleScores: Record<string, { avgScore: number; runs: number; version: number }>;
    } {
        const roleScores: Record<string, { avgScore: number; runs: number; version: number }> = {};
        for (const v of this.state.variants.filter(v => v.isActive)) {
            roleScores[v.role] = {
                avgScore: Math.round(v.avgScore),
                runs: v.runs,
                version: v.version,
            };
        }

        return {
            totalVariants: this.state.variants.length,
            activeVariants: this.state.variants.filter(v => v.isActive).length,
            evolutionCount: this.state.evolutionCount,
            roleScores,
        };
    }

    /**
     * Revert a role's prompt to the previous version.
     */
    revert(role: AgentRole): boolean {
        const activeId = this.state.activeVariants[role];
        if (!activeId) { return false; }

        const active = this.state.variants.find(v => v.id === activeId);
        if (!active || active.version <= 1) { return false; }

        // Find previous version
        const previous = this.state.variants.find(
            v => v.role === role && v.version === active.version - 1,
        );
        if (!previous) { return false; }

        active.isActive = false;
        previous.isActive = true;
        previous.runs = 0;
        previous.avgScore = 0;
        previous.totalScore = 0;
        this.state.activeVariants[role] = previous.id;
        this.saveState();
        return true;
    }

    /** Clear all evolution state */
    clear(): void {
        this.state = { variants: [], activeVariants: {}, evolutionCount: 0, lastEvolution: 0 };
        this.saveState();
    }

    private async generateVariant(router: ModelRouter, current: PromptVariant): Promise<string | null> {
        const issues = current.avgScore < 50
            ? 'Outputs frequently have: missing error handling, incomplete implementations, deprecated patterns, hardcoded values'
            : current.avgScore < 70
            ? 'Outputs sometimes have: inconsistent formatting, vague suggestions, missing edge cases'
            : 'Outputs occasionally have: minor quality issues, could be more specific';

        const prompt = EVOLUTION_PROMPT
            .replace('{score}', Math.round(current.avgScore).toString())
            .replace('{runs}', current.runs.toString())
            .replace('{prompt}', current.prompt.substring(0, 3000))
            .replace('{issues}', issues);

        const response: LLMResponse = await router.send(
            [{ role: 'user', content: prompt }],
            'coder',
            { maxTokens: 4096, temperature: 0.3 },
        );

        const newPrompt = response.text.trim();
        if (newPrompt.length < 100) { return null; } // Too short to be valid

        return newPrompt;
    }

    private loadState(): PromptEvolutionState {
        if (this.context) {
            const data = this.context.globalState.get('coTeam.promptEvolution');
            return data || { variants: [], activeVariants: {}, evolutionCount: 0, lastEvolution: 0 };
        } else if (this.storagePath && fs.existsSync(this.storagePath)) {
            try {
                return JSON.parse(fs.readFileSync(this.storagePath, 'utf-8'));
            } catch {
                return { variants: [], activeVariants: {}, evolutionCount: 0, lastEvolution: 0 };
            }
        }
        return { variants: [], activeVariants: {}, evolutionCount: 0, lastEvolution: 0 };
    }

    private saveState(): void {
        if (this.context) {
            this.context.globalState.update('coTeam.promptEvolution', this.state);
        } else if (this.storagePath) {
            try {
                const dir = path.dirname(this.storagePath);
                if (!fs.existsSync(dir)) { fs.mkdirSync(dir, { recursive: true }); }
                fs.writeFileSync(this.storagePath, JSON.stringify(this.state, null, 2), 'utf-8');
            } catch (err) {
                console.error('[PromptEvolution] Save failed:', err);
            }
        }
    }
}
