/**
 * Goal Identifier — Parses task into structured goals, sub-tasks, required domains
 */
import { Goal, DomainType } from '../types';

interface GoalMatch {
    domain: DomainType;
    patterns: string[];
    weight: number;
}

const DOMAIN_PATTERNS: GoalMatch[] = [
    { domain: 'planning', patterns: ['architecture', 'plan', 'design', 'structure', 'overview', 'approach', 'tech stack'], weight: 1 },
    { domain: 'coding', patterns: ['implement', 'code', 'build', 'create', 'write', 'function', 'component', 'class', 'api', 'endpoint', 'database', 'schema'], weight: 1 },
    { domain: 'design', patterns: ['ui', 'ux', 'design', 'layout', 'style', 'css', 'theme', 'responsive', 'visual', 'color'], weight: 1 },
    { domain: 'docs', patterns: ['document', 'readme', 'docs', 'guide', 'explain', 'tutorial', 'description'], weight: 1 },
    { domain: 'business', patterns: ['business', 'market', 'monetize', 'pricing', 'revenue', 'strategy', 'competitor', 'startup'], weight: 1 },
];

export class GoalIdentifier {
    identify(task: string): { goals: Goal[]; requiredDomains: DomainType[] } {
        const lower = task.toLowerCase();
        const goals: Goal[] = [];
        const requiredDomains = new Set<DomainType>();

        // Detect which domains are relevant
        const domainScores = DOMAIN_PATTERNS.map(m => ({
            domain: m.domain,
            score: m.patterns.filter(p => lower.includes(p)).length * m.weight,
        }));

        const matchedDomains = domainScores
            .filter(d => d.score > 0)
            .sort((a, b) => b.score - a.score);

        // Always include general
        requiredDomains.add('general');

        for (const d of matchedDomains) {
            requiredDomains.add(d.domain);
        }

        // Create goals from detected domains
        let goalIndex = 0;
        for (const d of [...matchedDomains, { domain: 'general' as DomainType, score: 1 }]) {
            if (goalIndex >= 5) break;
            const goalId = `goal_${goalIndex}`;
            const descriptions: Record<string, string> = {
                planning: 'Design the architecture and plan the implementation approach',
                coding: 'Write the implementation code with proper error handling',
                design: 'Create the user interface and visual design',
                docs: 'Document the code, API, and setup instructions',
                business: 'Analyze business value and market positioning',
                general: 'Provide a complete, production-ready solution',
            };

            goals.push({
                id: goalId,
                description: descriptions[d.domain] || descriptions.general,
                domain: d.domain,
                successCriteria: [
                    `Complete ${d.domain} requirements`,
                    `Follow best practices for ${d.domain}`,
                    'Ensure consistency with other goals',
                ],
                priority: d.domain === 'coding' ? 10 : d.domain === 'planning' ? 8 : 5,
                dependsOn: goalIndex > 0 ? [`goal_${goalIndex - 1}`] : [],
            });
            goalIndex++;
        }

        return {
            goals,
            requiredDomains: [...requiredDomains],
        };
    }
}