/**
 * Self-Reflection Engine — Post-Build Quality Analysis
 * 
 * Runs AFTER the Executive produces FILES_TO_CREATE but BEFORE executor writes files.
 * Catches architectural flaws, cross-file inconsistencies, missing pieces.
 *
 * Pipeline: Executive output → SelfReflectionEngine.analyze() → improved output OR patch instructions
 */
import { ModelRouter } from '../providers/router';
import { LLMResponse } from '../providers/types';
import { CritiqueResult } from '../critics/critic';

export interface ReflectionIssue {
    severity: 'critical' | 'major' | 'minor';
    category: 'architecture' | 'consistency' | 'completeness' | 'security' | 'performance';
    file?: string;
    description: string;
    fix: string;
}

export interface ReflectionResult {
    issues: ReflectionIssue[];
    score: number; // 0-100 quality score
    shouldPatch: boolean;
    patchInstructions?: string;
    summary: string;
    latencyMs: number;
}

const REFLECTION_PROMPT = `You are a SELF-REFLECTION ENGINE for an AI coding system. 
You receive the COMPLETE build output (FILES_TO_CREATE) and must analyze it for quality issues.

Check ALL of the following:

1. CROSS-FILE CONSISTENCY
   - Every import statement: does the source file exist in the output?
   - Every import { X }: does the source file actually export X?
   - Component names match between import and export
   - File paths in imports match actual file locations

2. COMPLETENESS
   - Every npm package imported: is it in package.json dependencies?
   - Every env var used: is it in .env.example?
   - Every API endpoint called in frontend: does the backend define it?
   - No TODO/placeholder/stub comments — all code must be implemented

3. SECURITY
   - No hardcoded secrets or API keys
   - Auth endpoints have rate limiting
   - Inputs are validated
   - CORS is properly configured

4. ARCHITECTURE
   - No circular dependencies
   - Proper error handling chains
   - Consistent API response format
   - Proper TypeScript types (no \`any\` usage)

5. MODERN PATTERNS
   - React: createRoot not ReactDOM.render
   - Express: cors, helmet, rate-limit middleware
   - No deprecated APIs

Return your analysis in this EXACT format:

## ISSUES
- [critical|major|minor] <architecture|consistency|completeness|security|performance>: <file> — <description> → FIX: <fix>

## QUALITY_SCORE
<0-100>

## SHOULD_PATCH
<true|false>

## PATCH_INSTRUCTIONS
<If should_patch is true, exact instructions for what to change>

## REFLECTION_SUMMARY
<2-3 sentence summary of the overall quality>`;

export class SelfReflectionEngine {
    constructor(private router: ModelRouter) {}

    /**
     * Analyze the executive build output for quality issues.
     * @param executiveOutput The raw executive output containing FILES_TO_CREATE
     * @param task The original user task
     * @param critiques Optional critic results for additional context
     */
    async analyze(
        executiveOutput: string,
        task: string,
        critiques?: CritiqueResult[],
    ): Promise<ReflectionResult> {
        const startMs = Date.now();

        const critiqueContext = critiques && critiques.length > 0
            ? `\n\nCRITIC REVIEWS SUMMARY:\n${critiques.map(c =>
                `- ${c.criticRole}: Score ${c.score}/100, Verdict: ${c.verdict}, ${c.flaws.length} flaws found`
            ).join('\n')}`
            : '';

        const prompt = `${REFLECTION_PROMPT}

ORIGINAL TASK: "${task}"
${critiqueContext}

--- EXECUTIVE BUILD OUTPUT ---
${executiveOutput}

Now analyze this output thoroughly. Be specific about file names and line references.`;

        try {
            const response: LLMResponse = await this.router.send(
                [{ role: 'user', content: prompt }],
                'architectureCritic',
                { maxTokens: 4096, temperature: 0.2 },
            );

            return this.parseReflection(response, Date.now() - startMs);
        } catch (err: any) {
            console.error('[Co-Team SelfReflection] Analysis failed:', err.message);
            return {
                issues: [],
                score: 50,
                shouldPatch: false,
                summary: `Self-reflection analysis failed: ${err.message}`,
                latencyMs: Date.now() - startMs,
            };
        }
    }

    /**
     * Detect weak architecture patterns in a build output.
     * Returns list of specific patterns that indicate poor design.
     */
    detectWeakPatterns(executiveOutput: string): ReflectionIssue[] {
        const issues: ReflectionIssue[] = [];

        // Check for hardcoded values
        const hardcodedPatterns = [
            { regex: /(?:api[_-]?key|secret|password|token)\s*[:=]\s*['"][^'"]{5,}['"]/gi, cat: 'security' as const, desc: 'Hardcoded secret detected' },
            { regex: /localhost:\d+/g, cat: 'architecture' as const, desc: 'Hardcoded localhost URL' },
            { regex: /https?:\/\/(?!localhost)[^\s'"]+/g, cat: 'architecture' as const, desc: 'Hardcoded external URL (should use env var)' },
        ];

        for (const p of hardcodedPatterns) {
            const matches = executiveOutput.match(p.regex);
            if (matches) {
                for (const m of matches.slice(0, 3)) {
                    // Skip common false positives
                    if (m.includes('process.env') || m.includes('example.com') || m.includes('schema.org')) { continue; }
                    issues.push({
                        severity: p.cat === 'security' ? 'critical' : 'minor',
                        category: p.cat,
                        description: `${p.desc}: ${m.substring(0, 60)}`,
                        fix: 'Use environment variable instead',
                    });
                }
            }
        }

        // Check for deprecated patterns
        const deprecatedPatterns = [
            { regex: /ReactDOM\.render\s*\(/g, desc: 'Deprecated ReactDOM.render — use createRoot', fix: 'Use createRoot from react-dom/client' },
            { regex: /new\s+OpenAIApi\s*\(/g, desc: 'Deprecated OpenAIApi — use new OpenAI()', fix: 'Use openai v4+ with new OpenAI()' },
            { regex: /require\s*\(\s*['"][^'"]+['"]\s*\)/g, desc: 'CommonJS require in frontend code', fix: 'Use ES module import syntax' },
            { regex: /componentWillMount|componentWillReceiveProps/g, desc: 'Deprecated React lifecycle method', fix: 'Use hooks (useEffect, useMemo)' },
            { regex: /\bvar\s+/g, desc: 'var keyword usage', fix: 'Use const or let' },
        ];

        for (const p of deprecatedPatterns) {
            if (p.regex.test(executiveOutput)) {
                issues.push({
                    severity: 'major',
                    category: 'architecture',
                    description: p.desc,
                    fix: p.fix,
                });
            }
        }

        // Check for missing error handling
        if (executiveOutput.includes('async ') && !executiveOutput.includes('try')) {
            issues.push({
                severity: 'major',
                category: 'completeness',
                description: 'Async code without try/catch error handling',
                fix: 'Add try/catch blocks around async operations',
            });
        }

        // Check for TODO/placeholder
        const todoMatches = executiveOutput.match(/\/\/\s*TODO|\/\/\s*FIXME|\/\/\s*HACK|\/\/\s*add\s+logic|\/\/\s*implement/gi);
        if (todoMatches) {
            issues.push({
                severity: 'critical',
                category: 'completeness',
                description: `Found ${todoMatches.length} placeholder comment(s): ${todoMatches.slice(0, 3).join(', ')}`,
                fix: 'Replace all placeholder comments with actual implementation',
            });
        }

        // Check for any type usage
        const anyMatches = executiveOutput.match(/:\s*any\b/g);
        if (anyMatches && anyMatches.length > 3) {
            issues.push({
                severity: 'minor',
                category: 'architecture',
                description: `Excessive \`any\` type usage (${anyMatches.length} occurrences)`,
                fix: 'Replace with proper TypeScript types',
            });
        }

        return issues;
    }

    /**
     * Propose auto-patch instructions based on detected issues
     */
    proposePatch(issues: ReflectionIssue[]): string | undefined {
        const criticalIssues = issues.filter(i => i.severity === 'critical');
        if (criticalIssues.length === 0) { return undefined; }

        const patches: string[] = ['Apply these corrections to the build output:'];
        for (const issue of criticalIssues) {
            patches.push(`- ${issue.category}: ${issue.description}\n  Fix: ${issue.fix}`);
        }
        return patches.join('\n');
    }

    private parseReflection(response: LLMResponse, latencyMs: number): ReflectionResult {
        const text = response.text;

        // Parse issues
        const issues: ReflectionIssue[] = [];
        const issueSection = text.match(/## ISSUES\n([\s\S]*?)(?=\n## )/i);
        if (issueSection) {
            const lines = issueSection[1].split('\n').filter(l => l.trim().startsWith('-'));
            for (const line of lines) {
                const match = line.match(
                    /\[(critical|major|minor)\]\s*(architecture|consistency|completeness|security|performance)\s*:\s*(\S+)?\s*[—-]\s*(.*?)(?:→\s*FIX:\s*(.*))?$/i,
                );
                if (match) {
                    issues.push({
                        severity: match[1].toLowerCase() as ReflectionIssue['severity'],
                        category: match[2].toLowerCase() as ReflectionIssue['category'],
                        file: match[3] && match[3] !== '—' ? match[3] : undefined,
                        description: match[4].trim(),
                        fix: match[5]?.trim() || '',
                    });
                }
            }
        }

        // Parse score
        let score = 70;
        const scoreMatch = text.match(/## QUALITY_SCORE\s*\n\s*(\d+)/i);
        if (scoreMatch) {
            score = Math.max(0, Math.min(100, parseInt(scoreMatch[1], 10)));
        }

        // Parse should_patch
        let shouldPatch = false;
        const patchMatch = text.match(/## SHOULD_PATCH\s*\n\s*(true|false)/i);
        if (patchMatch) {
            shouldPatch = patchMatch[1].toLowerCase() === 'true';
        }

        // Parse patch instructions
        let patchInstructions: string | undefined;
        const patchSection = text.match(/## PATCH_INSTRUCTIONS\n([\s\S]*?)(?=\n## )/i);
        if (patchSection && shouldPatch) {
            patchInstructions = patchSection[1].trim();
        }

        // Parse summary
        let summary = '';
        const summaryMatch = text.match(/## REFLECTION_SUMMARY\s*\n([\s\S]*?)(?=\n## |$)/i);
        if (summaryMatch) {
            summary = summaryMatch[1].trim();
        } else {
            summary = `Reflection: ${issues.length} issues found, score: ${score}/100`;
        }

        return { issues, score, shouldPatch, patchInstructions, summary, latencyMs };
    }
}
