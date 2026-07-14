/**
 * Node.js Platform Adapter
 *
 * Implements all PlatformContext interfaces using Node.js stdlib.
 * No VS Code dependencies. Works in CLI, server, and CI contexts.
 */
import * as fs from 'fs';
import * as fsPromises from 'fs/promises';
import * as path from 'path';
import * as cp from 'child_process';
import {
    PlatformContext,
    IWorkspace,
    IConfigProvider,
    IFileSystem,
    IProcessManager,
    IGitManager,
    IMCPBridge,
    IDiagnosticsProvider,
    FileStat,
    ProcessResult,
    GitStatus,
    GitSnapshot,
    Diagnostic,
    MCPServerConfig,
    MCPTool,
} from './index';

// ── NodeWorkspace ──

class NodeWorkspace implements IWorkspace {
    constructor(private root: string) {}

    getRootPath(): string | undefined {
        return this.root;
    }

    getWorkspaceFolders(): string[] {
        return [this.root];
    }

    asRelativePath(absolutePath: string): string {
        return path.relative(this.root, absolutePath);
    }

    isInsideWorkspace(absolutePath: string): boolean {
        const resolved = path.resolve(absolutePath);
        return resolved.startsWith(path.resolve(this.root));
    }
}

// ── NodeConfigProvider ──

class NodeConfigProvider implements IConfigProvider {
    private store: Record<string, any> = {};

    get<T>(key: string, defaultValue?: T): T | undefined {
        return (key in this.store) ? this.store[key] as T : defaultValue;
    }

    async update(key: string, value: any, _global?: boolean): Promise<void> {
        this.store[key] = value;
    }

    getAll(): Record<string, any> {
        return { ...this.store };
    }
}

// ── NodeFileSystem ──

class NodeFileSystem implements IFileSystem {
    constructor(private workspaceRoot: string) {}

    async readFile(filePath: string): Promise<string> {
        return fsPromises.readFile(filePath, 'utf-8');
    }

    async writeFile(filePath: string, content: string): Promise<void> {
        await fsPromises.mkdir(path.dirname(filePath), { recursive: true });
        await fsPromises.writeFile(filePath, content, 'utf-8');
    }

    async exists(filePath: string): Promise<boolean> {
        try {
            await fsPromises.access(filePath);
            return true;
        } catch {
            return false;
        }
    }

    async stat(filePath: string): Promise<FileStat | null> {
        try {
            const s = await fsPromises.stat(filePath);
            return {
                name: path.basename(filePath),
                type: s.isDirectory() ? 'directory' : 'file',
                size: s.size,
                mtime: s.mtime,
            };
        } catch {
            return null;
        }
    }

    async delete(filePath: string): Promise<void> {
        await fsPromises.rm(filePath, { recursive: true, force: true });
    }

    async createDirectory(dirPath: string): Promise<void> {
        await fsPromises.mkdir(dirPath, { recursive: true });
    }

    async listDirectory(dirPath: string, recursive = false): Promise<FileStat[]> {
        const entries = await fsPromises.readdir(dirPath, { withFileTypes: true });
        const results: FileStat[] = [];
        for (const entry of entries) {
            const fullPath = path.join(dirPath, entry.name);
            const stat: FileStat = {
                name: entry.name,
                type: entry.isDirectory() ? 'directory' : 'file',
            };
            try {
                const s = await fsPromises.stat(fullPath);
                stat.size = s.size;
                stat.mtime = s.mtime;
            } catch { /* skip */ }
            results.push(stat);
            if (recursive && entry.isDirectory()) {
                const children = await this.listDirectory(fullPath, true);
                results.push(...children);
            }
        }
        return results;
    }

    async findFiles(pattern: string, _excludePattern?: string, maxResults = 1000): Promise<string[]> {
        // Simple glob-like search: support **/*.ext
        const results: string[] = [];
        const ext = pattern.split('.').pop() || '';
        const walk = async (dir: string): Promise<void> => {
            if (results.length >= maxResults) { return; }
            let entries: fs.Dirent[];
            try {
                entries = await fsPromises.readdir(dir, { withFileTypes: true });
            } catch { return; }
            for (const entry of entries) {
                if (results.length >= maxResults) { return; }
                const fullPath = path.join(dir, entry.name);
                if (entry.isDirectory() && !entry.name.startsWith('.') && entry.name !== 'node_modules') {
                    await walk(fullPath);
                } else if (entry.isFile() && (ext === '*' || entry.name.endsWith(`.${ext}`))) {
                    results.push(fullPath);
                }
            }
        };
        await walk(this.workspaceRoot);
        return results;
    }

    getWorkspaceRoot(): string {
        return this.workspaceRoot;
    }
}

// ── NodeProcessManager ──

class NodeProcessManager implements IProcessManager {
    constructor(private cwd: string) {}

    async execute(
        command: string,
        args: string[] = [],
        options?: { cwd?: string; env?: Record<string, string>; timeout?: number },
    ): Promise<ProcessResult> {
        const startMs = Date.now();
        const cwd = options?.cwd ?? this.cwd;
        const timeout = options?.timeout ?? 30_000;
        const env = options?.env ? { ...process.env, ...options.env } as Record<string, string> : process.env as Record<string, string>;

        return new Promise<ProcessResult>((resolve) => {
            cp.execFile(
                command,
                args,
                { cwd, timeout, env },
                (error, stdout, stderr) => {
                    const exitCode = error ? (typeof (error as any).code === 'number' ? (error as any).code : 1) : 0;
                    resolve({
                        stdout: stdout || '',
                        stderr: stderr || '',
                        exitCode,
                        durationMs: Date.now() - startMs,
                    });
                },
            );
        });
    }

    async executeStreaming(
        command: string,
        args: string[] = [],
        options?: {
            cwd?: string;
            env?: Record<string, string>;
            onStdout?: (data: string) => void;
            onStderr?: (data: string) => void;
        },
    ): Promise<ProcessResult> {
        const startMs = Date.now();
        const cwd = options?.cwd ?? this.cwd;
        const env = options?.env ? { ...process.env, ...options.env } as Record<string, string> : process.env as Record<string, string>;

        return new Promise<ProcessResult>((resolve) => {
            let stdout = '';
            let stderr = '';

            const proc = cp.spawn(command, args, { cwd, env });

            proc.stdout.on('data', (data: Buffer) => {
                const str = data.toString();
                stdout += str;
                options?.onStdout?.(str);
            });

            proc.stderr.on('data', (data: Buffer) => {
                const str = data.toString();
                stderr += str;
                options?.onStderr?.(str);
            });

            proc.on('close', (code) => {
                resolve({ stdout, stderr, exitCode: code ?? 0, durationMs: Date.now() - startMs });
            });

            proc.on('error', (err) => {
                resolve({ stdout, stderr: stderr + err.message, exitCode: 1, durationMs: Date.now() - startMs });
            });
        });
    }
}

// ── NodeGitManager ──

class NodeGitManager implements IGitManager {
    constructor(private cwd: string) {}

    private git(...args: string[]): Promise<{ out: string; err: string; code: number }> {
        return new Promise((resolve) => {
            cp.execFile('git', args, { cwd: this.cwd }, (err, stdout, stderr) => {
                resolve({
                    out: stdout.trim(),
                    err: stderr.trim(),
                    code: err ? (typeof (err as any).code === 'number' ? (err as any).code : 1) : 0,
                });
            });
        });
    }

    async isGitRepo(): Promise<boolean> {
        const r = await this.git('rev-parse', '--git-dir');
        return r.code === 0;
    }

    async getStatus(): Promise<GitStatus> {
        const [statusResult, branchResult, aheadBehind] = await Promise.all([
            this.git('status', '--porcelain'),
            this.git('branch', '--show-current'),
            this.git('rev-list', '--left-right', '--count', 'HEAD...@{upstream}').catch(() => ({ out: '0\t0', err: '', code: 0 })),
        ]);

        const lines = statusResult.out.split('\n').filter(Boolean);
        const staged = lines.filter(l => !'? '.includes(l[0])).map(l => l.slice(3));
        const unstaged = lines.filter(l => !' ?'.includes(l[1])).map(l => l.slice(3));
        const untracked = lines.filter(l => l.startsWith('??')).map(l => l.slice(3));
        const [ahead, behind] = (aheadBehind.out || '0\t0').split('\t').map(Number);

        return {
            hasChanges: lines.length > 0,
            staged,
            unstaged,
            untracked,
            ahead: ahead || 0,
            behind: behind || 0,
            currentBranch: branchResult.out || 'main',
        };
    }

    async createSnapshot(label = 'checkpoint'): Promise<GitSnapshot> {
        const tag = `coteam/${label}-${Date.now()}`;
        const { out: hash } = await this.git('rev-parse', 'HEAD');
        await this.git('tag', tag);
        return { tag, hash, message: label, timestamp: Date.now(), filesChanged: [] };
    }

    async listSnapshots(): Promise<GitSnapshot[]> {
        const { out } = await this.git('tag', '--list', 'coteam/*', '--sort=-creatordate');
        return out.split('\n').filter(Boolean).map(tag => ({
            tag,
            hash: '',
            message: tag.replace('coteam/', ''),
            timestamp: 0,
            filesChanged: [],
        }));
    }

    async rollbackToSnapshot(tag: string): Promise<ProcessResult> {
        return new Promise<ProcessResult>((resolve) => {
            const startMs = Date.now();
            cp.execFile('git', ['checkout', tag], { cwd: this.cwd }, (err, stdout, stderr) => {
                resolve({
                    stdout,
                    stderr,
                    exitCode: err ? 1 : 0,
                    durationMs: Date.now() - startMs,
                });
            });
        });
    }

    async stage(files?: string[]): Promise<ProcessResult> {
        const args = files?.length ? ['add', ...files] : ['add', '-A'];
        return new Promise<ProcessResult>((resolve) => {
            const startMs = Date.now();
            cp.execFile('git', args, { cwd: this.cwd }, (err, stdout, stderr) => {
                resolve({ stdout, stderr, exitCode: err ? 1 : 0, durationMs: Date.now() - startMs });
            });
        });
    }

    async commit(message: string): Promise<ProcessResult> {
        return new Promise<ProcessResult>((resolve) => {
            const startMs = Date.now();
            cp.execFile('git', ['commit', '-m', message], { cwd: this.cwd }, (err, stdout, stderr) => {
                resolve({ stdout, stderr, exitCode: err ? 1 : 0, durationMs: Date.now() - startMs });
            });
        });
    }

    async semanticCommit(): Promise<string> {
        const status = await this.getStatus();
        const files = [...status.staged, ...status.unstaged].slice(0, 5);
        return `feat: update ${files.join(', ') || 'files'}`;
    }
}

// ── NodeMCPBridge (stub — real MCP uses MCPClient) ──

class NodeMCPBridge implements IMCPBridge {
    async connect(_servers: MCPServerConfig[]): Promise<void> {
        // No-op stub: use MCPClient for real MCP connectivity
    }

    async listAllTools(): Promise<MCPTool[]> {
        return [];
    }

    async callTool(
        _serverId: string,
        _toolName: string,
        _args: Record<string, any>,
    ): Promise<{ success: boolean; result?: any; error?: string; latencyMs: number }> {
        return { success: false, error: 'NodeMCPBridge is a stub. Use MCPClient.', latencyMs: 0 };
    }

    async disconnect(): Promise<void> {
        // No-op
    }
}

// ── NodeDiagnosticsProvider ──

class NodeDiagnosticsProvider implements IDiagnosticsProvider {
    constructor(private cwd: string) {}

    async getDiagnostics(_file?: string, _severity?: string): Promise<Diagnostic[]> {
        return this.getTypeScriptDiagnostics();
    }

    async getTypeScriptDiagnostics(): Promise<Diagnostic[]> {
        return new Promise<Diagnostic[]>((resolve) => {
            cp.execFile('npx', ['tsc', '--noEmit', '--pretty', 'false'], { cwd: this.cwd }, (_err, _stdout, stderr) => {
                const diagnostics: Diagnostic[] = [];
                const lines = (stderr || '').split('\n');
                for (const line of lines) {
                    // Format: path/to/file.ts(line,col): error TS1234: message
                    const match = line.match(/^(.+)\((\d+),(\d+)\):\s+(error|warning|info)\s+TS\d+:\s+(.+)$/);
                    if (match) {
                        diagnostics.push({
                            file: match[1],
                            line: parseInt(match[2], 10),
                            column: parseInt(match[3], 10),
                            severity: match[4] as 'error' | 'warning' | 'info',
                            message: match[5],
                            source: 'typescript',
                        });
                    }
                }
                resolve(diagnostics);
            });
        });
    }
}

// ── Factory Function ──

/**
 * Create a Node.js platform context for CLI, server, and CI environments.
 * No VS Code dependencies.
 */
export function createNodePlatformContext(workspaceRoot: string): PlatformContext {
    return {
        workspace: new NodeWorkspace(workspaceRoot),
        config: new NodeConfigProvider(),
        fs: new NodeFileSystem(workspaceRoot),
        process: new NodeProcessManager(workspaceRoot),
        git: new NodeGitManager(workspaceRoot),
        mcp: new NodeMCPBridge(),
        diagnostics: new NodeDiagnosticsProvider(workspaceRoot),
        // window and statusBar are undefined in non-interactive contexts
    };
}
