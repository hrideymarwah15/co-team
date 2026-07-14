// EXPLANATION: Improved performance and readability by caching the results of repetitive array operations.

import { AgentResult } from '../agents/base';
import { ModelRouter } from '../providers/router';
import { Compressor } from '../context/compressor';
import { loadPrompts } from '../promptLoader';

const QUALITY_ENFORCEMENT = `
MANDATORY OUTPUT RULES:
1. You MUST output a ## FILES_TO_CREATE section.
2. Each file starts with [relative/path] on its own line — NEVER use markdown ### headings or code fences to denote files.
   CORRECT: [src/index.ts] then raw file content on the next line.
   WRONG: ### src/index.ts or code-fenced blocks per file.
3. Every file must be COMPLETE. No "// TODO", no "// implement here", no ellipsis.
4. package.json MUST list EVERY dependency imported in ANY file.
5. Use TypeScript (.ts/.tsx) unless the user explicitly asks for JavaScript.
6. React: use createRoot from react-dom/client. NEVER use ReactDOM.render.
7. Express: ALWAYS include cors, helmet, express-rate-limit middleware + error handler.
8. OpenAI: use "new OpenAI()" from openai v4+. NEVER use Configuration/OpenAIApi.
9. Stripe: use PaymentIntents API. NEVER use Charges API.
10. All secrets via process.env. Include .env.example with placeholder values.
11. Include .gitignore with node_modules/, dist/, .env, *.log.
12. Include README.md with setup instructions.
13. Component names in imports MUST match their export names.
14. Every API endpoint called by frontend MUST exist in backend code.
15. Use modern ES2022+ syntax: optional chaining, nullish coalescing, async/await.

FORMAT EXAMPLE:
## FILES_TO_CREATE

[package.json]
{
  "name": "my-app",
  "dependencies": { "express": "^4.21.0" }
}

[src/index.ts]
import express from 'express';
const app = express();
app.listen(3000);
`;

export class Executive {
    private prompts: ReturnType<typeof loadPrompts>;

    constructor(
        private extensionPath: string,
        private router: ModelRouter,
    ) {
        this.prompts = loadPrompts(this.extensionPath); // Cache prompts on initialization
    }

    async summarize(task: string, results: AgentResult[], modelOverride?: string): Promise<string> {
        const agentSummaries: string[] = [];
        let coderFull = '';
        let plannerFull = '';
        const otherOutputs: string[] = [];

        for (const r of results) {
            switch (r.role) {
                case 'coder':
                    coderFull = `<coder_output>\n${r.output}\n</coder_output>`;
                    break;
                case 'planner':
                    plannerFull = `<planner_output>\n${Compressor.compressAgentOutput(r.output, 500)}\n</planner_output>`;
                    break;
                default:
                    otherOutputs.push(`<${r.role}_summary>\n${Compressor.compressAgentOutput(r.output, 300)}\n</${r.role}_summary>`);
            }
            agentSummaries.push(`
### ${r.role.toUpperCase()} AGENT
${r.summaryKey}: ${r.executiveSummary}
Key Insights: ${r.keyInsights.join(' | ') || 'None'}
            `);
        }

        const prompt = `${this.prompts.systemRules}

${this.prompts.agents.executive}

${QUALITY_ENFORCEMENT}

TASK: "${task}"

--- AGENT SUMMARIES ---
${agentSummaries.join('\n')}

--- PLANNER OUTPUT (file structure + tech decisions) ---
${plannerFull}

--- CODER FULL OUTPUT (primary source for FILES_TO_CREATE) ---
${coderFull}

--- OTHER AGENT OUTPUTS ---
${otherOutputs.join('\n\n')}

NOW: Produce ## BUILD_PLAN then ## FILES_TO_CREATE with EVERY file needed. Be decisive. Ship it.`;

        const sendOpts: { maxTokens: number; preferredModel?: string } = { maxTokens: 8192 };
        if (modelOverride && modelOverride !== 'auto') {
            sendOpts.preferredModel = modelOverride;
        }

        const response = await this.router.send(
            [{ role: 'user', content: prompt }],
            'executive',
            sendOpts,
        );

        return response.text;
    }

    async turboSynthesize(task: string, workspaceContext?: string): Promise<string> {
        const contextBlock = workspaceContext ? `\n--- WORKSPACE CONTEXT ---\n${workspaceContext}\n` : '';

        const prompt = `${this.prompts.systemRules}

You are the EXECUTIVE AI. The user wants you to directly plan, code, and ship.
No other agents are involved — you handle everything in ONE pass.

${this.prompts.agents.executive}

${QUALITY_ENFORCEMENT}
${contextBlock}
TASK: "${task}"

INSTRUCTIONS:
1. First decide on technology stack and file structure.
2. Then produce ## BUILD_PLAN with folder structure.
3. Then produce ## FILES_TO_CREATE with EVERY file. Each file starts with [path].
4. Include package.json, tsconfig.json (if TS), .gitignore, .env.example, README.md.
5. Every file must contain COMPLETE, production-ready code. No placeholders.
6. Use latest stable API versions. No deprecated patterns.
7. Express apps: cors + helmet + rate-limit + error handler.
8. React apps: createRoot, functional components, proper state management.
Ship it now.`;

        // Route as 'executive' — let the router decide provider based on mode.
        // Do NOT hardcode preferredModel — let the router decide.
        const response = await this.router.send(
            [{ role: 'user', content: prompt }],
            'executive',
            { maxTokens: 8192 },
        );

        return response.text;
    }
}