/**
 * Cost Scorer — Scores outputs by token cost (higher = cheaper = better)
 */
import { CandidateOutput } from '../types';

export class CostScorer {
    score(candidate: CandidateOutput): number {
        const totalTokens = candidate.tokenUsage.input + candidate.tokenUsage.output;

        // No tokens used = free/local model = perfect cost score
        if (totalTokens === 0) {
            // If there's an error, still penalize
            return candidate.error ? 0.2 : 1.0;
        }

        // Score based on provider
        let providerMultiplier: number;
        switch (candidate.provider) {
            case 'ollama':
                providerMultiplier = 1.0; // Free
                break;
            case 'openrouter':
                providerMultiplier = 0.8; // Free tier, but has rate limits
                break;
            default:
                providerMultiplier = 0.5;
        }

        // Penalize for very long outputs (more tokens = higher cost perception)
        const tokenEfficiency = Math.max(0, 1 - (totalTokens / 20000));

        // Combined score: 70% provider cost + 30% token efficiency
        const score = (providerMultiplier * 0.7) + (tokenEfficiency * 0.3);

        return Math.max(0, Math.min(1, score));
    }
}