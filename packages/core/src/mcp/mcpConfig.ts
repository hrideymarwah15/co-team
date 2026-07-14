/**
 * MCP Configuration Loader — Phase 1
 *
 * Loads MCP server configurations from:
 *   1. Workspace root: <workspace>/.coteam/mcp.json
 *   2. Home directory:  ~/.coteam/mcp.json
 *
 * Config format:
 * {
 *   "servers": [
 *     {
 *       "id": "filesystem",
 *       "name": "Filesystem",
 *       "transport": "stdio",
 *       "command": "npx",
 *       "args": ["-y", "@modelcontextprotocol/server-filesystem", "/tmp"],
 *       "enabled": true
 *     },
 *     {
 *       "id": "brave-search",
 *       "name": "Brave Search",
 *       "transport": "streamableHttp",
 *       "url": "http://localhost:8080/mcp",
 *       "enabled": true
 *     }
 *   ]
 * }
 */
import * as path from 'path';
import * as fs from 'fs';
import * as os from 'os';

export type MCPTransportType = 'stdio' | 'streamableHttp';

export interface MCPServerConfig {
    id: string;
    name: string;
    description?: string;
    transport: MCPTransportType;
    /** stdio: executable to spawn */
    command?: string;
    /** stdio: CLI arguments */
    args?: string[];
    /** stdio: environment variables */
    env?: Record<string, string>;
    /** stdio: working directory */
    cwd?: string;
    /** streamableHttp: server URL */
    url?: string;
    /** Whether this server should be connected on startup */
    enabled: boolean;
    /** Tool call timeout in ms (default: 30_000) */
    timeout?: number;
}

export interface MCPConfig {
    servers: MCPServerConfig[];
}

export class MCPConfigLoader {
    private static readonly CONFIG_FILENAME = 'mcp.json';
    private static readonly CONFIG_DIR = '.coteam';

    /**
     * Load MCP config from workspace and home directories.
     * Workspace config takes precedence over home config for servers with the same id.
     */
    static load(workspaceRoot?: string): MCPConfig {
        const configs: MCPConfig = { servers: [] };

        // 1. Load from workspace root: <workspace>/.coteam/mcp.json
        if (workspaceRoot) {
            const workspaceConfigPath = path.join(workspaceRoot, this.CONFIG_DIR, this.CONFIG_FILENAME);
            if (fs.existsSync(workspaceConfigPath)) {
                try {
                    const raw = fs.readFileSync(workspaceConfigPath, 'utf-8');
                    const data = JSON.parse(raw);
                    if (Array.isArray(data.servers)) {
                        for (const s of data.servers) {
                            configs.servers.push(this.normalizeServerConfig(s));
                        }
                    }
                    console.log(`[MCPConfig] Loaded ${data.servers?.length || 0} server(s) from workspace config`);
                } catch (err: any) {
                    console.error('[MCPConfig] Failed to parse workspace MCP config:', err.message);
                }
            }
        }

        // 2. Load from home directory: ~/.coteam/mcp.json (deduplicated by id)
        const homeConfigPath = path.join(os.homedir(), this.CONFIG_DIR, this.CONFIG_FILENAME);
        if (fs.existsSync(homeConfigPath)) {
            try {
                const raw = fs.readFileSync(homeConfigPath, 'utf-8');
                const data = JSON.parse(raw);
                if (Array.isArray(data.servers)) {
                    const existing = new Set(configs.servers.map(s => s.id));
                    for (const s of data.servers) {
                        if (!existing.has(s.id)) {
                            configs.servers.push(this.normalizeServerConfig(s));
                            existing.add(s.id);
                        }
                    }
                    console.log(`[MCPConfig] Loaded ${data.servers?.length || 0} server(s) from home config`);
                }
            } catch (err: any) {
                console.error('[MCPConfig] Failed to parse home MCP config:', err.message);
            }
        }

        return configs;
    }

    /**
     * Validate and normalize a server config entry.
     */
    private static normalizeServerConfig(raw: any): MCPServerConfig {
        const transport: MCPTransportType = raw.transport === 'streamableHttp' ? 'streamableHttp' : 'stdio';

        const config: MCPServerConfig = {
            id: raw.id || raw.name?.toLowerCase().replace(/[^a-z0-9]/g, '-') || `server_${Date.now()}`,
            name: raw.name || raw.id || 'Unnamed Server',
            description: raw.description,
            transport,
            enabled: raw.enabled !== false,
            timeout: typeof raw.timeout === 'number' ? raw.timeout : 30_000,
        };

        if (transport === 'stdio') {
            config.command = raw.command;
            config.args = Array.isArray(raw.args) ? raw.args : [];
            config.env = raw.env || undefined;
            config.cwd = raw.cwd || undefined;
            if (!config.command) {
                console.warn(`[MCPConfig] Server "${config.name}" uses stdio transport but has no "command" field`);
            }
        } else {
            config.url = raw.url;
            if (!config.url) {
                console.warn(`[MCPConfig] Server "${config.name}" uses streamableHttp transport but has no "url" field`);
            }
        }

        return config;
    }
}