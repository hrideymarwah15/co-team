import { Sandbox } from '@e2b/code-interpreter';
import * as fs from 'fs';
import * as path from 'path';

export interface MicroVMResult {
    stdout: string;
    stderr: string;
    exitCode: number;
    error?: string;
}

/**
 * E2B MicroVM Executor
 * Executes all LLM-generated code in a hardware-virtualized microVM to prevent lateral escapes.
 */
export class E2BExecutor {
    private sandbox: Sandbox | null = null;
    
    constructor() {}

    /**
     * Initializes the MicroVM session
     */
    async initialize() {
        if (!process.env.E2B_API_KEY) {
            console.warn('[E2BExecutor] E2B_API_KEY is not set. MicroVM isolation is unavailable. Falling back to local execution is dangerous.');
            return;
        }

        try {
            this.sandbox = await Sandbox.create();
            console.log('[E2BExecutor] Sandbox created successfully.');
        } catch (e) {
            console.error('[E2BExecutor] Failed to create E2B sandbox:', e);
        }
    }

    /**
     * Syncs necessary workspace files to the sandbox
     */
    async syncWorkspace(files: { path: string; content: string }[]) {
        if (!this.sandbox) return;

        for (const file of files) {
            try {
                // Ensure directory exists in sandbox
                const dir = path.dirname(file.path);
                if (dir !== '.') {
                    await this.sandbox.commands.run(`mkdir -p ${dir}`);
                }
                
                // Write file
                await this.sandbox.files.write(file.path, file.content);
            } catch (e) {
                console.error(`[E2BExecutor] Failed to sync file ${file.path}:`, e);
            }
        }
    }

    /**
     * Executes a command securely inside the MicroVM
     */
    async execute(command: string): Promise<MicroVMResult> {
        if (!this.sandbox) {
            return {
                stdout: '',
                stderr: 'E2B Sandbox not initialized. Set E2B_API_KEY.',
                exitCode: 1,
                error: 'Sandbox not initialized'
            };
        }

        try {
            console.log(`[E2BExecutor] Running in MicroVM: ${command}`);
            // Apply hard timeouts per task loop
            const result = await this.sandbox.commands.run(command, { timeoutMs: 60000 }); // 60s strict timeout
            
            return {
                stdout: result.stdout || '',
                stderr: result.stderr || '',
                exitCode: result.exitCode || 0,
                error: result.error || undefined
            };
        } catch (e: any) {
            console.error('[E2BExecutor] Execution failed:', e);
            return {
                stdout: '',
                stderr: e.message || 'Unknown error',
                exitCode: -1,
                error: e.message
            };
        }
    }

    /**
     * Reads a file back from the sandbox
     */
    async readFile(filePath: string): Promise<string | null> {
        if (!this.sandbox) return null;
        try {
            return await this.sandbox.files.read(filePath);
        } catch (e) {
            return null;
        }
    }

    /**
     * Cleans up the sandbox
     */
    async cleanup() {
        if (this.sandbox) {
            await this.sandbox.kill();
            this.sandbox = null;
        }
    }
}
