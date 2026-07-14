import * as http from 'http';
import * as https from 'https';
import { LLMProvider, LLMMessage, LLMResponse, SendOptions } from './types';
import { ConfigManager } from '../core/config';

// Recommended Ollama models sorted by coding quality (updated June 2026)
// Sources: ollama.com/library, community benchmarks, Co-Team learning engine data
export const OLLAMA_MODELS = [
    'kimi-k2.5-thinking',              // Top-tier reasoning + coding
    'deepseek-coder-v2:latest',        // Best open coding model
    'qwen2.5-coder:14b',               // Strong structured output
    'qwen2.5-coder:7b',                // Efficient, fast local
    'codellama:13b',                   // Meta's coding specialist
    'llama3.1:8b',                     // General purpose, fast
    'mistral:7b',                      // Lightweight, efficient
    'phi3:medium',                     // Microsoft, small footprint
];

export class OllamaProvider implements LLMProvider {
    name = 'ollama';

    private getEndpoint(): string {
        return ConfigManager.load().ollamaEndpoint || 'http://localhost:11434';
    }

    private getModel(): string {
        return ConfigManager.load().ollamaModel || '';
    }

    async available(): Promise<boolean> {
        try {
            const endpoint = this.getEndpoint();
            const url = new URL(endpoint);
            return new Promise<boolean>((resolve) => {
                const client = url.protocol === 'https:' ? https : http;
                const req = client.get(`${endpoint}/api/tags`, { timeout: 3000 }, (res) => {
                    let data = '';
                    res.on('data', (chunk: Buffer) => { data += chunk.toString(); });
                    res.on('end', () => {
                        try {
                            const json = JSON.parse(data);
                            resolve(Array.isArray(json.models) && json.models.length > 0);
                        } catch { resolve(false); }
                    });
                });
                req.on('error', () => resolve(false));
                req.on('timeout', () => { req.destroy(); resolve(false); });
            });
        } catch { return false; }
    }

    /** List all models installed in Ollama */
    async listModels(): Promise<string[]> {
        try {
            const endpoint = this.getEndpoint();
            const url = new URL(endpoint);
            return new Promise<string[]>((resolve) => {
                const client = url.protocol === 'https:' ? https : http;
                const req = client.get(`${endpoint}/api/tags`, { timeout: 5000 }, (res) => {
                    let data = '';
                    res.on('data', (chunk: Buffer) => { data += chunk.toString(); });
                    res.on('end', () => {
                        try {
                            const json = JSON.parse(data);
                            resolve((json.models || []).map((m: any) => m.name || m.model));
                        } catch { resolve([]); }
                    });
                });
                req.on('error', () => resolve([]));
                req.on('timeout', () => { req.destroy(); resolve([]); });
            });
        } catch { return []; }
    }

    /** Pick best available model: user-configured > deepseek-coder > any coding model > first model */
    private async selectModel(preferred?: string): Promise<string> {
        const configured = this.getModel();
        if (configured) { return configured; }
        if (preferred) { return preferred; }

        const models = await this.listModels();
        if (models.length === 0) { throw new Error('No Ollama models installed. Run: ollama pull deepseek-coder-v2'); }

        // Prefer coding-focused models
        const codingKeywords = ['coder', 'code', 'deepseek', 'qwen', 'codellama', 'starcoder'];
        const codingModel = models.find(m => codingKeywords.some(k => m.toLowerCase().includes(k)));
        if (codingModel) { return codingModel; }

        return models[0];
    }

    async send(messages: LLMMessage[], opts?: SendOptions): Promise<LLMResponse> {
        const startMs = Date.now();
        const endpoint = this.getEndpoint();
        const model = await this.selectModel(opts?.preferredModel);

        const payload: Record<string, unknown> = {
            model,
            messages: messages.map(m => ({ role: m.role, content: m.content })),
            stream: false,
            options: {
                num_predict: opts?.maxTokens || 4096,
                temperature: opts?.temperature ?? 0.7,
            },
        };

        // Structured output: enforce JSON mode for deterministic parsing
        if (opts?.responseFormat === 'json') {
            payload.format = 'json';
        }

        const body = JSON.stringify(payload);

        const url = new URL(`${endpoint}/api/chat`);
        const client = url.protocol === 'https:' ? https : http;

        return new Promise<LLMResponse>((resolve, reject) => {
            const req = client.request({
                hostname: url.hostname,
                port: url.port || (url.protocol === 'https:' ? 443 : 11434),
                path: url.pathname,
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'Content-Length': Buffer.byteLength(body),
                },
            }, (res) => {
                let data = '';
                res.on('data', (chunk: Buffer) => { data += chunk.toString(); });
                res.on('end', () => {
                    try {
                        const json = JSON.parse(data);
                        if (json.error) {
                            reject(new Error(`Ollama: ${json.error}`));
                            return;
                        }
                        const text = json.message?.content || '';
                        if (!text) {
                            reject(new Error('Ollama: Empty response'));
                            return;
                        }
                        resolve({
                            text,
                            inputTokens: json.prompt_eval_count || 0,
                            outputTokens: json.eval_count || 0,
                            model: json.model || model,
                            provider: 'ollama',
                            latencyMs: Date.now() - startMs,
                        });
                    } catch {
                        reject(new Error(`Ollama: Failed to parse response — ${data.slice(0, 200)}`));
                    }
                });
            });

            req.on('error', (e) => reject(new Error(`Ollama connection error: ${e.message}. Is Ollama running?`)));
            req.setTimeout(300000, () => { req.destroy(); reject(new Error('Ollama: Request timeout (5 min)')); });
            req.write(body);
            req.end();
        });
    }
}
