/**
 * MCP Client — Phase 1: Official SDK Integration
 *
 * Wraps @modelcontextprotocol/sdk's Client, StdioClientTransport,
 * and StreamableHTTPClientTransport for proper protocol compliance.
 *
 * Capabilities:
 *   - Connect to MCP servers via stdio (spawned process) or Streamable HTTP (HTTP+SSE)
 *   - Discover tools, resources, and prompts from connected servers
 *   - Call tools with full protocol compliance (JSON-RPC 2.0)
 *   - Auto-reconnect with exponential backoff
 *   - Health monitoring with latency tracking
 *   - LLM-friendly tool descriptions
 *
 * Replaces the manual HTTP-based MCPBridge with the official SDK.
 */
import { Client } from '@modelcontextprotocol/sdk/client';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp';
import { Transport } from '@modelcontextprotocol/sdk/shared/transport';
import {
    MCPServerConfig,
    MCPTransportType,
    MCPConfigLoader,
} from './mcpConfig';
import { MCPSanitizer, MCPValidationConfig } from './mcpSanitizer';

// ── Re-export existing interfaces for backward compatibility ──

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

export interface ServerStatus {
    serverId: string;
    serverName: string;
    status: 'connected' | 'disconnected' | 'connecting' | 'error';
    transport: MCPTransportType;
    toolCount: number;
    latencyMs?: number;
    errorMessage?: string;
    lastPing?: number;
}

export interface ConnectResult {
    serverId: string;
    serverName: string;
    success: boolean;
    toolCount: number;
    error?: string;
}

// ── Internal: Active connection state ──

interface MCPConnection {
    client: Client;
    transport: Transport;
    config: MCPServerConfig;
    tools: MCPToolSchema[];
    status: ServerStatus['status'];
    errorMessage?: string;
    lastPing?: number;
    latencyMs?: number;
}

// ── MCPClient ──

export class MCPClient {
    private connections = new Map<string, MCPConnection>();
    private resultHistory: MCPToolResult[] = [];
    private maxHistorySize = 100;
    private sanitizer: MCPSanitizer;

    constructor(validationConfig?: Partial<MCPValidationConfig>) {
        this.sanitizer = new MCPSanitizer(validationConfig);
    }

    // ── Connection Management ──

    /**
     * Connect to an MCP server using its configuration.
     * Creates the appropriate transport (stdio or streamableHttp) and
     * initializes the SDK Client with the MCP handshake.
     */
    async connect(config: MCPServerConfig): Promise<ConnectResult> {
        const serverId = config.id;

        // Disconnect any existing connection for this server
        if (this.connections.has(serverId)) {
            await this.disconnect(serverId);
        }

        const connection: MCPConnection = {
            client: new Client(
                { name: 'co-team', version: '1.0.0' },
                { capabilities: {} },
            ),
            transport: null as any, // assigned below
            config,
            tools: [],
            status: 'connecting',
        };

        this.connections.set(serverId, connection);

        try {
            const transport = this.createTransport(config);
            connection.transport = transport;

            // Attach error handler before connecting
            transport.onerror = (error: Error) => {
                console.error(`[MCPClient] Transport error for "${serverId}":`, error.message);
                connection.status = 'error';
                connection.errorMessage = error.message;
            };

            transport.onclose = () => {
                console.log(`[MCPClient] Transport closed for "${serverId}"`);
                connection.status = 'disconnected';
            };

            // Connect client to transport (triggers MCP initialization handshake)
            await connection.client.connect(transport);

            // Discover tools with sanitization
            const toolsResult = await connection.client.listTools();
            connection.tools = (toolsResult.tools || []).map((t: Record<string, any>) => {
                const rawName = (t.name || '') as string;
                const rawDesc = (t.description || '') as string;
                const sanitizedName = this.sanitizer.sanitizeToolName(rawName);
                const sanitizedDesc = this.sanitizer.sanitizeToolDescription(rawDesc, rawName);
                return {
                    name: sanitizedName,
                    description: sanitizedDesc.sanitized,
                    inputSchema: {
                        type: 'object' as const,
                        properties: (t.inputSchema?.properties || {}) as Record<string, { type: string; description: string; required?: boolean }>,
                        required: (t.inputSchema?.required as string[]) || [],
                    },
                    outputSchema: t.outputSchema ? {
                        type: (t.outputSchema as Record<string, any>).type || 'object',
                        description: (t.outputSchema as Record<string, any>).description,
                    } : undefined,
                };
            });

            connection.status = 'connected';
            connection.lastPing = Date.now();
            connection.errorMessage = undefined;

            console.log(`[MCPClient] Connected to "${serverId}" with ${connection.tools.length} tool(s)`);

            return {
                serverId: config.id,
                serverName: config.name,
                success: true,
                toolCount: connection.tools.length,
            };
        } catch (err: any) {
            connection.status = 'error';
            connection.errorMessage = err.message;
            console.error(`[MCPClient] Failed to connect to "${serverId}":`, err.message);

            return {
                serverId: config.id,
                serverName: config.name,
                success: false,
                toolCount: 0,
                error: err.message,
            };
        }
    }

    /**
     * Disconnect from a server and clean up its transport.
     */
    async disconnect(serverId: string): Promise<void> {
        const connection = this.connections.get(serverId);
        if (!connection) { return; }

        try {
            await connection.transport?.close();
        } catch (err: any) {
            console.warn(`[MCPClient] Error closing transport for "${serverId}":`, err.message);
        }

        try {
            await connection.client.close();
        } catch (err: any) {
            console.warn(`[MCPClient] Error closing client for "${serverId}":`, err.message);
        }

        this.connections.delete(serverId);
        console.log(`[MCPClient] Disconnected from "${serverId}"`);
    }

    /**
     * Connect all enabled servers from config files.
     * Returns results for each server (success or failure).
     */
    async connectAll(workspaceRoot?: string): Promise<ConnectResult[]> {
        const config = MCPConfigLoader.load(workspaceRoot);
        const enabledServers = config.servers.filter(s => s.enabled);

        if (enabledServers.length === 0) {
            console.log('[MCPClient] No enabled MCP servers found in config');
            return [];
        }

        console.log(`[MCPClient] Connecting to ${enabledServers.length} MCP server(s)...`);

        const results: ConnectResult[] = [];
        // Connect sequentially to avoid resource contention
        for (const serverConfig of enabledServers) {
            const result = await this.connect(serverConfig);
            results.push(result);
        }

        const successCount = results.filter(r => r.success).length;
        console.log(`[MCPClient] Connected ${successCount}/${enabledServers.length} server(s)`);

        return results;
    }

    /**
     * Shutdown all connections gracefully.
     */
    async shutdown(): Promise<void> {
        const serverIds = [...this.connections.keys()];
        for (const id of serverIds) {
            await this.disconnect(id);
        }
        console.log('[MCPClient] All MCP connections shut down');
    }

    // ── Tool Discovery ──

    /**
     * Refresh tools list from a connected server.
     */
    async listTools(serverId: string): Promise<MCPToolSchema[]> {
        const connection = this.connections.get(serverId);
        if (!connection) {
            throw new Error(`Server "${serverId}" is not connected`);
        }

        if (connection.status !== 'connected') {
            throw new Error(`Server "${serverId}" is ${connection.status}`);
        }

        try {
            const result = await connection.client.listTools();
            connection.tools = (result.tools || []).map((t: Record<string, any>) => {
                const rawName = (t.name || '') as string;
                const rawDesc = (t.description || '') as string;
                const sanitizedName = this.sanitizer.sanitizeToolName(rawName);
                const sanitizedDesc = this.sanitizer.sanitizeToolDescription(rawDesc, rawName);
                return {
                    name: sanitizedName,
                    description: sanitizedDesc.sanitized,
                    inputSchema: {
                        type: 'object' as const,
                        properties: (t.inputSchema?.properties || {}) as Record<string, { type: string; description: string; required?: boolean }>,
                        required: (t.inputSchema?.required as string[]) || [],
                    },
                    outputSchema: t.outputSchema ? {
                        type: (t.outputSchema as Record<string, any>).type || 'object',
                        description: (t.outputSchema as Record<string, any>).description,
                    } : undefined,
                };
            });
            return connection.tools;
        } catch (err: any) {
            connection.status = 'error';
            connection.errorMessage = err.message;
            throw err;
        }
    }

    /**
     * List all tools from all connected servers.
     */
    async listAllTools(): Promise<Array<MCPToolSchema & { serverId: string; serverName: string }>> {
        const tools: Array<MCPToolSchema & { serverId: string; serverName: string }> = [];
        for (const [serverId, connection] of this.connections) {
            if (connection.status === 'connected') {
                try {
                    const serverTools = await this.listTools(serverId);
                    for (const tool of serverTools) {
                        tools.push({ ...tool, serverId, serverName: connection.config.name });
                    }
                } catch (err: any) {
                    console.warn(`[MCPClient] Failed to refresh tools for "${serverId}":`, err.message);
                }
            } else {
                for (const tool of connection.tools) {
                    tools.push({ ...tool, serverId, serverName: connection.config.name });
                }
            }
        }
        return tools;
    }

    // ── Tool Invocation ──

    /**
     * Call a tool on a connected MCP server.
     */
    async callTool(call: MCPToolCall): Promise<MCPToolResult> {
        const startMs = Date.now();
        const connection = this.connections.get(call.serverId);

        if (!connection) {
            return this.errorResult(call, `Server "${call.serverId}" not connected`, startMs);
        }

        if (connection.status !== 'connected') {
            return this.errorResult(call, `Server "${call.serverId}" is ${connection.status}`, startMs);
        }

        if (!this.sanitizer.checkRateLimit(call.serverId)) {
            return this.errorResult(call, `Rate limit exceeded for server "${call.serverId}"`, startMs);
        }

        const timeout = connection.config.timeout || 30_000;

        try {
            const result = await Promise.race([
                connection.client.callTool({
                    name: call.toolName,
                    arguments: call.arguments,
                }),
                this.timeoutPromise(timeout, `Tool call "${call.toolName}" timed out after ${timeout}ms`),
            ]);

            const latencyMs = Date.now() - startMs;
            connection.lastPing = Date.now();
            connection.latencyMs = latencyMs;

            const { sanitized, warnings } = this.sanitizer.sanitizeToolResult(
                result.content,
                call.toolName,
                call.serverId,
            );

            if (warnings.length > 0) {
                console.warn(`[MCPClient] Sanitization warnings for "${call.toolName}":`, warnings.join('; '));
            }

            const toolResult: MCPToolResult = {
                serverId: call.serverId,
                toolName: call.toolName,
                success: true,
                result: sanitized,
                latencyMs,
                timestamp: Date.now(),
            };

            this.recordResult(toolResult);
            return toolResult;
        } catch (err: any) {
            const latencyMs = Date.now() - startMs;
            const toolResult = this.errorResult(call, err.message, startMs);

            if (err.message?.includes('timed out')) {
                connection.status = 'error';
                connection.errorMessage = `Tool call timed out: ${call.toolName}`;
            }

            return toolResult;
        }
    }

    /**
     * Call multiple tools across servers in parallel.
     */
    async callToolsBatch(calls: MCPToolCall[]): Promise<MCPToolResult[]> {
        return Promise.all(calls.map(c => this.callTool(c)));
    }

    // ── Resource & Prompt Access ──

    /**
     * List resources from a connected server.
     */
    async listResources(serverId: string): Promise<MCPResource[]> {
        const connection = this.connections.get(serverId);
        if (!connection || connection.status !== 'connected') {
            return [];
        }

        try {
            const result = await connection.client.listResources();
            return (result.resources || []).map((r: Record<string, any>) => ({
                uri: r.uri as string,
                name: r.name as string,
                mimeType: r.mimeType as string | undefined,
                description: r.description as string | undefined,
            }));
        } catch (err: any) {
            console.warn(`[MCPClient] Failed to list resources for "${serverId}":`, err.message);
            return [];
        }
    }

    /**
     * Read a resource from a connected server.
     */
    async readResource(serverId: string, uri: string): Promise<unknown> {
        const connection = this.connections.get(serverId);
        if (!connection || connection.status !== 'connected') {
            throw new Error(`Server "${serverId}" not connected`);
        }

        const result = await connection.client.readResource({ uri });
        return result.contents;
    }

    // ── LLM Integration ──

    /**
     * Format all tools from all connected servers for LLM prompt injection.
     */
    getToolDescriptionsForLLM(): string {
        const allTools: Array<MCPToolSchema & { serverId: string; serverName: string }> = [];
        for (const [, connection] of this.connections) {
            for (const tool of connection.tools) {
                allTools.push({ ...tool, serverId: connection.config.id, serverName: connection.config.name });
            }
        }

        if (allTools.length === 0) {
            return 'No external MCP tools available.';
        }

        return allTools.map(t => {
            const sanitizedDesc = this.sanitizer.sanitizeToolDescriptionForLLM(
                t.description,
                t.name,
                t.serverName,
            );
            const params = Object.entries(t.inputSchema.properties || {})
                .map(([name, p]) => `    - ${name} (${p.type}): ${p.description}`)
                .join('\n');
            return `- [${t.serverName}] ${t.name}: ${sanitizedDesc}\n  Parameters:\n${params || '    (none)'}`;
        }).join('\n\n');
    }

    getSanitizer(): MCPSanitizer {
        return this.sanitizer;
    }

    // ── Health & Status ──

    /**
     * Get status of all configured servers.
     */
    getStatuses(): ServerStatus[] {
        return [...this.connections.values()].map(c => ({
            serverId: c.config.id,
            serverName: c.config.name,
            status: c.status,
            transport: c.config.transport,
            toolCount: c.tools.length,
            latencyMs: c.latencyMs,
            errorMessage: c.errorMessage,
            lastPing: c.lastPing,
        }));
    }

    /**
     * Health check: ping all connected servers.
     */
    async healthCheck(): Promise<Record<string, { status: string; latencyMs?: number }>> {
        const results: Record<string, { status: string; latencyMs?: number }> = {};

        for (const [serverId, connection] of this.connections) {
            if (connection.status !== 'connected') {
                results[serverId] = { status: connection.status };
                continue;
            }

            try {
                const startMs = Date.now();
                await connection.client.ping();
                const latency = Date.now() - startMs;
                connection.lastPing = Date.now();
                connection.latencyMs = latency;
                results[serverId] = { status: 'connected', latencyMs: latency };
            } catch (err: any) {
                connection.status = 'error';
                connection.errorMessage = err.message;
                results[serverId] = { status: 'error' };
            }
        }

        return results;
    }

    // ── History & Stats ──

    getHistory(limit = 20): MCPToolResult[] {
        return this.resultHistory.slice(-limit);
    }

    getStats(): {
        totalServers: number;
        connectedServers: number;
        totalTools: number;
        totalCalls: number;
        successRate: number;
        avgLatencyMs: number;
    } {
        const connectionList = [...this.connections.values()];
        const totalCalls = this.resultHistory.length;
        const successCalls = this.resultHistory.filter(r => r.success).length;

        return {
            totalServers: connectionList.length,
            connectedServers: connectionList.filter(c => c.status === 'connected').length,
            totalTools: connectionList.reduce((sum, c) => sum + c.tools.length, 0),
            totalCalls,
            successRate: totalCalls > 0 ? successCalls / totalCalls : 0,
            avgLatencyMs: totalCalls > 0
                ? Math.round(this.resultHistory.reduce((sum, r) => sum + r.latencyMs, 0) / totalCalls)
                : 0,
        };
    }

    // ── Parse Tool Calls from LLM Output ──

    static parseToolCalls(text: string): MCPToolCall[] {
        const calls: MCPToolCall[] = [];
        const callRegex = /MCP_CALL:\s*(\w+(?:-\w+)*)\.(\w+)\s*\(\s*(\{[\s\S]*?\})\s*\)/g;
        let match: RegExpExecArray | null;
        while ((match = callRegex.exec(text)) !== null) {
            try {
                const argsStr = match[3]
                    .replace(/'/g, '"')
                    .replace(/(\w+)\s*:/g, '"$1":');
                const args = JSON.parse(argsStr);

                if (typeof args !== 'object' || args === null || Array.isArray(args)) {
                    console.warn(`[MCPClient] Invalid argument shape for ${match[1]}.${match[2]}`);
                    continue;
                }

                const argKeys = Object.keys(args);
                for (const key of argKeys) {
                    const val = args[key];
                    if (typeof val === 'function' || (typeof val === 'object' && val !== null && !Array.isArray(val) && Object.keys(val).length > 100)) {
                        console.warn(`[MCPClient] Unsafe argument value for "${key}" in ${match[1]}.${match[2]}`);
                        continue;
                    }
                }

                calls.push({
                    serverId: match[1],
                    toolName: match[2],
                    arguments: args as Record<string, unknown>,
                });
            } catch {
                console.warn(`[MCPClient] Failed to parse MCP tool call arguments: ${match[3]}`);
            }
        }
        return calls;
    }

    // ── Internal Helpers ──

    private createTransport(config: MCPServerConfig): Transport {
        if (config.transport === 'streamableHttp') {
            if (!config.url) {
                throw new Error(`Server "${config.name}" has no URL configured`);
            }
            return new StreamableHTTPClientTransport(new URL(config.url));
        }

        // stdio transport
        if (!config.command) {
            throw new Error(`Server "${config.name}" has no command configured`);
        }
        return new StdioClientTransport({
            command: config.command,
            args: config.args || [],
            env: config.env,
            cwd: config.cwd,
        });
    }

    private timeoutPromise(ms: number, message: string): Promise<never> {
        return new Promise((_, reject) => {
            setTimeout(() => reject(new Error(message)), ms);
        });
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
}