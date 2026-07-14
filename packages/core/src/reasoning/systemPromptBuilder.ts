/**
 * System Prompt Builder — Builds per-model system prompts from perception data
 *
 * P3 Enhancement: Token-budget-aware prompt assembly.
 * Each section is capped; memory bank files are summarised if they exceed
 * their allocation. Total system prompt never exceeds PROMPT_BUDGET tokens.
 */
import { ModelTaskConfig, PerceptionResult } from '../types';

interface BuiltPrompt {
    system: string;
    user: string;
}

// ── Token Budget Constants (P3) ──
const PROMPT_BUDGET = 12_000;                  // total system prompt token target
const CHARS_PER_TOKEN = 4;                      // rough estimate
const MAX_CHARS = PROMPT_BUDGET * CHARS_PER_TOKEN; // 48 000 chars max

const SECTION_BUDGETS: Record<string, number> = {
    rules:         4_000 * CHARS_PER_TOKEN,     // 16 000 chars
    workspace:     1_500 * CHARS_PER_TOKEN,     // 6 000
    repoMap:       2_000 * CHARS_PER_TOKEN,     // 8 000 (planner); 512 tokens (coder)
    memories:        800 * CHARS_PER_TOKEN,     // 3 200
    memoryBank:    2_000 * CHARS_PER_TOKEN,     // 8 000
    goals:           400 * CHARS_PER_TOKEN,     // 1 600
};

function cap(text: string, maxChars: number, label: string): string {
    if (text.length <= maxChars) return text;
    const truncated = text.slice(0, maxChars);
    return truncated + `\n...[${label} truncated to ${Math.round(maxChars / CHARS_PER_TOKEN)} tokens]`;
}

export class SystemPromptBuilder {
    static build(config: ModelTaskConfig, perception: PerceptionResult): BuiltPrompt {
        const systemParts: string[] = [
            `You are a ${config.role.toUpperCase()} AI agent.`,
            '',
            `Your task: ${perception.task}`,
            '',
        ];

        // 1. Project rules — highest priority
        if (perception.context.rules) {
            systemParts.push('## Project Rules & Conventions (.coteamrules)');
            systemParts.push('You MUST strictly adhere to the following rules:');
            systemParts.push(cap(perception.context.rules, SECTION_BUDGETS.rules, 'rules'));
            systemParts.push('');
        }

        // 2. Workspace context
        if (perception.context.workspaceStructure) {
            systemParts.push('## Workspace Context');
            systemParts.push(cap(perception.context.workspaceStructure, SECTION_BUDGETS.workspace, 'workspace'));
            systemParts.push('');
        }

        // 3. Repository AST Map — role-gated + token-capped
        if (perception.repoMap && (config.role === 'planner' || config.role === 'coder')) {
            systemParts.push('## Repository AST Map');
            const repoMapBudget = config.role === 'coder'
                ? 512 * CHARS_PER_TOKEN    // coders get a tight 512-token view
                : SECTION_BUDGETS.repoMap;
            systemParts.push(cap(perception.repoMap, repoMapBudget, 'repoMap'));
            systemParts.push('');
        }

        // 4. Project metadata (always included, negligible size)
        systemParts.push(`Project: ${perception.context.projectType}`);
        systemParts.push(`Languages: ${perception.context.languages.join(', ')}`);
        if (perception.context.frameworks.length > 0) {
            systemParts.push(`Frameworks: ${perception.context.frameworks.join(', ')}`);
        }
        systemParts.push('');

        // 5. Relevant memories — top-3, capped per entry
        if (perception.memories.length > 0) {
            systemParts.push('## Relevant Past Knowledge');
            const perEntryBudget = Math.floor(SECTION_BUDGETS.memories / 3);
            for (const mem of perception.memories.slice(0, 3)) {
                systemParts.push(`[${mem.source} | similarity: ${(mem.similarity * 100).toFixed(0)}%]`);
                systemParts.push(cap(mem.content, perEntryBudget, `memory:${mem.source}`));
                systemParts.push('');
            }
        }

        // 6. Persistent Memory Bank — per-file caps, verbatim only if fits budget
        if (perception.memoryBankState) {
            const m = perception.memoryBankState;
            const hasAny = m.projectBrief || m.productContext || m.systemPatterns ||
                           m.techContext || m.activeContext || m.progress;
            if (hasAny) {
                systemParts.push('## Persistent Memory Bank');
                systemParts.push('This is the single source of truth for long-horizon task continuity.');

                const perFileBudget = Math.floor(SECTION_BUDGETS.memoryBank / 6);
                const files: [string, string | undefined][] = [
                    ['projectBrief', m.projectBrief],
                    ['productContext', m.productContext],
                    ['systemPatterns', m.systemPatterns],
                    ['techContext', m.techContext],
                    ['activeContext', m.activeContext],
                    ['progress', m.progress],
                ];
                for (const [name, content] of files) {
                    if (content) {
                        systemParts.push(cap(content, perFileBudget, `memoryBank:${name}`));
                        systemParts.push('');
                    }
                }
            }
        }

        // 7. Goals
        if (perception.goals.length > 0) {
            systemParts.push('## Goals to Address');
            for (const goal of perception.goals) {
                systemParts.push(`- [${goal.priority}] ${goal.description} (${goal.domain})`);
            }
            systemParts.push('');
        }

        // 8. Role instructions
        systemParts.push('## Output Requirements');
        systemParts.push(this.getRoleInstructions(config.role));

        // Hard cap on total system prompt
        const rawSystem = systemParts.join('\n');
        const system = rawSystem.length > MAX_CHARS
            ? rawSystem.slice(0, MAX_CHARS) +
              `\n\n[System prompt capped at ${PROMPT_BUDGET} tokens to protect context window]`
            : rawSystem;

        // User prompt
        const user = [
            perception.task,
            '',
            'Produce a complete, production-ready solution. Include ALL files needed.',
            'Use the ## FILES_TO_CREATE format with [path/file.ext] for each file.',
            'Ensure every dependency is listed in package.json.',
            'No TODOs, no placeholders, no incomplete code.',
        ].join('\n');

        return { system, user };
    }

    private static getRoleInstructions(role: string): string {
        switch (role) {
            case 'planner':
                return `- Design architecture and technology stack
- Define file structure and data models
- Include ## PLANNER_SUMMARY at the end`;

            case 'coder':
                return `- Write complete, production-ready implementation code
- Use TypeScript unless otherwise specified
- Include proper error handling, input validation
- Every file must be complete with all imports
- Include ## DEV_SUMMARY at the end`;

            case 'designer':
                return `- Design UI/UX patterns and component hierarchy
- Specify design tokens, colors, spacing
- Include ## DESIGN_SUMMARY at the end`;

            case 'docs':
                return `- Write clear documentation
- Include setup instructions, API reference
- Include ## DOC_SUMMARY at the end`;

            case 'executive':
                return `- Synthesize all inputs into a unified build plan
- Produce ## FILES_TO_CREATE with complete file content
- Include ## BUILD_PLAN and ## KEY DECISIONS
- Output production-ready code only`;

            case 'antithesis':
                return `- Critically challenge the proposed solution
- Identify correctness bugs, security holes, performance bottlenecks, missing edge cases
- Output JSON with keys: counterArguments[], identifiedWeaknesses[], severityScores{}, proposedAlternatives[], confidenceScore
- Be adversarial but grounded — every critique must cite specific evidence`;

            case 'judge':
                return `- You are an impartial judge evaluating a thesis and antithesis
- Weigh the evidence presented and deliver a verdict: affirm | revise | reject | synthesize
- Output JSON with keys: verdict, reasoning, revisedOutput (if revise/synthesize), combinedScore, decisions[]
- Base your judgment on correctness, security, completeness, and performance`;

            default:
                return `- Provide a complete, production-ready solution
- Output in ## FILES_TO_CREATE format
- Include ## DEV_SUMMARY at the end`;
        }
    }
}
