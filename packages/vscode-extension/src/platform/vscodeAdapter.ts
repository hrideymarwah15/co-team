/**
 * VS Code Platform Adapter
 * 
 * Implements platform-agnostic interfaces using VS Code APIs.
 * This adapter is used by the VS Code extension to provide platform-specific
 * functionality to the core package.
 */

import * as vscode from 'vscode';
import {
  IWorkspace,
  IConfigProvider,
  IDiagnosticsProvider,
  Diagnostic,
  IFileSystem,
  FileStat,
  IProcessManager,
  ProcessResult,
  IGitManager,
  GitStatus,
  GitSnapshot,
  IMCPBridge,
  MCPServerConfig,
  MCPTool,
  IWindow,
  IOutputChannel,
  IStatusBar,
  IStatusBarItem,
  PlatformContext,
  setPlatformContext,
} from '@co-team/core/platform';

import { MCPClient } from '@co-team/core/mcp/mcpClient';

// ============================================================================
// WORKSPACE ADAPTER
// ============================================================================

export class VSCodeWorkspace implements IWorkspace {
  getRootPath(): string | undefined {
    return vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
  }

  getWorkspaceFolders(): string[] {
    return vscode.workspace.workspaceFolders?.map(f => f.uri.fsPath) || [];
  }

  asRelativePath(absolutePath: string): string {
    return vscode.workspace.asRelativePath(absolutePath);
  }

  isInsideWorkspace(absolutePath: string): boolean {
    const root = this.getRootPath();
    if (!root) return false;
    return absolutePath.startsWith(root);
  }
}

// ============================================================================
// CONFIG PROVIDER ADAPTER
// ============================================================================

export class VSCodeConfigProvider implements IConfigProvider {
  private section: string;

  constructor(section: string = 'coTeam') {
    this.section = section;
  }

  get<T>(key: string, defaultValue?: T): T | undefined {
    const config = vscode.workspace.getConfiguration(this.section);
    const value = config.get<T>(key);
    return value !== undefined ? value : defaultValue;
  }

  async update(key: string, value: any, global: boolean = false): Promise<void> {
    const config = vscode.workspace.getConfiguration(this.section);
    await config.update(key, value, global ? vscode.ConfigurationTarget.Global : vscode.ConfigurationTarget.Workspace);
  }

  getAll(): Record<string, any> {
    const config = vscode.workspace.getConfiguration(this.section);
    // VS Code doesn't have a direct "get all" method, so we return known keys
    const knownKeys = [
      'mode',
      'openRouterApiKey',
      'ollamaEndpoint',
      'ollamaModel',
      'autoGitCheckpoint',
      'customModes',
      'enableGSDWorkflows',
      'contextWindowThreshold',
      'contextWindowMaxTokens',
      'contextWindowVerbose',
    ];
    const result: Record<string, any> = {};
    for (const key of knownKeys) {
      const value = config.get(key);
      if (value !== undefined) {
        result[key] = value;
      }
    }
    return result;
  }
}

// ============================================================================
// DIAGNOSTICS PROVIDER ADAPTER
// ============================================================================

export class VSCodeDiagnosticsProvider implements IDiagnosticsProvider {
  async getDiagnostics(file?: string, severity?: 'error' | 'warning' | 'info' | 'hint'): Promise<Diagnostic[]> {
    const allDiagnostics = vscode.languages.getDiagnostics();
    const results: Diagnostic[] = [];

    const severityMap: Record<string, vscode.DiagnosticSeverity> = {
      error: vscode.DiagnosticSeverity.Error,
      warning: vscode.DiagnosticSeverity.Warning,
      info: vscode.DiagnosticSeverity.Information,
      hint: vscode.DiagnosticSeverity.Hint,
    };

    const targetSeverity = severity ? severityMap[severity] : vscode.DiagnosticSeverity.Error;

    for (const [uri, diagnostics] of allDiagnostics) {
      const relPath = vscode.workspace.asRelativePath(uri);
      if (file && !relPath.includes(file)) continue;

      for (const d of diagnostics) {
        if (severity && d.severity > targetSeverity) continue;
        results.push({
          file: relPath,
          line: d.range.start.line + 1,
          column: d.range.start.character + 1,
          message: d.message,
          severity: this.mapSeverity(d.severity),
          source: d.source || 'unknown',
          code: typeof d.code === 'object' ? d.code.value : d.code,
        });
      }
    }

    return results;
  }

  async getTypeScriptDiagnostics(): Promise<Diagnostic[]> {
    // Run tsc --noEmit and parse output
    const processManager = new VSCodeProcessManager();
    const rootPath = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
    const result = await processManager.execute('npx', ['tsc', '--noEmit'], { cwd: rootPath });

    const diagnostics: Diagnostic[] = [];
    const errorOutput = result.stderr || result.stdout;

    // Parse TS error format: src/file.ts(10,5): error TS2345: ...
    const tsErrorRegex = /^(.+?)\((\d+),(\d+)\):\s*error\s+TS(\d+):\s*(.+)$/gm;
    let match: RegExpExecArray | null;
    while ((match = tsErrorRegex.exec(errorOutput)) !== null) {
      diagnostics.push({
        file: match[1].trim(),
        line: parseInt(match[2], 10),
        column: parseInt(match[3], 10),
        message: match[5].trim(),
        severity: 'error',
        source: 'tsc',
        code: `TS${match[4]}`,
      });
    }

    return diagnostics;
  }

  private mapSeverity(severity: vscode.DiagnosticSeverity): 'error' | 'warning' | 'info' | 'hint' {
    switch (severity) {
      case vscode.DiagnosticSeverity.Error: return 'error';
      case vscode.DiagnosticSeverity.Warning: return 'warning';
      case vscode.DiagnosticSeverity.Information: return 'info';
      case vscode.DiagnosticSeverity.Hint: return 'hint';
      default: return 'info';
    }
  }
}

// ============================================================================
// FILE SYSTEM ADAPTER
// ============================================================================

export class VSCodeFileSystem implements IFileSystem {
  async readFile(path: string): Promise<string> {
    const uri = vscode.Uri.file(path);
    const data = await vscode.workspace.fs.readFile(uri);
    return Buffer.from(data).toString('utf-8');
  }

  async writeFile(path: string, content: string): Promise<void> {
    const uri = vscode.Uri.file(path);
    await vscode.workspace.fs.writeFile(uri, Buffer.from(content, 'utf-8'));
  }

  async exists(path: string): Promise<boolean> {
    try {
      const uri = vscode.Uri.file(path);
      await vscode.workspace.fs.stat(uri);
      return true;
    } catch {
      return false;
    }
  }

  async stat(path: string): Promise<FileStat | null> {
    try {
      const uri = vscode.Uri.file(path);
      const stat = await vscode.workspace.fs.stat(uri);
      const isDir = (stat.type & vscode.FileType.Directory) !== 0;
      return {
        name: path.split('/').pop() || path,
        type: isDir ? 'directory' : 'file',
        size: stat.size,
        mtime: new Date(stat.mtime),
      };
    } catch {
      return null;
    }
  }

  async delete(path: string): Promise<void> {
    const uri = vscode.Uri.file(path);
    await vscode.workspace.fs.delete(uri);
  }

  async createDirectory(path: string): Promise<void> {
    const uri = vscode.Uri.file(path);
    await vscode.workspace.fs.createDirectory(uri);
  }

  async listDirectory(path: string, recursive: boolean = false): Promise<FileStat[]> {
    const uri = vscode.Uri.file(path);
    const entries = await vscode.workspace.fs.readDirectory(uri);
    const results: FileStat[] = [];

    for (const [name, type] of entries) {
      if (name.startsWith('.') || name === 'node_modules' || name === 'out' || name === 'dist') continue;

      const isDir = type === vscode.FileType.Directory;
      results.push({
        name,
        type: isDir ? 'directory' : 'file',
      });

      if (recursive && isDir) {
        const subPath = `${path}/${name}`;
        try {
          const subResult = await this.listDirectory(subPath, true);
          results.push(...subResult.map(s => ({ ...s, name: `${name}/${s.name}` })));
        } catch { /* skip */ }
      }
    }

    return results;
  }

  async findFiles(pattern: string, excludePattern?: string, maxResults?: number): Promise<string[]> {
    const include = pattern;
    const exclude = excludePattern || '**/node_modules/**,**/out/**,**/.git/**,**/dist/**';
    
    const uris = await vscode.workspace.findFiles(include, exclude, maxResults || 100);
    return uris.map(uri => uri.fsPath);
  }

  getWorkspaceRoot(): string {
    return vscode.workspace.workspaceFolders?.[0]?.uri.fsPath || process.cwd();
  }
}

// ============================================================================
// PROCESS MANAGER ADAPTER
// ============================================================================

export class VSCodeProcessManager implements IProcessManager {
  async execute(command: string, args: string[] = [], options: { cwd?: string; env?: Record<string, string>; timeout?: number } = {}): Promise<ProcessResult> {
    const startMs = Date.now();
    const cwd = options.cwd || vscode.workspace.workspaceFolders?.[0]?.uri.fsPath || process.cwd();
    const env = { ...process.env, ...options.env };

    return new Promise((resolve) => {
      const { spawn } = require('child_process');
      const child = spawn(command, args, { cwd, env, shell: true });
      
      let stdout = '';
      let stderr = '';

      child.stdout?.on('data', (data: Buffer) => { stdout += data.toString(); });
      child.stderr?.on('data', (data: Buffer) => { stderr += data.toString(); });

      const timeout = options.timeout || 120000;
      const timer = setTimeout(() => {
        child.kill('SIGTERM');
        resolve({
          stdout,
          stderr: stderr + '\n[Timeout]',
          exitCode: -1,
          durationMs: Date.now() - startMs,
        });
      }, timeout);

      child.on('close', (code: number | null) => {
        clearTimeout(timer);
        resolve({
          stdout,
          stderr,
          exitCode: code ?? 0,
          durationMs: Date.now() - startMs,
        });
      });

      child.on('error', (err: Error) => {
        clearTimeout(timer);
        resolve({
          stdout,
          stderr: err.message,
          exitCode: -1,
          durationMs: Date.now() - startMs,
        });
      });
    });
  }

  async executeStreaming(command: string, args: string[] = [], options: { cwd?: string; env?: Record<string, string>; onStdout?: (data: string) => void; onStderr?: (data: string) => void } = {}): Promise<ProcessResult> {
    const startMs = Date.now();
    const cwd = options.cwd || vscode.workspace.workspaceFolders?.[0]?.uri.fsPath || process.cwd();
    const env = { ...process.env, ...options.env };

    return new Promise((resolve) => {
      const { spawn } = require('child_process');
      const child = spawn(command, args, { cwd, env, shell: true });
      
      let stdout = '';
      let stderr = '';

      child.stdout?.on('data', (data: Buffer) => {
        const text = data.toString();
        stdout += text;
        options.onStdout?.(text);
      });
      child.stderr?.on('data', (data: Buffer) => {
        const text = data.toString();
        stderr += text;
        options.onStderr?.(text);
      });

      child.on('close', (code: number | null) => {
        resolve({
          stdout,
          stderr,
          exitCode: code ?? 0,
          durationMs: Date.now() - startMs,
        });
      });

      child.on('error', (err: Error) => {
        resolve({
          stdout,
          stderr: err.message,
          exitCode: -1,
          durationMs: Date.now() - startMs,
        });
      });
    });
  }
}

// ============================================================================
// GIT MANAGER ADAPTER
// ============================================================================

export class VSCodeGitManager implements IGitManager {
  private processManager: IProcessManager;

  constructor(processManager?: IProcessManager) {
    this.processManager = processManager || new VSCodeProcessManager();
  }

  async isGitRepo(): Promise<boolean> {
    const result = await this.processManager.execute('git', ['rev-parse', '--git-dir']);
    return result.exitCode === 0;
  }

  async getStatus(): Promise<GitStatus> {
    const result = await this.processManager.execute('git', ['status', '--porcelain', '-b']);
    
    const lines = result.stdout.trim().split('\n').filter((l: string) => l);
    const staged: string[] = [];
    const unstaged: string[] = [];
    const untracked: string[] = [];
    let ahead = 0;
    let behind = 0;
    let currentBranch = 'main';

    if (lines.length > 0 && lines[0].startsWith('##')) {
      const branchLine = lines[0];
      const branchMatch = branchLine.match(/##\s+(\S+)(?:\s+\[(?:ahead (\d+))?(?:,\s*behind (\d+))?\])?/);
      if (branchMatch) {
        currentBranch = branchMatch[1];
        ahead = parseInt(branchMatch[2] || '0', 10);
        behind = parseInt(branchMatch[3] || '0', 10);
      }
    }

    for (let i = 1; i < lines.length; i++) {
      const line = lines[i];
      const status = line.substring(0, 2);
      const file = line.substring(3).trim();
      
      if (status[0] !== ' ' && status[0] !== '?') {
        staged.push(file);
      }
      if (status[1] !== ' ') {
        if (status[0] === '?') {
          untracked.push(file);
        } else {
          unstaged.push(file);
        }
      }
    }

    return {
      hasChanges: staged.length > 0 || unstaged.length > 0 || untracked.length > 0,
      staged,
      unstaged,
      untracked,
      ahead,
      behind,
      currentBranch,
    };
  }

  async createSnapshot(label?: string): Promise<GitSnapshot> {
    const tag = label || `snapshot-${Date.now()}`;
    const hashResult = await this.processManager.execute('git', ['rev-parse', 'HEAD']);
    const hash = hashResult.stdout.trim();
    const messageResult = await this.processManager.execute('git', ['log', '-1', '--pretty=%B']);
    const message = messageResult.stdout.trim();

    await this.processManager.execute('git', ['tag', tag]);

    const filesResult = await this.processManager.execute('git', ['diff', '--name-only', 'HEAD~1']);
    const filesChanged = filesResult.stdout.trim().split('\n').filter((f: string) => f);

    return {
      tag,
      hash,
      message,
      timestamp: Date.now(),
      filesChanged,
    };
  }

  async listSnapshots(): Promise<GitSnapshot[]> {
    const result = await this.processManager.execute('git', ['tag', '-l', 'snapshot-*', '--sort=-creatordate']);
    const tags = result.stdout.trim().split('\n').filter((t: string) => t);

    const snapshots: GitSnapshot[] = [];
    for (const tag of tags) {
      const hashResult = await this.processManager.execute('git', ['rev-parse', tag]);
      const hash = hashResult.stdout.trim();
      const messageResult = await this.processManager.execute('git', ['log', '-1', '--pretty=%B', tag]);
      const message = messageResult.stdout.trim();
      const dateResult = await this.processManager.execute('git', ['log', '-1', '--format=%ct', tag]);
      const timestamp = parseInt(dateResult.stdout.trim(), 10) * 1000;
      const filesResult = await this.processManager.execute('git', ['diff', '--name-only', `${tag}^..${tag}`]);
      const filesChanged = filesResult.stdout.trim().split('\n').filter((f: string) => f);

      snapshots.push({ tag, hash, message, timestamp, filesChanged });
    }

    return snapshots;
  }

  async rollbackToSnapshot(tag: string): Promise<ProcessResult> {
    // Stash current changes first
    await this.processManager.execute('git', ['stash', 'push', '-m', `pre-rollback-${Date.now()}`]);
    // Checkout the tag
    return this.processManager.execute('git', ['checkout', tag]);
  }

  async stage(files?: string[]): Promise<ProcessResult> {
    const args = files && files.length > 0 ? ['add', ...files] : ['add', '-A'];
    return this.processManager.execute('git', args);
  }

  async commit(message: string): Promise<ProcessResult> {
    return this.processManager.execute('git', ['commit', '-m', message]);
  }

  async semanticCommit(): Promise<string> {
    const status = await this.getStatus();
    const allFiles = [...status.staged, ...status.unstaged, ...status.untracked];
    
    if (allFiles.length === 0) {
      return 'chore: no changes';
    }

    // Simple heuristic for commit message
    const hasTest = allFiles.some(f => f.includes('test') || f.includes('spec'));
    const hasConfig = allFiles.some(f => f.includes('config') || f.includes('.json') || f.includes('.yaml'));
    const hasDoc = allFiles.some(f => f.endsWith('.md') || f.endsWith('.txt'));
    
    let type = 'feat';
    if (hasTest) type = 'test';
    else if (hasConfig) type = 'config';
    else if (hasDoc) type = 'docs';
    else if (status.unstaged.length > 0 && status.staged.length === 0) type = 'fix';

    const scope = allFiles.length === 1 ? `(${allFiles[0].split('/')[0]})` : '';
    return `${type}${scope}: ${allFiles.slice(0, 3).join(', ')}${allFiles.length > 3 ? '...' : ''}`;
  }
}

// ============================================================================
// MCP BRIDGE ADAPTER
// ============================================================================

export class VSCodeMCPBridge implements IMCPBridge {
  private mcpClient: MCPClient | null = null;

  async connect(servers: MCPServerConfig[]): Promise<void> {
    this.mcpClient = new MCPClient();
    for (const srv of servers) { await this.mcpClient.connect(srv as any); }
  }

  async listAllTools(): Promise<MCPTool[]> {
    if (!this.mcpClient) return [];
    return this.mcpClient.listAllTools();
  }

  async callTool(serverId: string, toolName: string, args: Record<string, any>): Promise<{ success: boolean; result?: any; error?: string; latencyMs: number }> {
    if (!this.mcpClient) {
      return { success: false, error: 'MCP client not initialized', latencyMs: 0 };
    }
    return this.mcpClient.callTool({ serverId, toolName, arguments: args });
  }

  async disconnect(): Promise<void> {
    if (this.mcpClient) {
      // Disconnect by letting mcpClient GC (no disconnectAll API)
      this.mcpClient = null;
    }
  }
}

// ============================================================================
// WINDOW ADAPTER
// ============================================================================

export class VSCodeWindow implements IWindow {
  async showInformationMessage(message: string, ...items: string[]): Promise<string | undefined> {
    return vscode.window.showInformationMessage(message, ...items);
  }

  async showWarningMessage(message: string, ...items: string[]): Promise<string | undefined> {
    return vscode.window.showWarningMessage(message, ...items);
  }

  async showErrorMessage(message: string, ...items: string[]): Promise<string | undefined> {
    return vscode.window.showErrorMessage(message, ...items);
  }

  async showInputBox(options: { prompt: string; placeHolder?: string; password?: boolean }): Promise<string | undefined> {
    return vscode.window.showInputBox({
      prompt: options.prompt,
      placeHolder: options.placeHolder,
      password: options.password,
    });
  }

  async showQuickPick<T>(items: Array<{ label: string; description?: string; detail?: string; value: T }>, options?: { placeHolder?: string; canPickMany?: boolean }): Promise<T | T[] | undefined> {
    const quickPickItems = items.map(item => ({
      label: item.label,
      description: item.description,
      detail: item.detail,
      value: item.value,
    }));

    const result = await vscode.window.showQuickPick(quickPickItems, {
      placeHolder: options?.placeHolder,
      canPickMany: options?.canPickMany,
    });

    if (!result) return undefined;
    if (Array.isArray(result)) {
      return result.map(r => r.value);
    }
    return result.value;
  }

  createOutputChannel(name: string): IOutputChannel {
    const channel = vscode.window.createOutputChannel(name);
    return {
      appendLine: (value: string) => channel.appendLine(value),
      clear: () => channel.clear(),
      show: () => channel.show(),
      dispose: () => channel.dispose(),
    };
  }

  async executeCommand<T = unknown>(command: string, ...args: any[]): Promise<T | undefined> {
    return vscode.commands.executeCommand<T>(command, ...args);
  }
}

// ============================================================================
// STATUS BAR ADAPTER
// ============================================================================

export class VSCodeStatusBar implements IStatusBar {
  createItem(alignment: 'left' | 'right', priority?: number): IStatusBarItem {
    const item = vscode.window.createStatusBarItem(
      alignment === 'left' ? vscode.StatusBarAlignment.Left : vscode.StatusBarAlignment.Right,
      priority
    );
    return {
      get text() { return item.text; },
      set text(value: string) { item.text = value; },
      get tooltip() { return item.tooltip as string; },
      set tooltip(value: string) { item.tooltip = value; },
      get command() { return item.command as string; },
      set command(value: string | undefined) { item.command = value; },
      show: () => item.show(),
      hide: () => item.hide(),
      dispose: () => item.dispose(),
    };
  }
}

// ============================================================================
// PLATFORM CONTEXT FACTORY
// ============================================================================

export function createVSCodePlatformContext(): PlatformContext {
  const workspace = new VSCodeWorkspace();
  const config = new VSCodeConfigProvider();
  const diagnostics = new VSCodeDiagnosticsProvider();
  const fs = new VSCodeFileSystem();
  const process = new VSCodeProcessManager();
  const git = new VSCodeGitManager(process);
  const mcp = new VSCodeMCPBridge();
  const window = new VSCodeWindow();
  const statusBar = new VSCodeStatusBar();

  const context: PlatformContext = {
    workspace,
    config,
    diagnostics,
    fs,
    process,
    git,
    mcp,
    window,
    statusBar,
  };

  setPlatformContext(context);
  return context;
}