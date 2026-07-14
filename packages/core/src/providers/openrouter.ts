import * as https from 'https';
import { LLMProvider, LLMMessage, LLMResponse, SendOptions } from './types';
import { ConfigManager } from '../core/config';

// Best free models on OpenRouter (sorted by quality - updated June 2026)
// Sources: openrouter.ai/models, community benchmarks, Co-Team learning engine data
export const FREE_MODELS = [
    'google/gemini-2.5-flash:free',           // Fastest free model, excellent coding
    'google/gemini-2.5-pro:free',              // Best reasoning in free tier
    'deepseek/deepseek-r1:free',               // Strong reasoning, open weights
    'deepseek/deepseek-chat:free',             // DeepSeek-V3, fast + capable
    'qwen/qwen-2.5-72b-instruct:free',         // Strong structured output
    'meta-llama/llama-4-maverick:free',        // Latest Meta open model
    'mistralai/mistral-small-3.1-24b-instruct:free', // Efficient, fast
    'nvidia/llama-3.1-nemotron-70b:free',      // NVIDIA optimized reasoning
];

export class OpenRouterProvider implements LLMProvider {
    name = 'openrouter';

    private getApiKey(): string | undefined {
        return ConfigManager.load().openRouterApiKey;
    }

    async available(): Promise<boolean> {
        return !!this.getApiKey();
    }

    async send(messages: LLMMessage[], opts?: SendOptions): Promise<LLMResponse> {
        const apiKey = this.getApiKey();
        if (!apiKey) {
            throw new Error('OpenRouter API key not set. Go to Settings or set OPENROUTER_API_KEY environment variable.');
        }

        // If a specific model is preferred, try it directly without fallback
        if (opts?.preferredModel) {
            return this.sendWithModel(apiKey, opts.preferredModel, messages, opts);
        }

        // Otherwise, try each free model in order until one works
        let lastError: Error | undefined;
        for (const model of FREE_MODELS) {
            try {
                return await this.sendWithModel(apiKey, model, messages, opts);
            } catch (err) {
                lastError = err instanceof Error ? err : new Error(String(err));
                const msg = lastError.message;
                // If the model is unavailable, try the next one
                if (msg.includes('No endpoints found') || msg.includes('not available') || msg.includes('does not exist')) {
                    console.warn(`[Co-Team OpenRouter] Model ${model} unavailable, trying next...`);
                    continue;
                }
                // For other errors (network, auth, etc.), throw immediately
                throw lastError;
            }
        }
        throw lastError || new Error('OpenRouter: All free models failed');
    }

    private sendWithModel(apiKey: string, model: string, messages: LLMMessage[], opts?: SendOptions): Promise<LLMResponse> {
        const startMs = Date.now();

        const payload: Record<string, unknown> = {
            model,
            messages: messages.map(m => ({ role: m.role, content: m.content })),
            max_tokens: opts?.maxTokens || 4096,
            temperature: opts?.temperature ?? 0.7,
        };

        // Structured output: enforce JSON mode for deterministic parsing
        if (opts?.responseFormat === 'json') {
            payload.response_format = { type: 'json_object' };
        }

        const body = JSON.stringify(payload);

        return new Promise<LLMResponse>((resolve, reject) => {
            const req = https.request({
                hostname: 'openrouter.ai',
                path: '/api/v1/chat/completions',
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'Authorization': `Bearer ${apiKey}`,
                    'HTTP-Referer': 'https://github.com/co-team-vscode',
                    'X-Title': 'Co-Team VS Code',
                },
            }, (res) => {
                let data = '';
                res.on('data', (chunk: Buffer) => { data += chunk.toString(); });
                res.on('end', () => {
                    try {
                        const json = JSON.parse(data);
                        if (json.error) {
                            reject(new Error(`OpenRouter: ${json.error.message || JSON.stringify(json.error)}`));
                            return;
                        }
                        if (!json.choices?.[0]?.message?.content) {
                            reject(new Error('OpenRouter: Empty response'));
                            return;
                        }
                        resolve({
                            text: json.choices[0].message.content,
                            inputTokens: json.usage?.prompt_tokens || 0,
                            outputTokens: json.usage?.completion_tokens || 0,
                            model: json.model || model,
                            provider: 'openrouter',
                            latencyMs: Date.now() - startMs,
                        });
                    } catch {
                        reject(new Error(`OpenRouter: Failed to parse response — ${data.slice(0, 200)}`));
                    }
                });
            });

            req.on('error', (e) => reject(new Error(`OpenRouter network error: ${e.message}`)));
            req.setTimeout(120000, () => { req.destroy(); reject(new Error('OpenRouter: Request timeout')); });
            req.write(body);
            req.end();
        });
    }
}
