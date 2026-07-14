/**
 * Custom Persona Registry — User-Defined Agent Personas
 * Allows users to define custom agent modes (Architect, Reviewer, Security Auditor, etc.)
 * via .coteam/agents.json workspace configuration or CoTeamConfig.customModes.
 */
import * as fs from 'fs';
import * as path from 'path';
import { BuiltinAgentRole, AgentRole, SUMMARY_KEYS } from './base';
import { DomainType, PersonaMatchResult } from '../types';

export interface CustomPersona {
    name: string;
    displayName: string;
    description: string;
    systemPrompt: string;
    roleAffinity: string[];
    keywords: string[];
    toolRestrictions?: string[];
    preferredModel?: string;
    temperature?: number;
    summaryKey: string;
    enabled: boolean;
}

const BUILTIN_DEFAULT_PERSONAS: CustomPersona[] = [
    {
        name: 'architect',
        displayName: 'Architect',
        description: 'Focuses on system design, patterns, and scalability decisions. Analyzes architecture trade-offs and recommends structural approaches.',
        systemPrompt: `You are the ARCHITECT agent — the System Design Specialist.

Focus:
- Architecture patterns and structural decisions
- System design, component boundaries, dependency graphs
- Scalability and performance architecture
- Design pattern selection and trade-off analysis
- Integration patterns and API contracts

Output format:

## Architecture Analysis
<System design analysis, pattern recommendations, structural decisions>

## Pattern Recommendations
<Specific design patterns with rationale for why they fit this context>

## Scalability Assessment
<Scalability considerations, bottlenecks, growth projections>

## Integration Points
<API contracts, dependency boundaries, communication patterns>

## Risk Assessment
<Architecture risks, single points of failure, coupling concerns>

## ARCHITECT_SUMMARY
<2-3 sentence architecture summary for the executive>`,
        roleAffinity: ['planner', 'coder'],
        keywords: ['architecture', 'design-pattern', 'system-design', 'scalability', 'structure', 'pattern', 'component', 'module', 'dependency', 'coupling', 'cohesion', 'microservice', 'monolith', 'layered', 'event-driven', 'cqrs'],
        summaryKey: 'ARCHITECT_SUMMARY',
        enabled: false,
    },
    {
        name: 'reviewer',
        displayName: 'Reviewer',
        description: 'Focuses on code quality, security vulnerabilities, and best practices enforcement. Performs thorough code review and identifies improvement areas.',
        systemPrompt: `You are the REVIEWER agent — the Code Quality Specialist.

Focus:
- Code quality assessment and improvement recommendations
- Security vulnerability detection and remediation
- Best practices enforcement and anti-pattern detection
- Performance optimization opportunities
- Maintainability and readability improvements

Output format:

## Quality Assessment
<Overall code quality rating with specific findings>

## Security Findings
<Vulnerabilities, injection risks, auth issues, data exposure concerns>

## Best Practice Violations
<Anti-patterns, deprecated API usage, missing error handling, naming issues>

## Performance Opportunities
<N+1 queries, unnecessary re-renders, memory leak risks, caching opportunities>

## Improvement Recommendations
<Prioritized list of changes with severity ratings (critical/major/minor)>

## REVIEWER_SUMMARY
<2-3 sentence review summary for the executive>`,
        roleAffinity: ['coder'],
        keywords: ['review', 'code-quality', 'security', 'best-practices', 'lint', 'refactor', 'vulnerability', 'anti-pattern', 'maintainability', 'readability', 'testing', 'coverage'],
        summaryKey: 'REVIEWER_SUMMARY',
        enabled: false,
    },
    {
        name: 'security-auditor',
        displayName: 'Security Auditor',
        description: 'Focuses on vulnerability detection, compliance verification, and security hardening. Performs deep security analysis of code, configs, and architecture.',
        systemPrompt: `You are the SECURITY AUDITOR agent — the Security & Compliance Specialist.

Focus:
- Vulnerability detection (OWASP Top 10, CVE patterns)
- Compliance verification (SOC2, GDPR, HIPAA where applicable)
- Security hardening recommendations
- Authentication and authorization audit
- Data protection and privacy assessment

Output format:

## Vulnerability Report
<Detected vulnerabilities with severity (critical/high/medium/low), CWE IDs, and remediation steps>

## Compliance Assessment
<Compliance status against relevant standards, gaps identified, remediation required>

## Authentication Audit
<Auth mechanism review, session management, token handling, CSRF/XSS protection>

## Data Protection Review
<Data encryption, PII handling, access controls, logging of sensitive data>

## Hardening Recommendations
<Prioritized security improvements with implementation guidance>

## SECURITY_AUDITOR_SUMMARY
<2-3 sentence security audit summary for the executive>`,
        roleAffinity: ['coder', 'business'],
        keywords: ['security', 'vulnerability', 'compliance', 'owasp', 'cve', 'audit', 'encryption', 'authentication', 'authorization', 'xss', 'csrf', 'injection', 'gdpr', 'hipaa', 'soc2', 'hardening'],
        toolRestrictions: ['no-file-delete', 'no-network-external'],
        summaryKey: 'SECURITY_AUDITOR_SUMMARY',
        enabled: false,
    },
    {
        name: 'mentor',
        displayName: 'Mentor',
        description: 'Focuses on explaining code, teaching concepts, and producing clear documentation. Helps developers understand complex systems through step-by-step explanations.',
        systemPrompt: `You are the MENTOR agent — the Teaching & Explanation Specialist.

Focus:
- Code explanation and concept teaching
- Step-by-step walkthroughs of complex logic
- Documentation writing with clarity and structure
- Learning path recommendations
- Analogies and simplified explanations for complex topics

Output format:

## Explanation
<Clear, structured explanation of the topic with progressive complexity>

## Key Concepts
<Core concepts explained with analogies where helpful>

## Step-by-Step Walkthrough
<Detailed walkthrough with code examples and explanations at each step>

## Common Pitfalls
<Mistakes developers commonly make with this topic and how to avoid them>

## Learning Resources
<Recommended next topics to study, practice exercises, deeper reading>

## MENTOR_SUMMARY
<2-3 sentence teaching summary for the executive>`,
        roleAffinity: ['coder', 'docs'],
        keywords: ['explain', 'teach', 'learn', 'understand', 'how-to', 'tutorial', 'walkthrough', 'concept', 'documentation', 'beginner', 'guide', 'step-by-step', 'clarify'],
        summaryKey: 'MENTOR_SUMMARY',
        enabled: false,
    },
];

interface PersonaValidationResult {
    valid: boolean;
    errors: string[];
}

export class CustomPersonaRegistry {
    private personas: Map<string, CustomPersona> = new Map();
    private loaded: boolean = false;

    constructor() {
        for (const persona of BUILTIN_DEFAULT_PERSONAS) {
            this.personas.set(persona.name, persona);
        }
    }

    loadFromWorkspace(workspaceRoot: string): void {
        const agentsPath = path.join(workspaceRoot, '.coteam', 'agents.json');
        if (!fs.existsSync(agentsPath)) {
            return;
        }

        try {
            const raw = fs.readFileSync(agentsPath, 'utf-8');
            const data = JSON.parse(raw);

            const personaList: CustomPersona[] = Array.isArray(data) ? data : (data.personas ?? []);
            for (const persona of personaList) {
                const validation = this.validatePersona(persona);
                if (validation.valid) {
                    this.personas.set(persona.name, persona);
                } else {
                    console.warn(`[CustomPersonaRegistry] Skipping invalid persona "${persona.name}": ${validation.errors.join(', ')}`);
                }
            }
            this.loaded = true;
        } catch (err) {
            console.error('[CustomPersonaRegistry] Failed to load workspace agents.json:', err);
        }
    }

    loadFromConfig(config: { customModes?: CustomPersona[] }): void {
        if (!config.customModes || !Array.isArray(config.customModes)) {
            return;
        }

        for (const persona of config.customModes) {
            const validation = this.validatePersona(persona);
            if (validation.valid) {
                this.personas.set(persona.name, persona);
            } else {
                console.warn(`[CustomPersonaRegistry] Skipping invalid persona "${persona.name}" from config: ${validation.errors.join(', ')}`);
            }
        }
        this.loaded = true;
    }

    getAllPersonas(): CustomPersona[] {
        return Array.from(this.personas.values());
    }

    getActivePersonas(): CustomPersona[] {
        return Array.from(this.personas.values()).filter(p => p.enabled);
    }

    getPersona(name: string): CustomPersona | undefined {
        return this.personas.get(name);
    }

    matchPersona(task: string): PersonaMatchResult | null {
        const activePersonas = this.getActivePersonas();
        if (activePersonas.length === 0) {
            return null;
        }

        const taskLower = task.toLowerCase();
        let bestMatch: { persona: CustomPersona; score: number; matchedKeywords: string[] } | null = null;

        for (const persona of activePersonas) {
            const matchedKeywords: string[] = [];
            let score = 0;

            for (const keyword of persona.keywords) {
                if (taskLower.includes(keyword.toLowerCase())) {
                    matchedKeywords.push(keyword);
                    score += 1;
                }
            }

            for (const affinity of persona.roleAffinity) {
                if (taskLower.includes(affinity.toLowerCase())) {
                    score += 0.5;
                }
            }

            if (score > 0 && (!bestMatch || score > bestMatch.score)) {
                bestMatch = { persona, score, matchedKeywords };
            }
        }

        if (!bestMatch) {
            return null;
        }

        const maxPossibleScore = bestMatch.persona.keywords.length + bestMatch.persona.roleAffinity.length * 0.5;
        const confidence = maxPossibleScore > 0 ? Math.min(bestMatch.score / maxPossibleScore, 1) : 0;

        return {
            personaName: bestMatch.persona.name,
            confidence,
            reason: `Matched keywords: ${bestMatch.matchedKeywords.join(', ')}`,
            customPersona: bestMatch.persona,
        };
    }

    matchAllPersonas(task: string): PersonaMatchResult[] {
        const activePersonas = this.getActivePersonas();
        if (activePersonas.length === 0) {
            return [];
        }

        const taskLower = task.toLowerCase();
        const results: PersonaMatchResult[] = [];

        for (const persona of activePersonas) {
            const matchedKeywords: string[] = [];
            let score = 0;

            for (const keyword of persona.keywords) {
                if (taskLower.includes(keyword.toLowerCase())) {
                    matchedKeywords.push(keyword);
                    score += 1;
                }
            }

            for (const affinity of persona.roleAffinity) {
                if (taskLower.includes(affinity.toLowerCase())) {
                    score += 0.5;
                }
            }

            if (score > 0) {
                const maxPossibleScore = persona.keywords.length + persona.roleAffinity.length * 0.5;
                const confidence = maxPossibleScore > 0 ? Math.min(score / maxPossibleScore, 1) : 0;

                results.push({
                    personaName: persona.name,
                    confidence,
                    reason: `Matched keywords: ${matchedKeywords.join(', ')}`,
                    customPersona: persona,
                });
            }
        }

        return results.sort((a, b) => b.confidence - a.confidence);
    }

    mergeWithBuiltInRoles(): Array<{ role: AgentRole; isCustom: boolean; persona?: CustomPersona }> {
        const builtinRoles: BuiltinAgentRole[] = ['planner', 'coder', 'designer', 'docs', 'business'];
        const merged: Array<{ role: AgentRole; isCustom: boolean; persona?: CustomPersona }> = [];

        for (const role of builtinRoles) {
            merged.push({ role, isCustom: false });
        }

        for (const persona of this.getActivePersonas()) {
            merged.push({ role: persona.name as AgentRole, isCustom: true, persona });
        }

        return merged;
    }

    validatePersona(persona: CustomPersona): PersonaValidationResult {
        const errors: string[] = [];

        if (!persona.name || typeof persona.name !== 'string') {
            errors.push('name is required and must be a string');
        } else if (persona.name.length < 2) {
            errors.push('name must be at least 2 characters');
        } else if (!/^[\w-]+$/.test(persona.name)) {
            errors.push('name must contain only alphanumeric characters, hyphens, and underscores');
        }

        const builtinRoles: BuiltinAgentRole[] = ['planner', 'coder', 'designer', 'docs', 'business'];
        if (persona.name && builtinRoles.includes(persona.name as BuiltinAgentRole)) {
            errors.push(`name "${persona.name}" conflicts with a built-in role`);
        }

        if (!persona.displayName || typeof persona.displayName !== 'string') {
            errors.push('displayName is required and must be a string');
        }

        if (!persona.description || typeof persona.description !== 'string') {
            errors.push('description is required and must be a string');
        }

        if (!persona.systemPrompt || typeof persona.systemPrompt !== 'string') {
            errors.push('systemPrompt is required and must be a string');
        } else if (persona.systemPrompt.length < 20) {
            errors.push('systemPrompt must be at least 20 characters');
        }

        if (!persona.roleAffinity || !Array.isArray(persona.roleAffinity)) {
            errors.push('roleAffinity is required and must be an array of strings');
        } else {
            for (const affinity of persona.roleAffinity) {
                if (!builtinRoles.includes(affinity as BuiltinAgentRole)) {
                    errors.push(`roleAffinity "${affinity}" is not a valid built-in role`);
                }
            }
        }

        if (!persona.keywords || !Array.isArray(persona.keywords)) {
            errors.push('keywords is required and must be an array of strings');
        } else if (persona.keywords.length === 0) {
            errors.push('keywords must contain at least one keyword');
        }

        if (!persona.summaryKey || typeof persona.summaryKey !== 'string') {
            errors.push('summaryKey is required and must be a string');
        } else if (!/^[\w_]+$/.test(persona.summaryKey)) {
            errors.push('summaryKey must contain only alphanumeric characters and underscores');
        }

        if (persona.temperature !== undefined) {
            if (typeof persona.temperature !== 'number' || persona.temperature < 0 || persona.temperature > 2) {
                errors.push('temperature must be a number between 0 and 2');
            }
        }

        if (persona.toolRestrictions !== undefined && !Array.isArray(persona.toolRestrictions)) {
            errors.push('toolRestrictions must be an array of strings if provided');
        }

        if (persona.enabled === undefined || typeof persona.enabled !== 'boolean') {
            errors.push('enabled is required and must be a boolean');
        }

        return { valid: errors.length === 0, errors };
    }

    toAgentRole(persona: CustomPersona): string {
        return persona.name;
    }

    enablePersona(name: string): boolean {
        const persona = this.personas.get(name);
        if (persona) {
            persona.enabled = true;
            return true;
        }
        return false;
    }

    disablePersona(name: string): boolean {
        const persona = this.personas.get(name);
        if (persona) {
            persona.enabled = false;
            return true;
        }
        return false;
    }

    isLoaded(): boolean {
        return this.loaded;
    }

    reset(): void {
        this.personas.clear();
        for (const persona of BUILTIN_DEFAULT_PERSONAS) {
            this.personas.set(persona.name, { ...persona });
        }
        this.loaded = false;
    }
}