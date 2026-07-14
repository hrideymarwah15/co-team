/**
 * Adversarial Engine — Thesis-Antithesis-Judge Pipeline (P4)
 *
 * Implements a structured adversarial challenge between evaluation-ranked candidates:
 *   1. Antithesis agents critique the top-N thesis candidates
 *   2. A Judge agent weighs each thesis + its antithesis and delivers a verdict
 *   3. Verdicts feed back into synthesis to guide select-best or merge decisions
 *
 * This is the core of Co-Team's quality advantage over naive ensemble approaches.
 */
import { CandidateOutput, AntithesisChallenge, JudgeVerdict, EvaluationResult } from '../types';
import { ModelRouter } from '../providers/router';
import { LLMMessage } from '../providers/types';

export interface AdversarialConfig {
    /** Number of top thesis candidates to challenge */
    topN: number;
    /** Temperature for antithesis/judge models — lower = more consistent */
    temperature: number;
    /** Timeout per adversarial call in ms */
    timeoutMs: number;
    /** Minimum combined score to retain a candidate after judging */
    minCombinedScore: number;
}

const DEFAULT_ADVERSARIAL_CONFIG: AdversarialConfig = {
    topN: 2,
    temperature: 0.3,
    timeoutMs: 90_000,
    minCombinedScore: 0.35,
};

export interface AdversarialResult {
    survivingCandidates: CandidateOutput[];
    challenges: AntithesisChallenge[];
    verdicts: JudgeVerdict[];
    droppedCandidateIds: string[];
    durationMs: number;
}

export class AdversarialEngine {
    private config: AdversarialConfig;

    constructor(
        private router: ModelRouter,
        config?: Partial<AdversarialConfig>,
    ) {
        this.config = { ...DEFAULT_ADVERSARIAL_CONFIG, ...config };
    }

    /**
     * Run the full adversarial pipeline against evaluated candidates.
     * Returns the set of candidates that survived judge scrutiny.
     */
    async challenge(
        evaluationResults: EvaluationResult[],
        candidates: CandidateOutput[],
        task: string,
    ): Promise<AdversarialResult> {
        const startMs = Date.now();

        // Select top-N thesis candidates by score
        const topEvals = evaluationResults
            .filter(e => e.recommendation !== 'reject')
            .sort((a, b) => b.overallScore - a.overallScore)
            .slice(0, this.config.topN);

        if (topEvals.length === 0) {
            return {
                survivingCandidates: candidates,
                challenges: [],
                verdicts: [],
                droppedCandidateIds: [],
                durationMs: Date.now() - startMs,
            };
        }

        const candidateMap = new Map(candidates.map(c => [c.id, c]));
        const challenges: AntithesisChallenge[] = [];
        const verdicts: JudgeVerdict[] = [];
        const droppedIds: string[] = [];

        // Run antithesis + judge for each top candidate in parallel
        const pairs = await Promise.allSettled(
            topEvals.map(async (evalResult) => {
                const thesis = candidateMap.get(evalResult.candidateId);
                if (!thesis || !thesis.content) return null;

                const challenge = await this.runAntithesis(thesis, task);
                const verdict = await this.runJudge(thesis, challenge, task);
                return { thesis, challenge, verdict };
            })
        );

        for (const outcome of pairs) {
            if (outcome.status === 'rejected' || !outcome.value) continue;
            const { thesis, challenge, verdict } = outcome.value;
            challenges.push(challenge);
            verdicts.push(verdict);

            if (verdict.combinedScore < this.config.minCombinedScore || verdict.verdict === 'reject') {
                droppedIds.push(thesis.id);
                console.warn(`[AdversarialEngine] Dropped candidate ${thesis.id}: verdict=${verdict.verdict}, score=${verdict.combinedScore.toFixed(2)}`);
            }
        }

        // Surviving candidates = all originals minus the dropped ones
        const survivingCandidates = candidates.filter(c => !droppedIds.includes(c.id));

        return {
            survivingCandidates,
            challenges,
            verdicts,
            droppedCandidateIds: droppedIds,
            durationMs: Date.now() - startMs,
        };
    }

    private async runAntithesis(thesis: CandidateOutput, task: string): Promise<AntithesisChallenge> {
        const messages: LLMMessage[] = [
            {
                role: 'system',
                content: `You are an adversarial AI critic. Your job is to find flaws in proposed solutions.
For the given task and proposed solution, identify:
1. Correctness bugs (logic errors, off-by-one, wrong algorithm)
2. Security vulnerabilities (injection, auth bypass, data leaks)
3. Completeness gaps (missing features, edge cases not handled)
4. Performance bottlenecks (O(n²) where O(n) possible, missing caching, N+1 queries)

Respond ONLY with valid JSON matching this schema:
{
  "counterArguments": ["string"],
  "identifiedWeaknesses": ["string"],
  "severityScores": { "security": 0.0-1.0, "correctness": 0.0-1.0, "completeness": 0.0-1.0, "performance": 0.0-1.0 },
  "proposedAlternatives": ["string"],
  "confidenceScore": 0.0-1.0
}`
            },
            {
                role: 'user',
                content: `TASK: ${task}\n\nPROPOSED SOLUTION:\n${thesis.content.slice(0, 6000)}`
            }
        ];

        try {
            const response = await Promise.race([
                this.router.send(messages, 'antithesis', {
                    maxTokens: 1500,
                    temperature: this.config.temperature,
                }),
                new Promise<never>((_, reject) =>
                    setTimeout(() => reject(new Error('Antithesis timeout')), this.config.timeoutMs)
                ),
            ]);

            const parsed = this.parseJSON<Omit<AntithesisChallenge, 'targetCandidateId'>>(response.text);
            return {
                targetCandidateId: thesis.id,
                counterArguments: parsed?.counterArguments ?? [],
                identifiedWeaknesses: parsed?.identifiedWeaknesses ?? [],
                severityScores: parsed?.severityScores ?? { security: 0, correctness: 0, completeness: 0, performance: 0 },
                proposedAlternatives: parsed?.proposedAlternatives ?? [],
                confidenceScore: parsed?.confidenceScore ?? 0,
            };
        } catch {
            return {
                targetCandidateId: thesis.id,
                counterArguments: ['[antithesis timed out or failed]'],
                identifiedWeaknesses: [],
                severityScores: { security: 0, correctness: 0, completeness: 0, performance: 0 },
                proposedAlternatives: [],
                confidenceScore: 0,
            };
        }
    }

    private async runJudge(
        thesis: CandidateOutput,
        antithesis: AntithesisChallenge,
        task: string,
    ): Promise<JudgeVerdict> {
        const messages: LLMMessage[] = [
            {
                role: 'system',
                content: `You are an impartial judge evaluating a technical debate.
You will receive a proposed solution (thesis) and its critique (antithesis).
Your job: deliver a fair verdict.

Verdicts:
- "affirm": thesis is sound; critique is minor or unfounded
- "revise": thesis has real issues; provide a revised solution
- "reject": thesis is fundamentally broken; recommend starting fresh
- "synthesize": take the best of both; produce a combined output

Respond ONLY with valid JSON:
{
  "verdict": "affirm|revise|reject|synthesize",
  "reasoning": "string",
  "revisedOutput": "string or null",
  "combinedScore": 0.0-1.0,
  "decisions": [{ "category": "string", "choice": "string", "rationale": "string" }]
}`
            },
            {
                role: 'user',
                content: `TASK: ${task}

THESIS (proposed solution):
${thesis.content.slice(0, 4000)}

ANTITHESIS (critique):
${JSON.stringify(antithesis, null, 2)}`
            }
        ];

        try {
            const response = await Promise.race([
                this.router.send(messages, 'judge', {
                    maxTokens: 2000,
                    temperature: this.config.temperature,
                }),
                new Promise<never>((_, reject) =>
                    setTimeout(() => reject(new Error('Judge timeout')), this.config.timeoutMs)
                ),
            ]);

            const parsed = this.parseJSON<Omit<JudgeVerdict, 'thesisId' | 'antithesisId'>>(response.text);
            return {
                thesisId: thesis.id,
                antithesisId: antithesis.targetCandidateId,
                verdict: parsed?.verdict ?? 'affirm',
                reasoning: parsed?.reasoning ?? '[judge parse failed]',
                revisedOutput: parsed?.revisedOutput ?? undefined,
                combinedScore: parsed?.combinedScore ?? 0.5,
                decisions: parsed?.decisions ?? [],
            };
        } catch {
            return {
                thesisId: thesis.id,
                antithesisId: antithesis.targetCandidateId,
                verdict: 'affirm',
                reasoning: '[judge timed out — defaulting to affirm]',
                combinedScore: 0.5,
                decisions: [],
            };
        }
    }

    private parseJSON<T>(content: string): T | null {
        try {
            // Strip markdown code fences
            const cleaned = content.replace(/```(?:json)?\n?/g, '').replace(/```$/g, '').trim();
            return JSON.parse(cleaned) as T;
        } catch {
            // Try to extract JSON object from mixed content
            const match = content.match(/\{[\s\S]*\}/);
            if (match) {
                try {
                    return JSON.parse(match[0]) as T;
                } catch {
                    return null;
                }
            }
            return null;
        }
    }
}
