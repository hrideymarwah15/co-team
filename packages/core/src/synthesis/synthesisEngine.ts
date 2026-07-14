/**
 * Synthesis Engine — Decides whether to select best or merge, produces final output
 */
import { CandidateOutput, EvaluationResult, SynthesisResult } from '../types';
import { Evaluator } from '../evaluation/evaluator';

export class SynthesisEngine {
    private evaluator: Evaluator;

    constructor(evaluator: Evaluator) {
        this.evaluator = evaluator;
    }

    synthesize(
        candidates: CandidateOutput[],
        evaluationResults: EvaluationResult[],
    ): SynthesisResult {
        // Check if we should merge or select
        const shouldMerge = this.evaluator.shouldMerge(evaluationResults);

        if (shouldMerge) {
            return this.merge(candidates, evaluationResults);
        } else {
            return this.selectBest(candidates, evaluationResults);
        }
    }

    private selectBest(
        candidates: CandidateOutput[],
        evaluationResults: EvaluationResult[],
    ): SynthesisResult {
        const best = evaluationResults[0];
        if (!best || best.recommendation === 'reject') {
            // Fallback: return first non-error candidate
            const fallback = candidates.find(c => !c.error);
            if (fallback) {
                return {
                    method: 'select-best',
                    output: fallback.content,
                    candidatesUsed: [fallback.id],
                    reasoning: 'Fallback: no high-quality candidates, used first available',
                    scores: [{ candidateId: fallback.id, overallScore: 0.5 }],
                    qualityScore: 50,
                };
            }
            return {
                method: 'select-best',
                output: '',
                candidatesUsed: [],
                reasoning: 'All candidates failed or were rejected',
                scores: [],
                qualityScore: 0,
            };
        }

        const candidate = candidates.find(c => c.id === best.candidateId);
        const output = candidate ? candidate.content : '';

        return {
            method: 'select-best',
            output,
            candidatesUsed: [best.candidateId],
            reasoning: `Selected #1 ranked candidate (score: ${(best.overallScore * 100).toFixed(0)}%). Strengths: ${best.strengths.join(', ')}`,
            scores: evaluationResults.map(r => ({
                candidateId: r.candidateId,
                overallScore: r.overallScore,
            })),
            qualityScore: Math.round(best.overallScore * 100),
        };
    }

    private merge(
        candidates: CandidateOutput[],
        evaluationResults: EvaluationResult[],
    ): SynthesisResult {
        // Merge top N candidates (default: top 2)
        const mergeCount = 2;
        const topEvaluations = evaluationResults.slice(0, mergeCount);

        const topCandidates = topEvaluations
            .map(e => candidates.find(c => c.id === e.candidateId))
            .filter((c): c is CandidateOutput => c !== undefined && !c.error);

        if (topCandidates.length === 0) {
            return this.selectBest(candidates, evaluationResults);
        }

        if (topCandidates.length === 1) {
            return this.selectBest(candidates, evaluationResults);
        }

        // Merge by combining key sections from each candidate
        const merged = this.mergeCandidates(topCandidates, topEvaluations);

        const avgScore = topEvaluations.reduce((s, e) => s + e.overallScore, 0) / topEvaluations.length;

        return {
            method: 'merge',
            output: merged,
            candidatesUsed: topCandidates.map(c => c.id),
            reasoning: `Merged top ${topCandidates.length} candidates (scores: ${topEvaluations.map(e => (e.overallScore * 100).toFixed(0) + '%').join(', ')})`,
            scores: evaluationResults.map(r => ({
                candidateId: r.candidateId,
                overallScore: r.overallScore,
            })),
            qualityScore: Math.round(avgScore * 100),
        };
    }

    private mergeCandidates(
        candidates: CandidateOutput[],
        evaluations: EvaluationResult[],
    ): string {
        // Simple merge strategy: concatenate with conflict resolution markers
        const parts: string[] = [];
        const seenSections = new Set<string>();

        for (let i = 0; i < candidates.length; i++) {
            const c = candidates[i];
            const e = evaluations[i];
            const content = c.content;

            // Extract sections (## ... blocks)
            const sections = content.split(/(?=^## )/m);

            for (const section of sections) {
                const header = section.split('\n')[0] || '';
                const sectionKey = header.trim().toLowerCase();

                // Skip duplicate sections (prefer higher-ranked candidate)
                if (seenSections.has(sectionKey)) continue;
                seenSections.add(sectionKey);

                parts.push(section);
            }

            // If this is the highest ranked, add any remaining content
            if (i === 0 && !seenSections.has('## files_to_create')) {
                const filesSection = content.match(/## FILES_TO_CREATE[\s\S]*/i);
                if (filesSection) {
                    parts.push(filesSection[0]);
                }
            }
        }

        // Add header explaining the merge
        const header = `<!-- Merged from ${candidates.length} candidates (${candidates.map(c => c.modelId + '@' + c.provider).join(', ')}) -->\n\n`;

        return header + parts.join('\n\n');
    }
}