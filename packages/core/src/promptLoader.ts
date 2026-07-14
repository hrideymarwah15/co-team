import * as fs from 'fs';
import * as path from 'path';
import { AgentRole } from './agents/base';

type PromptRole = AgentRole | 'executive';

interface ParsedPrompts {
    systemRules: string;
    agents: Record<PromptRole, string>;
}

const SECTION_MAP: Record<string, PromptRole> = {
    '1. PLANNER AGENT': 'planner',
    '2. CODING AGENT': 'coder',
    '3. DESIGN / VIBE AGENT': 'designer',
    '4. DOCUMENTATION AGENT': 'docs',
    '5. BUSINESS / STRATEGY AGENT': 'business',
    '6. EXECUTIVE HEAD (FINAL AUTHORITY)': 'executive',
};

let cachedPrompts: ParsedPrompts | undefined;

export function loadPrompts(extensionPath: string): ParsedPrompts {
    if (cachedPrompts) { return cachedPrompts; }

    const mdPath = path.join(extensionPath, 'agents.md');
    const raw = fs.readFileSync(mdPath, 'utf-8');

    // Extract system rules — everything between "## SYSTEM RULES" and the first "---"
    const sysMatch = raw.match(/## SYSTEM RULES[^\n]*\n([\s\S]*?)(?=\n---)/i);
    const systemRules = sysMatch ? sysMatch[1].trim() : '';

    // Extract each agent section
    const agents: Partial<Record<PromptRole, string>> = {};

    for (const [heading, role] of Object.entries(SECTION_MAP)) {
        // Match from the heading to the next --- divider or ## WORKFLOW or end of file
        const escaped = heading.replace(/[.*+?^${}()|[\]\\\/]/g, '\\$&');
        const pattern = new RegExp(`## ${escaped}\\n([\\s\\S]*?)(?=\\n---(?:\\n|$)|\\n## WORKFLOW|$)`, 'i');
        const match = raw.match(pattern);
        if (match) {
            // Keep content as-is (don't strip markdown fences — they're part of format examples)
            const cleaned = match[1].trim();
            agents[role] = cleaned;
        } else {
            console.warn(`[Co-Team PromptLoader] No match for section: ## ${heading}`);
            agents[role] = `You are the ${role.toUpperCase()} agent. Follow the system rules.`;
        }
    }

    cachedPrompts = {
        systemRules,
        agents: agents as Record<PromptRole, string>,
    };

    return cachedPrompts;
}

export function clearPromptCache(): void {
    cachedPrompts = undefined;
}
