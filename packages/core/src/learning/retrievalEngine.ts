/**
 * Retrieval Engine — Retrieval-Augmented Generation for Agents
 *
 * Connects the KnowledgeStore to the agent pipeline:
 *
 *   1. Pre-Build Retrieval — find relevant solutions before agents run
 *   2. Error Retrieval — find known fixes during auto-debug
 *   3. Pattern Retrieval — find relevant patterns during planning
 *   4. Post-Build Learning — index successful builds for future use
 *
 * This creates a feedback loop:
 *   Build → Learn → Store → Retrieve → Better Build → ...
 */
import { KnowledgeStore, KnowledgeEntry, SearchResult } from './knowledgeStore';
import { ProjectMemory } from '../memory/projectMemory';

export interface RetrievalContext {
    /** Relevant previous solutions */
    solutions: Array<{ title: string; content: string; score: number; quality: number }>;
    /** Known error fixes */
    errorFixes: Array<{ error: string; fix: string; score: number }>;
    /** Relevant patterns */
    patterns: Array<{ name: string; description: string; score: number }>;
    /** Project conventions from memory */
    conventions: string[];
    /** Total token estimate for this context */
    tokenEstimate: number;
}

export interface LearnInput {
    task: string;
    executiveOutput: string;
    qualityScore: number;
    agentOutputs?: Record<string, string>;
    errors?: string[];
    fixes?: Array<{ error: string; fix: string }>;
}

export class RetrievalEngine {
    private store: KnowledgeStore;
    private projectMemory: ProjectMemory;

    constructor(store: KnowledgeStore, projectMemory: ProjectMemory) {
        this.store = store;
        this.projectMemory = projectMemory;
    }

    // ── Pre-Build Retrieval ──

    /**
     * Retrieve all relevant context for a task before the agent pipeline runs.
     * Returns a structured context block that can be injected into agent prompts.
     */
    retrieveForTask(task: string, maxTokens = 600): RetrievalContext {
        const context: RetrievalContext = {
            solutions: [],
            errorFixes: [],
            patterns: [],
            conventions: [],
            tokenEstimate: 0,
        };

        let tokensUsed = 0;

        // 1. Find similar solutions (budget: 40% of tokens)
        const solutionBudget = Math.floor(maxTokens * 0.4);
        const solutions = this.store.findSimilarSolutions(task, 3);

        for (const sol of solutions) {
            const content = sol.entry.content.substring(0, solutionBudget * 4);
            const tokens = Math.ceil(content.length / 4);
            if (tokensUsed + tokens > maxTokens) { break; }

            context.solutions.push({
                title: sol.entry.title,
                content,
                score: sol.score,
                quality: sol.entry.quality,
            });
            tokensUsed += tokens;
        }

        // 2. Find relevant patterns (budget: 30% of tokens)
        const patternBudget = Math.floor(maxTokens * 0.3);
        const patterns = this.store.search(task, { type: 'pattern', maxResults: 3, minScore: 0.15 });

        for (const pat of patterns) {
            const desc = pat.entry.content.substring(0, patternBudget * 4);
            const tokens = Math.ceil(desc.length / 4);
            if (tokensUsed + tokens > maxTokens) { break; }

            context.patterns.push({
                name: pat.entry.title,
                description: desc,
                score: pat.score,
            });
            tokensUsed += tokens;
        }

        // 3. Project conventions (budget: 15% of tokens)
        const profile = this.projectMemory.getProfile();
        const topConventions = profile.conventions
            .filter(c => c.confidence >= 0.7)
            .slice(0, 8)
            .map(c => `[${c.category}] ${c.rule}`);

        context.conventions = topConventions;
        tokensUsed += Math.ceil(topConventions.join(' ').length / 4);

        context.tokenEstimate = tokensUsed;
        return context;
    }

    /**
     * Retrieve error-specific context during auto-debug.
     */
    retrieveForError(errorMessage: string, maxResults = 3): Array<{ error: string; fix: string; confidence: number }> {
        const results = this.store.findErrorFixes(errorMessage, maxResults);

        return results.map(r => {
            // Parse the error-fix format
            const parts = r.entry.content.split('\n\nFIX: ');
            return {
                error: parts[0]?.replace('ERROR: ', '') || r.entry.title,
                fix: parts[1] || r.entry.content,
                confidence: r.score,
            };
        });
    }

    /**
     * Format retrieval context as a string for LLM prompt injection.
     */
    formatForPrompt(context: RetrievalContext): string {
        if (context.solutions.length === 0 && context.patterns.length === 0 && context.conventions.length === 0) {
            return '';
        }

        const parts: string[] = ['--- RETRIEVED KNOWLEDGE ---'];

        // Solutions
        if (context.solutions.length > 0) {
            parts.push('\nSimilar Previous Solutions:');
            for (const sol of context.solutions) {
                parts.push(`  [${(sol.score * 100).toFixed(0)}% match, ${sol.quality}% quality] ${sol.title}`);
                // Include key lines from solution
                const keyLines = sol.content.split('\n').filter(l => l.trim()).slice(0, 5);
                for (const line of keyLines) {
                    parts.push(`    ${line}`);
                }
            }
        }

        // Patterns
        if (context.patterns.length > 0) {
            parts.push('\nRelevant Patterns:');
            for (const pat of context.patterns) {
                parts.push(`  [${(pat.score * 100).toFixed(0)}%] ${pat.name}: ${pat.description.split('\n')[0]}`);
            }
        }

        // Conventions
        if (context.conventions.length > 0) {
            parts.push('\nProject Conventions:');
            for (const conv of context.conventions) {
                parts.push(`  - ${conv}`);
            }
        }

        return parts.join('\n');
    }

    // ── Post-Build Learning ──

    /**
     * Learn from a completed build. Called after the executor finishes.
     * Indexes successful patterns, solutions, and error fixes.
     */
    learn(input: LearnInput): { indexed: number; types: string[] } {
        let indexed = 0;
        const types: string[] = [];

        // Only learn from decent quality builds
        if (input.qualityScore >= 50) {
            // Index the solution
            this.store.indexSolution(
                input.task,
                input.executiveOutput,
                input.qualityScore,
            );
            indexed++;
            types.push('solution');

            // Extract and index code patterns from high-quality builds
            if (input.qualityScore >= 75) {
                const patterns = this.extractPatterns(input.executiveOutput);
                for (const pattern of patterns) {
                    this.store.indexPattern(
                        pattern.name,
                        pattern.description,
                        pattern.code,
                    );
                    indexed++;
                    types.push('pattern');
                }
            }
        }

        // Always index error fixes (even from low-quality builds)
        if (input.fixes && input.fixes.length > 0) {
            for (const fix of input.fixes) {
                this.store.indexErrorFix(
                    fix.error,
                    fix.fix,
                    input.qualityScore,
                );
                indexed++;
                types.push('error-fix');
            }
        }

        return { indexed, types };
    }

    // ── Statistics ──

    getStats(): {
        knowledgeStats: ReturnType<KnowledgeStore['getStats']>;
        retrievalSummary: string;
    } {
        const kStats = this.store.getStats();
        const summary = [
            `Knowledge Base: ${kStats.totalEntries} entries`,
            `Types: ${Object.entries(kStats.byType).map(([k, v]) => `${k}=${v}`).join(', ')}`,
            `Avg Quality: ${kStats.avgQuality}%`,
            `Total Retrievals: ${kStats.totalUsage}`,
        ].join(' | ');

        return { knowledgeStats: kStats, retrievalSummary: summary };
    }

    // ── Internal ──

    /**
     * Extract reusable code patterns from executive output.
     */
    private extractPatterns(executiveOutput: string): Array<{ name: string; description: string; code: string }> {
        const patterns: Array<{ name: string; description: string; code: string }> = [];

        // Extract middleware patterns
        const middlewareMatch = executiveOutput.match(/app\.use\([\s\S]{10,200}\)/g);
        if (middlewareMatch) {
            patterns.push({
                name: 'Express Middleware Setup',
                description: 'Standard middleware configuration for Express.js',
                code: middlewareMatch.join('\n'),
            });
        }

        // Extract auth patterns
        if (executiveOutput.includes('jwt') || executiveOutput.includes('auth') || executiveOutput.includes('session')) {
            const authCode = this.extractCodeBlock(executiveOutput, /(?:auth|jwt|session|token)/i);
            if (authCode) {
                patterns.push({
                    name: 'Authentication Pattern',
                    description: 'Auth implementation pattern',
                    code: authCode,
                });
            }
        }

        // Extract API route patterns
        const routeMatches = executiveOutput.match(/(?:router|app)\.(get|post|put|delete|patch)\s*\([^)]+/g);
        if (routeMatches && routeMatches.length > 2) {
            patterns.push({
                name: 'API Route Pattern',
                description: `API routes pattern with ${routeMatches.length} endpoints`,
                code: routeMatches.slice(0, 5).join('\n'),
            });
        }

        // Extract React component patterns
        const componentMatch = executiveOutput.match(/(?:export\s+)?(?:default\s+)?function\s+\w+\s*\([^)]*\)\s*{[\s\S]*?return\s*\(/);
        if (componentMatch) {
            patterns.push({
                name: 'React Component Pattern',
                description: 'Functional component structure',
                code: componentMatch[0].substring(0, 300),
            });
        }

        return patterns.slice(0, 5); // Cap at 5 patterns per build
    }

    /**
     * Extract a code block around a pattern match from the output.
     */
    private extractCodeBlock(text: string, pattern: RegExp): string | null {
        const match = pattern.exec(text);
        if (!match) { return null; }

        const start = Math.max(0, match.index - 200);
        const end = Math.min(text.length, match.index + match[0].length + 200);
        return text.substring(start, end);
    }
}
