/**
 * Co-Team Core - Main Entry Point
 * Platform-agnostic multi-agent AI orchestration engine
 */

// Types
export type * from './providers/types';
export type * from './types';

// Orchestrator
export { Orchestrator } from './orchestrator';
export type { OrchestrationResult, ProgressEvent, ProgressCallback, WorkflowStep } from './orchestrator';

// Agents
export { BaseAgent } from './agents/base';
export type { AgentResult, AgentRole, TaskContext } from './agents/base';
export { CodeCritic } from './agents/codeCritic';
export type { CodeCriticResult, CriticCategory, CriticSeverity, CodeIssue } from './agents/codeCritic';
export { AgentSelectionOptimizer } from './agents/agentSelectionOptimizer';
export type { SkipDecision } from './agents/agentSelectionOptimizer';
export { CustomPersonaRegistry } from './agents/customPersonaRegistry';
export type { CustomPersona } from './agents/customPersonaRegistry';

// Executive
export { Executive } from './executive/executive';
export { ExecutiveAuditEngine } from './executive/executiveAuditEngine';
export type { AuditResult, AuditFinding, AuditSeverity, ParsedFile } from './executive/executiveAuditEngine';

// Executor
export { Executor } from './executor/executor';
export type { FileOperation, ExecutionResult } from './executor/executor';
export { IncrementalBuilder } from './executor/incrementalBuilder';
export type { FileHash, IncrementalResult } from './executor/incrementalBuilder';
export { CommandExecutor } from './executor/commandExecutor';
export type { CommandResult } from './executor/commandExecutor';
export { E2BExecutor } from './executor/e2bExecutor';
export type { MicroVMResult } from './executor/e2bExecutor';

// Providers
export { ModelRouter } from './providers/router';
export { OpenRouterProvider } from './providers/openrouter';
export { OllamaProvider } from './providers/ollama';

// Context
export { WorkspaceScanner } from './context/workspace';
export type { WorkspaceContext, FileInfo } from './context/workspace';
export { Compressor } from './context/compressor';
export type { CompressionLevel } from './context/compressor';
export { ContextWindowManager } from './context/contextWindowManager';
export type { ContextWindowConfig, CompactionEvent, CompactionStrategy, ContextSnapshot, ManagedMicroTask } from './context/contextWindowManager';
export { RepoMapGenerator } from './context/repoMap';

// Memory
export { Memory } from './memory/memory';
export { MemoryBank } from './memory/memoryBank';
export type { MemoryBankState } from './memory/memoryBank';
export { ProjectMemory } from './memory/projectMemory';
export type { ProjectConvention, ProjectIssue, FileRelation, ProjectProfile } from './memory/projectMemory';
export { SqliteMemoryProxy } from './memory/sqliteMemoryProxy';
export type { MemoryRecord } from './memory/sqliteMemoryProxy';
export { UnifiedRetriever } from './memory/unifiedRetriever';
export type { UnifiedRetrieverConfig } from './memory/unifiedRetriever';
export { VectorMemoryStore } from './memory/vectorMemory';
export type { CodeChunk, HybridSearchResult } from './memory/vectorMemory';

// Learning
export { LearningEngine } from './learning/learningEngine';
export type { RunMetrics, LearningInsight, ModelPerformance, AgentValueScore, ErrorPattern, LearningState, OptimalConfig } from './learning/learningEngine';
export { KnowledgeStore } from './learning/knowledgeStore';
export type { SearchResult, KnowledgeEntry, KnowledgeStats } from './learning/knowledgeStore';
export { RetrievalEngine } from './learning/retrievalEngine';
export type { RetrievalContext, LearnInput } from './learning/retrievalEngine';

// Perception
export { PerceptionEngine } from './perception/perceptionEngine';
export { MemoryRetriever } from './perception/memoryRetriever';

// Reasoning
export { ModelPlanner } from './reasoning/modelPlanner';
export { ParallelEngine } from './reasoning/parallelEngine';

// Evaluation
export { Evaluator } from './evaluation/evaluator';

// Synthesis
export { SynthesisEngine } from './synthesis/synthesisEngine';

// Critics
export { CriticSystem } from './critics/critic';
export type { CritiqueResult, CriticRole, CritiqueFlaw } from './critics/critic';

// Reflection
export { SelfReflectionEngine } from './reflection/selfReflectionEngine';
export type { ReflectionResult, ReflectionIssue } from './reflection/selfReflectionEngine';

// Feedback
export { FeedbackLoop } from './feedback/feedbackLoop';
export type { FeedbackResult, ErrorType, DetectedError, ValidationRule } from './feedback/feedbackLoop';

// Self-Modification
export { SelfModEngine } from './selfmod/selfmod';
export type { SelfModSuggestion, SelfModConfig } from './selfmod/selfmod';

// Deployment
export { DeploymentEngine } from './deployment/deploymentEngine';
export type { DeploymentConfig } from './deployment/deploymentEngine';

// Workflow (GSD-Core)
export { GsdEngine, WorkflowRegistry, ValidationGate, TaskDecomposer } from './workflow';
export type { GsdExecutionContext } from './workflow';
export type {
  GSDPhase,
  GSDState,
  WorkflowStepType,
  SkipCondition,
  RetryStrategy,
  ValidationGateType,
  ValidationGateConfig,
  ValidationResult,
  WorkflowStep as WorkflowStepDefinition,
  WorkflowDefinition,
  StepStatus,
  StepResult,
  WorkflowExecutionState,
  MicroTask,
  TaskDecompositionResult,
  WorkflowProgress,
  WorkflowRegistryEntry,
  WorkflowMatchResult,
} from './workflow';

// Runtime
export { GitManager } from './runtime/gitManager';
export type { GitStatus, GitDiff, GitCommitInfo, GitSnapshot, GitBranchInfo, PreExecutionCheckpointResult, PostExecutionCommitResult } from './runtime/gitManager';
export { ProcessManager } from './runtime/processManager';
export type { Disposable, ManagedProcess, ProcessStartOptions } from './runtime/processManager';
export { MCPBridge } from './runtime/mcpBridge';
export type { MCPToolSchema as MCPBridgeMCPToolSchema, MCPServer as MCPBridgeMCPServer, MCPToolCall as MCPBridgeMCPToolCall, MCPToolResult as MCPBridgeMCPToolResult, MCPResource as MCPBridgeMCPResource } from './runtime/mcpBridge';
export { SandboxPolicy } from './runtime/sandboxPolicy';
export type { CommandCategory, SandboxRule, ValidationResult as SandboxValidationResult, AuditEntry } from './runtime/sandboxPolicy';
export { FileWritePolicy } from './runtime/fileWritePolicy';
export type { FileWriteValidationResult, FileWriteDetection, FileWritePolicyConfig } from './runtime/fileWritePolicy';
export { FileSystemManager } from './runtime/fileSystemManager';
export type { FileEntry, DirectoryScan, ImportGraph, ProjectStructure } from './runtime/fileSystemManager';
export { MCPClient } from './mcp/mcpClient';
export type { MCPToolSchema, MCPToolCall, MCPToolResult, MCPResource, ServerStatus, ConnectResult } from './mcp/mcpClient';
export { MCPSanitizer } from './mcp/mcpSanitizer';
export type { SanitizationResult, MCPValidationConfig } from './mcp/mcpSanitizer';

// Tools
export { ToolExecutionLayer } from './tools/toolRegistry';
export type { ToolDefinition, ToolCall, ToolResult } from './tools/toolRegistry';

// Evolution
export { PromptEvolutionEngine } from './evolution/promptEvolutionEngine';
export type { PromptVariant, PromptEvolutionState } from './evolution/promptEvolutionEngine';

// Roadmap
export { SelfRoadmapEngine } from './roadmap/selfRoadmapEngine';
export type { RoadmapItem, SystemHealthReport, RoadmapState } from './roadmap/selfRoadmapEngine';

// Super Controller
export { SuperController } from './superController';
export type { ControllerDecision, SuperControllerConfig, SystemState as SuperControllerSystemState } from './superController';

// Config
export { ConfigManager } from './core/config';
export type { CoTeamConfig } from './core/config';

// Prompt Loader
export { loadPrompts, clearPromptCache } from './promptLoader';

// Business Intelligence Engines
export { MarketResearchAgent, MonetizationEngine, GrowthEngine } from './business/businessEngines';
export type { MarketInsight, MonetizationStrategy, GrowthStrategy } from './business/businessEngines';

// BM25
export { BM25Engine } from './core/bm25';

// FS
export { CoreFS } from './core/fs';
export type { CoreFileInfo } from './core/fs';

// Platform
export { setPlatformContext, getPlatformContext, getWorkspaceRoot } from './platform';
export type { IWorkspace, IConfigProvider, Diagnostic, IDiagnosticsProvider, FileStat, IFileSystem, ProcessResult, IProcessManager, IGitManager, MCPServerConfig, MCPTool, IMCPBridge, IWindow, IOutputChannel, IStatusBarItem, IStatusBar, PlatformContext } from './platform';

// Node.js Platform Adapter (CLI / server / CI environments)
export { createNodePlatformContext } from './platform/nodeAdapter';
