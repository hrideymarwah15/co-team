/**
 * Evaluator — Combines all 5 scoring systems into a unified EvaluationResult
 */
import { CandidateOutput, EvaluationResult, EvaluationConfig, DEFAULT_EVALUATION_CONFIG, PerceptionResult } from '../types';
import { AccuracyScorer } from './accuracyScorer';
import { CostScorer } from './costScorer';
import { ConfidenceScorer } from './confidenceScorer';
import { UserPreferenceScorer } from './userPreferenceScorer';
import { HistoricalSuccessScorer } from './historicalSuccessScorer';
import { KnowledgeStore } from '../learning/knowledgeStore';

export class Evaluator {
    private accuracyScorer: AccuracyScorer;
    private costScorer: CostScorer;
    private confidenceScorer: ConfidenceScorer;
    private userPreferenceScorer: UserPreferenceScorer;
    private historicalSuccessScorer: HistoricalSuccessScorer;
    private config: EvaluationConfig;

    constructor(
        knowledgeStore: KnowledgeStore,
        config?: Partial<EvaluationConfig>,
    ) {
        this.accuracyScorer = new AccuracyScorer();
        this.costScorer = new CostScorer();
        this.confidenceScorer = new ConfidenceScorer();
        this.userPreferenceScorer = new UserPreferenceScorer();
        this.historicalSuccessScorer = new HistoricalSuccessScorer(knowledgeStore);
        this.config = { ...DEFAULT_EVALUATION_CONFIG, ...config };
    }

    evaluateAll(
        candidates: CandidateOutput[],
        perception: PerceptionResult,
    ): EvaluationResult[] {
        const goals = perception.goals;

        const results: EvaluationResult[] = candidates.map(candidate => {
            const scores = {
                accuracy: this.accuracyScorer.score(candidate, goals),
                cost: this.costScorer.score(candidate),
                confidence: this.confidenceScorer.score(candidate),
                userPreference: this.userPreferenceScorer.score(candidate, perception),
                historicalSuccess: this.historicalSuccessScorer.score(candidate, perception),
            };

            const overallScore = this.computeOverall(scores);

            return {
                candidateId: candidate.id,
                modelId: candidate.modelId,
                provider: candidate.provider,
                scores,
                overallScore,
                rank: 0, // Will be set after sorting
                strengths: this.identifyStrengths(scores),
                weaknesses: this.identifyWeaknesses(scores),
                recommendation: this.getRecommendation(overallScore, candidate),
            };
        });

        // Sort by overall score descending and assign ranks
        results.sort((a, b) => b.overallScore - a.overallScore);
        results.forEach((r, i) => { r.rank = i + 1; });

        return results;
    }

    getBest(results: EvaluationResult[]): EvaluationResult | undefined {
        return results.find(r => r.recommendation === 'select' || r.recommendation === 'merge');
    }

    shouldMerge(results: EvaluationResult[]): boolean {
        if (results.length < 2) return false;

        const top = results[0];
        const second = results[1];

        if (!top || !second) return false;
        if (top.recommendation === 'reject') return false;

        // Merge if top scores are close (within mergeThreshold)
        const diff = top.overallScore - second.overallScore;
        return diff <= this.config.mergeThreshold && second.overallScore >= this.config.minAcceptableScore;
    }

    private computeOverall(scores: { accuracy: number; cost: number; confidence: number; userPreference: number; historicalSuccess: number }): number {
        const w = this.config.weights;
        return (scores.accuracy * w.accuracy)
            + (scores.cost * w.cost)
            + (scores.confidence * w.confidence)
            + (scores.userPreference * w.userPreference)
            + (scores.historicalSuccess * w.historicalSuccess);
    }

    private identifyStrengths(scores: { accuracy: number; cost: number; confidence: number; userPreference: number; historicalSuccess: number }): string[] {
        const strengths: string[] = [];
        if (scores.accuracy > 0.7) strengths.push('High accuracy/completeness');
        if (scores.cost > 0.8) strengths.push('Cost efficient');
        if (scores.confidence > 0.7) strengths.push('High confidence output');
        if (scores.userPreference > 0.7) strengths.push('Matches project conventions');
        if (scores.historicalSuccess > 0.7) strengths.push('Consistent with past success');
        return strengths;
    }

    private identifyWeaknesses(scores: { accuracy: number; cost: number; confidence: number; userPreference: number; historicalSuccess: number }): string[] {
        const weaknesses: string[] = [];
        if (scores.accuracy < 0.4) weaknesses.push('Low accuracy/incomplete');
        if (scores.cost < 0.3) weaknesses.push('High token usage');
        if (scores.confidence < 0.4) weaknesses.push('Low confidence output');
        if (scores.userPreference < 0.4) weaknesses.push('Does not match project style');
        if (scores.historicalSuccess < 0.4) weaknesses.push('No historical precedent');
        return weaknesses;
    }

    private getRecommendation(overallScore: number, candidate: CandidateOutput): EvaluationResult['recommendation'] {
        if (candidate.error) return 'reject';
        if (overallScore >= this.config.minAcceptableScore) return 'select';
        return 'reject';
    }
}