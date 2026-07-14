/**
 * Parallel Engine — Manages concurrent model execution
 * Spawns N model tasks in parallel, collects results, handles timeouts/failures.
 */
import { ModelTaskConfig, CandidateOutput, PerceptionResult } from '../types';
import { ModelRouter } from '../providers/router';
import { LLMMessage } from '../providers/types';
import { SystemPromptBuilder } from './systemPromptBuilder';

export class ParallelEngine {
    private timeoutMs = 120000; // 2 min default timeout per model

    constructor(
        private router: ModelRouter,
    ) {}

    setTimeouts(ms: number) {
        this.timeoutMs = ms;
    }

    async executeAll(
        configs: ModelTaskConfig[],
        perception: PerceptionResult,
    ): Promise<CandidateOutput[]> {
        const tasks = configs.map(config => this.executeSingle(config, perception));
        const settled = await Promise.allSettled(tasks);

        const results: CandidateOutput[] = [];
        for (let i = 0; i < settled.length; i++) {
            const outcome = settled[i];
            const config = configs[i];

            if (outcome.status === 'fulfilled') {
                results.push(outcome.value);
            } else {
                // Record failed candidate with error
                results.push({
                    id: `candidate_${config.id}_failed`,
                    modelId: config.modelId,
                    provider: config.provider,
                    role: config.role,
                    content: '',
                    tokenUsage: { input: 0, output: 0 },
                    latencyMs: 0,
                    timestamp: Date.now(),
                    goalsAddressed: [],
                    error: outcome.reason instanceof Error ? outcome.reason.message : String(outcome.reason),
                });
            }
        }

        return results.sort((a, b) => a.latencyMs - b.latencyMs);
    }

    private async executeSingle(
        config: ModelTaskConfig,
        perception: PerceptionResult,
    ): Promise<CandidateOutput> {
        const startMs = Date.now();

        // Build the system prompt for this model
        const prompt = SystemPromptBuilder.build(config, perception);

        const messages: LLMMessage[] = [
            { role: 'system', content: prompt.system },
            { role: 'user', content: prompt.user },
        ];

        // Execute with timeout
        const result = await this.executeWithTimeout(
            config,
            messages,
            startMs,
        );

        return result;
    }

    private async executeWithTimeout(
        config: ModelTaskConfig,
        messages: LLMMessage[],
        startMs: number,
    ): Promise<CandidateOutput> {
        const timeoutPromise = new Promise<never>((_, reject) =>
            setTimeout(() => reject(new Error(`Model ${config.modelId} timed out after ${this.timeoutMs}ms`)), this.timeoutMs)
        );

        const executionPromise = (async () => {
            try {
                const response = await this.router.send(messages, config.role, {
                    maxTokens: config.maxTokens || 4096,
                    temperature: config.temperature ?? 0.7,
                    preferredModel: config.modelId !== 'auto' ? config.modelId : undefined,
                });

                return {
                    id: `candidate_${config.id}_${Date.now()}`,
                    modelId: response.model || config.modelId,
                    provider: response.provider,
                    role: config.role,
                    content: response.text,
                    tokenUsage: { input: response.inputTokens, output: response.outputTokens },
                    latencyMs: Date.now() - startMs,
                    timestamp: Date.now(),
                    goalsAddressed: [],
                    error: undefined,
                } as CandidateOutput;
            } catch (err) {
                throw new Error(`Model ${config.modelId} (${config.role}) failed: ${err instanceof Error ? err.message : String(err)}`);
            }
        })();

        return Promise.race([executionPromise, timeoutPromise]);
    }
}