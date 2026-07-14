/**
 * Historical Success Scorer — Compares with past successful runs for similar tasks
 */
import { CandidateOutput, PerceptionResult } from '../types';
import { KnowledgeStore } from '../learning/knowledgeStore';

export class HistoricalSuccessScorer {
    constructor(private knowledgeStore: KnowledgeStore) {}

    score(candidate: CandidateOutput, perception: PerceptionResult): number {
        let score = 0.5; // neutral base

        // 1. Check if this model/provider has performed well historically
        const similarSolutions = this.knowledgeStore.findSimilarSolutions(perception.task, 3);
        if (similarSolutions.length > 0) {
            const avgQuality = similarSolutions.reduce((s, r) => s + r.entry.quality, 0) / similarSolutions.length;
            // Normalize quality (0-100) to 0-1 range
            const qualityScore = avgQuality / 100;
            score = score * 0.5 + qualityScore * 0.5;
        }

        // 2. Check for similar error patterns
        const errorFixes = this.knowledgeStore.findErrorFixes(perception.task, 2);
        if (errorFixes.length > 0) {
            // If candidate avoids known errors, boost score
            if (!candidate.error) {
                const fixQuality = errorFixes.reduce((s, r) => s + r.entry.quality, 0) / errorFixes.length;
                score += (fixQuality / 100) * 0.1;
            }
        }

        // 3. Model-specific historical performance
        const modelSolutions = this.knowledgeStore.search(candidate.modelId, {
            type: 'solution',
            maxResults: 5,
            minScore: 0.1,
        });
        if (modelSolutions.length > 0) {
            const modelAvgQuality = modelSolutions.reduce((s, r) => s + r.entry.quality, 0) / modelSolutions.length;
            score += (modelAvgQuality / 100) * 0.1;
        }

        // 4. Penalize if candidate has an error
        if (candidate.error) {
            score *= 0.3;
        }

        return Math.max(0, Math.min(1, score));
    }
}