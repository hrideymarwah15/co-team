/**
 * Smart Model Router v2 — 100x Token Efficiency
 * Routes requests to the optimal provider based on:
 *   - Task complexity & agent role
 *   - User mode preference (turbo/balanced/full/free/local)
 *   - Provider availability (cached for 60s)
 *   - Token budget tracking & Copilot token minimization
 *   - Learning engine recommendations
 *
 * Removed Copilot — uses only OpenRouter (free) and Ollama (local).
 */
import { LLMProvider, LLMMessage, LLMResponse, SendOptions, Complexity, Mode, TokenUsage } from './types';
import { ConfigManager } from '../core/config';
import { OpenRouterProvider } from './openrouter';
import { OllamaProvider } from './ollama';

interface AvailabilityCache {
    openrouter: boolean;
    ollama: boolean;
    timestamp: number;
}

export class ModelRouter {
    private openrouter = new OpenRouterProvider();
    private ollama = new OllamaProvider();
    public usage: TokenUsage = { input: 0, output: 0, copilotTokens: 0, freeTokens: 0, localTokens: 0, calls: 0, totalLatencyMs: 0, totalCostUsd: 0 };
    private availabilityCache: AvailabilityCache | undefined;
    private readonly CACHE_TTL = 60_000; // 60s
    private routeLog: Array<{ role: string; provider: string; model: string; reason: string }> = [];

    /** Detect task complexity using Ollama intent classification (fallback to heuristic) */
    async analyzeComplexity(task: string): Promise<Complexity> {
        try {
            const avail = await this.checkAvailability();
            if (avail.ollama) {
                // Phase 3: Intelligent Model Router using local intent classification
                const prompt = `Classify the complexity of this programming task into ONE of these categories: [turbo, simple, medium, complex].
Task: "${task}"
Respond with ONLY the exact word of the category.`;
                const response = await this.ollama.send([{ role: 'user', content: prompt }], { maxTokens: 10 });
                const result = response.text.trim().toLowerCase();
                if (['turbo', 'simple', 'medium', 'complex'].includes(result)) {
                    return result as Complexity;
                }
            }
        } catch (e) {
            console.warn('[Co-Team Router] Ollama intent classification failed, falling back to heuristics.');
        }

        // Heuristic fallback
        const lower = task.toLowerCase();
        const words = task.split(/\s+/).length;

        const buildSignals = ['build', 'create', 'implement', 'generate', 'make', 'code', 'write',
            'app', 'api', 'website', 'component', 'function', 'class', 'module', 'service'];
        const complexSignals = ['full-stack', 'fullstack', 'microservice', 'architecture', 'system',
            'database', 'auth', 'deploy', 'multi', 'complex', 'integrate', 'migrate', 'redesign'];
        const simpleSignals = ['fix', 'bug', 'typo', 'rename', 'refactor', 'update', 'change',
            'add', 'remove', 'delete', 'move', 'simple', 'quick'];

        const buildScore = buildSignals.filter(s => lower.includes(s)).length;
        const complexScore = complexSignals.filter(s => lower.includes(s)).length;
        const simpleScore = simpleSignals.filter(s => lower.includes(s)).length;

        if (words < 12 && simpleScore > 0 && complexScore === 0) { return 'turbo'; }
        if (complexScore >= 2 || words > 60 || buildScore >= 3) { return 'complex'; }
        if (buildScore >= 1 || words > 25) { return 'medium'; }
        return 'simple';
    }

    /** Get which agents to run based on complexity */
    getRequiredAgents(complexity: Complexity): string[] {
        switch (complexity) {
            case 'turbo': return ['coder'];
            case 'simple': return ['planner', 'coder'];
            case 'medium': return ['planner', 'coder', 'designer'];
            case 'complex': return ['planner', 'coder', 'designer', 'docs', 'business'];
        }
    }

    /** Phase 3: Hybrid Routing Strategy (updated June 2026) */
    getHybridModelPreference(complexity: Complexity): string {
        switch (complexity) {
            case 'turbo':
                // Fastest possible: local Ollama or free fast model
                return 'google/gemini-2.5-flash:free';
            case 'simple':
                // Cost effective: Gemini Flash free or local DeepSeek
                return 'google/gemini-2.5-flash:free';
            case 'medium':
                // Multi-file, reasoning: Gemini Pro free or DeepSeek R1
                return 'google/gemini-2.5-pro:free';
            case 'complex':
                // Deep reasoning, full pipeline: best free reasoning model
                return 'deepseek/deepseek-r1:free';
            default:
                return 'auto';
        }
    }

    getMode(): Mode {
        return ConfigManager.load().mode;
    }

    /** Cached availability check — avoids slow repeated HTTP probes */
    private async checkAvailability(): Promise<AvailabilityCache> {
        if (this.availabilityCache && Date.now() - this.availabilityCache.timestamp < this.CACHE_TTL) {
            return this.availabilityCache;
        }

        const [openrouter, ollama] = await Promise.all([
            this.openrouter.available(),
            this.ollama.available(),
        ]);

        this.availabilityCache = { openrouter, ollama, timestamp: Date.now() };
        console.log(`[Co-Team Router] Availability: openrouter=${openrouter}, ollama=${ollama}`);
        return this.availabilityCache;
    }

    /** Invalidate availability cache (call when settings change) */
    invalidateCache(): void {
        this.availabilityCache = undefined;
    }

    /** Get the route log for debugging */
    getRouteLog(): Array<{ role: string; provider: string; model: string; reason: string }> {
        return [...this.routeLog];
    }

    /** Route and send to the best provider */
    async send(messages: LLMMessage[], role: string, opts?: SendOptions): Promise<LLMResponse> {
        const mode = this.getMode();
        const avail = await this.checkAvailability();
        let provider: LLMProvider;
        let sendOpts = { ...opts };
        let routeReason = '';

        if (mode === 'local') {
            // LOCAL MODE: Ollama only. Fall back to OpenRouter if unavailable.
            if (avail.ollama) {
                provider = this.ollama;
                routeReason = 'local mode → Ollama (primary)';
            } else if (avail.openrouter) {
                provider = this.openrouter;
                routeReason = 'local mode → OpenRouter (Ollama unavailable)';
                console.warn('[Co-Team Router] Ollama not available in local mode, using OpenRouter. Start Ollama: ollama serve');
            } else {
                throw new Error(
                    'Local mode requires Ollama running locally. Start it with: ollama serve\n' +
                    'Then pull a model: ollama pull deepseek-coder-v2\n' +
                    'Or switch to balanced/free mode.'
                );
            }
        } else if (mode === 'free') {
            // FREE MODE: OpenRouter only.
            if (avail.openrouter) {
                provider = this.openrouter;
                routeReason = 'free mode → OpenRouter (primary)';
            } else if (avail.ollama) {
                provider = this.ollama;
                routeReason = 'free mode → Ollama (OpenRouter unavailable)';
            } else {
                throw new Error(
                    'Free mode requires an OpenRouter API key or Ollama running locally.\n' +
                    'Set your key: Co-Team: Set OpenRouter API Key (free at openrouter.ai/keys)\n' +
                    'Or start Ollama: ollama serve'
                );
            }
        } else if (mode === 'turbo') {
            // TURBO: Try Ollama first (fastest, zero cost), then OpenRouter.
            if (avail.ollama) {
                provider = this.ollama;
                routeReason = 'turbo mode → Ollama (local, fastest)';
            } else if (avail.openrouter) {
                provider = this.openrouter;
                routeReason = 'turbo mode → OpenRouter (free tier)';
            } else {
                throw new Error('No providers available. Set your OpenRouter API key or start Ollama.');
            }
        } else if (mode === 'full') {
            // FULL: Try free/local first.
            if (avail.ollama) {
                provider = this.ollama;
                routeReason = `full mode → Ollama for ${role}`;
            } else if (avail.openrouter) {
                provider = this.openrouter;
                routeReason = `full mode → OpenRouter for ${role}`;
            } else {
                throw new Error('No providers available. Set your OpenRouter API key or start Ollama.');
            }
        } else {
            // BALANCED MODE (default): Try free/local first.
            if (avail.ollama) {
                provider = this.ollama;
                routeReason = `balanced → Ollama for ${role} (free, zero cost)`;
            } else if (avail.openrouter) {
                provider = this.openrouter;
                routeReason = `balanced → OpenRouter for ${role} (free tier)`;
            } else {
                throw new Error(
                    'No providers available. Set your OpenRouter API key or start Ollama.'
                );
            }
        }

        console.log(`[Co-Team Router] ${role} → ${provider.name} | ${routeReason}`);

        // Attempt with primary provider — do NOT retry on timeout (wastes another 5 min)
        for (let attempt = 0; attempt < 2; attempt++) {
            try {
                const response = await provider.send(messages, sendOpts);
                this.track(response);
                this.routeLog.push({ role, provider: response.provider, model: response.model, reason: routeReason });
                return response;
            } catch (err) {
                const isTimeout = err instanceof Error && err.message.toLowerCase().includes('timeout');
                if (attempt === 0 && !isTimeout) {
                    console.warn(`[Co-Team Router] ${provider.name} attempt 1 failed, retrying...`, err);
                    await new Promise(r => setTimeout(r, 1000));
                    continue;
                }
                if (isTimeout) {
                    console.warn(`[Co-Team Router] ${provider.name} timed out, skipping to fallbacks...`, err);
                } else {
                    console.warn(`[Co-Team Router] ${provider.name} failed after 2 attempts, trying fallbacks...`, err);
                }
                break;
            }
        }

        // Fallback chain — respect mode restrictions
        const fallbackOrder = this.getFallbackOrder(mode, provider);
        for (const fb of fallbackOrder) {
            try {
                const response = await fb.send(messages, sendOpts);
                this.track(response);
                this.routeLog.push({ role, provider: response.provider, model: response.model, reason: `fallback from ${provider.name}` });
                console.log(`[Co-Team Router] Fallback to ${fb.name} succeeded for ${role}`);
                return response;
            } catch { continue; }
        }

        throw new Error(`All providers failed for role: ${role}. Check your OpenRouter API key and Ollama status.`);
    }

    /** Get fallback providers in order, respecting mode restrictions */
    private getFallbackOrder(mode: Mode, excludeProvider: LLMProvider): LLMProvider[] {
        if (mode === 'free') {
            // Free mode: OpenRouter → Ollama
            return [this.openrouter, this.ollama].filter(p => p !== excludeProvider);
        }
        if (mode === 'local') {
            // Local mode: Ollama → OpenRouter
            return [this.ollama, this.openrouter].filter(p => p !== excludeProvider);
        }
        // Balanced/turbo/full: prefer free providers
        return [this.ollama, this.openrouter].filter(p => p !== excludeProvider);
    }

    private track(r: LLMResponse) {
        this.usage.input += r.inputTokens;
        this.usage.output += r.outputTokens;
        this.usage.calls++;
        this.usage.totalLatencyMs += r.latencyMs || 0;
        this.usage.totalCostUsd += r.costUsd || 0;
        if (r.provider === 'ollama') {
            this.usage.localTokens += r.inputTokens + r.outputTokens;
        } else {
            this.usage.freeTokens += r.inputTokens + r.outputTokens;
        }
    }

    resetUsage() {
        this.usage = { input: 0, output: 0, copilotTokens: 0, freeTokens: 0, localTokens: 0, calls: 0, totalLatencyMs: 0, totalCostUsd: 0 };
        this.routeLog = [];
    }

    /** Check if any provider is available (uses cache) */
    async anyAvailable(): Promise<{ openrouter: boolean; ollama: boolean }> {
        const avail = await this.checkAvailability();
        return { openrouter: avail.openrouter, ollama: avail.ollama };
    }

    /** Get the Ollama provider for direct model listing etc */
    getOllama(): OllamaProvider {
        return this.ollama;
    }

    /** Get token efficiency ratio: (free + local) / copilot. Higher = better. */
    getEfficiencyRatio(): number {
        if (this.usage.copilotTokens === 0) {
            return this.usage.freeTokens + this.usage.localTokens > 0 ? Infinity : 0;
        }
        return (this.usage.freeTokens + this.usage.localTokens) / this.usage.copilotTokens;
    }

    /** Get summary of current routing behavior */
    getRoutingSummary(): string {
        const avail = this.availabilityCache;
        const mode = this.getMode();
        const parts: string[] = [
            `Mode: ${mode}`,
            `OpenRouter: ${avail?.openrouter ? '✓' : '✗'}`,
            `Ollama: ${avail?.ollama ? '✓' : '✗'}`,
            `Calls: ${this.usage.calls}`,
            `Free tokens: ${this.usage.freeTokens}`,
            `Local tokens: ${this.usage.localTokens}`,
        ];
        return parts.join(' | ');
    }
}