import * as path from 'path';
import * as fs from 'fs';
import * as os from 'os';
import { CustomPersonaRegistry, CustomPersona } from '../agents/customPersonaRegistry';
import { WorkflowDefinition } from '../workflow/types';
import { getConfigProvider } from '../platform';

export interface CoTeamConfig {
    mode: 'turbo' | 'balanced' | 'full' | 'free' | 'local';
    openRouterApiKey: string;
    ollamaEndpoint: string;
    ollamaModel: string;
    customModes: CustomPersona[];
    autoGitCheckpoint: boolean;
    /** Enable GSD-Core configurable workflow pipelines */
    enableGSDWorkflows?: boolean;
    /** Custom workflow definitions */
    workflows?: WorkflowDefinition[];
    /** Enable automatic context window management and compaction */
    enableContextWindowManager?: boolean;
    /** Context window compaction threshold percentage (0-100, default 58) */
    contextWindowThreshold?: number;
    /** Model max context tokens (default 128000) */
    contextWindowMaxTokens?: number;
    /** Whether context window compaction is verbose */
    contextWindowVerbose?: boolean;
}

const DEFAULT_CONFIG: CoTeamConfig = {
    mode: 'balanced',
    openRouterApiKey: '',
    ollamaEndpoint: 'http://localhost:11434',
    ollamaModel: '',
    customModes: [],
    autoGitCheckpoint: false,
    enableGSDWorkflows: true,
    workflows: [],
    enableContextWindowManager: true,
    contextWindowThreshold: 58,
    contextWindowMaxTokens: 128_000,
    contextWindowVerbose: false,
};

export class ConfigManager {
    private static configPath = path.join(os.homedir(), '.coteam.json');
    private static cache = new Map<string, CoTeamConfig>();

    /**
     * Load config from env, ~/.coteam.json, or vscode fallback.
     * Results are cached per workspaceRoot to support multi-root workspaces.
     */
    static load(workspaceRoot?: string): CoTeamConfig {
        const key = workspaceRoot ?? '__global__';
        if (this.cache.has(key)) { return this.cache.get(key)!; }

        // Try to load env file from workspace root if available
        if (workspaceRoot) {
            const envPath = path.join(workspaceRoot, '.env');
            if (fs.existsSync(envPath)) {
                try {
                    const content = fs.readFileSync(envPath, 'utf-8');
                    for (const line of content.split('\n')) {
                        const trimmed = line.trim();
                        if (trimmed && !trimmed.startsWith('#')) {
                            const idx = trimmed.indexOf('=');
                            if (idx > 0) {
                                const key = trimmed.substring(0, idx).trim();
                                const val = trimmed.substring(idx + 1).trim().replace(/^['"]|['"]$/g, '');
                                process.env[key] = val;
                            }
                        }
                    }
                } catch (err) {
                    console.error('[Config] Failed to parse local .env file:', err);
                }
            }
        }

        let config = { ...DEFAULT_CONFIG };

        // 1. Load from file ~/.coteam.json
        if (fs.existsSync(this.configPath)) {
            try {
                const fileData = JSON.parse(fs.readFileSync(this.configPath, 'utf-8'));
                config = { ...config, ...fileData };
            } catch (err) {
                console.error('[Config] Failed to read config file:', err);
            }
        }

        // 2. Override with env variables (standard keys + prefixed keys)
        if (process.env.COTEAM_MODE) {
            config.mode = process.env.COTEAM_MODE as any;
        }
        if (process.env.OPENROUTER_API_KEY || process.env.COTEAM_OPENROUTER_API_KEY) {
            config.openRouterApiKey = process.env.OPENROUTER_API_KEY || process.env.COTEAM_OPENROUTER_API_KEY || '';
        }
        if (process.env.OLLAMA_ENDPOINT || process.env.COTEAM_OLLAMA_ENDPOINT) {
            config.ollamaEndpoint = process.env.OLLAMA_ENDPOINT || process.env.COTEAM_OLLAMA_ENDPOINT || '';
        }
        if (process.env.OLLAMA_MODEL || process.env.COTEAM_OLLAMA_MODEL) {
            config.ollamaModel = process.env.OLLAMA_MODEL || process.env.COTEAM_OLLAMA_MODEL || '';
        }
        if (process.env.COTEAM_AUTO_GIT_CHECKPOINT) {
            config.autoGitCheckpoint = process.env.COTEAM_AUTO_GIT_CHECKPOINT === 'true';
        }

        // 2b. Load custom personas from workspace .coteam/agents.json
        if (workspaceRoot) {
            const registry = new CustomPersonaRegistry();
            registry.loadFromWorkspace(workspaceRoot);
            registry.loadFromConfig(config);
            const workspacePersonas = registry.getActivePersonas();
            if (workspacePersonas.length > 0) {
                const existingNames = new Set(config.customModes.map(p => p.name));
                for (const persona of workspacePersonas) {
                    if (!existingNames.has(persona.name)) {
                        config.customModes.push(persona);
                    }
                }
            }
        }

        // 3. Fallback to platform config provider if running in extensions environment
        const configProvider = getConfigProvider();
        if (configProvider) {
            config.mode = configProvider.get('mode', config.mode) as any;
            config.openRouterApiKey = configProvider.get('openRouterApiKey', config.openRouterApiKey) || '';
            config.ollamaEndpoint = configProvider.get('ollamaEndpoint', config.ollamaEndpoint) || '';
            config.ollamaModel = configProvider.get('ollamaModel', config.ollamaModel) || '';
            config.autoGitCheckpoint = configProvider.get('autoGitCheckpoint', config.autoGitCheckpoint) ?? false;
            const vsCustomModes = configProvider.get('customModes', []) as CustomPersona[];
            if (Array.isArray(vsCustomModes) && vsCustomModes.length > 0) {
                const existingNames = new Set(config.customModes.map(p => p.name));
                for (const persona of vsCustomModes) {
                    if (!existingNames.has(persona.name)) {
                        config.customModes.push(persona);
                    }
                }
            }
        }

        this.cache.set(key, config);
        return config;
    }

    /**
     * Update config setting and save to file ~/.coteam.json
     */
    static save(updates: Partial<CoTeamConfig>): void {
        const current = this.load();
        const updated = { ...current, ...updates };
        // Invalidate all caches since global config file changed
        this.cache.clear();

        try {
            fs.writeFileSync(this.configPath, JSON.stringify(updated, null, 2), 'utf-8');
            console.log('[Config] Config saved successfully to', this.configPath);
        } catch (err) {
            console.error('[Config] Failed to write config file:', err);
        }
    }

    /**
     * Invalidate cached config for a specific workspace (or all if no root given).
     */
    static invalidate(workspaceRoot?: string): void {
        if (workspaceRoot === undefined) {
            this.cache.clear();
        } else {
            this.cache.delete(workspaceRoot);
        }
    }

    static loadCustomPersonas(workspaceRoot?: string): CustomPersona[] {
        if (!workspaceRoot) { return []; }
        const registry = new CustomPersonaRegistry();
        registry.loadFromWorkspace(workspaceRoot);
        const config = this.load(workspaceRoot);
        registry.loadFromConfig(config);
        return registry.getActivePersonas();
    }
}
