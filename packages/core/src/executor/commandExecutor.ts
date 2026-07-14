/**
 * Safe Command Executor — Sandboxed Terminal Commands
 *
 * Allows the AI to run shell commands (npm install, tsc, git, etc.)
 * with strict safety controls:
 *   - Delegates to SandboxPolicy for unified validation
 *   - Timeout enforcement
 *   - Working directory locked to workspace
 *   - Output capture with size limits
 */
import * as cp from 'child_process';
import * as path from 'path';
import { SandboxPolicy } from '../runtime/sandboxPolicy';
import { getWorkspaceRoot } from '../platform';

export interface CommandResult {
    command: string;
    stdout: string;
    stderr: string;
    exitCode: number | null;
    durationMs: number;
    timedOut: boolean;
    allowed: boolean;
}

const MAX_OUTPUT_SIZE = 50000; // 50KB max output capture

export class CommandExecutor {
    private _workspaceRoot: string | undefined;
    private sandbox: SandboxPolicy;

    constructor(workspaceRoot?: string) {
        this._workspaceRoot = workspaceRoot;
        const root = this.getWorkspaceRoot();
        this.sandbox = new SandboxPolicy(root);
    }

    private getWorkspaceRoot(): string {
        if (this._workspaceRoot) {
            return this._workspaceRoot;
        }
        this._workspaceRoot = getWorkspaceRoot() || process.cwd();
        return this._workspaceRoot || process.cwd();
    }

    private get workspaceRoot(): string {
        return this.getWorkspaceRoot();
    }

    /**
     * Check if a command is allowed to run.
     */
    isAllowed(command: string): { allowed: boolean; reason: string } {
        const validation = this.sandbox.validate(command);
        return { allowed: validation.allowed, reason: validation.reason };
    }

    /**
     * Execute a command with safety checks and timeout.
     */
    async execute(command: string, timeout?: number): Promise<CommandResult> {
        const startMs = Date.now();
        const validation = this.sandbox.validate(command);

        if (!validation.allowed) {
            return {
                command,
                stdout: '',
                stderr: validation.reason,
                exitCode: -1,
                durationMs: Date.now() - startMs,
                timedOut: false,
                allowed: false,
            };
        }

        const limits = validation.rule
            ? this.sandbox.getLimits(validation.rule)
            : { timeoutMs: 30000, maxOutput: MAX_OUTPUT_SIZE };
        const maxTimeout = timeout || limits.timeoutMs;

        return new Promise<CommandResult>((resolve) => {
            const proc = cp.exec(command, {
                cwd: this.workspaceRoot,
                timeout: maxTimeout,
                maxBuffer: limits.maxOutput,
                env: { ...process.env, NODE_ENV: 'development' },
            });

            let stdout = '';
            let stderr = '';
            let timedOut = false;

            proc.stdout?.on('data', (data: string) => {
                stdout += data;
                if (stdout.length > MAX_OUTPUT_SIZE) {
                    stdout = stdout.substring(0, MAX_OUTPUT_SIZE) + '\n... (output truncated)';
                }
            });

            proc.stderr?.on('data', (data: string) => {
                stderr += data;
                if (stderr.length > MAX_OUTPUT_SIZE) {
                    stderr = stderr.substring(0, MAX_OUTPUT_SIZE) + '\n... (output truncated)';
                }
            });

            // Timeout handler
            const timer = setTimeout(() => {
                timedOut = true;
                proc.kill('SIGTERM');
                setTimeout(() => proc.kill('SIGKILL'), 5000);
            }, maxTimeout);

            proc.on('close', (exitCode) => {
                clearTimeout(timer);
                resolve({
                    command,
                    stdout: stdout.trim(),
                    stderr: stderr.trim(),
                    exitCode,
                    durationMs: Date.now() - startMs,
                    timedOut,
                    allowed: true,
                });
            });

            proc.on('error', (err) => {
                clearTimeout(timer);
                resolve({
                    command,
                    stdout: stdout.trim(),
                    stderr: err.message,
                    exitCode: -1,
                    durationMs: Date.now() - startMs,
                    timedOut: false,
                    allowed: true,
                });
            });
        });
    }

    /**
     * Execute multiple commands sequentially.
     */
    async executeSequence(commands: string[]): Promise<CommandResult[]> {
        const results: CommandResult[] = [];
        for (const cmd of commands) {
            const result = await this.execute(cmd);
            results.push(result);
            // Stop on failure
            if (result.exitCode !== 0) { break; }
        }
        return results;
    }

    /** Parse command requests from LLM output */
    static parseCommands(text: string): string[] {
        const commands: string[] = [];
        // Match: RUN_COMMAND: <command>
        const cmdRegex = /RUN_COMMAND:\s*`?([^`\n]+)`?/g;
        let match: RegExpExecArray | null;
        while ((match = cmdRegex.exec(text)) !== null) {
            commands.push(match[1].trim());
        }
        return commands;
    }

    /** Get list of allowed commands for LLM context */
    static getAllowedCommandsDescription(): string {
        return SandboxPolicy.getAllowedCommandsSummary();
    }
}
