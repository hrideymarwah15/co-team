import * as path from 'path';
import * as fs from 'fs/promises';
import { existsSync } from 'fs';
import { CoreFS } from '../core/fs';
import { CommandExecutor } from '../executor/commandExecutor';
import { MCPClient, MCPToolCall, MCPToolSchema } from '../mcp/mcpClient';
import { getWorkspaceRoot, getPlatformContext, getDiagnostics } from '../platform';

export interface ToolDefinition {
    name: string;
    description: string;
    parameters: Record<string, { type: string; description: string; required?: boolean }>;
    /** Source of the tool: 'native' for built-in, 'mcp' for external MCP server */
    source?: 'native' | 'mcp';
    /** MCP server ID (only for MCP tools) */
    serverId?: string;
}

export interface ToolResult {
    tool: string;
    success: boolean;
    data: any;
    error?: string;
    durationMs: number;
}

export interface ToolCall {
    tool: string;
    args: Record<string, any>;
}

/**
 * Registry of all available tools with metadata for LLM function-calling.
 */
export const TOOL_DEFINITIONS: ToolDefinition[] = [
    {
        name: 'fileReader',
        description: 'Read the contents of a file in the workspace. Returns the file content as text.',
        parameters: {
            path: { type: 'string', description: 'Relative path from workspace root', required: true },
            maxLines: { type: 'number', description: 'Maximum number of lines to read (default: 500)' },
        },
    },
    {
        name: 'codeSearch',
        description: 'Search workspace files for a regex or text pattern. Returns matching lines with file paths.',
        parameters: {
            pattern: { type: 'string', description: 'Search pattern (regex supported)', required: true },
            include: { type: 'string', description: 'Glob pattern for files to include (e.g., **/*.ts)' },
            maxResults: { type: 'number', description: 'Maximum results to return (default: 20)' },
        },
    },
    {
        name: 'dependencyScanner',
        description: 'Scan project dependencies from package.json, requirements.txt, go.mod, etc.',
        parameters: {},
    },
    {
        name: 'projectAnalyzer',
        description: 'Analyze the project structure: type, framework, entry points, folder layout.',
        parameters: {},
    },
    {
        name: 'errorScanner',
        description: 'Get current diagnostics (errors, warnings) from the problem panel.',
        parameters: {
            severity: { type: 'string', description: 'Filter by severity: error, warning, info, hint (default: error)' },
            file: { type: 'string', description: 'Filter to specific file path' },
        },
    },
    {
        name: 'listDirectory',
        description: 'List contents of a directory in the workspace.',
        parameters: {
            path: { type: 'string', description: 'Relative path from workspace root (default: root)', required: false },
            recursive: { type: 'boolean', description: 'Whether to list recursively (default: false)' },
        },
    },
];

/**
 * Executes tool calls in the workspace context.
 * Supports both native built-in tools and MCP (Model Context Protocol) external tools.
 */
export class ToolExecutionLayer {
    private mcpClient: MCPClient | null = null;
    /** Dynamic MCP tools merged from connected servers */
    private mcpToolDefinitions: ToolDefinition[] = [];

    constructor(private workspaceRoot?: string) {}

    /**
     * Bind an MCPClient instance to enable MCP tool execution.
     * Called by Orchestrator after MCP servers are connected.
     */
    setMCPClient(client: MCPClient): void {
        this.mcpClient = client;
    }

    /**
     * Refresh MCP tool definitions from connected servers.
     * Merges discovered MCP tools into the tool registry.
     */
    async refreshMCPTools(): Promise<void> {
        if (!this.mcpClient) { return; }

        try {
            const mcpTools = await this.mcpClient.listAllTools();
            this.mcpToolDefinitions = mcpTools.map(t => ({
                name: `mcp_${t.serverId}__${t.name}`,
                description: `[MCP: ${t.serverName}] ${t.description}`,
                parameters: Object.entries(t.inputSchema.properties || {}).reduce(
                    (acc, [key, val]) => {
                        acc[key] = {
                            type: val.type || 'string',
                            description: val.description || '',
                            required: (t.inputSchema.required || []).includes(key),
                        };
                        return acc;
                    },
                    {} as Record<string, { type: string; description: string; required?: boolean }>,
                ),
                source: 'mcp' as const,
                serverId: t.serverId,
            }));

            console.log(`[ToolRegistry] Refreshed ${this.mcpToolDefinitions.length} MCP tool(s)`);
        } catch (err: any) {
            console.warn('[ToolRegistry] Failed to refresh MCP tools:', err.message);
        }
    }

    /**
     * Get all tool definitions (native + MCP) for LLM prompt injection.
     */
    getAllToolDefinitions(): ToolDefinition[] {
        return [...TOOL_DEFINITIONS, ...this.mcpToolDefinitions];
    }

    private getRootPath(): string {
        if (this.workspaceRoot) {
            return this.workspaceRoot;
        }
        // Use platform abstraction for workspace root
        return getWorkspaceRoot();
    }

    /** Get tool definitions formatted for LLM prompt injection */
    getToolDescriptions(): string {
        const allTools = this.getAllToolDefinitions();
        return allTools.map(t => {
            const source = t.source === 'mcp' ? ' [MCP]' : '';
            const params = Object.entries(t.parameters)
                .map(([name, p]) => `    - ${name} (${p.type}${p.required ? ', required' : ''}): ${p.description}`)
                .join('\n');
            return `- ${t.name}${source}: ${t.description}\n  Parameters:\n${params || '    (none)'}`;
        }).join('\n\n');
    }

    /** Execute a single tool call */
    async execute(call: ToolCall): Promise<ToolResult> {
        const startMs = Date.now();

        // Check if this is an MCP tool (prefixed with mcp_<serverId>__)
        const mcpMatch = call.tool.match(/^mcp_(.+?)__(.+)$/);
        if (mcpMatch) {
            return this.executeMCPTool(mcpMatch[1], mcpMatch[2], call.args, startMs);
        }

        try {
            let data: any;
            switch (call.tool) {
                case 'fileReader':
                    data = await this.fileReader(call.args.path, call.args.maxLines);
                    break;
                case 'codeSearch':
                    data = await this.codeSearch(call.args.pattern, call.args.include, call.args.maxResults);
                    break;
                case 'dependencyScanner':
                    data = await this.dependencyScanner();
                    break;
                case 'projectAnalyzer':
                    data = await this.projectAnalyzer();
                    break;
                case 'errorScanner':
                    data = await this.errorScanner(call.args.severity, call.args.file);
                    break;
                case 'listDirectory':
                    data = await this.listDirectory(call.args.path, call.args.recursive);
                    break;
                default:
                    return { tool: call.tool, success: false, data: null, error: `Unknown tool: ${call.tool}`, durationMs: Date.now() - startMs };
            }
            return { tool: call.tool, success: true, data, durationMs: Date.now() - startMs };
        } catch (err: any) {
            return { tool: call.tool, success: false, data: null, error: err.message, durationMs: Date.now() - startMs };
        }
    }

    /** Execute an MCP tool via the MCPClient */
    private async executeMCPTool(serverId: string, toolName: string, args: Record<string, any>, startMs: number): Promise<ToolResult> {
        if (!this.mcpClient) {
            return {
                tool: `mcp_${serverId}__${toolName}`,
                success: false,
                data: null,
                error: 'MCP client not initialized. No MCP servers connected.',
                durationMs: Date.now() - startMs,
            };
        }

        try {
            const result = await this.mcpClient.callTool({
                serverId,
                toolName,
                arguments: args,
            });

            return {
                tool: `mcp_${serverId}__${toolName}`,
                success: result.success,
                data: result.result,
                error: result.error,
                durationMs: result.latencyMs,
            };
        } catch (err: any) {
            return {
                tool: `mcp_${serverId}__${toolName}`,
                success: false,
                data: null,
                error: err.message,
                durationMs: Date.now() - startMs,
            };
        }
    }

    /** Execute multiple tool calls (parallel where safe) */
    async executeAll(calls: ToolCall[]): Promise<ToolResult[]> {
        // All tools are read-only and safe to run in parallel
        return Promise.all(calls.map(c => this.execute(c)));
    }

    /** Parse tool calls from LLM output (native + MCP) */
    static parseToolCalls(text: string): ToolCall[] {
        const calls: ToolCall[] = [];

        // Match native tool calls: TOOL_CALL: fileReader({ path: "src/index.ts" })
        const callRegex = /TOOL_CALL:\s*(\w+)\s*\(\s*(\{[\s\S]*?\})\s*\)/g;
        let match: RegExpExecArray | null;
        while ((match = callRegex.exec(text)) !== null) {
            try {
                const args = JSON.parse(match[2].replace(/'/g, '"'));
                calls.push({ tool: match[1], args });
            } catch {
                // Try relaxed JSON parse
                try {
                    const relaxed = match[2]
                        .replace(/(\w+)\s*:/g, '"$1":')
                        .replace(/'/g, '"');
                    const args = JSON.parse(relaxed);
                    calls.push({ tool: match[1], args });
                } catch {
                    console.warn(`[Tools] Failed to parse tool call args: ${match[2]}`);
                }
            }
        }

        // Match MCP tool calls: MCP_CALL: serverId.toolName({ key: "value" })
        const mcpCallRegex = /MCP_CALL:\s*(\w+(?:-\w+)*)\.(\w+)\s*\(\s*(\{[\s\S]*?\})\s*\)/g;
        while ((match = mcpCallRegex.exec(text)) !== null) {
            try {
                const relaxed = match[3]
                    .replace(/(\w+)\s*:/g, '"$1":')
                    .replace(/'/g, '"');
                const args = JSON.parse(relaxed);
                calls.push({
                    tool: `mcp_${match[1]}__${match[2]}`,
                    args,
                });
            } catch {
                console.warn(`[Tools] Failed to parse MCP tool call args: ${match[3]}`);
            }
        }

        return calls;
    }

    // ─── Individual Tool Implementations ─────────────────────────────

    private async fileReader(filePath: string, maxLines?: number): Promise<{ path: string; content: string; lines: number }> {
        const root = this.getRootPath();
        if (!root) { throw new Error('No workspace open'); }

        const safePath = this.sanitizePath(filePath);
        const fullPath = path.join(root, safePath);
        const content = await fs.readFile(fullPath, 'utf-8');
        const totalLines = content.split('\n').length;

        let filteredContent = content;
        if (maxLines && totalLines > maxLines) {
            filteredContent = content.split('\n').slice(0, maxLines).join('\n') + `\n... (${totalLines - maxLines} more lines)`;
        }

        return { path: safePath, content: filteredContent, lines: totalLines };
    }

    private async codeSearch(pattern: string, include?: string, maxResults?: number): Promise<{ matches: Array<{ file: string; line: number; text: string }> }> {
        const root = this.getRootPath();
        if (!root) { throw new Error('No workspace open'); }

        const matches: Array<{ file: string; line: number; text: string }> = [];
        const limit = maxResults || 20;
        const includePattern = include || '**/*.{ts,tsx,js,jsx,py,java,go,rs,css,html,json}';
        const excludePattern = '**/node_modules/**,**/out/**,**/.git/**,**/dist/**';

        const files = await CoreFS.findFiles(root, includePattern, excludePattern, 100);
        const regex = new RegExp(pattern, 'gi');

        for (const file of files) {
            if (matches.length >= limit) { break; }
            try {
                const content = await fs.readFile(file, 'utf-8');
                const lines = content.split('\n');
                for (let i = 0; i < lines.length; i++) {
                    if (regex.test(lines[i])) {
                        matches.push({
                            file: path.relative(root, file).replace(/\\/g, '/'),
                            line: i + 1,
                            text: lines[i].trim().substring(0, 200),
                        });
                        if (matches.length >= limit) { break; }
                    }
                    regex.lastIndex = 0; // Reset global regex
                }
            } catch { /* skip unreadable files */ }
        }

        return { matches };
    }

    private async dependencyScanner(): Promise<{
        type: string;
        dependencies: Record<string, string>;
        devDependencies: Record<string, string>;
        scripts?: Record<string, string>;
    }> {
        const root = this.getRootPath();
        if (!root) { throw new Error('No workspace open'); }

        // Try package.json first
        try {
            const pkgPath = path.join(root, 'package.json');
            if (existsSync(pkgPath)) {
                const pkg = JSON.parse(await fs.readFile(pkgPath, 'utf-8'));
                return {
                    type: 'node',
                    dependencies: pkg.dependencies || {},
                    devDependencies: pkg.devDependencies || {},
                    scripts: pkg.scripts,
                };
            }
        } catch { /* not a node project */ }

        // Try requirements.txt
        try {
            const reqPath = path.join(root, 'requirements.txt');
            if (existsSync(reqPath)) {
                const raw = await fs.readFile(reqPath, 'utf-8');
                const deps: Record<string, string> = {};
                raw.split('\n')
                    .filter(l => l.trim() && !l.startsWith('#'))
                    .forEach(l => {
                        const [name, ver] = l.split(/[=><~!]+/);
                        deps[name.trim()] = ver?.trim() || '*';
                    });
                return { type: 'python', dependencies: deps, devDependencies: {} };
            }
        } catch { /* not a python project */ }

        return { type: 'unknown', dependencies: {}, devDependencies: {} };
    }

    private async projectAnalyzer(): Promise<{
        type: string;
        framework: string;
        entryPoints: string[];
        structure: string[];
        fileCount: number;
    }> {
        const root = this.getRootPath();
        if (!root) { throw new Error('No workspace open'); }

        const allFiles = await CoreFS.findFiles(
            root,
            '**/*.{ts,tsx,js,jsx,py,java,go,rs}',
            '**/node_modules/**',
            200,
        );

        const structure = allFiles.map(f => path.relative(root, f).replace(/\\/g, '/'));
        const fileCount = structure.length;

        // Detect project type
        let type = 'unknown';
        let framework = 'none';
        const entryPoints: string[] = [];

        const hasFile = (name: string) => structure.some(f => f.endsWith(name));

        if (hasFile('package.json')) { type = 'node'; }
        if (hasFile('next.config.js') || hasFile('next.config.mjs') || hasFile('next.config.ts')) { framework = 'nextjs'; }
        else if (hasFile('vite.config.ts') || hasFile('vite.config.js')) { framework = 'vite'; }
        else if (hasFile('tsconfig.json') && structure.some(f => f.includes('.tsx'))) { framework = 'react-ts'; }
        else if (hasFile('requirements.txt') || hasFile('pyproject.toml')) { type = 'python'; }

        // Find entry points
        const entryPatterns = ['index.ts', 'index.tsx', 'main.ts', 'app.ts', 'server.ts', 'extension.ts', 'main.py', 'app.py'];
        for (const ep of entryPatterns) {
            const found = structure.filter(f => f.endsWith(ep));
            entryPoints.push(...found);
        }

        return { type, framework, entryPoints: entryPoints.slice(0, 10), structure: structure.slice(0, 50), fileCount };
    }

    private async errorScanner(severity?: string, file?: string): Promise<{
        errors: Array<{ file: string; line: number; column: number; message: string; severity: string; source: string }>;
        total: number;
    }> {
        const errors: Array<{ file: string; line: number; column: number; message: string; severity: string; source: string }> = [];

        // Use platform abstraction for diagnostics
        try {
            const platformDiagnostics = await getDiagnostics(file, severity as any);
            
            for (const d of platformDiagnostics) {
                errors.push({
                    file: d.file,
                    line: d.line,
                    column: d.column,
                    message: d.message,
                    severity: d.severity,
                    source: d.source,
                });
            }

            return { errors: errors.slice(0, 50), total: errors.length };
        } catch {
            // Fallback to TypeScript compilation if platform diagnostics fail
            const executor = new CommandExecutor(this.getRootPath());
            const buildResult = await executor.execute('npx tsc --noEmit');
            const errorOutput = buildResult.stderr || buildResult.stdout;

            // Parse TS error format: src/file.ts(10,5): error TS2345: ...
            const tsErrorRegex = /^(.+?)\((\d+),(\d+)\):\s*error\s+TS\d+:\s*(.+)$/gm;
            let match: RegExpExecArray | null;
            while ((match = tsErrorRegex.exec(errorOutput)) !== null) {
                const errorFile = match[1].trim();
                if (file && !errorFile.includes(file)) { continue; }
                errors.push({
                    file: errorFile,
                    line: parseInt(match[2], 10),
                    column: parseInt(match[3], 10),
                    message: match[4].trim(),
                    severity: 'error',
                    source: 'tsc',
                });
            }

            // Generic error format: ERROR in ./src/file.ts Line X: message
            const genericRegex = /(?:error|ERROR)\s+(?:in\s+)?\.?\/?(.+?)\s+(?:Line\s+)?(\d+)(?::\d+)?:?\s*(.+)/gm;
            while ((match = genericRegex.exec(errorOutput)) !== null) {
                const errorFile = match[1].trim();
                if (file && !errorFile.includes(file)) { continue; }
                const lineNum = parseInt(match[2], 10);
                // Avoid duplicates
                if (!errors.some(e => e.file === errorFile && e.line === lineNum)) {
                    errors.push({
                        file: errorFile,
                        line: lineNum,
                        column: 1,
                        message: match[3].trim(),
                        severity: 'error',
                        source: 'build',
                    });
                }
            }

            return { errors: errors.slice(0, 50), total: errors.length };
        }
    }

    private async listDirectory(dirPath?: string, recursive?: boolean): Promise<{
        entries: Array<{ name: string; type: 'file' | 'directory'; size?: number }>;
    }> {
        const root = this.getRootPath();
        if (!root) { throw new Error('No workspace open'); }

        const targetPath = dirPath
            ? path.join(root, this.sanitizePath(dirPath))
            : root;

        const entries: Array<{ name: string; type: 'file' | 'directory'; size?: number }> = [];
        const items = await fs.readdir(targetPath, { withFileTypes: true });

        for (const item of items) {
            const name = item.name;
            if (name.startsWith('.') || name === 'node_modules' || name === 'out' || name === 'dist') { continue; }
            
            const isDir = item.isDirectory();
            entries.push({
                name,
                type: isDir ? 'directory' : 'file',
            });

            if (recursive && isDir) {
                const subPath = dirPath ? path.join(dirPath, name) : name;
                try {
                    const subResult = await this.listDirectory(subPath, true);
                    for (const sub of subResult.entries) {
                        entries.push({ ...sub, name: path.join(name, sub.name) });
                    }
                } catch { /* skip inaccessible dirs */ }
            }
        }

        return { entries };
    }

    /** Sanitize path to prevent directory traversal */
    private sanitizePath(p: string): string {
        // Normalize and remove any .. traversal
        const normalized = path.normalize(p).replace(/^(\.\.[\\/])+/, '');
        if (path.isAbsolute(normalized)) {
            throw new Error('Absolute paths not allowed');
        }
        return normalized;
    }
}
