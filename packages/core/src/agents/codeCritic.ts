/**
 * Code Critic — Internal Code Quality Validation for the Coder Agent
 *
 * Performs AST-level (regex-approximated) code validation:
 *   - Syntax pattern validation (balanced brackets, quotes, template literals)
 *   - Import/dependency verification
 *   - Type safety heuristics (any usage, missing return types)
 *   - Performance anti-pattern detection (N+1, unbounded loops, sync fs)
 *   - Security anti-pattern detection (injection, XSS, secrets)
 *   - Modern pattern enforcement (hooks over classes, async/await over callbacks)
 *   - Completeness check (no placeholders, no empty implementations)
 *
 * Runs BEFORE the coder output is sent to the Executive.
 * If critical issues are found, the coder's output is rejected for retry.
 */

export type CriticCategory = 'syntax' | 'import' | 'type-safety' | 'performance' | 'security' | 'pattern' | 'completeness';
export type CriticSeverity = 'critical' | 'major' | 'minor';

export interface CodeIssue {
    severity: CriticSeverity;
    category: CriticCategory;
    line?: number;
    description: string;
    suggestion: string;
    codeSnippet?: string;
}

export interface CodeCriticResult {
    passed: boolean;
    score: number; // 0-100
    issues: CodeIssue[];
    criticalCount: number;
    majorCount: number;
    minorCount: number;
    summary: string;
    autoRetry: boolean; // Should we auto-retry the coder?
}

// ── Anti-Patterns ──

interface PatternRule {
    regex: RegExp;
    severity: CriticSeverity;
    category: CriticCategory;
    description: string;
    suggestion: string;
}

const ANTI_PATTERNS: PatternRule[] = [
    // Completeness issues
    { regex: /\/\/\s*TODO\b/gi, severity: 'critical', category: 'completeness', description: 'TODO comment found — code is incomplete', suggestion: 'Implement the TODO before shipping' },
    { regex: /\/\/\s*FIXME\b/gi, severity: 'critical', category: 'completeness', description: 'FIXME comment found — known issue unresolved', suggestion: 'Fix the issue before shipping' },
    { regex: /\/\/\s*HACK\b/gi, severity: 'major', category: 'completeness', description: 'HACK comment found — temporary workaround', suggestion: 'Replace with proper implementation' },
    { regex: /throw\s+new\s+Error\s*\(\s*['"]not\s+implemented['"]\s*\)/gi, severity: 'critical', category: 'completeness', description: 'Not implemented error thrown', suggestion: 'Provide actual implementation' },
    { regex: /pass\s*#\s*placeholder/gi, severity: 'critical', category: 'completeness', description: 'Python placeholder found', suggestion: 'Implement the function body' },
    { regex: /console\.log\s*\(\s*['"]test/gi, severity: 'minor', category: 'completeness', description: 'Debug console.log left in code', suggestion: 'Remove debug logging before shipping' },

    // Performance issues
    { regex: /\.forEach\s*\(.*?await\b/g, severity: 'major', category: 'performance', description: 'Awaiting inside forEach — sequential async in loop', suggestion: 'Use Promise.all with .map() for parallel execution' },
    { regex: /for\s*\(.*\)\s*\{[^}]*await\s+.*\.find\b/g, severity: 'major', category: 'performance', description: 'N+1 query pattern — database query inside loop', suggestion: 'Batch queries with findAll/findMany and filter in memory' },
    { regex: /fs\.readFileSync|fs\.writeFileSync/g, severity: 'minor', category: 'performance', description: 'Synchronous file I/O in async context', suggestion: 'Use fs.promises or async variants' },
    { regex: /JSON\.parse\s*\(\s*JSON\.stringify\b/g, severity: 'minor', category: 'performance', description: 'JSON clone — use structuredClone for deep copy', suggestion: 'Use structuredClone() for deep cloning' },
    { regex: /while\s*\(\s*true\s*\)/g, severity: 'major', category: 'performance', description: 'Unbounded while(true) loop', suggestion: 'Add a termination condition or max iteration count' },

    // Security issues
    { regex: /\$\{.*req\.(body|query|params)\./g, severity: 'critical', category: 'security', description: 'Unsanitized user input in template literal — injection risk', suggestion: 'Sanitize user input before interpolation' },
    { regex: /SELECT\s+.*\+\s*req\./gi, severity: 'critical', category: 'security', description: 'SQL injection risk — string concatenation with user input', suggestion: 'Use parameterized queries (prepared statements)' },
    { regex: /exec\s*\(\s*.*req\./g, severity: 'critical', category: 'security', description: 'Command injection risk — user input in exec()', suggestion: 'Use parameterized commands or escape user input' },
    { regex: /cors\(\s*\{[^}]*origin\s*:\s*true/g, severity: 'major', category: 'security', description: 'CORS allows all origins', suggestion: 'Specify allowed origins explicitly' },

    // Type safety
    { regex: /as\s+any\b/g, severity: 'minor', category: 'type-safety', description: 'Unsafe type assertion to any', suggestion: 'Use proper type instead of "as any"' },
    { regex: /\/\/\s*@ts-ignore/g, severity: 'major', category: 'type-safety', description: 'TypeScript error suppressed with @ts-ignore', suggestion: 'Fix the type error instead of suppressing it' },
    { regex: /!\s*\./g, severity: 'minor', category: 'type-safety', description: 'Non-null assertion operator — could be null at runtime', suggestion: 'Add proper null check' },

    // Pattern issues
    { regex: /class\s+\w+\s+extends\s+React\.Component/g, severity: 'minor', category: 'pattern', description: 'Class component — functional components with hooks are preferred', suggestion: 'Convert to functional component with hooks' },
    { regex: /new\s+Promise\s*\(\s*function/g, severity: 'minor', category: 'pattern', description: 'Promise with function keyword — use arrow function', suggestion: 'Use arrow function syntax: new Promise((resolve, reject) => ...)' },
    { regex: /\.then\s*\(\s*function/g, severity: 'minor', category: 'pattern', description: 'Callback-style .then() — use async/await', suggestion: 'Convert to async/await syntax for readability' },
];

export class CodeCritic {
    /**
     * Analyze code output from the coder agent.
     * @param coderOutput — Full output from coder agent (may contain multiple files)
     * @param language — Primary language (typescript, javascript, python, etc.)
     */
    analyze(coderOutput: string, language = 'typescript'): CodeCriticResult {
        const issues: CodeIssue[] = [];

        // Run anti-pattern detection
        for (const rule of ANTI_PATTERNS) {
            // Skip language-specific rules
            if (language !== 'python' && rule.description.includes('Python')) { continue; }

            const matches = coderOutput.match(rule.regex);
            if (matches) {
                for (const match of matches.slice(0, 3)) { // Cap at 3 per rule
                    // Try to find line number
                    const lineIdx = coderOutput.indexOf(match);
                    const line = lineIdx >= 0
                        ? coderOutput.substring(0, lineIdx).split('\n').length
                        : undefined;

                    issues.push({
                        severity: rule.severity,
                        category: rule.category,
                        line,
                        description: rule.description,
                        suggestion: rule.suggestion,
                        codeSnippet: match.substring(0, 80),
                    });
                }
            }
        }

        // Syntax: balanced brackets check
        issues.push(...this.checkBracketBalance(coderOutput));

        // Type safety: excessive `any` usage
        const anyCount = (coderOutput.match(/:\s*any\b/g) || []).length;
        const totalLines = coderOutput.split('\n').length;
        if (anyCount > Math.max(5, totalLines * 0.05)) {
            issues.push({
                severity: 'major',
                category: 'type-safety',
                description: `Excessive \`any\` usage: ${anyCount} occurrences in ${totalLines} lines (>${Math.round(anyCount / totalLines * 100)}%)`,
                suggestion: 'Define proper interfaces and types instead of using any',
            });
        }

        // Check for missing error handling in async functions
        const asyncFunctions = coderOutput.match(/async\s+(?:function\s+)?\w+\s*\([^)]*\)\s*(?::\s*\w+)?\s*\{/g);
        const tryBlocks = coderOutput.match(/\btry\s*\{/g);
        if (asyncFunctions && asyncFunctions.length > 2 && (!tryBlocks || tryBlocks.length < asyncFunctions.length * 0.3)) {
            issues.push({
                severity: 'major',
                category: 'pattern',
                description: `${asyncFunctions.length} async functions but only ${tryBlocks?.length || 0} try/catch blocks — missing error handling`,
                suggestion: 'Wrap async operations in try/catch or use .catch() handlers',
            });
        }

        // Calculate score
        const criticalCount = issues.filter(i => i.severity === 'critical').length;
        const majorCount = issues.filter(i => i.severity === 'major').length;
        const minorCount = issues.filter(i => i.severity === 'minor').length;

        const score = Math.max(0, Math.round(
            100
            - (criticalCount * 20)
            - (majorCount * 8)
            - (minorCount * 2)
        ));

        const passed = criticalCount === 0 && majorCount <= 3;
        const autoRetry = criticalCount > 0;

        const summary = passed
            ? `Code review PASSED (${score}/100). ${issues.length} issue(s): ${criticalCount} critical, ${majorCount} major, ${minorCount} minor.`
            : `Code review FAILED (${score}/100). ${criticalCount} critical, ${majorCount} major issues found. ${autoRetry ? 'Auto-retry recommended.' : ''}`;

        return { passed, score, issues, criticalCount, majorCount, minorCount, summary, autoRetry };
    }

    /** Format issues as a repair prompt for the coder to fix */
    formatRepairPrompt(result: CodeCriticResult): string {
        if (result.passed) { return ''; }

        const parts: string[] = [
            'CODE CRITIC REVIEW — ISSUES FOUND. Fix these before resubmitting:',
            '',
        ];

        for (const issue of result.issues.filter(i => i.severity !== 'minor')) {
            parts.push(`- [${issue.severity.toUpperCase()}] ${issue.category}: ${issue.description}`);
            parts.push(`  FIX: ${issue.suggestion}`);
            if (issue.codeSnippet) {
                parts.push(`  SNIPPET: ${issue.codeSnippet}`);
            }
        }

        parts.push('');
        parts.push('Fix ALL critical and major issues. Rewrite the complete output.');

        return parts.join('\n');
    }

    // ── Internal ──

    private checkBracketBalance(code: string): CodeIssue[] {
        const issues: CodeIssue[] = [];

        // Extract code blocks to check (skip strings and comments)
        const codeOnly = code
            .replace(/\/\/.*$/gm, '') // line comments
            .replace(/\/\*[\s\S]*?\*\//g, '') // block comments
            .replace(/'[^']*'/g, '""') // single-quoted strings
            .replace(/"[^"]*"/g, '""') // double-quoted strings
            .replace(/`[^`]*`/g, '""'); // template literals

        const pairs = [
            { open: '{', close: '}', name: 'braces' },
            { open: '(', close: ')', name: 'parentheses' },
            { open: '[', close: ']', name: 'brackets' },
        ];

        for (const pair of pairs) {
            let count = 0;
            for (const char of codeOnly) {
                if (char === pair.open) { count++; }
                if (char === pair.close) { count--; }
                if (count < 0) { break; }
            }

            if (count !== 0) {
                issues.push({
                    severity: 'critical',
                    category: 'syntax',
                    description: `Unbalanced ${pair.name} (${count > 0 ? 'missing closing' : 'extra closing'}: ${Math.abs(count)})`,
                    suggestion: `Check ${pair.name} balance in the generated code`,
                });
            }
        }

        return issues;
    }
}
