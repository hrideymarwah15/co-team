/**
 * Feedback & Analysis Loop — Self-Correcting Error Resolution
 * 
 * Detects errors in agent outputs and executor results, then:
 * 1. Classifies error type (syntax, missing import, broken reference, empty output)
 * 2. Builds corrective context with specific error details
 * 3. Re-runs failed agents with error feedback injected
 * 4. Validates fixes before accepting
 * 5. Tracks error patterns for learning engine
 * 
 * Max 3 correction iterations per pipeline run.
 */
import { AgentResult, AgentRole } from '../agents/base';
import { ExecutionResult } from '../executor/executor';
import { Compressor } from '../context/compressor';

export type ErrorType = 'syntax' | 'missing_section' | 'empty_output' | 'invalid_format'
    | 'missing_import' | 'missing_dependency' | 'broken_reference' | 'executor_failure'
    | 'quality_low' | 'hallucination';

export interface DetectedError {
    type: ErrorType;
    severity: 'critical' | 'warning' | 'info';
    source: string;        // agent role or 'executor'
    message: string;
    context?: string;      // relevant code/output snippet
    fixHint?: string;      // suggestion for the retry
}

export interface FeedbackResult {
    errors: DetectedError[];
    qualityScore: number;    // 0-100
    needsRetry: boolean;
    retryAgents: AgentRole[];
    correctionContext: string;
    iteration: number;
}

export interface ValidationRule {
    name: string;
    check: (output: string, role: AgentRole) => DetectedError | null;
}

const REQUIRED_SECTIONS: Record<AgentRole, string[]> = {
    planner: ['PLANNER_SUMMARY'],
    coder: ['DEV_SUMMARY'],
    designer: ['DESIGN_SUMMARY'],
    docs: ['DOC_SUMMARY'],
    business: ['BIZ_SUMMARY'],
};

const CODE_PATTERNS = {
    imports: /^import\s+/m,
    exports: /^export\s+/m,
    functions: /(?:function|const|let|class|interface|type)\s+\w+/,
    reactDeprecated: /ReactDOM\.render\s*\(/,
    openaiDeprecated: /new\s+(?:Configuration|OpenAIApi)\s*\(/,
    todoPlaceholder: /\/\/\s*(?:TODO|FIXME|HACK|implement|add logic here)/i,
    hardcodedSecret: /(?:api[_-]?key|secret|password|token)\s*[:=]\s*['"][^'"]{8,}['"]/i,
    emptyFunction: /\{\s*\}\s*$/m,
};

export class FeedbackLoop {
    static readonly MAX_ITERATIONS = 3;

    /** Analyze all agent outputs + executor result for errors */
    static analyze(
        agentResults: AgentResult[],
        executionResult: ExecutionResult,
        executiveOutput: string,
        iteration: number = 0,
    ): FeedbackResult {
        const errors: DetectedError[] = [];

        // 1. Validate each agent output
        for (const result of agentResults) {
            errors.push(...this.validateAgentOutput(result));
        }

        // 2. Validate executive output
        errors.push(...this.validateExecutiveOutput(executiveOutput));

        // 3. Validate executor results
        errors.push(...this.validateExecution(executionResult));

        // 4. Cross-validate consistency
        errors.push(...this.crossValidate(agentResults, executiveOutput));

        // 5. Calculate quality score
        const qualityScore = this.calculateQuality(errors, agentResults, executionResult);

        // 6. Determine if retry is needed
        const criticalErrors = errors.filter(e => e.severity === 'critical');
        const needsRetry = criticalErrors.length > 0 && iteration < this.MAX_ITERATIONS;

        // 7. Identify which agents need re-running
        const retryAgents = this.identifyRetryAgents(criticalErrors);

        // 8. Build correction context for retry
        const correctionContext = needsRetry
            ? this.buildCorrectionContext(errors, iteration)
            : '';

        return {
            errors,
            qualityScore,
            needsRetry,
            retryAgents,
            correctionContext,
            iteration,
        };
    }

    /** Validate a single agent's output */
    private static validateAgentOutput(result: AgentResult): DetectedError[] {
        const errors: DetectedError[] = [];
        const { role, output } = result;

        // Empty or very short output
        if (!output || output.trim().length < 50) {
            errors.push({
                type: 'empty_output',
                severity: 'critical',
                source: role,
                message: `${role} agent produced empty or insufficient output (${output?.length || 0} chars)`,
                fixHint: `Re-run ${role} agent with clearer task description`,
            });
            return errors; // No point checking further
        }

        // Missing required summary section
        const requiredSections = REQUIRED_SECTIONS[role] || [];
        for (const section of requiredSections) {
            if (!output.includes(section)) {
                errors.push({
                    type: 'missing_section',
                    severity: 'warning',
                    source: role,
                    message: `${role} output missing required section: ## ${section}`,
                    fixHint: `Include ## ${section} section with 2-3 sentence summary`,
                });
            }
        }

        // Coder-specific validations
        if (role === 'coder') {
            // Check for deprecated patterns
            if (CODE_PATTERNS.reactDeprecated.test(output)) {
                errors.push({
                    type: 'quality_low',
                    severity: 'critical',
                    source: 'coder',
                    message: 'Uses deprecated ReactDOM.render() — must use createRoot()',
                    context: output.match(/ReactDOM\.render.{0,80}/)?.[0],
                    fixHint: 'Replace ReactDOM.render with createRoot from react-dom/client',
                });
            }
            if (CODE_PATTERNS.openaiDeprecated.test(output)) {
                errors.push({
                    type: 'quality_low',
                    severity: 'critical',
                    source: 'coder',
                    message: 'Uses deprecated OpenAI Configuration/OpenAIApi — must use new OpenAI()',
                    fixHint: 'Use "import OpenAI from \'openai\'" and "new OpenAI()" from openai v4+',
                });
            }
            if (CODE_PATTERNS.todoPlaceholder.test(output)) {
                errors.push({
                    type: 'quality_low',
                    severity: 'critical',
                    source: 'coder',
                    message: 'Output contains TODO/placeholder comments — code must be complete',
                    fixHint: 'Replace all TODO/placeholder comments with actual implementation',
                });
            }
            if (CODE_PATTERNS.hardcodedSecret.test(output)) {
                errors.push({
                    type: 'quality_low',
                    severity: 'critical',
                    source: 'coder',
                    message: 'Hardcoded secret/API key detected — use environment variables',
                    fixHint: 'Replace hardcoded secrets with process.env.VARIABLE_NAME',
                });
            }
        }

        return errors;
    }

    /** Validate executive output */
    private static validateExecutiveOutput(output: string): DetectedError[] {
        const errors: DetectedError[] = [];

        if (!output || output.trim().length < 100) {
            errors.push({
                type: 'empty_output',
                severity: 'critical',
                source: 'executive',
                message: 'Executive produced insufficient output',
                fixHint: 'Re-run executive synthesis with all agent outputs',
            });
            return errors;
        }

        // Must have FILES_TO_CREATE
        if (!/FILES_TO_CREATE/i.test(output)) {
            errors.push({
                type: 'missing_section',
                severity: 'critical',
                source: 'executive',
                message: 'Executive output missing FILES_TO_CREATE section',
                fixHint: 'Include ## FILES_TO_CREATE with [path/file] blocks',
            });
        }

        // Check for file blocks
        const fileBlocks = output.match(/\[[\w\-./]+\.\w+\]/g);
        if (!fileBlocks || fileBlocks.length === 0) {
            errors.push({
                type: 'invalid_format',
                severity: 'critical',
                source: 'executive',
                message: 'No [file.ext] blocks found in executive output',
                fixHint: 'Each file must start with [relative/path/file.ext] on its own line',
            });
        }

        // Check for package.json reference when code files exist
        const hasCodeFiles = /\[[\w\-./]+\.(?:ts|tsx|js|jsx)\]/.test(output);
        const hasPackageJson = /\[package\.json\]/.test(output);
        if (hasCodeFiles && !hasPackageJson) {
            errors.push({
                type: 'missing_dependency',
                severity: 'warning',
                source: 'executive',
                message: 'Code files present but no package.json in FILES_TO_CREATE',
                fixHint: 'Include [package.json] with all required dependencies',
            });
        }

        return errors;
    }

    /** Validate executor results */
    private static validateExecution(result: ExecutionResult): DetectedError[] {
        const errors: DetectedError[] = [];

        if (!result.executed) {
            errors.push({
                type: 'executor_failure',
                severity: 'critical',
                source: 'executor',
                message: 'Executor failed to create files',
                context: result.errors.join('; '),
                fixHint: 'Check file paths are relative, valid, and workspace is writable',
            });
        }

        for (const err of result.errors) {
            errors.push({
                type: 'executor_failure',
                severity: 'warning',
                source: 'executor',
                message: err,
                fixHint: 'Fix file path or content format',
            });
        }

        if (result.files.length === 0 && result.executed) {
            errors.push({
                type: 'executor_failure',
                severity: 'critical',
                source: 'executor',
                message: 'Executor produced 0 files — likely parsing failure',
                fixHint: 'Ensure executive output uses [path/file.ext] format for each file',
            });
        }

        return errors;
    }

    /** Cross-validate consistency between agents */
    private static crossValidate(agentResults: AgentResult[], executiveOutput: string): DetectedError[] {
        const errors: DetectedError[] = [];

        const plannerResult = agentResults.find(r => r.role === 'planner');
        const coderResult = agentResults.find(r => r.role === 'coder');

        // Check if planner mentioned dependencies that coder ignored
        if (plannerResult && coderResult) {
            const plannerDeps = plannerResult.output.match(/["']([a-z@][a-z0-9@/\-._]*)["']/g) || [];
            const coderImports = coderResult.output.match(/from\s+['"]([a-z@][a-z0-9@/\-._]*)['"]|require\(['"]([a-z@][a-z0-9@/\-._]*)['"]\)/g) || [];
            // This is informational, not critical
            if (plannerDeps.length > 0 && coderImports.length === 0) {
                errors.push({
                    type: 'broken_reference',
                    severity: 'info',
                    source: 'cross-validation',
                    message: 'Planner specified dependencies but coder has no imports — possible disconnect',
                });
            }
        }

        return errors;
    }

    /** Calculate overall quality score (0-100) */
    private static calculateQuality(
        errors: DetectedError[],
        agentResults: AgentResult[],
        executionResult: ExecutionResult,
    ): number {
        let score = 100;

        // Deduct for errors
        for (const err of errors) {
            switch (err.severity) {
                case 'critical': score -= 25; break;
                case 'warning': score -= 10; break;
                case 'info': score -= 2; break;
            }
        }

        // Bonus for successful execution
        if (executionResult.executed && executionResult.files.length > 0) {
            score += 5;
        }

        // Bonus for agents that produced summaries
        const withSummaries = agentResults.filter(r => r.executiveSummary.length > 20);
        score += Math.min(withSummaries.length * 3, 15);

        return Math.max(0, Math.min(100, score));
    }

    /** Identify which agents need to be re-run based on errors */
    private static identifyRetryAgents(criticalErrors: DetectedError[]): AgentRole[] {
        const retry = new Set<AgentRole>();

        for (const err of criticalErrors) {
            switch (err.source) {
                case 'coder':
                    retry.add('coder');
                    break;
                case 'planner':
                    retry.add('planner');
                    break;
                case 'designer':
                    retry.add('designer');
                    break;
                case 'docs':
                    retry.add('docs');
                    break;
                case 'business':
                    retry.add('business');
                    break;
                case 'executive':
                case 'executor':
                    // Re-run coder + full pipeline
                    retry.add('coder');
                    break;
            }
        }

        return [...retry];
    }

    /** Build corrective context injection for retry */
    private static buildCorrectionContext(errors: DetectedError[], iteration: number): string {
        const critical = errors.filter(e => e.severity === 'critical');
        const warnings = errors.filter(e => e.severity === 'warning');

        let context = `\n\n⚠️ CORRECTION PASS #${iteration + 1} — ERRORS DETECTED IN PREVIOUS OUTPUT:\n`;

        if (critical.length > 0) {
            context += '\nCRITICAL ERRORS (must fix):\n';
            for (const err of critical) {
                context += `- [${err.source}] ${err.message}`;
                if (err.fixHint) { context += ` → FIX: ${err.fixHint}`; }
                context += '\n';
            }
        }

        if (warnings.length > 0) {
            context += '\nWARNINGS:\n';
            for (const err of warnings.slice(0, 5)) {
                context += `- [${err.source}] ${err.message}\n`;
            }
        }

        context += '\nYou MUST fix ALL critical errors in this output. Do not repeat the same mistakes.\n';

        return context;
    }

    /** Validate a single agent output and return whether it passes */
    static validateAgent(output: string, role: AgentRole): { valid: boolean; errors: DetectedError[] } {
        const mockResult: AgentResult = {
            role,
            output,
            keyInsights: [],
            executiveSummary: '',
            summaryKey: '',
            timestamp: Date.now(),
            tokens: { input: 0, output: 0 },
            model: '',
            provider: '',
            retryCount: 0,
            validationErrors: 0,
        };

        const errors = this.validateAgentOutput(mockResult);
        const critical = errors.filter(e => e.severity === 'critical');
        return { valid: critical.length === 0, errors };
    }
}
