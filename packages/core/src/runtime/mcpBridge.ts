/**
 * MCP Bridge — Model Context Protocol Tool Connectivity
 *
 * Enables Co-Team to connect to and use MCP-compatible external tools.
 *
 * Capabilities:
 *   - Tool registry: register/discover MCP tools
 *   - Tool invocation: call external tools via standardized protocol
 *   - Result routing: feed tool outputs back to agents as context
 *   - Health monitoring: track tool availability and latency
 *   - Schema validation: ensure tool inputs/outputs match declared schemas
 *
 * MCP Protocol Support:
 *   - Tool listing (tools/list)
 *   - Tool calling (tools/call)
 *   - Resource reading (resources/read)
 */
import { getPlatformContext } from '../platform';
import { MCPSanitizer } from '../mcp/mcpSanitizer';

export interface MCPToolSchema {
    name: string;
    description: string;
    inputSchema: {
        type: 'object';
        properties: Record<string, { type: string; description: string; required?: boolean }>;
        required?: string[];
    };
    outputSchema?: {
        type: string;
        description?: string;
    };
}

export interface MCPServer {
    id: string;
    name: string;
    uri: string;
    transport: 'stdio' | 'http' | 'websocket';
    tools: MCPToolSchema[];
    status: 'connected' | 'disconnected' | 'error';
    lastPing?: number;
    latencyMs?: number;
    errorMessage?: string;
}

export interface MCPToolCall {
    serverId: string;
    toolName: string;
    arguments: Record<string, unknown>;
}

export interface MCPToolResult {
    serverId: string;
    toolName: string;
    success: boolean;
    result?: unknown;
    error?: string;
    latencyMs: number;
    timestamp: number;
}

export interface MCPResource {
    uri: string;
    name: string;
    mimeType?: string;
    description?: string;
}

/**
 * @deprecated Use MCPClient from '../mcp/mcpClient' instead.
 * This class will be removed in a future version.
 */
export class MCPBridge {
    private servers = new Map<string, MCPServer>();
    private resultHistory: MCPToolResult[] = [];
    private maxHistorySize = 100;
    private sanitizer = new MCPSanitizer();

    constructor() {
        console.warn('[MCPBridge] @deprecated: Use MCPClient instead');
    }

    // ── Server Registration ──

    /** Register an MCP server with its tools */
    registerServer(config: {
        id: string;
        name: string;
        uri: string;
        transport: 'stdio' | 'http' | 'websocket';
        tools?: MCPToolSchema[];
    }): MCPServer {
        const server: MCPServer = {
            id: config.id,
            name: config.name,
            uri: config.uri,
            transport: config.transport,
            tools: config.tools || [],
            status: 'disconnected',
        };

        this.servers.set(config.id, server);
        console.log(`[MCPBridge] Registered server: ${config.name} (${config.id}) with ${server.tools.length} tools`);
        return server;
    }

    /** Unregister an MCP server */
    unregisterServer(serverId: string): boolean {
        return this.servers.delete(serverId);
    }

    /** Discover tools available on a connected server */
    async discoverTools(serverId: string): Promise<MCPToolSchema[]> {
        const server = this.servers.get(serverId);
        if (!server) {
            throw new Error(`Server ${serverId} not registered`);
        }

        try {
            // For HTTP transport, call the tools/list endpoint
            if (server.transport === 'http') {
                const startMs = Date.now();
                const response = await this.httpRequest(server.uri + '/tools/list', 'POST', {
                    jsonrpc: '2.0',
                    method: 'tools/list',
                    id: Date.now(),
                });

                server.latencyMs = Date.now() - startMs;
                server.status = 'connected';
                server.lastPing = Date.now();

                if (response.result?.tools) {
                    server.tools = response.result.tools;
                    return server.tools;
                }
            }

            return server.tools;
        } catch (err: any) {
            server.status = 'error';
            server.errorMessage = err.message;
            console.error(`[MCPBridge] Tool discovery failed for ${serverId}:`, err.message);
            return [];
        }
    }

    // ── Tool Invocation ──

    /** Call a tool on an MCP server */
    async callTool(call: MCPToolCall): Promise<MCPToolResult> {
        const startMs = Date.now();
        const server = this.servers.get(call.serverId);

        if (!server) {
            return this.errorResult(call, 'Server not registered', startMs);
        }

        // Validate tool exists
        const toolSchema = server.tools.find(t => t.name === call.toolName);
        if (!toolSchema) {
            return this.errorResult(call, `Tool "${call.toolName}" not found on server "${server.name}"`, startMs);
        }

        // Validate required arguments
        const validationError = this.validateArguments(call.arguments, toolSchema);
        if (validationError) {
            return this.errorResult(call, validationError, startMs);
        }

        try {
            let result: unknown;

            if (server.transport === 'http') {
                const response = await this.httpRequest(server.uri + '/tools/call', 'POST', {
                    jsonrpc: '2.0',
                    method: 'tools/call',
                    params: {
                        name: call.toolName,
                        arguments: call.arguments,
                    },
                    id: Date.now(),
                });

                if (response.error) {
                    return this.errorResult(call, response.error.message || 'Tool execution failed', startMs);
                }

                result = response.result;
            } else {
                // For stdio/websocket, use VS Code's built-in MCP support if available
                result = await this.invokeViaVSCode(call);
            }

            const { sanitized: sanitizedResult, warnings } = this.sanitizer.sanitizeToolResult(result, call.toolName, call.serverId);
            if (warnings.length > 0) {
                console.warn(`[MCPBridge] Sanitization warnings for "${call.toolName}":`, warnings.join('; '));
            }

            const toolResult: MCPToolResult = {
                serverId: call.serverId,
                toolName: call.toolName,
                success: true,
                result: sanitizedResult,
                latencyMs: Date.now() - startMs,
                timestamp: Date.now(),
            };

            this.recordResult(toolResult);
            server.lastPing = Date.now();
            server.status = 'connected';

            return toolResult;

        } catch (err: any) {
            const toolResult = this.errorResult(call, err.message, startMs);
            server.status = 'error';
            server.errorMessage = err.message;
            return toolResult;
        }
    }

    /** Call multiple tools in parallel */
    async callToolsBatch(calls: MCPToolCall[]): Promise<MCPToolResult[]> {
        return Promise.all(calls.map(c => this.callTool(c)));
    }

    // ── Registry & Discovery ──

    /** Get all registered servers */
    getServers(): MCPServer[] {
        return [...this.servers.values()];
    }

    /** Get all available tools across all servers */
    getAllTools(): Array<MCPToolSchema & { serverId: string; serverName: string }> {
        const tools: Array<MCPToolSchema & { serverId: string; serverName: string }> = [];
        for (const server of this.servers.values()) {
            for (const tool of server.tools) {
                tools.push({ ...tool, serverId: server.id, serverName: server.name });
            }
        }
        return tools;
    }

    /** Find a tool by name across all servers */
    findTool(toolName: string): { server: MCPServer; tool: MCPToolSchema } | undefined {
        for (const server of this.servers.values()) {
            const tool = server.tools.find(t => t.name === toolName);
            if (tool) { return { server, tool }; }
        }
        return undefined;
    }

    /** Get tool descriptions formatted for LLM prompt injection */
    getToolDescriptionsForLLM(): string {
        const tools = this.getAllTools();
        if (tools.length === 0) { return 'No external MCP tools available.'; }

        return tools.map(t => {
            const { sanitized: sanitizedDesc } = this.sanitizer.sanitizeToolDescription(t.description, t.name);
            const params = Object.entries(t.inputSchema.properties || {})
                .map(([name, p]) => `    - ${name} (${p.type}): ${p.description}`)
                .join('\n');
            return `- [${t.serverName}] ${t.name}: ${sanitizedDesc}\n  Parameters:\n${params || '    (none)'}`;
        }).join('\n\n');
    }

    // ── Health & Stats ──

    /** Check health of all servers */
    async healthCheck(): Promise<Record<string, { status: string; latencyMs?: number }>> {
        const results: Record<string, { status: string; latencyMs?: number }> = {};

        for (const [id, server] of this.servers) {
            try {
                if (server.transport === 'http') {
                    const startMs = Date.now();
                    await this.httpRequest(server.uri + '/health', 'GET');
                    const latency = Date.now() - startMs;
                    server.status = 'connected';
                    server.latencyMs = latency;
                    server.lastPing = Date.now();
                    results[id] = { status: 'connected', latencyMs: latency };
                } else {
                    results[id] = { status: server.status };
                }
            } catch {
                server.status = 'disconnected';
                results[id] = { status: 'disconnected' };
            }
        }

        return results;
    }

    /** Get recent tool call history */
    getHistory(limit = 20): MCPToolResult[] {
        return this.resultHistory.slice(-limit);
    }

    /** Get stats summary */
    getStats(): {
        totalServers: number;
        connectedServers: number;
        totalTools: number;
        totalCalls: number;
        successRate: number;
        avgLatencyMs: number;
    } {
        const servers = [...this.servers.values()];
        const totalCalls = this.resultHistory.length;
        const successCalls = this.resultHistory.filter(r => r.success).length;

        return {
            totalServers: servers.length,
            connectedServers: servers.filter(s => s.status === 'connected').length,
            totalTools: servers.reduce((sum, s) => sum + s.tools.length, 0),
            totalCalls,
            successRate: totalCalls > 0 ? successCalls / totalCalls : 0,
            avgLatencyMs: totalCalls > 0
                ? Math.round(this.resultHistory.reduce((sum, r) => sum + r.latencyMs, 0) / totalCalls)
                : 0,
        };
    }

    // ── Parse Tool Calls from LLM Output ──

    /** Parse MCP tool calls from LLM text output */
    static parseToolCalls(text: string): MCPToolCall[] {
        const calls: MCPToolCall[] = [];

        // Match: MCP_CALL: serverName.toolName({ arg1: "val1", arg2: 123 })
        const callRegex = /MCP_CALL:\s*(\w+)\.(\w+)\s*\(\s*(\{[\s\S]*?\})\s*\)/g;
        let match: RegExpExecArray | null;
        while ((match = callRegex.exec(text)) !== null) {
            try {
                const args = JSON.parse(match[3].replace(/'/g, '"'));
                calls.push({
                    serverId: match[1],
                    toolName: match[2],
                    arguments: args,
                });
            } catch {
                console.warn(`[MCPBridge] Failed to parse MCP tool call arguments: ${match[3]}`);
            }
        }

        return calls;
    }

    // ── Internal ──

    private validateArguments(args: Record<string, unknown>, schema: MCPToolSchema): string | null {
        const required = schema.inputSchema.required || [];
        for (const req of required) {
            if (!(req in args)) {
                return `Missing required argument: ${req}`;
            }
        }
        return null;
    }

    private errorResult(call: MCPToolCall, error: string, startMs: number): MCPToolResult {
        const result: MCPToolResult = {
            serverId: call.serverId,
            toolName: call.toolName,
            success: false,
            error,
            latencyMs: Date.now() - startMs,
            timestamp: Date.now(),
        };
        this.recordResult(result);
        return result;
    }

    private recordResult(result: MCPToolResult): void {
        this.resultHistory.push(result);
        if (this.resultHistory.length > this.maxHistorySize) {
            this.resultHistory = this.resultHistory.slice(-this.maxHistorySize);
        }
    }

    private async httpRequest(url: string, method: string, body?: unknown): Promise<any> {
        const response = await fetch(url, {
            method,
            headers: { 'Content-Type': 'application/json' },
            body: body ? JSON.stringify(body) : undefined,
            signal: AbortSignal.timeout(10_000),
        });

        if (!response.ok) {
            throw new Error(`HTTP ${response.status}: ${response.statusText}`);
        }

        return response.json();
    }

    private async invokeViaVSCode(call: MCPToolCall): Promise<unknown> {
        // Use platform abstraction to invoke MCP tools if available
        const platform = getPlatformContext();
        if (platform && platform.window) {
            try {
                const result = await platform.window.executeCommand(
                    'mcp.callTool',
                    call.serverId,
                    call.toolName,
                    call.arguments,
                );
                return result;
            } catch {
                throw new Error(`VS Code MCP integration failed for ${call.toolName}`);
            }
        } else {
            throw new Error(`VS Code MCP integration not available for ${call.toolName} (running in standalone mode)`);
        }
    }
}
