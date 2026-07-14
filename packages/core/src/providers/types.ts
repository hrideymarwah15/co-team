/**
 * Co-Team LLM Provider Types — Super AI v2
 * Unified interface for OpenRouter + Ollama + any future provider
 * Includes: performance tracking, latency metrics, cost tracking, model intelligence profiles
 */

export interface LLMMessage {
    role: 'user' | 'assistant' | 'system';
    content: string;
}

export interface LLMResponse {
    text: string;
    inputTokens: number;
    outputTokens: number;
    model: string;
    provider: string;
    latencyMs?: number;
    costUsd?: number;
}

export interface SendOptions {
    maxTokens?: number;
    temperature?: number;
    preferredModel?: string;
    /** Structured output mode: 'json' forces JSON object, 'text' is default */
    responseFormat?: 'json' | 'text';
}

export interface LLMProvider {
    name: string;
    send(messages: LLMMessage[], opts?: SendOptions): Promise<LLMResponse>;
    available(): Promise<boolean>;
}

export type Complexity = 'turbo' | 'simple' | 'medium' | 'complex';
export type Mode = 'turbo' | 'balanced' | 'full' | 'free' | 'local';

export interface TokenUsage {
    input: number;
    output: number;
    copilotTokens: number;
    freeTokens: number;
    localTokens: number;
    calls: number;
    totalLatencyMs: number;
    totalCostUsd: number;
}

/** Per-agent model selection configuration */
export interface AgentModelConfig {
    planner?: string;
    coder?: string;
    designer?: string;
    docs?: string;
    business?: string;
    executive?: string;
    critic?: string;
    architectureCritic?: string;
    uxCritic?: string;
}

/** Model intelligence profile — what a model is best at */
export type ModelStrength = 'reasoning' | 'coding' | 'creative' | 'structured' | 'analytical' | 'general';

export interface ModelProfile {
    id: string;
    label: string;
    provider: 'openrouter' | 'ollama' | 'auto';
    strengths: ModelStrength[];
    tier: 'standard' | 'free' | 'local';
    avgLatencyMs: number;
    costPer1kTokens: number;
}

/** Per-model performance metrics tracked at runtime */
export interface ModelMetrics {
    modelId: string;
    provider: string;
    totalCalls: number;
    avgLatencyMs: number;
    avgQuality: number;
    successRate: number;
    tokenEfficiency: number;      // quality per 1k tokens
    lastUsed: number;
    roleScores: Record<string, number>;  // role → avg quality for that role
}

/** Role-to-model affinity: which model works best per role */
export const ROLE_MODEL_AFFINITY: Record<string, ModelStrength[]> = {
    planner: ['reasoning', 'structured'],
    coder: ['coding', 'reasoning'],
    designer: ['creative', 'structured'],
    docs: ['structured', 'general'],
    business: ['analytical', 'reasoning'],
    executive: ['reasoning', 'coding'],
    critic: ['reasoning', 'analytical'],
    architectureCritic: ['reasoning', 'coding'],
    uxCritic: ['creative', 'analytical'],
};

/** Available model list for UI — with intelligence profiles (updated June 2026) */
export const AVAILABLE_MODELS: readonly ModelProfile[] = [
    { id: 'auto', label: 'Auto (Router Decides)', provider: 'auto', strengths: ['general'], tier: 'standard', avgLatencyMs: 0, costPer1kTokens: 0 },
    // Local Ollama models
    { id: 'kimi-k2.5-thinking', label: 'Kimi K2.5 Thinking', provider: 'ollama', strengths: ['reasoning', 'coding'], tier: 'local', avgLatencyMs: 10000, costPer1kTokens: 0 },
    { id: 'deepseek-coder-v2', label: 'DeepSeek Coder V2', provider: 'ollama', strengths: ['coding', 'reasoning'], tier: 'local', avgLatencyMs: 8000, costPer1kTokens: 0 },
    { id: 'qwen2.5-coder:14b', label: 'Qwen 2.5 Coder 14B', provider: 'ollama', strengths: ['coding', 'structured', 'reasoning'], tier: 'local', avgLatencyMs: 6000, costPer1kTokens: 0 },
    { id: 'qwen2.5-coder:7b', label: 'Qwen 2.5 Coder 7B', provider: 'ollama', strengths: ['coding', 'structured'], tier: 'local', avgLatencyMs: 3000, costPer1kTokens: 0 },
    { id: 'codellama:13b', label: 'CodeLlama 13B', provider: 'ollama', strengths: ['coding'], tier: 'local', avgLatencyMs: 5000, costPer1kTokens: 0 },
    // Free OpenRouter models
    { id: 'google/gemini-2.5-flash:free', label: 'Gemini 2.5 Flash (Free)', provider: 'openrouter', strengths: ['coding', 'reasoning', 'creative'], tier: 'free', avgLatencyMs: 2000, costPer1kTokens: 0 },
    { id: 'google/gemini-2.5-pro:free', label: 'Gemini 2.5 Pro (Free)', provider: 'openrouter', strengths: ['reasoning', 'coding', 'analytical'], tier: 'free', avgLatencyMs: 4000, costPer1kTokens: 0 },
    { id: 'deepseek/deepseek-r1:free', label: 'DeepSeek R1 (Free)', provider: 'openrouter', strengths: ['reasoning', 'coding'], tier: 'free', avgLatencyMs: 8000, costPer1kTokens: 0 },
    { id: 'deepseek/deepseek-chat:free', label: 'DeepSeek V3 (Free)', provider: 'openrouter', strengths: ['coding', 'general', 'structured'], tier: 'free', avgLatencyMs: 3000, costPer1kTokens: 0 },
    { id: 'qwen/qwen-2.5-72b-instruct:free', label: 'Qwen 2.5 72B (Free)', provider: 'openrouter', strengths: ['general', 'structured', 'coding'], tier: 'free', avgLatencyMs: 5000, costPer1kTokens: 0 },
    { id: 'meta-llama/llama-4-maverick:free', label: 'Llama 4 Maverick (Free)', provider: 'openrouter', strengths: ['reasoning', 'coding', 'general'], tier: 'free', avgLatencyMs: 4000, costPer1kTokens: 0 },
    { id: 'mistralai/mistral-small-3.1-24b-instruct:free', label: 'Mistral Small 3.1 (Free)', provider: 'openrouter', strengths: ['general', 'structured'], tier: 'free', avgLatencyMs: 2500, costPer1kTokens: 0 },
    { id: 'nvidia/llama-3.1-nemotron-70b:free', label: 'Llama 3.1 Nemotron (Free)', provider: 'openrouter', strengths: ['reasoning', 'analytical', 'coding'], tier: 'free', avgLatencyMs: 5000, costPer1kTokens: 0 },
] as const;