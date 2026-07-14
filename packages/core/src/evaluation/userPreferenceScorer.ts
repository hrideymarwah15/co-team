/**
 * User Preference Scorer — Matches against known conventions, frameworks, past preferences
 */
import { CandidateOutput, PerceptionResult } from '../types';

export class UserPreferenceScorer {
    score(candidate: CandidateOutput, perception: PerceptionResult): number {
        let score = 0.5; // neutral base
        const content = candidate.content;

        // 1. Match against detected frameworks
        if (perception.context.frameworks.length > 0) {
            const frameworkMatch = perception.context.frameworks.some(fw =>
                content.toLowerCase().includes(fw.toLowerCase())
            );
            if (frameworkMatch) score += 0.15;
        }

        // 2. Match against project language
        if (perception.context.languages.length > 0) {
            const langMatch = perception.context.languages.some(lang =>
                content.toLowerCase().includes(lang)
            );
            if (langMatch) score += 0.1;
        }

        // 3. Prefer TypeScript over JavaScript
        if (content.includes('.ts') || content.includes('.tsx')) {
            score += 0.05;
        } else if (content.includes('.js') && !content.includes('.ts')) {
            score -= 0.05;
        }

        // 4. Rewards for including standard project files
        const desiredFiles = ['package.json', 'tsconfig.json', '.gitignore', '.env.example', 'README.md'];
        for (const file of desiredFiles) {
            if (content.includes(`[${file}]`) || content.includes(file)) {
                score += 0.03;
            }
        }

        // 5. Penalize hardcoded values
        const hardcoded = content.match(/(?:api[_-]?key|secret|password)\s*[:=]\s*['"][^'"]{8,}['"]/gi);
        if (hardcoded) {
            score -= 0.1;
        }

        // 6. Prefer environment variable usage
        if (content.includes('process.env')) {
            score += 0.05;
        }

        // 7. Match relevant file references from workspace
        if (perception.context.relevantFiles.length > 0) {
            const refMatch = perception.context.relevantFiles.some(f =>
                content.includes(f.split('/').pop() || '')
            );
            if (refMatch) score += 0.05;
        }

        return Math.max(0, Math.min(1, score));
    }
}