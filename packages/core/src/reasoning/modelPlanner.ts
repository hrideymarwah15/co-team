/**
 * Model Planner — Determines which models to run in parallel based on perception
 *
 * Configures the 6 reasoning paths:
 *   Local Model A (coding), Local Model B (general),
 *   GPT/API Model, Claude/API Model,
 *   Specialized Agent, Retrieval Agent
 */
import { ModelTaskConfig, PerceptionResult } from '../types';
import { AVAILABLE_MODELS } from '../providers/types';
import { loadPrompts } from '../promptLoader';

export class ModelPlanner {
    private extensionPath: string;

    constructor(extensionPath: string) {
        this.extensionPath = extensionPath;
    }

    plan(perception: PerceptionResult): ModelTaskConfig[] {
        const configs: ModelTaskConfig[] = [];
        const prompts = loadPrompts(this.extensionPath);

        // Find available models by provider
        const ollamaModels = AVAILABLE_MODELS.filter(m => m.provider === 'ollama');
        const openRouterModels = AVAILABLE_MODELS.filter(m => m.provider === 'openrouter');

        // 1. Local Model A — coding-focused (Ollama)
        const codingOllama = ollamaModels.find(m => m.strengths.includes('coding'));
        if (codingOllama) {
            configs.push({
                id: 'local-a',
                modelId: codingOllama.id,
                provider: 'ollama',
                role: 'coder',
                systemPrompt: prompts.agents.coder,
                temperature: 0.3,
                maxTokens: 8192,
                priority: 10,
            });
        }

        // 2. Local Model B — general reasoning (Ollama)
        const generalOllama = ollamaModels.find(m => m.strengths.includes('general') || m.strengths.includes('reasoning'));
        if (generalOllama && generalOllama.id !== codingOllama?.id) {
            configs.push({
                id: 'local-b',
                modelId: generalOllama.id,
                provider: 'ollama',
                role: 'planner',
                systemPrompt: prompts.agents.planner,
                temperature: 0.5,
                maxTokens: 4096,
                priority: 7,
            });
        } else if (ollamaModels.length > 1) {
            // Use second Ollama model as general
            const second = ollamaModels[1];
            configs.push({
                id: 'local-b',
                modelId: second.id,
                provider: 'ollama',
                role: 'planner',
                systemPrompt: prompts.agents.planner,
                temperature: 0.5,
                maxTokens: 4096,
                priority: 7,
            });
        }

        // 3. GPT/API Model — Gemini or similar (OpenRouter)
        const geminiModel = openRouterModels.find(m => m.id.includes('gemini'));
        if (geminiModel) {
            configs.push({
                id: 'api-gpt',
                modelId: geminiModel.id,
                provider: 'openrouter',
                role: 'coder',
                systemPrompt: prompts.agents.coder,
                temperature: 0.3,
                maxTokens: 8192,
                priority: 9,
            });
        }

        // 4. Claude/API Model — DeepSeek or Llama (OpenRouter)
        const claudeLike = openRouterModels.find(m =>
            m.id.includes('deepseek') || m.id.includes('llama') || m.id.includes('qwen')
        );
        if (claudeLike && claudeLike.id !== geminiModel?.id) {
            configs.push({
                id: 'api-claude',
                modelId: claudeLike.id,
                provider: 'openrouter',
                role: 'executive',
                systemPrompt: prompts.agents.executive,
                temperature: 0.2,
                maxTokens: 8192,
                priority: 8,
            });
        } else if (openRouterModels.length > 0) {
            // Use another OpenRouter model
            configs.push({
                id: 'api-claude',
                modelId: openRouterModels[0].id,
                provider: 'openrouter',
                role: 'executive',
                systemPrompt: prompts.agents.executive,
                temperature: 0.2,
                maxTokens: 8192,
                priority: 8,
            });
        }

        // 5. Specialized Agent — domain-specific (runs regardless)
        configs.push({
            id: 'specialized',
            modelId: 'auto',
            provider: 'auto',
            role: 'designer',
            systemPrompt: prompts.agents.designer,
            temperature: 0.5,
            maxTokens: 4096,
            priority: 5,
        });

        // 6. Retrieval Agent — knowledge-based (uses Ollama if available)
        const retrievalModel = ollamaModels.length > 0 ? ollamaModels[0] : openRouterModels[0];
        if (retrievalModel) {
            configs.push({
                id: 'retrieval',
                modelId: retrievalModel.id,
                provider: retrievalModel.provider,
                role: 'docs',
                systemPrompt: prompts.agents.docs,
                temperature: 0.4,
                maxTokens: 4096,
                priority: 4,
            });
        }

        // Limit based on perception suggestion
        const maxCount = perception.suggestedParallelCount;
        return configs
            .sort((a, b) => b.priority - a.priority)
            .slice(0, maxCount);
    }
}