/**
 * Confidence Scorer — Heuristic: output length, specificity, code quality, self-consistency
 */
import { CandidateOutput } from '../types';

export class ConfidenceScorer {
    score(candidate: CandidateOutput): number {
        if (candidate.error) return 0.1; // Failed models get very low confidence
        const content = candidate.content;

        let score = 0.3; // base

        // 1. Output length signals completeness
        if (content.length > 2000) score += 0.15;
        else if (content.length > 1000) score += 0.10;
        else if (content.length > 500) score += 0.05;
        else if (content.length < 100) score -= 0.1;

        // 2. Code block presence signals detailed implementation
        const codeBlocks = content.match(/```[\w]*\n[\s\S]*?```/g);
        if (codeBlocks) {
            score += Math.min(0.1, codeBlocks.length * 0.02);
        }

        // 3. Specific file paths signal concreteness
        const filePaths = content.match(/\[[\w\-./]+\.[\w]+\]/g);
        if (filePaths) {
            score += Math.min(0.1, filePaths.length * 0.02);
        }

        // 4. Specific version numbers in dependencies
        const versionMatches = content.match(/"\^?\d+\.\d+\.\d+"/g);
        if (versionMatches) {
            score += Math.min(0.05, versionMatches.length * 0.01);
        }

        // 5. Export statements signal modular code
        const exports = content.match(/^export\s+/gm);
        if (exports) {
            score += Math.min(0.05, exports.length * 0.01);
        }

        // 6. Import statements signal proper module usage
        const imports = content.match(/^import\s+/gm);
        if (imports) {
            score += Math.min(0.05, imports.length * 0.01);
        }

        // 7. Type annotations (TypeScript signals thoroughness)
        const typeAnnotations = content.match(/:\s*(string|number|boolean|void|Promise|Array|Record|Partial|Omit|Pick)\b/g);
        if (typeAnnotations) {
            score += Math.min(0.05, typeAnnotations.length * 0.005);
        }

        // 8. Consistent formatting (multiple sections)
        const sections = content.match(/^##\s+/gm);
        if (sections && sections.length >= 3) {
            score += 0.05;
        }

        return Math.max(0, Math.min(1, score));
    }
}