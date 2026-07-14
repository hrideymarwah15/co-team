import * as fs from 'fs/promises';
import * as path from 'path';
import { existsSync } from 'fs';
import { ModelRouter } from '../providers/router';
import { LLMResponse } from '../providers/types';
import { CommandExecutor, CommandResult } from '../executor/commandExecutor';
import { getWorkspaceRoot } from '../platform';

export interface DebugIssue {
    file: string;
    line: number;
    column?: number;
    message: string;
    type: 'error' | 'warning' | 'test-failure';
}

export interface DebugPatch {
    file: string;
    searchText: string;
    replaceText: string;
    explanation: string;
}

export interface DebugResult {
    iteration: number;
    issues: DebugIssue[];
    patches: DebugPatch[];
    fixed: boolean;
    summary: string;
    totalLatencyMs: number;
}

export interface AutoDebugResult {
    iterations: DebugResult[];
    allFixed: boolean;
    totalIssuesFound: number;
    totalIssuesFixed: number;
    summary: string;
}

const MAX_DEBUG_ITERATIONS = 3;

const DEBUG_PROMPT = `You are an AUTO-DEBUG ENGINE. You receive build/test errors and must produce EXACT fixes.

For each error, provide a fix in this EXACT format:

## PATCH
FILE: <relative file path>
SEARCH:
\`\`\`
<exact text to find in the file>
\`\`\`
REPLACE:
\`\`\`
<exact replacement text>
\`\`\`
EXPLANATION: <why this fix is correct>

Rules:
- SEARCH text must be an EXACT match of the current file content (including whitespace)
- Provide enough context in SEARCH to uniquely identify the location
- Fix the ROOT CAUSE, not just the symptom
- If multiple errors share a root cause, fix the cause once
- Do NOT introduce new issues with your fix`;

export class AutoDebugEngine {
    private cmdExecutor: CommandExecutor;

    constructor(private router: ModelRouter, private workspaceRoot?: string) {
        this.cmdExecutor = new CommandExecutor();
    }

    private getRootPath(): string {
        return getWorkspaceRoot() || process.cwd();
    }

    /**
     * Run the auto-debug loop.
     * @param buildCommand Command to run for build verification (e.g., "npx tsc --noEmit")
     * @param testCommand Optional test command (e.g., "npm test")
     * @param fileContents Map of file path → content for context
     */
    async debug(
        buildCommand: string,
        testCommand?: string,
        fileContents?: Map<string, string>,
    ): Promise<AutoDebugResult> {
        const iterations: DebugResult[] = [];
        let totalFixed = 0;
        let totalFound = 0;

        for (let i = 0; i < MAX_DEBUG_ITERATIONS; i++) {
            const startMs = Date.now();

            // Step 1: Run build
            const buildResult = await this.cmdExecutor.execute(buildCommand);
            const issues = this.parseErrors(buildResult);

            // Step 2: Run tests if build succeeded
            if (testCommand && buildResult.exitCode === 0) {
                const testResult = await this.cmdExecutor.execute(testCommand);
                issues.push(...this.parseTestFailures(testResult));
            }

            totalFound += issues.length;

            // If no errors, we're done
            if (issues.length === 0) {
                iterations.push({
                    iteration: i + 1,
                    issues: [],
                    patches: [],
                    fixed: true,
                    summary: 'Build and tests passed successfully',
                    totalLatencyMs: Date.now() - startMs,
                });
                break;
            }

            // Step 3: Ask LLM for fixes
            const patches = await this.requestFixes(issues, fileContents);

            // Step 4: Apply patches
            const applied = await this.applyPatches(patches);
            totalFixed += applied;

            iterations.push({
                iteration: i + 1,
                issues,
                patches,
                fixed: issues.length === 0,
                summary: `Found ${issues.length} issues, generated ${patches.length} patches, applied ${applied}`,
                totalLatencyMs: Date.now() - startMs,
            });

            // If no patches generated, stop trying
            if (patches.length === 0) { break; }
        }

        const lastIteration = iterations[iterations.length - 1];
        const allFixed = lastIteration?.fixed || false;

        return {
            iterations,
            allFixed,
            totalIssuesFound: totalFound,
            totalIssuesFixed: totalFixed,
            summary: allFixed
                ? `All issues resolved in ${iterations.length} iteration(s)`
                : `${totalFound - totalFixed} issues remain after ${iterations.length} iteration(s)`,
        };
    }

    /**
     * Parse TypeScript/build errors from command output.
     */
    private parseErrors(result: CommandResult): DebugIssue[] {
        const issues: DebugIssue[] = [];
        const errorOutput = result.stderr || result.stdout;

        // TypeScript error format: src/file.ts(10,5): error TS2345: ...
        const tsErrorRegex = /^(.+?)\((\d+),(\d+)\):\s*error\s+TS\d+:\s*(.+)$/gm;
        let match: RegExpExecArray | null;
        while ((match = tsErrorRegex.exec(errorOutput)) !== null) {
            issues.push({
                file: match[1].trim(),
                line: parseInt(match[2], 10),
                column: parseInt(match[3], 10),
                message: match[4].trim(),
                type: 'error',
            });
        }

        // Generic error format: ERROR in ./src/file.ts Line X: message
        const genericRegex = /(?:error|ERROR)\s+(?:in\s+)?\.?\/?(.+?)\s+(?:Line\s+)?(\d+)(?::\d+)?:?\s*(.+)/gm;
        while ((match = genericRegex.exec(errorOutput)) !== null) {
            const file = match[1].trim();
            // Avoid duplicates from TS errors
            if (!issues.some(i => i.file === file && i.line === parseInt(match![2], 10))) {
                issues.push({
                    file,
                    line: parseInt(match[2], 10),
                    message: match[3].trim(),
                    type: 'error',
                });
            }
        }

        return issues.slice(0, 20); // Cap at 20 errors
    }

    /**
     * Parse test failures from command output.
     */
    private parseTestFailures(result: CommandResult): DebugIssue[] {
        const issues: DebugIssue[] = [];
        if (result.exitCode === 0) { return issues; }

        const output = result.stdout + '\n' + result.stderr;

        // Jest/Vitest failure format: FAIL src/file.test.ts
        const failRegex = /FAIL\s+(.+\.(?:test|spec)\.\w+)/gm;
        let match: RegExpExecArray | null;
        while ((match = failRegex.exec(output)) !== null) {
            issues.push({
                file: match[1].trim(),
                line: 0,
                message: `Test suite failed: ${match[1]}`,
                type: 'test-failure',
            });
        }

        // Individual test failure: ● test name
        const testRegex = /●\s+(.+?)(?:\n\s+(.+))?/gm;
        while ((match = testRegex.exec(output)) !== null) {
            issues.push({
                file: '',
                line: 0,
                message: `Test failed: ${match[1].trim()}${match[2] ? ' — ' + match[2].trim() : ''}`,
                type: 'test-failure',
            });
        }

        return issues.slice(0, 10);
    }

    /**
     * Request fix patches from the LLM.
     */
    private async requestFixes(issues: DebugIssue[], fileContents?: Map<string, string>): Promise<DebugPatch[]> {
        const issueText = issues.map(i =>
            `- [${i.type}] ${i.file}:${i.line}${i.column ? ':' + i.column : ''} — ${i.message}`
        ).join('\n');

        let fileContext = '';
        if (fileContents) {
            // Include relevant files
            const relevantFiles = new Set(issues.map(i => i.file).filter(Boolean));
            for (const file of relevantFiles) {
                const content = fileContents.get(file);
                if (content) {
                    fileContext += `\n--- ${file} ---\n${content.substring(0, 3000)}\n`;
                }
            }
        }

        const prompt = `${DEBUG_PROMPT}

ERRORS TO FIX:
\n${issueText}
${fileContext ? '\nRELEVANT FILE CONTENTS:\n' + fileContext : ''}

Provide patches to fix these errors. Be precise with SEARCH text.`;

        try {
            const response: LLMResponse = await this.router.send(
                [{ role: 'user', content: prompt }],
                'critic',
                { maxTokens: 4096, temperature: 0.1 },
            );

            return this.parsePatches(response.text);
        } catch (err: any) {
            console.error('[AutoDebug] LLM fix request failed:', err.message);
            return [];
        }
    }

    /**
     * Parse patches from LLM output.
     */
    private parsePatches(text: string): DebugPatch[] {
        const patches: DebugPatch[] = [];
        const patchRegex = /## PATCH\s*\nFILE:\s*(.+?)\s*\nSEARCH:\s*\n```\n?([\s\S]*?)\n?```\s*\nREPLACE:\s*\n```\n?([\s\S]*?)\n?```\s*\nEXPLANATION:\s*(.+)/gi;

        let match: RegExpExecArray | null;
        while ((match = patchRegex.exec(text)) !== null) {
            patches.push({
                file: match[1].trim(),
                searchText: match[2],
                replaceText: match[3],
                explanation: match[4].trim(),
            });
        }

        return patches;
    }

    /**
     * Apply patches to files in the workspace.
     */
    private async applyPatches(patches: DebugPatch[]): Promise<number> {
        const rootPath = this.getRootPath();
        if (!rootPath || !existsSync(rootPath)) { return 0; }

        let applied = 0;
        for (const patch of patches) {
            try {
                const fileUri = path.join(rootPath, patch.file);
                const content = await fs.readFile(fileUri, 'utf-8');

                if (content.includes(patch.searchText)) {
                    const newContent = content.replace(patch.searchText, patch.replaceText);
                    await fs.writeFile(fileUri, newContent, 'utf-8');
                    applied++;
                } else {
                    console.warn(`[AutoDebug] SEARCH text not found in ${patch.file}`);
                }
            } catch (err: any) {
                console.warn(`[AutoDebug] Failed to apply patch to ${patch.file}:`, err.message);
            }
        }

        return applied;
    }
}
