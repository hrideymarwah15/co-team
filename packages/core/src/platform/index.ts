/**
 * Platform Abstraction Layer
 * 
 * Defines platform-agnostic interfaces for the core package.
 * Concrete implementations are provided by platform adapters (VS Code, CLI, Server, etc.)
 * This enables the core to be completely platform-agnostic.
 */

// ============================================================================
// WORKSPACE INTERFACE
// ============================================================================

export interface IWorkspace {
  /**
   * Get the workspace root path
   */
  getRootPath(): string | undefined;

  /**
   * Get all workspace folder paths
   */
  getWorkspaceFolders(): string[];

  /**
   * Get relative path from workspace root
   */
  asRelativePath(absolutePath: string): string;

  /**
   * Check if a path is within workspace
   */
  isInsideWorkspace(absolutePath: string): boolean;
}

// ============================================================================
// CONFIGURATION INTERFACE
// ============================================================================

export interface IConfigProvider {
  /**
   * Get configuration value by key
   */
  get<T>(key: string, defaultValue?: T): T | undefined;

  /**
   * Update configuration value
   */
  update(key: string, value: any, global?: boolean): Promise<void>;

  /**
   * Get all configuration as object
   */
  getAll(): Record<string, any>;
}

// ============================================================================
// DIAGNOSTICS INTERFACE
// ============================================================================

export interface Diagnostic {
  file: string;
  line: number;
  column: number;
  message: string;
  severity: 'error' | 'warning' | 'info' | 'hint';
  source: string;
  code?: string | number;
}

export interface IDiagnosticsProvider {
  /**
   * Get diagnostics for the workspace or specific file
   */
  getDiagnostics(file?: string, severity?: 'error' | 'warning' | 'info' | 'hint'): Promise<Diagnostic[]>;

  /**
   * Get diagnostics from TypeScript compilation
   */
  getTypeScriptDiagnostics(): Promise<Diagnostic[]>;
}

// ============================================================================
// FILE SYSTEM INTERFACE
// ============================================================================

export interface FileStat {
  name: string;
  type: 'file' | 'directory';
  size?: number;
  mtime?: Date;
}

export interface IFileSystem {
  /**
   * Read file contents
   */
  readFile(path: string): Promise<string>;

  /**
   * Write file contents
   */
  writeFile(path: string, content: string): Promise<void>;

  /**
   * Check if file/directory exists
   */
  exists(path: string): Promise<boolean>;

  /**
   * Get file stats
   */
  stat(path: string): Promise<FileStat | null>;

  /**
   * Delete file/directory
   */
  delete(path: string): Promise<void>;

  /**
   * Create directory (and parents)
   */
  createDirectory(path: string): Promise<void>;

  /**
   * List directory contents
   */
  listDirectory(path: string, recursive?: boolean): Promise<FileStat[]>;

  /**
   * Find files matching pattern
   */
  findFiles(pattern: string, excludePattern?: string, maxResults?: number): Promise<string[]>;

  /**
   * Get workspace root
   */
  getWorkspaceRoot(): string;
}

// ============================================================================
// PROCESS MANAGER INTERFACE
// ============================================================================

export interface ProcessResult {
  stdout: string;
  stderr: string;
  exitCode: number;
  durationMs: number;
}

export interface IProcessManager {
  /**
   * Execute a command
   */
  execute(command: string, args?: string[], options?: { cwd?: string; env?: Record<string, string>; timeout?: number }): Promise<ProcessResult>;

  /**
   * Execute command with streaming output
   */
  executeStreaming(command: string, args?: string[], options?: { cwd?: string; env?: Record<string, string>; onStdout?: (data: string) => void; onStderr?: (data: string) => void }): Promise<ProcessResult>;
}

// ============================================================================
// GIT MANAGER INTERFACE
// ============================================================================

export interface GitStatus {
  hasChanges: boolean;
  staged: string[];
  unstaged: string[];
  untracked: string[];
  ahead: number;
  behind: number;
  currentBranch: string;
}

export interface GitSnapshot {
  tag: string;
  hash: string;
  message: string;
  timestamp: number;
  filesChanged: string[];
}

export interface IGitManager {
  /**
   * Check if current directory is a git repo
   */
  isGitRepo(): Promise<boolean>;

  /**
   * Get git status
   */
  getStatus(): Promise<GitStatus>;

  /**
   * Create a snapshot/tag
   */
  createSnapshot(label?: string): Promise<GitSnapshot>;

  /**
   * List snapshots
   */
  listSnapshots(): Promise<GitSnapshot[]>;

  /**
   * Rollback to snapshot
   */
  rollbackToSnapshot(tag: string): Promise<ProcessResult>;

  /**
   * Stage files
   */
  stage(files?: string[]): Promise<ProcessResult>;

  /**
   * Commit with message
   */
  commit(message: string): Promise<ProcessResult>;

  /**
   * Generate semantic commit message
   */
  semanticCommit(): Promise<string>;
}

// ============================================================================
// MCP BRIDGE INTERFACE
// ============================================================================

export interface MCPServerConfig {
  id: string;
  name: string;
  description?: string;
  transport?: string;
  command?: string;
  args?: string[];
  env?: Record<string, string>;
  cwd?: string;
  url?: string;
  enabled?: boolean;
  timeout?: number;
}

export interface MCPTool {
  serverId: string;
  serverName: string;
  name: string;
  description: string;
  inputSchema: {
    type: 'object';
    properties: Record<string, { type: string; description?: string }>;
    required?: string[];
  };
}

export interface IMCPBridge {
  /**
   * Connect to MCP servers
   */
  connect(servers: MCPServerConfig[]): Promise<void>;

  /**
   * List all available tools from connected servers
   */
  listAllTools(): Promise<MCPTool[]>;

  /**
   * Call a tool on an MCP server
   */
  callTool(serverId: string, toolName: string, args: Record<string, any>): Promise<{ success: boolean; result?: any; error?: string; latencyMs: number }>;

  /**
   * Disconnect all servers
   */
  disconnect(): Promise<void>;
}

// ============================================================================
// WINDOW/WEBVIEW INTERFACE (for UI integration)
// ============================================================================

export interface IWindow {
  /**
   * Show information message
   */
  showInformationMessage(message: string, ...items: string[]): Promise<string | undefined>;

  /**
   * Show warning message
   */
  showWarningMessage(message: string, ...items: string[]): Promise<string | undefined>;

  /**
   * Show error message
   */
  showErrorMessage(message: string, ...items: string[]): Promise<string | undefined>;

  /**
   * Show input box
   */
  showInputBox(options: { prompt: string; placeHolder?: string; password?: boolean }): Promise<string | undefined>;

  /**
   * Show quick pick
   */
  showQuickPick<T>(items: Array<{ label: string; description?: string; detail?: string; value: T }>, options?: { placeHolder?: string; canPickMany?: boolean }): Promise<T | T[] | undefined>;

  /**
   * Create output channel
   */
  createOutputChannel(name: string): IOutputChannel;

  /**
   * Execute a VS Code command
   */
  executeCommand<T = unknown>(command: string, ...args: any[]): Promise<T | undefined>;
}

export interface IOutputChannel {
  appendLine(value: string): void;
  clear(): void;
  show(): void;
  dispose(): void;
}

// ============================================================================
// STATUS BAR INTERFACE
// ============================================================================

export interface IStatusBarItem {
  text: string;
  tooltip: string;
  command?: string;
  show(): void;
  hide(): void;
  dispose(): void;
}

export interface IStatusBar {
  createItem(alignment: 'left' | 'right', priority?: number): IStatusBarItem;
}

// ============================================================================
// PLATFORM CONTEXT
// ============================================================================

export interface PlatformContext {
  workspace: IWorkspace;
  config: IConfigProvider;
  diagnostics: IDiagnosticsProvider;
  fs: IFileSystem;
  process: IProcessManager;
  git: IGitManager;
  mcp: IMCPBridge;
  window?: IWindow;
  statusBar?: IStatusBar;
}

// ============================================================================
// PLATFORM REGISTRY
// ============================================================================

let _platformContext: PlatformContext | undefined;

export function setPlatformContext(context: PlatformContext): void {
  _platformContext = context;
}

export function getPlatformContext(): PlatformContext | undefined {
  return _platformContext;
}

export function hasPlatformContext(): boolean {
  return _platformContext !== undefined;
}

// ============================================================================
// BACKWARD COMPATIBILITY HELPERS
// ============================================================================

/** @deprecated Use platform context instead */
export function getWorkspaceRoot(): string {
  if (_platformContext?.workspace) {
    return _platformContext.workspace.getRootPath() || process.cwd();
  }
  return process.cwd();
}

/** @deprecated Use platform context instead */
export async function showInfo(message: string, ...actions: string[]): Promise<string | undefined> {
  if (_platformContext?.window) {
    // VS Code-like API: showInformationMessage returns Thenable<string | undefined>
    const result = await _platformContext.window.showInformationMessage(message);
    return result;
  } else {
    console.log(`[INFO] ${message}`);
    if (actions.length > 0) {
      console.log(`[INFO] Actions available: ${actions.join(', ')}`);
    }
    return undefined;
  }
}

/** @deprecated Use platform context instead */
export async function showWarning(message: string, ...actions: string[]): Promise<string | undefined> {
  if (_platformContext?.window) {
    const result = await _platformContext.window.showWarningMessage(message);
    return result;
  } else {
    console.warn(`[WARN] ${message}`);
    if (actions.length > 0) {
      console.warn(`[WARN] Actions available: ${actions.join(', ')}`);
    }
    return undefined;
  }
}

/** @deprecated Use platform context instead */
export async function showError(message: string, ...actions: string[]): Promise<string | undefined> {
  if (_platformContext?.window) {
    const result = await _platformContext.window.showErrorMessage(message);
    return result;
  } else {
    console.error(`[ERROR] ${message}`);
    if (actions.length > 0) {
      console.error(`[ERROR] Actions available: ${actions.join(', ')}`);
    }
    return undefined;
  }
}

/** Get diagnostics from platform abstraction layer */
export async function getDiagnostics(
  file?: string, 
  severity?: 'error' | 'warning' | 'info' | 'hint'
): Promise<Diagnostic[]> {
  if (_platformContext?.diagnostics) {
    return _platformContext.diagnostics.getDiagnostics(file, severity);
  }
  return [];
}

/** Get config provider from platform abstraction layer */
export function getConfigProvider(): IConfigProvider | undefined {
  return _platformContext?.config;
}