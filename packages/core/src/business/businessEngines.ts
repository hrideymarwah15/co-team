/**
 * Business Intelligence Engines — Market Research, Monetization, Growth
 *
 * Three specialized engines that add business intelligence to builds:
 *
 * 1. MarketResearchAgent — Analyzes competitive landscape, target audience,
 *    and market fit for the product being built.
 *
 * 2. MonetizationEngine — Suggests pricing models, revenue streams,
 *    and payment integration patterns.
 *
 * 3. GrowthEngine — Suggests growth strategies, SEO optimization,
 *    analytics integration, and user acquisition tactics.
 */
import { ModelRouter } from '../providers/router';
import { LLMResponse } from '../providers/types';

// ─── Market Research Agent (T13) ─────────────────────────────────────

export interface MarketInsight {
    competitors: Array<{ name: string; strengths: string; weaknesses: string }>;
    targetAudience: string;
    marketSize: string;
    differentiators: string[];
    risks: string[];
    opportunities: string[];
}

const MARKET_RESEARCH_PROMPT = `You are a MARKET RESEARCH ANALYST. Analyze the product being built and provide competitive intelligence.

Return your analysis in this EXACT format:

## COMPETITORS
- <name>: Strengths: <strengths> | Weaknesses: <weaknesses>

## TARGET_AUDIENCE
<description>

## MARKET_SIZE
<estimate>

## DIFFERENTIATORS
- <unique advantage>

## RISKS
- <market risk>

## OPPORTUNITIES
- <growth opportunity>

## MARKET_SUMMARY
<2-3 sentence summary>`;

export class MarketResearchAgent {
    constructor(private router: ModelRouter) {}

    async analyze(task: string, productDescription?: string): Promise<MarketInsight> {
        const prompt = `${MARKET_RESEARCH_PROMPT}

PRODUCT BEING BUILT: "${task}"
${productDescription ? `\nDETAILS: ${productDescription}` : ''}

Provide actionable market intelligence.`;

        try {
            const response: LLMResponse = await this.router.send(
                [{ role: 'user', content: prompt }],
                'business',
                { maxTokens: 2048, temperature: 0.5 },
            );
            return this.parseInsight(response.text);
        } catch {
            return this.defaultInsight();
        }
    }

    private parseInsight(text: string): MarketInsight {
        const competitors: MarketInsight['competitors'] = [];
        const compSection = text.match(/## COMPETITORS\n([\s\S]*?)(?=\n## )/i);
        if (compSection) {
            compSection[1].split('\n').filter(l => l.trim().startsWith('-')).forEach(l => {
                const match = l.match(/-\s*(.+?):\s*Strengths:\s*(.+?)\s*\|\s*Weaknesses:\s*(.+)/i);
                if (match) {
                    competitors.push({ name: match[1].trim(), strengths: match[2].trim(), weaknesses: match[3].trim() });
                }
            });
        }

        const extract = (header: string): string => {
            const match = text.match(new RegExp(`## ${header}\\s*\\n([\\s\\S]*?)(?=\\n## |$)`, 'i'));
            return match ? match[1].trim() : '';
        };

        const extractList = (header: string): string[] => {
            const section = extract(header);
            return section.split('\n').filter(l => l.trim().startsWith('-')).map(l => l.replace(/^[-*]\s*/, '').trim());
        };

        return {
            competitors,
            targetAudience: extract('TARGET_AUDIENCE'),
            marketSize: extract('MARKET_SIZE'),
            differentiators: extractList('DIFFERENTIATORS'),
            risks: extractList('RISKS'),
            opportunities: extractList('OPPORTUNITIES'),
        };
    }

    private defaultInsight(): MarketInsight {
        return {
            competitors: [],
            targetAudience: 'Not analyzed',
            marketSize: 'Not analyzed',
            differentiators: [],
            risks: ['Market research not available'],
            opportunities: [],
        };
    }
}

// ─── Monetization Engine (T14) ───────────────────────────────────────

export interface MonetizationStrategy {
    model: 'freemium' | 'subscription' | 'one-time' | 'usage-based' | 'marketplace' | 'advertising';
    pricingTiers: Array<{ name: string; price: string; features: string[] }>;
    revenueStreams: string[];
    paymentIntegration: { provider: string; implementationNotes: string };
    projectedMRR: string;
}

const MONETIZATION_PROMPT = `You are a MONETIZATION STRATEGIST. Design a revenue model for the product.

Return in this EXACT format:

## MODEL
<freemium|subscription|one-time|usage-based|marketplace|advertising>

## PRICING_TIERS
- <tier_name> ($<price>/mo): <feature1>, <feature2>, <feature3>

## REVENUE_STREAMS
- <stream description>

## PAYMENT_INTEGRATION
Provider: <Stripe|Paddle|LemonSqueezy>
Notes: <implementation guidance>

## PROJECTED_MRR
<estimate after 6 months>`;

export class MonetizationEngine {
    constructor(private router: ModelRouter) {}

    async strategize(task: string, marketInsight?: MarketInsight): Promise<MonetizationStrategy> {
        const contextParts = [`Product: "${task}"`];
        if (marketInsight) {
            contextParts.push(`Target: ${marketInsight.targetAudience}`);
            contextParts.push(`Market: ${marketInsight.marketSize}`);
            if (marketInsight.competitors.length > 0) {
                contextParts.push(`Competitors: ${marketInsight.competitors.map(c => c.name).join(', ')}`);
            }
        }

        const prompt = `${MONETIZATION_PROMPT}\n\n${contextParts.join('\n')}\n\nDesign the optimal monetization strategy.`;

        try {
            const response: LLMResponse = await this.router.send(
                [{ role: 'user', content: prompt }],
                'business',
                { maxTokens: 2048, temperature: 0.5 },
            );
            return this.parseStrategy(response.text);
        } catch {
            return this.defaultStrategy();
        }
    }

    private parseStrategy(text: string): MonetizationStrategy {
        // Parse model
        let model: MonetizationStrategy['model'] = 'freemium';
        const modelMatch = text.match(/## MODEL\s*\n\s*(\S+)/i);
        if (modelMatch) {
            const m = modelMatch[1].toLowerCase();
            if (['freemium', 'subscription', 'one-time', 'usage-based', 'marketplace', 'advertising'].includes(m)) {
                model = m as MonetizationStrategy['model'];
            }
        }

        // Parse pricing tiers
        const pricingTiers: MonetizationStrategy['pricingTiers'] = [];
        const tierSection = text.match(/## PRICING_TIERS\n([\s\S]*?)(?=\n## )/i);
        if (tierSection) {
            tierSection[1].split('\n').filter(l => l.trim().startsWith('-')).forEach(l => {
                const match = l.match(/-\s*(.+?)\s*\(\$?([\d.]+[^)]*)\):\s*(.+)/i);
                if (match) {
                    pricingTiers.push({
                        name: match[1].trim(),
                        price: match[2].trim(),
                        features: match[3].split(',').map(f => f.trim()),
                    });
                }
            });
        }

        // Parse revenue streams
        const revenueStreams: string[] = [];
        const revSection = text.match(/## REVENUE_STREAMS\n([\s\S]*?)(?=\n## )/i);
        if (revSection) {
            revSection[1].split('\n').filter(l => l.trim().startsWith('-'))
                .forEach(l => revenueStreams.push(l.replace(/^[-*]\s*/, '').trim()));
        }

        // Parse payment integration
        let paymentProvider = 'Stripe';
        let paymentNotes = '';
        const paySection = text.match(/## PAYMENT_INTEGRATION\n([\s\S]*?)(?=\n## |$)/i);
        if (paySection) {
            const providerMatch = paySection[1].match(/Provider:\s*(.+)/i);
            if (providerMatch) { paymentProvider = providerMatch[1].trim(); }
            const notesMatch = paySection[1].match(/Notes:\s*(.+)/i);
            if (notesMatch) { paymentNotes = notesMatch[1].trim(); }
        }

        // Parse projected MRR
        let projectedMRR = 'Not estimated';
        const mrrMatch = text.match(/## PROJECTED_MRR\s*\n\s*(.+)/i);
        if (mrrMatch) { projectedMRR = mrrMatch[1].trim(); }

        return {
            model,
            pricingTiers,
            revenueStreams,
            paymentIntegration: { provider: paymentProvider, implementationNotes: paymentNotes },
            projectedMRR,
        };
    }

    private defaultStrategy(): MonetizationStrategy {
        return {
            model: 'freemium',
            pricingTiers: [
                { name: 'Free', price: '0', features: ['Basic features', 'Community support'] },
                { name: 'Pro', price: '19/mo', features: ['All features', 'Priority support', 'API access'] },
            ],
            revenueStreams: ['Subscription revenue'],
            paymentIntegration: { provider: 'Stripe', implementationNotes: 'Use PaymentIntents API with @stripe/react-stripe-js' },
            projectedMRR: 'Not estimated',
        };
    }
}

// ─── Growth Engine (T15) ─────────────────────────────────────────────

export interface GrowthStrategy {
    seoOptimizations: string[];
    analyticsSetup: { provider: string; events: string[] };
    acquisitionChannels: Array<{ channel: string; strategy: string; priority: 'high' | 'medium' | 'low' }>;
    retentionTactics: string[];
    viralMechanics: string[];
    implementationFiles: Map<string, string>;
}

const GROWTH_PROMPT = `You are a GROWTH ENGINEER. Design growth systems for the product.

Return in this EXACT format:

## SEO_OPTIMIZATIONS
- <specific SEO action with implementation detail>

## ANALYTICS_SETUP
Provider: <PostHog|Mixpanel|Google Analytics>
Events:
- <event_name>: <when it fires>

## ACQUISITION_CHANNELS
- [high|medium|low] <channel>: <strategy>

## RETENTION_TACTICS
- <tactic with implementation detail>

## VIRAL_MECHANICS
- <viral loop description>`;

export class GrowthEngine {
    constructor(private router: ModelRouter) {}

    async plan(
        task: string,
        marketInsight?: MarketInsight,
        monetization?: MonetizationStrategy,
    ): Promise<GrowthStrategy> {
        const contextParts = [`Product: "${task}"`];
        if (marketInsight) {
            contextParts.push(`Target: ${marketInsight.targetAudience}`);
        }
        if (monetization) {
            contextParts.push(`Model: ${monetization.model}`);
        }

        const prompt = `${GROWTH_PROMPT}\n\n${contextParts.join('\n')}\n\nDesign the growth strategy.`;

        try {
            const response: LLMResponse = await this.router.send(
                [{ role: 'user', content: prompt }],
                'business',
                { maxTokens: 2048, temperature: 0.5 },
            );
            return this.parseGrowth(response.text);
        } catch {
            return this.defaultGrowth();
        }
    }

    private parseGrowth(text: string): GrowthStrategy {
        const extractList = (header: string): string[] => {
            const match = text.match(new RegExp(`## ${header}\\n([\\s\\S]*?)(?=\\n## |$)`, 'i'));
            return match
                ? match[1].split('\n').filter(l => l.trim().startsWith('-')).map(l => l.replace(/^[-*]\s*/, '').trim())
                : [];
        };

        // Analytics
        let analyticsProvider = 'PostHog';
        const analyticsSection = text.match(/## ANALYTICS_SETUP\n([\s\S]*?)(?=\n## |$)/i);
        const events: string[] = [];
        if (analyticsSection) {
            const provMatch = analyticsSection[1].match(/Provider:\s*(.+)/i);
            if (provMatch) { analyticsProvider = provMatch[1].trim(); }
            analyticsSection[1].split('\n').filter(l => l.trim().startsWith('-'))
                .forEach(l => events.push(l.replace(/^[-*]\s*/, '').trim()));
        }

        // Acquisition channels
        const channels: GrowthStrategy['acquisitionChannels'] = [];
        const channelList = extractList('ACQUISITION_CHANNELS');
        for (const item of channelList) {
            const match = item.match(/\[(high|medium|low)\]\s*(.+?):\s*(.+)/i);
            if (match) {
                channels.push({
                    channel: match[2].trim(),
                    strategy: match[3].trim(),
                    priority: match[1].toLowerCase() as 'high' | 'medium' | 'low',
                });
            }
        }

        return {
            seoOptimizations: extractList('SEO_OPTIMIZATIONS'),
            analyticsSetup: { provider: analyticsProvider, events },
            acquisitionChannels: channels,
            retentionTactics: extractList('RETENTION_TACTICS'),
            viralMechanics: extractList('VIRAL_MECHANICS'),
            implementationFiles: new Map(),
        };
    }

    private defaultGrowth(): GrowthStrategy {
        return {
            seoOptimizations: ['Add meta tags and Open Graph data', 'Generate sitemap.xml', 'Add structured data (JSON-LD)'],
            analyticsSetup: { provider: 'PostHog', events: ['page_view', 'sign_up', 'feature_used'] },
            acquisitionChannels: [
                { channel: 'Organic Search', strategy: 'SEO optimization and content marketing', priority: 'high' },
                { channel: 'Social Media', strategy: 'Share on Twitter/LinkedIn/Reddit', priority: 'medium' },
            ],
            retentionTactics: ['Email onboarding sequence', 'In-app notifications for new features'],
            viralMechanics: ['Referral program with incentives'],
            implementationFiles: new Map(),
        };
    }
}
