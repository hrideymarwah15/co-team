/**
 * Co-Team v5 — Unified Type Definitions
 * 
 * New architecture: Perception → Parallel Reasoning → Evaluation → Synthesis → Execute
 */
import { TokenUsage } from './providers/types';

// ─── Perception Layer ───
export interface PerceptionResult {
    task: string;
    goals: Goal[];
    context: ContextInfo;
    memories: MemoryContext[];
    requiredDomains: string[];
    complexity: 'simple' | 'medium' | 'complex';
    suggestedParallelCount: number;
    artifacts?: string;
    repoMap?: string;
    memoryBankState?: { 
        projectBrief: string; 
        productContext: string; 
        systemPatterns: string; 
        techContext: string; 
        activeContext: string; 
        progress: string;
    };
}

export interface Goal {
    id: string;
    description: string;
    domain: DomainType;
    successCriteria: string[];
    priority: number; // 1-10
    dependsOn: string[]; // goal IDs
}

export type DomainType = 'planning' | 'coding' | 'design' | 'docs' | 'business' | 'general' | 'custom' | 'antithesis' | 'judge';

export interface PersonaMatchResult {
    personaName: string;
    confidence: number;
    reason: string;
    customPersona?: any; // Reference to CustomPersona (defined in agents/customPersonaRegistry.ts)
}

// ─── Adversarial Parallelism (Thesis-Antithesis-Judge) ───

export interface AntithesisChallenge {
    targetCandidateId: string;
    counterArguments: string[];
    identifiedWeaknesses: string[];
    severityScores: { security: number; correctness: number; completeness: number; performance: number };
    proposedAlternatives: string[];
    confidenceScore: number;
}

export interface DebateRound {
    round: number;
    thesisId: string;
    antithesisId: string;
    thesisResponse: string;
    antithesisCritique: string;
    timestamp: number;
}

export interface JudgeVerdict {
    thesisId: string;
    antithesisId: string;
    verdict: 'affirm' | 'revise' | 'reject' | 'synthesize';
    reasoning: string;
    revisedOutput?: string;
    combinedScore: number;
    decisions: { category: string; choice: string; rationale: string }[];
}

// ─── Memory System Types (Deep Cognition) ───

export type MemorySource = 'conversation' | 'memoryBank' | 'semantic' | 'codeRAG' | 'projectProfile' | 'knowledgeStore';

export interface UnifiedMemoryQuery {
    task: string;
    maxTokens: number;
    sources?: MemorySource[];
    minRelevance: number;
    priorities?: Record<MemorySource, number>;
}

export interface UnifiedMemoryResult {
    contexts: MemoryContext[];
    totalTokens: number;
    sourceStats: Record<MemorySource, { count: number; tokens: number }>;
    compactedContent: string;
}

export interface ContextInfo {
    projectType: string;
    languages: string[];
    frameworks: string[];
    frameworkVersions: Record<string, string>;
    dependencyGraph: Record<string, string[]>;
    isMonorepo: boolean;
    workspaceStructure: string;
    relevantFiles: string[];
    rootPath: string;
    lastModified?: { files: string[]; count: number };
    rules?: string; // Content of .coteamrules if present
}

export interface MemoryContext {
    id?: string;
    source: string;
    content: string;
    similarity: number;
    relevanceScore?: number;
    quality: number;
    task: string;
    timestamp?: number;
}

// ─── Parallel Reasoning Layer ───
export interface ModelTaskConfig {
    id: string;
    modelId: string;
    provider: string;
    role: string;
    systemPrompt: string;
    temperature?: number;
    maxTokens?: number;
    priority: number;
}

export interface CandidateOutput {
    id: string;
    modelId: string;
    provider: string;
    role: string;
    content: string;
    tokenUsage: { input: number; output: number };
    latencyMs: number;
    timestamp: number;
    goalsAddressed: string[]; // goal IDs
    error?: string;
}

// ─── Memory Retriever Additions ───
export interface MemoryRetrieverConfig {
    cacheTTL: number; // in ms
    solutionLimit: number; // max similar solutions
    errorFixLimit: number; // max error fixes
    totalLimit: number; // max total contexts to return
    minSimilarity: number; // filter threshold
    concurrencyLimit: number; // max parallel requests
}

export interface MemoryRetrievalResult {
    contexts: MemoryContext[];
    sourceStats: {
        solutionsFound: number;
        fixesFound: number;
        projectMemoryAvailable: boolean;
    };
    metadata: {
        totalCandidates: number;
        finalCount: number;
        cacheHit: boolean;
        executionTimeMillis: number;
    };
    errors?: string[];
}

// ─── Evaluation Layer ───
export interface EvaluationScores {
    accuracy: number;     // 0-1
    cost: number;         // 0-1 (higher = cheaper)
    confidence: number;   // 0-1
    userPreference: number; // 0-1
    historicalSuccess: number; // 0-1
}

export interface EvaluationResult {
    candidateId: string;
    modelId: string;
    provider: string;
    scores: EvaluationScores;
    overallScore: number; // weighted combination
    rank: number;
    strengths: string[];
    weaknesses: string[];
    recommendation: 'select' | 'merge' | 'reject';
    challengeResults?: AntithesisChallenge[];
}

export interface EvaluationConfig {
    weights: {
        accuracy: number;
        cost: number;
        confidence: number;
        userPreference: number;
        historicalSuccess: number;
    };
    minAcceptableScore: number;
    mergeThreshold: number; // if top scores within this range, merge them
}

export const DEFAULT_EVALUATION_CONFIG: EvaluationConfig = {
    weights: {
        accuracy: 0.35,
        cost: 0.15,
        confidence: 0.20,
        userPreference: 0.10,
        historicalSuccess: 0.20,
    },
    minAcceptableScore: 0.5,
    mergeThreshold: 0.15,
};

// ─── Synthesis Layer ───
export type SynthesisMethod = 'select-best' | 'merge' | 'adversarial';

export interface SynthesisConfig {
    method: SynthesisMethod;
    mergeCount: number; // how many top candidates to merge (if method = 'merge')
    conflictResolution: 'prefer-higher-score' | 'prefer-longer' | 'prefer-newer';
}

export interface SynthesisResult {
    method: SynthesisMethod;
    output: string;
    candidatesUsed: string[]; // candidate IDs
    reasoning: string;
    scores: { candidateId: string; overallScore: number }[];
    qualityScore: number; // 0-100
    judgeVerdict?: JudgeVerdict;
}

// ─── Pipeline Types ───
export type PipelineStep = 'perception' | 'reasoning' | 'evaluation' | 'synthesis' | 'execution' | 'done';

export interface PipelineProgress {
    step: PipelineStep;
    message: string;
    progress: number; // 0-1
    candidates?: number;
    evaluated?: number;
}

// ─── Model Routing for Parallel Execution ───
export interface ParallelExecutionPlan {
    perception: PerceptionConfig;
    reasoningModels: ModelTaskConfig[];
    evaluation: EvaluationConfig;
    synthesis: SynthesisConfig;
}

export interface PerceptionConfig {
    contextExtraction: boolean;
    memoryRetrieval: boolean;
    goalIdentification: boolean;
}