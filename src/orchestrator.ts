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
import { GitManager } from './runtime/gitManager';
import { ProcessManager } from './runtime/processManager';
import { MCPBridge } from './runtime/mcpBridge';
import * as vscode from 'vscode';

// ── New v5 Imports ──
import { PerceptionEngine } from './perception/perceptionEngine';
import { ModelPlanner } from './reasoning/modelPlanner';
import { ParallelEngine } from './reasoning/parallelEngine';
import { Evaluator } from './evaluation/evaluator';
import { SynthesisEngine } from './synthesis/synthesisEngine';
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
    // v5 additions
    perception?: PerceptionResult;
    candidates?: CandidateOutput[];
    evaluations?: EvaluationResult[];
    synthesis?: SynthesisResult;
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
    // v5 systems
    private perceptionEngine: PerceptionEngine;
    private modelPlanner: ModelPlanner;
    private parallelEngine: ParallelEngine;
    private evaluator: Evaluator;
    private synthesisEngine: SynthesisEngine;

    constructor(
        private memory: Memory,
        private extensionPath: string,
        extensionContext?: vscode.ExtensionContext,
    ) {
        this.router = new ModelRouter();
        this.executive = new Executive(extensionPath, this.router);
        this.executor = new Executor();
        this.scanner = new WorkspaceScanner();
        this.selfMod = new SelfModEngine(extensionPath, this.router);
        const storagePath = extensionContext?.globalStorageUri?.fsPath || extensionPath;
        this.learningEngine = new LearningEngine(storagePath);

        try {
            this.criticSystem = new CriticSystem(this.router);
            this.reflectionEngine = new SelfReflectionEngine(this.router);
            this.agentOptimizer = new AgentSelectionOptimizer();
            this.incrementalBuilder = new IncrementalBuilder(extensionContext);
            this.autoDebug = new AutoDebugEngine(this.router);
            this.projectMemory = new ProjectMemory(extensionContext);
            this.promptEvolution = new PromptEvolutionEngine(extensionContext);
            this.selfRoadmap = new SelfRoadmapEngine(extensionContext);
            this.toolLayer = new ToolExecutionLayer();
            this.codeCritic = new CodeCritic();
            this.auditEngine = new ExecutiveAuditEngine();
            this.knowledgeStore = new KnowledgeStore(extensionContext);
            this.retrievalEngine = new RetrievalEngine(this.knowledgeStore, this.projectMemory);
            this.gitManager = new GitManager();
            const workspaceRoot = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath || process.cwd();
            this.processManager = new ProcessManager(workspaceRoot);
            this.mcpBridge = new MCPBridge();
            this.superController = new SuperController(
                this.learningEngine, this.promptEvolution, this.selfRoadmap,
                this.projectMemory, extensionContext,
            );

            // ── Initialize v5 Parallel Systems ──
            this.perceptionEngine = new PerceptionEngine(this.knowledgeStore, this.projectMemory);
            this.modelPlanner = new ModelPlanner(extensionPath);
            this.parallelEngine = new ParallelEngine(this.router);
            this.evaluator = new Evaluator(this.knowledgeStore);
            this.synthesisEngine = new SynthesisEngine(this.evaluator);

        } catch (err) {
            console.error('[Co-Team] Failed to initialize enhanced AI engines (non-fatal):', err);
            this.criticSystem = new CriticSystem(this.router);
            this.reflectionEngine = new SelfReflectionEngine(this.router);
            this.agentOptimizer = new AgentSelectionOptimizer();
            this.incrementalBuilder = new IncrementalBuilder(undefined);
            this.autoDebug = new AutoDebugEngine(this.router);
            this.projectMemory = new ProjectMemory(undefined);
            this.promptEvolution = new PromptEvolutionEngine(undefined);
            this.selfRoadmap = new SelfRoadmapEngine(undefined);
            this.toolLayer = new ToolExecutionLayer();
            this.codeCritic = new CodeCritic();
            this.auditEngine = new ExecutiveAuditEngine();
            this.knowledgeStore = new KnowledgeStore(undefined);
            this.retrievalEngine = new RetrievalEngine(this.knowledgeStore, this.projectMemory);
            this.gitManager = new GitManager();
            this.processManager = new ProcessManager(process.cwd());
            this.mcpBridge = new MCPBridge();
            this.superController = new SuperController(
                this.learningEngine, this.promptEvolution, this.selfRoadmap,
                this.projectMemory, undefined,
            );

            // ── Initialize v5 Parallel Systems (fallback) ──
            this.perceptionEngine = new PerceptionEngine(this.knowledgeStore, this.projectMemory);
            this.modelPlanner = new ModelPlanner(extensionPath);
            this.parallelEngine = new ParallelEngine(this.router);
            this.evaluator = new Evaluator(this.knowledgeStore);
            this.synthesisEngine = new SynthesisEngine(this.evaluator);
        }
    }

    async run(task: string, onProgress?: ProgressCallback, modeOverride?: Mode, agentModels?: AgentModelConfig): Promise<OrchestrationResult> {
        const startTime = Date.now();
        this.router.resetUsage();
        clearPromptCache();

        const mode = modeOverride || this.router.getMode();
        const completedCandidates: string[] = [];

        // ── Learning: Get recommendations from past runs ──
        const taskType = this.learningEngine.classifyTask(task);

        // ── Project Memory: Inject project context ──
        this.projectMemory.incrementBuildCount();

        // ── Super Controller: Get autonomous decision ──
        const controllerDecision = this.superController.decide(task, mode);

        // ── Prompt Evolution: Check for evolved prompts ──
        try { await this.promptEvolution.evolve(this.router); } catch { /* non-critical */ }

        // ════════════════════════════════════════════════════════════════
        // STEP 1: PERCEPTION — Extract context, memories, goals
        // ════════════════════════════════════════════════════════════════
        onProgress?.({
            step: 'perception',
            role: 'perception',
            message: 'Perceiving task context, retrieving memories, identifying goals...',
            completedAgents: [],
        });

        let perception: PerceptionResult;
        try {
            perception = await this.perceptionEngine.perceive(task);
        } catch (err: any) {
            console.error('[Co-Team] Perception failed:', err);
            throw new Error(`Perception failed: ${err.message}`);
        }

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
        } catch (err: any) {
            console.error('[Co-Team] Parallel reasoning failed:', err);
            throw new Error(`Parallel reasoning failed: ${err.message}`);
        }

        const successfulCandidates = candidates.filter(c => !c.error);
        completedCandidates.push(...successfulCandidates.map(c => `${c.modelId}@${c.provider}`));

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
        } catch (err: any) {
            console.warn('[Co-Team] Evaluation failed (non-fatal):', err);
            // Fallback: create neutral evaluations
            evaluations = candidates.map((c, i) => ({
                candidateId: c.id,
                modelId: c.modelId,
                provider: c.provider,
                scores: { accuracy: 0.5, cost: 0.5, confidence: 0.5, userPreference: 0.5, historicalSuccess: 0.5 },
                overallScore: c.error ? 0 : 0.5,
                rank: i + 1,
                strengths: [],
                weaknesses: c.error ? ['Candidate failed'] : [],
                recommendation: c.error ? 'reject' as const : 'select' as const,
            }));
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
        } catch (err: any) {
            console.error('[Co-Team] Synthesis failed:', err);
            // Fallback: use best available candidate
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

        // ════════════════════════════════════════════════════════════════
        // STEP 5: EXECUTION — Write files to workspace
        // ════════════════════════════════════════════════════════════════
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
        } catch (err: any) {
            console.error('[Co-Team] Execution failed:', err);
            execution = { executed: false, files: [], errors: [err.message], deleted: [] };
        }

        // ── Quality Score from synthesis ──
        const qualityScore = synthesis.qualityScore;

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
            complexity: perception.complexity,
            mode,
            qualityScore,
            tokenUsage: { ...this.router.usage },
            agentsUsed: completedCandidates as unknown as AgentRole[],
            agentsSkipped: [],
            modelsUsed: Object.fromEntries(candidates.map(c => [c.role, c.modelId])),
            providersUsed: Object.fromEntries(candidates.map(c => [c.role, c.provider])),
            errors: candidates.filter(c => c.error).map(c => c.error!),
            retryCount: 0,
            executionSuccess: execution.executed && execution.files.length > 0,
            filesCreated: execution.files.filter(f => f.action === 'create').length,
            durationMs: Date.now() - startTime,
        };
        this.learningEngine.recordRun(runMetrics);

        // Store in memory
        this.memory.store(task, [], synthesis.output, { ...this.router.usage }, mode, perception.complexity, qualityScore);

        // Index successful build in knowledge store
        try {
            this.knowledgeStore.indexSolution(task, synthesis.output, qualityScore, perception.requiredDomains);
        } catch { /* non-critical */ }

        // Super Controller outcome
        try {
            this.superController.recordOutcome(task, controllerDecision, qualityScore,
                this.router.usage.input + this.router.usage.output,
                Date.now() - startTime,
                candidates.map(c => ({ role: c.role, model: c.modelId, provider: c.provider })),
            ).catch(() => {});
        } catch { /* non-critical */ }

        // ── Done ──
        const doneMsg = candidates.filter(c => c.error).length > 0
            ? `Done (${candidates.filter(c => c.error).length} model(s) failed). Quality: ${qualityScore}/100.`
            : `Done. Quality: ${qualityScore}/100. Used ${synthesis.method}.`;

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
            summary: synthesis.output,
            execution,
            tokenUsage: { ...this.router.usage },
            mode,
            complexity: perception.complexity,
            qualityScore,
            reflectionScore: qualityScore,
            feedbackIterations: 0,
            debugIterations: 0,
            learningInsights: this.learningEngine.getInsights().map(i => i.message),
            // v5 extended data
            perception,
            candidates,
            evaluations,
            synthesis,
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
}