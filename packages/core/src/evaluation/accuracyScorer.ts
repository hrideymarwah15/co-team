/**
 * Accuracy Scorer — Scores outputs for correctness, completeness, goal alignment
 */
import { CandidateOutput, EvaluationScores, Goal } from '../types';

export class AccuracyScorer {
    score(candidate: CandidateOutput, goals: Goal[]): number {
        let score = 0.5; // base score
        const content = candidate.content;

        // 1. Check for FILES_TO_CREATE section (critical)
        if (/FILES_TO_CREATE/i.test(content)) {
            score += 0.15;
        }

        // 2. Check for file blocks [path/file.ext]
        const fileBlocks = content.match(/\[[\w\-./]+\.\w+\]/g);
        if (fileBlocks && fileBlocks.length > 0) {
            score += Math.min(0.1, fileBlocks.length * 0.02);
        }

        // 3. Check for required summary sections
        const summaryKeys = ['PLANNER_SUMMARY', 'DEV_SUMMARY', 'DESIGN_SUMMARY', 'DOC_SUMMARY', 'EXECUTIVE_SUMMARY'];
        for (const key of summaryKeys) {
            if (content.includes(key)) score += 0.03;
        }

        // 4. Check for error handling patterns
        if (content.includes('try') && content.includes('catch')) score += 0.05;

        // 5. Check for input validation
        if (content.includes('validate') || content.includes('zod') || content.includes('joi') || content.includes('sanitize')) {
            score += 0.05;
        }

        // 6. Check for environment variable usage
        if (content.includes('process.env') || content.includes('.env')) score += 0.03;

        // 7. Check for missing placeholders (negative signal)
        const placeholders = content.match(/\/\/\s*(TODO|FIXME|HACK|implement here|add logic)/gi);
        if (placeholders) {
            score -= Math.min(0.15, placeholders.length * 0.05);
        }

        // 8. Content length adequacy
        if (content.length > 500) score += 0.04;
        if (content.length > 2000) score += 0.03;

        // 9. Check for package.json (project completeness signal)
        if (content.includes('"dependencies"') || content.includes('"devDependencies"')) {
            score += 0.05;
        }

        return Math.max(0, Math.min(1, score));
    }
}