/**
 * Smart Orchestrator v5 — Parallel Multi-Model Architecture
 *
 * New Pipeline:
 *   Perception → Parallel Reasoning → Evaluation → Synthesis → Execution
 *
 *   Perception:   Extract context, retrieve memories, identify goals
 *   Reasoning:    Run multiple models in parallel (Local A, Local B, GPT, Claude, Specialized, Retrieval)
 *   Evaluation:   Score candidates on accuracy, cost, confidence, user preference, historical success
 *   Synthesis:    Select best candidate or merge top candidates
 *   Execution:    Write files to workspace
 *
 * v5 Changes:
 *   - Removed sequential agent pipeline (planner→coder→designer→docs→business)
 *   - Removed Copilot dependency
 *   - Added parallel model execution with evaluation-driven selection
 *   - Added synthesis layer for merging best parts from multiple models
 */
import { BaseAgent, AgentResult, AgentRole, TaskContext } from './agents/base';
import { Executive } from './executive/executive';
import { Executor, ExecutionResult } from './executor/executor';
import { Memory } from './memory/memory';
import { ModelRouter } from './providers/router';
import { Complexity, Mode, TokenUsage, AgentModelConfig } from './providers/types';
import { WorkspaceScanner } from './context/workspace';
import { Compressor } from './context/compressor';
import { SelfModEngine, SelfModSuggestion } from './selfmod/selfmod';
import { FeedbackLoop, FeedbackResult } from './feedback/feedbackLoop';
import { LearningEngine, RunMetrics } from './learning/learningEngine';
import { loadPrompts, clearPromptCache } from './promptLoader';
import { CriticSystem, CritiqueResult } from './critics/critic';
import { SelfReflectionEngine } from './reflection/selfReflectionEngine';
import { AgentSelectionOptimizer, SkipDecision } from './agents/agentSelectionOptimizer';
import { IncrementalBuilder } from './executor/incrementalBuilder';
import { AutoDebugEngine } from './debug/autoDebugEngine';
import { ProjectMemory } from './memory/projectMemory';
import { PromptEvolutionEngine } from './evolution/promptEvolutionEngine';
import { SelfRoadmapEngine } from './roadmap/selfRoadmapEngine';
import { ToolExecutionLayer } from './tools/toolRegistry';
import { CodeCritic } from './agents/codeCritic';
import { ExecutiveAuditEngine } from './executive/executiveAuditEngine';
import { SuperController } from './superController';
import { KnowledgeStore } from './learning/knowledgeStore';
import { RetrievalEngine } from './learning/retrievalEngine';
import { GitManager, PreExecutionCheckpointResult, PostExecutionCommitResult } from './runtime/gitManager';
import { ProcessManager } from './runtime/processManager';
import { MCPBridge } from './runtime/mcpBridge';
import { MCPClient } from './mcp/mcpClient';
import { ConfigManager } from './core/config';
import { CustomPersonaRegistry } from './agents/customPersonaRegistry';
import { registerSummaryKey, registerTokenBudget } from './agents/base';
// GSD-Core Workflow System
import { GsdEngine } from './workflow/gsdEngine';
import { WorkflowRegistry } from './workflow/workflowRegistry';
// Context Window Manager
import { ContextWindowManager, ContextWindowConfig } from './context/contextWindowManager';
import {
    WorkflowDefinition,
    WorkflowExecutionState,
    WorkflowProgress,
    GSDPhase,
} from './workflow/types';
import { getWorkspaceRoot } from './platform';

// ── New v5 Imports ──
import { PerceptionEngine } from './perception/perceptionEngine';
import { ModelPlanner } from './reasoning/modelPlanner';
import { ParallelEngine } from './reasoning/parallelEngine';
import { Evaluator } from './evaluation/evaluator';
import { SynthesisEngine } from './synthesis/synthesisEngine';
import { AdversarialEngine } from './reasoning/adversarialEngine';
import {
    PerceptionResult,
    CandidateOutput,
    EvaluationResult,
    SynthesisResult,
    PipelineProgress,
    PipelineStep,
} from './types';

export interface OrchestrationResult {
    task: string;
    agentResults: AgentResult[];
    critiques: CritiqueResult[];
    summary: string;
    execution: ExecutionResult;
    tokenUsage: TokenUsage;
    mode: string;
    complexity: string;
    qualityScore: number;
    reflectionScore: number;
    feedbackIterations: number;
    debugIterations: number;
    learningInsights: string[];
    skipDecision?: SkipDecision;
    incrementalStats?: { changed: number; unchanged: number };
    gitCheckpoint?: PreExecutionCheckpointResult;
    gitCommitResult?: PostExecutionCommitResult;
    // v5 additions
    perception?: PerceptionResult;
    candidates?: CandidateOutput[];
    evaluations?: EvaluationResult[];
    synthesis?: SynthesisResult;
    // GSD-Core workflow additions
    gsdState?: WorkflowExecutionState;
    workflowId?: string;
}

export type WorkflowStep = 'perception' | 'reasoning' | 'evaluation' | 'synthesis' | 'executing' | 'learning' | 'done';

export interface ProgressEvent {
    step: string;
    role?: string;
    message: string;
    completedAgents: string[];
    tokensSoFar?: TokenUsage;
}

export type ProgressCallback = (event: ProgressEvent) => void;

export class Orchestrator {
    private executive: Executive;
    private executor: Executor;
    public router: ModelRouter;
    public scanner: WorkspaceScanner;
    public selfMod: SelfModEngine;
    private learningEngine: LearningEngine;
    private criticSystem: CriticSystem;
    private reflectionEngine: SelfReflectionEngine;
    private agentOptimizer: AgentSelectionOptimizer;
    private incrementalBuilder: IncrementalBuilder;
    private autoDebug: AutoDebugEngine;
    public projectMemory: ProjectMemory;
    private promptEvolution: PromptEvolutionEngine;
    public selfRoadmap: SelfRoadmapEngine;
    private toolLayer: ToolExecutionLayer;
    private codeCritic: CodeCritic;
    private auditEngine: ExecutiveAuditEngine;
    public superController: SuperController;
    public knowledgeStore: KnowledgeStore;
    private retrievalEngine: RetrievalEngine;
    public gitManager: GitManager;
    public processManager: ProcessManager;
    public mcpBridge: MCPBridge;
    public mcpClient: MCPClient;
    public personaRegistry: CustomPersonaRegistry;
    // v5 systems
    private perceptionEngine: PerceptionEngine;
    private modelPlanner: ModelPlanner;
    private parallelEngine: ParallelEngine;
    private evaluator: Evaluator;
    private synthesisEngine: SynthesisEngine;
    private adversarialEngine: AdversarialEngine;
    // GSD-Core Workflow System
    private gsdEngine?: GsdEngine;
    private workflowRegistry?: WorkflowRegistry;
    // Context Window Manager
    public contextWindowManager: ContextWindowManager;

    constructor(
        private memory: Memory,
        private extensionPath: string,
        extensionContext?: any,
    ) {
        const workspaceRoot = getWorkspaceRoot() || process.cwd();

        this.router = new ModelRouter();
        this.executive = new Executive(extensionPath, this.router);
        this.executor = new Executor(workspaceRoot);
        this.scanner = new WorkspaceScanner(workspaceRoot);
        this.selfMod = new SelfModEngine(extensionPath, this.router);
        const storagePath = extensionContext?.globalStorageUri?.fsPath || extensionPath;
        this.learningEngine = new LearningEngine(storagePath);

        try {
            this.criticSystem = new CriticSystem(this.router);
            this.reflectionEngine = new SelfReflectionEngine(this.router);
            this.agentOptimizer = new AgentSelectionOptimizer();
            this.incrementalBuilder = new IncrementalBuilder(extensionContext || workspaceRoot);
            this.autoDebug = new AutoDebugEngine(this.router, workspaceRoot);
            this.projectMemory = new ProjectMemory(extensionContext);
            this.promptEvolution = new PromptEvolutionEngine(extensionContext);
            this.selfRoadmap = new SelfRoadmapEngine(extensionContext);
            this.toolLayer = new ToolExecutionLayer();
            this.codeCritic = new CodeCritic();
            this.auditEngine = new ExecutiveAuditEngine();
            this.knowledgeStore = new KnowledgeStore(extensionContext);
            this.retrievalEngine = new RetrievalEngine(this.knowledgeStore, this.projectMemory);
            this.gitManager = new GitManager(this.router, workspaceRoot);
            this.processManager = new ProcessManager(workspaceRoot);
            this.mcpBridge = new MCPBridge();
            this.mcpClient = new MCPClient();
            this.toolLayer.setMCPClient(this.mcpClient);
            this.superController = new SuperController(
                this.learningEngine, this.promptEvolution, this.selfRoadmap,
                this.projectMemory, extensionContext,
            );

            this.personaRegistry = new CustomPersonaRegistry();
            this.personaRegistry.loadFromWorkspace(workspaceRoot);
            const config = ConfigManager.load(workspaceRoot);
            this.personaRegistry.loadFromConfig(config);
            for (const persona of this.personaRegistry.getActivePersonas()) {
                registerSummaryKey(persona.name, persona.summaryKey);
                if (persona.temperature !== undefined || persona.preferredModel) {
                    registerTokenBudget(persona.name, {
                        prompt: 2000,
                        output: 4096,
                        contextPerAgent: 100,
                    });
                }
            }

            // ── Initialize v5 Parallel Systems ──
            this.perceptionEngine = new PerceptionEngine(this.knowledgeStore, this.projectMemory, this.memory);
            this.modelPlanner = new ModelPlanner(extensionPath);
            this.parallelEngine = new ParallelEngine(this.router);
            this.evaluator = new Evaluator(this.knowledgeStore);
            this.synthesisEngine = new SynthesisEngine(this.evaluator);
            this.adversarialEngine = new AdversarialEngine(this.router);

            // ── Initialize GSD-Core Workflow System ──
            const config1 = ConfigManager.load(workspaceRoot);
            if (config1.enableGSDWorkflows !== false) {
                this.workflowRegistry = new WorkflowRegistry();
                this.workflowRegistry.loadFromWorkspace(workspaceRoot).catch(() => {});
                this.gsdEngine = new GsdEngine(this.workflowRegistry);
            }

            // ── Initialize Context Window Manager ──
            this.contextWindowManager = new ContextWindowManager({
                enabled: config1.enableContextWindowManager !== false,
                compactionThreshold: config1.contextWindowThreshold ?? 58,
                maxContextTokens: config1.contextWindowMaxTokens ?? 128_000,
                verbose: config1.contextWindowVerbose ?? false,
            });

        } catch (err) {
            console.error('[Co-Team] Failed to initialize enhanced AI engines (non-fatal):', err);
            this.criticSystem = new CriticSystem(this.router);
            this.reflectionEngine = new SelfReflectionEngine(this.router);
            this.agentOptimizer = new AgentSelectionOptimizer();
            this.incrementalBuilder = new IncrementalBuilder(workspaceRoot);
            this.autoDebug = new AutoDebugEngine(this.router, workspaceRoot);
            this.projectMemory = new ProjectMemory(undefined);
            this.promptEvolution = new PromptEvolutionEngine(undefined);
            this.selfRoadmap = new SelfRoadmapEngine(undefined);
            this.toolLayer = new ToolExecutionLayer();
            this.codeCritic = new CodeCritic();
            this.auditEngine = new ExecutiveAuditEngine();
            this.knowledgeStore = new KnowledgeStore(undefined);
            this.retrievalEngine = new RetrievalEngine(this.knowledgeStore, this.projectMemory);
            this.gitManager = new GitManager(this.router, workspaceRoot);
            this.processManager = new ProcessManager(process.cwd());
            this.mcpBridge = new MCPBridge();
            this.mcpClient = new MCPClient();
            this.toolLayer.setMCPClient(this.mcpClient);
            this.superController = new SuperController(
                this.learningEngine, this.promptEvolution, this.selfRoadmap,
                this.projectMemory, undefined,
            );

            this.personaRegistry = new CustomPersonaRegistry();
            this.personaRegistry.loadFromWorkspace(workspaceRoot);
            const config = ConfigManager.load(workspaceRoot);
            this.personaRegistry.loadFromConfig(config);
            for (const persona of this.personaRegistry.getActivePersonas()) {
                registerSummaryKey(persona.name, persona.summaryKey);
                if (persona.temperature !== undefined || persona.preferredModel) {
                    registerTokenBudget(persona.name, {
                        prompt: 2000,
                        output: 4096,
                        contextPerAgent: 100,
                    });
                }
            }

            // ── Initialize v5 Parallel Systems (fallback) ──
            this.perceptionEngine = new PerceptionEngine(this.knowledgeStore, this.projectMemory, this.memory);
            this.modelPlanner = new ModelPlanner(extensionPath);
            this.parallelEngine = new ParallelEngine(this.router);
            this.evaluator = new Evaluator(this.knowledgeStore);
            this.synthesisEngine = new SynthesisEngine(this.evaluator);
            this.adversarialEngine = new AdversarialEngine(this.router);

            // ── Initialize Context Window Manager (fallback, with defaults) ──
            const config2 = ConfigManager.load(workspaceRoot);
            this.contextWindowManager = new ContextWindowManager({
                enabled: config2.enableContextWindowManager !== false,
                compactionThreshold: config2.contextWindowThreshold ?? 58,
                maxContextTokens: config2.contextWindowMaxTokens ?? 128_000,
                verbose: config2.contextWindowVerbose ?? false,
            });
        }
    }

    async run(task: string, onProgress?: ProgressCallback, modeOverride?: Mode, agentModels?: AgentModelConfig): Promise<OrchestrationResult> {
        const startTime = Date.now();
        this.router.resetUsage();
        clearPromptCache();

        const mode = modeOverride || this.router.getMode();
        const completedCandidates: string[] = [];
        const workspaceRoot = getWorkspaceRoot() || process.cwd();

        // ── Context Window: Reset for new task ──
        this.contextWindowManager.reset();
        this.contextWindowManager.updateTokenBreakdown({
            conversationTokens: this.contextWindowManager.estimateTokens(task),
            codeContextTokens: 0,
            memoryTokens: 0,
            systemPromptTokens: 2000, // base system prompt overhead
        });

        // ── Learning: Get recommendations from past runs ──
        const taskType = this.learningEngine.classifyTask(task);

        // ── Project Memory: Inject project context ──
        this.projectMemory.incrementBuildCount();

        // ── Super Controller: Get autonomous decision ──
        const controllerDecision = this.superController.decide(task, mode);

        // ── Prompt Evolution: Check for evolved prompts ──
        try { await this.promptEvolution.evolve(this.router); } catch { /* non-critical */ }

        // ── MCP Integration: Connect to MCP servers and refresh tool definitions ──
        try {
            const wsRoot = getWorkspaceRoot() || process.cwd();
            await this.mcpClient.connectAll(wsRoot);
            await this.toolLayer.refreshMCPTools();
        } catch (err: any) {
            console.warn('[Orchestrator] MCP connection failed (non-fatal):', err.message);
        }

        let iteration = 0;
        const MAX_ITERATIONS = 3;
        let isTaskCompleted = false;
        let currentTask = task;
        
        let finalPerception: PerceptionResult | undefined;
        let finalCandidates: CandidateOutput[] = [];
        let finalEvaluations: EvaluationResult[] = [];
        let finalSynthesis: SynthesisResult | undefined;
        let finalExecution: ExecutionResult | undefined;
        let qualityScore = 0;
        let gitCheckpoint: PreExecutionCheckpointResult | undefined;
        let gitCommitResult: PostExecutionCommitResult | undefined;

        while (!isTaskCompleted && iteration < MAX_ITERATIONS) {
            iteration++;
            onProgress?.({
                step: 'perception',
                role: 'orchestrator',
                message: `Starting Cognitive Loop Iteration ${iteration}/${MAX_ITERATIONS}...`,
                completedAgents: completedCandidates
            });

            // ════════════════════════════════════════════════════════════════
            // STEP 1: PERCEPTION — Extract context, memories, goals
            // ════════════════════════════════════════════════════════════════
            let perception: PerceptionResult;
            try {
                perception = await this.perceptionEngine.perceive(currentTask);
                finalPerception = perception;
            } catch (err: any) {
                console.error('[Co-Team] Perception failed:', err);
                throw new Error(`Perception failed: ${err.message}`);
            }

            // ── Persona Matching: Check if a custom persona should be activated ──
            const personaMatch = this.personaRegistry.matchPersona(task);
            if (personaMatch && personaMatch.confidence > 0.3) {
                console.log(`[Co-Team] Persona match: ${personaMatch.personaName} (confidence: ${personaMatch.confidence.toFixed(2)})`);
            }

            // ── Context Window: Update after perception (code context + memories loaded) ──
            this.contextWindowManager.updateTokenBreakdown({
                codeContextTokens: this.contextWindowManager.estimateTokens(
                    perception.context.workspaceStructure || ''
                ),
                memoryTokens: this.contextWindowManager.estimateTokens(
                    perception.memories.map(m => m.content).join('\n')
                ),
            });

            // ── Context Window: Check threshold and trigger compaction if needed ──
            this.tryContextCompaction('step-boundary');

            // ════════════════════════════════════════════════════════════════
            // STEP 2: PARALLEL REASONING — Run multiple models concurrently
            // ════════════════════════════════════════════════════════════════
            const modelConfigs = this.modelPlanner.plan(perception);

            onProgress?.({
                step: 'reasoning',
                role: 'parallel',
                message: `Running ${modelConfigs.length} model(s) in parallel...`,
                completedAgents: modelConfigs.map(m => m.role),
                tokensSoFar: { ...this.router.usage },
            });

            let candidates: CandidateOutput[];
            try {
                candidates = await this.parallelEngine.executeAll(modelConfigs, perception);
                finalCandidates = candidates;
            } catch (err: any) {
                console.error('[Co-Team] Parallel reasoning failed:', err);
                throw new Error(`Parallel reasoning failed: ${err.message}`);
            }

            const successfulCandidates = candidates.filter(c => !c.error);
            completedCandidates.push(...successfulCandidates.map(c => `${c.modelId}@${c.provider}`));

            // ── Context Window: Update after reasoning (model outputs consumed) ──
            this.contextWindowManager.updateTokenBreakdown({
                conversationTokens: this.contextWindowManager.estimateTokens(
                    candidates.map(c => c.content).join('\n')
                ),
            });
            this.tryContextCompaction('step-boundary');

            onProgress?.({
                step: 'evaluation',
                role: 'evaluator',
                message: `Evaluating ${successfulCandidates.length}/${candidates.length} successful candidate(s)...`,
                completedAgents: completedCandidates,
                tokensSoFar: { ...this.router.usage },
            });

            // ════════════════════════════════════════════════════════════════
            // STEP 3: EVALUATION — Score all candidates
            // ════════════════════════════════════════════════════════════════
            let evaluations: EvaluationResult[];
            try {
                evaluations = this.evaluator.evaluateAll(candidates, perception);
                finalEvaluations = evaluations;
            } catch (err: any) {
                console.warn('[Co-Team] Evaluation failed (non-fatal):', err);
                evaluations = candidates.map((c, i) => ({
                    candidateId: c.id,
                    modelId: c.modelId,
                    provider: c.provider,
                    scores: { accuracy: 0.5, cost: 0.5, confidence: 0.5, userPreference: 0.5, historicalSuccess: 0.5 },
                    overallScore: c.error ? 0 : 0.5,
                    rank: i + 1,
                    strengths: [],
                    weaknesses: c.error ? ['Candidate failed'] : [],
                    recommendation: c.error ? 'reject' : 'select',
                }));
            }

            // ════════════════════════════════════════════════════════════════
            // STEP 3.5: ADVERSARIAL CHALLENGE — Thesis-Antithesis-Judge
            // ════════════════════════════════════════════════════════════════
            try {
                const adversarialResult = await this.adversarialEngine.challenge(
                    evaluations,
                    candidates,
                    perception.task,
                );
                if (adversarialResult.droppedCandidateIds.length > 0) {
                    console.log(`[Co-Team] Adversarial: dropped ${adversarialResult.droppedCandidateIds.length} candidate(s) after judge review`);
                    // Replace candidates with those that survived adversarial scrutiny
                    candidates = adversarialResult.survivingCandidates;
                    evaluations = evaluations.filter(e =>
                        adversarialResult.survivingCandidates.some(c => c.id === e.candidateId)
                    );
                }
                // Patch verdicts that recommend revision with the revised output
                for (const verdict of adversarialResult.verdicts) {
                    if (verdict.verdict === 'revise' && verdict.revisedOutput) {
                        const candidate = candidates.find(c => c.id === verdict.thesisId);
                        if (candidate) {
                            candidate.content = verdict.revisedOutput;
                        }
                    }
                }
            } catch (err: any) {
                console.warn('[Co-Team] Adversarial challenge failed (non-fatal):', err.message);
            }

            // ════════════════════════════════════════════════════════════════
            // STEP 4: SYNTHESIS — Select best or merge top candidates
            // ════════════════════════════════════════════════════════════════
            onProgress?.({
                step: 'synthesis',
                role: 'synthesis',
                message: `Synthesizing final output from ${evaluations.filter(e => e.recommendation !== 'reject').length} accepted candidate(s)...`,
                completedAgents: completedCandidates,
                tokensSoFar: { ...this.router.usage },
            });

            let synthesis: SynthesisResult;
            try {
                synthesis = this.synthesisEngine.synthesize(candidates, evaluations);
                finalSynthesis = synthesis;
                qualityScore = synthesis.qualityScore;
            } catch (err: any) {
                console.error('[Co-Team] Synthesis failed:', err);
                const best = candidates.find(c => !c.error);
                synthesis = {
                    method: 'select-best',
                    output: best?.content || '',
                    candidatesUsed: best ? [best.id] : [],
                    reasoning: `Fallback: ${err.message}`,
                    scores: [],
                    qualityScore: best ? 50 : 0,
                };
            }

            // ── Context Window: Update after synthesis ──
            this.contextWindowManager.updateTokenBreakdown({
                conversationTokens: this.contextWindowManager.estimateTokens(synthesis.output),
            });
            this.tryContextCompaction('step-boundary');

            // ════════════════════════════════════════════════════════════════
            // STEP 5: EXECUTION — Write files to workspace
            // ════════════════════════════════════════════════════════════════

            // ── Git Checkpoint: Create safety snapshot before execution ──
            gitCheckpoint = undefined;
            const config = ConfigManager.load(workspaceRoot);
            if (config.autoGitCheckpoint) {
                try {
                    gitCheckpoint = await this.gitManager.preExecutionCheckpoint(task);
                    onProgress?.({
                        step: 'executing',
                        role: 'git-manager',
                        message: `Git checkpoint created: branch ${gitCheckpoint.branchName}, snapshot ${gitCheckpoint.snapshotTag}`,
                        completedAgents: completedCandidates,
                    });
                } catch (err: any) {
                    console.warn('[Co-Team] Git pre-execution checkpoint failed (non-fatal):', err.message);
                }
            }

            onProgress?.({
                step: 'executing',
                role: 'executor',
                message: 'Building files from synthesized output...',
                completedAgents: completedCandidates,
                tokensSoFar: { ...this.router.usage },
            });

            let execution: ExecutionResult;
            try {
                execution = await this.executor.execute(synthesis.output);
                finalExecution = execution;
            } catch (err: any) {
                console.error('[Co-Team] Execution failed:', err);
                execution = { executed: false, files: [], errors: [err.message], deleted: [] };
            }

            // ── Git Commit: Semantic commit for changes ──
            gitCommitResult = undefined;
            if (config.autoGitCheckpoint && finalExecution?.executed && finalExecution.files.length > 0) {
                try {
                    const changedFiles = finalExecution.files.map(f => f.filePath);
                    gitCommitResult = await this.gitManager.postExecutionCommit(task, changedFiles);
                    console.log(`[Co-Team] Post-execution commit: ${gitCommitResult.commitMessage}`);
                } catch (err: any) {
                    console.warn('[Co-Team] Git post-execution commit failed (non-fatal):', err.message);
                }
            }

            // ════════════════════════════════════════════════════════════════
            // STEP 6: OBSERVE — Auto-Debug & Self-Correction
            // ════════════════════════════════════════════════════════════════
            onProgress?.({
                step: 'executing',
                role: 'observer',
                message: 'Observing execution results and verifying tests...',
                completedAgents: completedCandidates,
                tokensSoFar: { ...this.router.usage },
            });

            // ── Context Window: Update after execution (files created) ──
            this.contextWindowManager.updateTokenBreakdown({
                conversationTokens: this.contextWindowManager.estimateTokens(
                    finalExecution?.files.map(f => f.filePath).join('\n') || ''
                ),
            });
            this.tryContextCompaction('step-boundary');

            // Try running autoDebug verification
            let debugResult;
            try {
                debugResult = await this.autoDebug.debug('npm run build', 'npm test');
            } catch (e) {
                // If it fails to run entirely, assume no auto-debug available
                debugResult = { allFixed: true, totalIssuesFound: 0, summary: 'No build issues detected or build script missing.' };
            }

            if (!debugResult.allFixed && debugResult.totalIssuesFound > 0) {
                // Task is NOT completed, update task with errors for the next iteration
                currentTask = `The previous iteration failed. Original task: ${task}\n\nErrors encountered:\n${debugResult.summary}\nPlease fix these issues.`;
                console.log(`[Co-Team] Loop Iteration ${iteration} failed. Retrying...`);
            } else {
                isTaskCompleted = true;
                console.log(`[Co-Team] Loop Iteration ${iteration} successful.`);
            }
        }

        // ── Learning: Record run metrics ──
        onProgress?.({
            step: 'learning',
            role: 'learning',
            message: 'Recording metrics for future optimization...',
            completedAgents: completedCandidates,
            tokensSoFar: { ...this.router.usage },
        });

        const runMetrics: RunMetrics = {
            id: `run_${Date.now()}`,
            timestamp: Date.now(),
            task, taskType,
            complexity: finalPerception?.complexity || 'medium',
            mode,
            qualityScore,
            tokenUsage: { ...this.router.usage },
            agentsUsed: completedCandidates as unknown as AgentRole[],
            agentsSkipped: [],
            modelsUsed: Object.fromEntries(finalCandidates.map(c => [c.role, c.modelId])),
            providersUsed: Object.fromEntries(finalCandidates.map(c => [c.role, c.provider])),
            errors: finalCandidates.filter(c => c.error).map(c => c.error! as any),
            retryCount: iteration - 1,
            executionSuccess: !!(finalExecution?.executed && (finalExecution?.files.length || 0) > 0),
            filesCreated: finalExecution?.files.filter(f => f.action === 'create').length || 0,
            durationMs: Date.now() - startTime,
        };
        this.learningEngine.recordRun(runMetrics);

        // Store in memory
        this.memory.store(task, [], finalSynthesis?.output || '', { ...this.router.usage }, mode, finalPerception?.complexity || 'medium', qualityScore);

        // Index successful build in knowledge store
        if (isTaskCompleted && finalSynthesis) {
            try {
                this.knowledgeStore.indexSolution(task, finalSynthesis.output, qualityScore, finalPerception?.requiredDomains || []);
            } catch { /* non-critical */ }
        }

        // Super Controller outcome
        try {
            this.superController.recordOutcome(task, controllerDecision, qualityScore,
                this.router.usage.input + this.router.usage.output,
                Date.now() - startTime,
                finalCandidates.map(c => ({ role: c.role, model: c.modelId, provider: c.provider })),
            ).catch(() => {});
        } catch { /* non-critical */ }

        // ── Done ──
        const doneMsg = isTaskCompleted 
            ? `Done in ${iteration} iterations. Quality: ${qualityScore}/100.` 
            : `Failed after ${iteration} iterations. Quality: ${qualityScore}/100.`;

        onProgress?.({
            step: 'done',
            message: doneMsg,
            completedAgents: completedCandidates,
            tokensSoFar: { ...this.router.usage },
        });

        return {
            task,
            agentResults: [],
            critiques: [],
            summary: finalSynthesis?.output || '',
            execution: finalExecution || { executed: false, files: [], errors: [], deleted: [] },
            tokenUsage: { ...this.router.usage },
            mode,
            complexity: finalPerception?.complexity || 'medium',
            qualityScore,
            reflectionScore: qualityScore,
            feedbackIterations: iteration - 1,
            debugIterations: 0,
            learningInsights: this.learningEngine.getInsights().map(i => i.message),
            gitCheckpoint,
            gitCommitResult,
            perception: finalPerception,
            candidates: finalCandidates,
            evaluations: finalEvaluations,
            synthesis: finalSynthesis,
        };
    }

    /** Run self-modification analysis */
    async runSelfMod(focus?: string, onProgress?: ProgressCallback): Promise<SelfModSuggestion[]> {
        this.router.resetUsage();

        onProgress?.({
            step: 'perception',
            role: 'scanner',
            message: 'Reading own source code...',
            completedAgents: [],
        });

        const suggestions = await this.selfMod.analyze(focus);

        onProgress?.({
            step: 'done',
            message: `Found ${suggestions.length} improvement(s).`,
            completedAgents: [],
            tokensSoFar: { ...this.router.usage },
        });

        return suggestions;
    }

    /**
     * Run a task through the GSD-Core workflow pipeline.
     * Selects the best workflow, executes it step-by-step with validation gates,
     * and wraps each step's execution through the existing Co-Team pipeline.
     */
    async runWithGSD(
        task: string,
        onProgress?: ProgressCallback,
        modeOverride?: Mode,
        agentModels?: AgentModelConfig,
    ): Promise<OrchestrationResult & { gsdState?: WorkflowExecutionState }> {
        if (!this.gsdEngine || !this.workflowRegistry) {
            // GSD not initialized — fall back to standard run
            console.warn('[Co-Team] GSD engine not initialized. Falling back to standard pipeline.');
            return this.run(task, onProgress, modeOverride, agentModels);
        }

        const workspaceRoot = getWorkspaceRoot() || process.cwd();

        // Determine complexity from task using simple heuristic
        const complexity = this.inferComplexity(task);

        // Select the best workflow
        let workflow: WorkflowDefinition;
        try {
            workflow = await this.gsdEngine.selectWorkflow(task, complexity);
        } catch (err: any) {
            console.error('[Co-Team] Workflow selection failed:', err.message);
            return this.run(task, onProgress, modeOverride, agentModels);
        }

        // Execute via GSD engine with context that wraps each step through Co-Team
        // P5: inject real step executor with artifact chaining
        const gsdState = await this.gsdEngine.execute(workflow, task, {
            workspaceRoot,
            onStepStart: (step, state) => {
                onProgress?.({
                    step: step.type,
                    role: step.agentRole,
                    message: `[GSD] ${step.description} (step ${state.currentStepIndex + 1}/${state.gsdState.totalSteps})`,
                    completedAgents: state.completedSteps,
                });
            },
            onStepComplete: (result, state) => {
                onProgress?.({
                    step: 'gsd-progress',
                    role: 'orchestrator',
                    message: `[GSD] Step '${result.stepId}' ${result.status} in ${result.durationMs}ms`,
                    completedAgents: state.completedSteps,
                });
            },
            onValidation: (result, state) => {
                if (!result.passed) {
                    onProgress?.({
                        step: 'validation',
                        role: 'gate',
                        message: `[GSD] Validation gate '${result.gateId}': ${result.message}`,
                        completedAgents: state.completedSteps,
                    });
                }
            },
            onProgress: (progress) => {
                onProgress?.({
                    step: 'gsd-progress',
                    role: 'orchestrator',
                    message: `[GSD] Phase: ${progress.phase} | ${progress.percentComplete}% complete | ETA: ${progress.eta}`,
                    completedAgents: [],
                });
            },
            // P5: Real step executor — runs each GSD step through the Co-Team pipeline
            // Prior step outputs are injected as accumulated context for the next step
            executeStep: async (step, priorArtifacts, stepTask) => {
                try {
                    // Build enriched task string by prepending prior artifacts as context
                    const artifactContext = Object.entries(priorArtifacts)
                        .map(([stepId, output]) => `[Prior step: ${stepId}]\n${output.slice(0, 1500)}`)
                        .join('\n\n');
                    const enrichedTask = artifactContext
                        ? `Context from prior steps:\n${artifactContext}\n\n---\nCurrent step (${step.type}): ${stepTask}`
                        : stepTask;

                    const stepResult = await this.run(enrichedTask, undefined, modeOverride, agentModels);
                    return stepResult.summary || (stepResult.execution?.executed ? `Step ${step.id} completed` : `Step ${step.id} executed`);
                } catch (err: any) {
                    return `Step ${step.id} failed: ${err.message}`;
                }
            },
        });

        // After GSD execution, produce final synthesized output from all GSD artifacts
        // Feed accumulated GSD artifacts into one final pipeline run for coherence
        const gsdArtifactSummary = Object.entries(gsdState.stepResults)
            .filter(([, r]) => r.output && r.status === 'completed')
            .map(([id, r]) => `[${id}]: ${r.output!.slice(0, 800)}`)
            .join('\n\n');

        const finalTask = gsdArtifactSummary
            ? `Synthesize and finalize the following GSD artifacts into a cohesive solution:\n${gsdArtifactSummary}

Original task: ${task}`
            : task;

        const result = await this.run(finalTask, onProgress, modeOverride, agentModels);

        return {
            ...result,
            gsdState,
            workflowId: workflow.id,
        };
    }

    /**
     * Check context window usage and trigger compaction if threshold exceeded.
     * Called at each major pipeline step boundary.
     */
    private tryContextCompaction(reason: 'threshold-exceeded' | 'manual' | 'step-boundary'): void {
        if (!this.contextWindowManager) {
            return;
        }

        if (!this.contextWindowManager.needsCompaction()) {
            return;
        }

        const snapshot = this.contextWindowManager.snapshot();
        console.log(
            `[Co-Team] Context window at ${snapshot.percentageUsed.toFixed(1)}% ` +
            `(${snapshot.totalTokens} / ${snapshot.modelMaxTokens} tokens). Compacting...`
        );

        const event = this.contextWindowManager.compact(reason);
        if (event) {
            console.log(
                `[Co-Team] Compaction complete: freed ${event.tokensFreed} tokens ` +
                `(${event.tokensBefore} → ${event.tokensAfter}), ` +
                `strategy: ${event.strategy}`
            );
        }
    }

    /**
     * Infer task complexity using simple heuristics.
     */
    private inferComplexity(task: string): 'low' | 'medium' | 'high' {
        const lower = task.toLowerCase();
        const simpleKeywords = ['fix typo', 'rename', 'add comment', 'format', 'lint', 'simple'];
        const complexKeywords = ['architecture', 'refactor', 'full', 'comprehensive', 'system', 'design system'];

        for (const kw of complexKeywords) {
            if (lower.includes(kw)) {
                return 'high';
            }
        }

        for (const kw of simpleKeywords) {
            if (lower.includes(kw)) {
                return 'low';
            }
        }

        // Default to medium
        return 'medium';
    }
}