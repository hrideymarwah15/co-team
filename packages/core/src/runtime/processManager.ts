/**
 * Process Manager — Lifecycle Management for Background Processes
 *
 * Manages long-running processes (dev servers, watchers, etc.):
 *   - Start/stop/restart processes
 *   - Health monitoring with heartbeat checks
 *   - Output streaming and capture
 *   - Graceful shutdown on extension deactivation
 *   - Max concurrent process limits
 *   - Process group management
 *
 * All processes are sandboxed through SandboxPolicy.
 */
import * as cp from 'child_process';
import { SandboxPolicy, ValidationResult } from './sandboxPolicy';

export interface Disposable {
    dispose(): void;
}

export interface ManagedProcess {
    id: string;
    command: string;
    pid: number | undefined;
    status: 'running' | 'stopped' | 'crashed' | 'starting';
    startedAt: number;
    stoppedAt?: number;
    exitCode?: number;
    stdout: string;
    stderr: string;
    restartCount: number;
    lastHealthCheck?: number;
    group?: string;
}

export interface ProcessStartOptions {
    /** Working directory (defaults to workspace root) */
    cwd?: string;
    /** Environment variables */
    env?: Record<string, string>;
    /** Auto-restart on crash (default: false) */
    autoRestart?: boolean;
    /** Maximum restart attempts (default: 3) */
    maxRestarts?: number;
    /** Group name for managing related processes */
    group?: string;
    /** Capture output (default: true, limited to 100KB) */
    captureOutput?: boolean;
    /** Timeout in ms (0 = no timeout, default: 0 for long-running) */
    timeoutMs?: number;
    /** Callback for stdout data */
    onStdout?: (data: string) => void;
    /** Callback for process exit */
    onExit?: (code: number | null) => void;
}

const MAX_CONCURRENT_PROCESSES = 5;
const MAX_OUTPUT_CAPTURE = 100_000; // 100KB
const HEALTH_CHECK_INTERVAL_MS = 30_000; // 30 seconds

export class ProcessManager implements Disposable {
    private processes = new Map<string, { managed: ManagedProcess; child: cp.ChildProcess; options: ProcessStartOptions }>();
    private sandbox: SandboxPolicy;
    private healthTimer: NodeJS.Timeout | undefined;
    private idCounter = 0;
    private workspaceRoot: string;

    constructor(workspaceRoot: string) {
        this.workspaceRoot = workspaceRoot;
        this.sandbox = new SandboxPolicy(workspaceRoot);

        // Start health monitoring
        this.healthTimer = setInterval(() => this.healthCheck(), HEALTH_CHECK_INTERVAL_MS);
    }

    /** Start a new managed process */
    start(command: string, options?: ProcessStartOptions): ManagedProcess | { error: string } {
        // Validate command through sandbox
        const validation: ValidationResult = this.sandbox.validate(command);
        if (!validation.allowed) {
            return { error: `Command blocked: ${validation.reason}` };
        }

        // Check concurrent limit
        const running = this.getRunning();
        if (running.length >= MAX_CONCURRENT_PROCESSES) {
            return { error: `Maximum concurrent processes (${MAX_CONCURRENT_PROCESSES}) reached. Stop a process first.` };
        }

        const id = `proc_${++this.idCounter}_${Date.now()}`;
        const opts = options || {};
        const workspaceRoot = this.workspaceRoot || process.cwd();

        const managed: ManagedProcess = {
            id,
            command,
            pid: undefined,
            status: 'starting',
            startedAt: Date.now(),
            stdout: '',
            stderr: '',
            restartCount: 0,
            group: opts.group,
        };

        try {
            const child = cp.exec(command, {
                cwd: opts.cwd || workspaceRoot,
                env: { ...process.env, ...opts.env, NODE_ENV: 'development' },
                maxBuffer: MAX_OUTPUT_CAPTURE,
                timeout: opts.timeoutMs || 0,
            });

            managed.pid = child.pid;
            managed.status = 'running';

            // Capture output
            if (opts.captureOutput !== false) {
                child.stdout?.on('data', (data: string) => {
                    managed.stdout += data;
                    if (managed.stdout.length > MAX_OUTPUT_CAPTURE) {
                        managed.stdout = managed.stdout.slice(-MAX_OUTPUT_CAPTURE);
                    }
                    opts.onStdout?.(data);
                });

                child.stderr?.on('data', (data: string) => {
                    managed.stderr += data;
                    if (managed.stderr.length > MAX_OUTPUT_CAPTURE) {
                        managed.stderr = managed.stderr.slice(-MAX_OUTPUT_CAPTURE);
                    }
                });
            }

            // Handle exit
            child.on('close', (code) => {
                managed.status = code === 0 ? 'stopped' : 'crashed';
                managed.exitCode = code ?? undefined;
                managed.stoppedAt = Date.now();

                this.sandbox.recordExecution(command, code ?? -1, Date.now() - managed.startedAt);
                opts.onExit?.(code);

                // Auto-restart on crash if configured
                if (code !== 0 && opts.autoRestart && managed.restartCount < (opts.maxRestarts || 3)) {
                    managed.restartCount++;
                    console.log(`[ProcessManager] Auto-restarting ${id} (attempt ${managed.restartCount})`);
                    setTimeout(() => {
                        this.processes.delete(id);
                        this.start(command, { ...opts, group: opts.group });
                    }, 2000 * managed.restartCount); // Exponential backoff
                }
            });

            child.on('error', (err) => {
                managed.status = 'crashed';
                managed.stderr += `\nProcess error: ${err.message}`;
                managed.stoppedAt = Date.now();
            });

            this.processes.set(id, { managed, child, options: opts });
            console.log(`[ProcessManager] Started ${id}: ${command} (PID: ${managed.pid})`);

            return managed;

        } catch (err: any) {
            managed.status = 'crashed';
            managed.stderr = err.message;
            return managed;
        }
    }

    /** Stop a process by ID */
    stop(id: string): boolean {
        const entry = this.processes.get(id);
        if (!entry) { return false; }

        const { managed, child } = entry;

        try {
            // Graceful shutdown
            child.kill('SIGTERM');

            // Force kill after 5 seconds
            setTimeout(() => {
                if (managed.status === 'running') {
                    child.kill('SIGKILL');
                }
            }, 5000);

            managed.status = 'stopped';
            managed.stoppedAt = Date.now();
            console.log(`[ProcessManager] Stopped ${id}`);
            return true;
        } catch {
            return false;
        }
    }

    /** Stop all processes in a group */
    stopGroup(group: string): number {
        let stopped = 0;
        for (const [id, entry] of this.processes) {
            if (entry.managed.group === group && entry.managed.status === 'running') {
                if (this.stop(id)) { stopped++; }
            }
        }
        return stopped;
    }

    /** Restart a process */
    restart(id: string): ManagedProcess | { error: string } {
        const entry = this.processes.get(id);
        if (!entry) { return { error: `Process ${id} not found` }; }

        const { managed, options } = entry;
        this.stop(id);
        this.processes.delete(id);

        // Wait briefly for cleanup
        return this.start(managed.command, options);
    }

    /** Get status of a specific process */
    getProcess(id: string): ManagedProcess | undefined {
        return this.processes.get(id)?.managed;
    }

    /** Get all running processes */
    getRunning(): ManagedProcess[] {
        return [...this.processes.values()]
            .filter(p => p.managed.status === 'running')
            .map(p => p.managed);
    }

    /** Get all processes (including stopped) */
    getAll(): ManagedProcess[] {
        return [...this.processes.values()].map(p => p.managed);
    }

    /** Get process output (stdout + stderr) */
    getOutput(id: string): { stdout: string; stderr: string } | undefined {
        const entry = this.processes.get(id);
        if (!entry) { return undefined; }
        return { stdout: entry.managed.stdout, stderr: entry.managed.stderr };
    }

    /** Get summary for LLM context */
    getSummary(): string {
        const running = this.getRunning();
        if (running.length === 0) { return 'No active processes.'; }

        return running.map(p =>
            `[${p.id}] ${p.command} (PID: ${p.pid}, uptime: ${Math.round((Date.now() - p.startedAt) / 1000)}s)`
        ).join('\n');
    }

    /** Clean up completed processes older than maxAge */
    cleanup(maxAgeMs = 600_000): number {
        let cleaned = 0;
        const now = Date.now();
        for (const [id, entry] of this.processes) {
            if (entry.managed.status !== 'running' && entry.managed.stoppedAt) {
                if (now - entry.managed.stoppedAt > maxAgeMs) {
                    this.processes.delete(id);
                    cleaned++;
                }
            }
        }
        return cleaned;
    }

    /** Dispose: stop all processes */
    dispose(): void {
        if (this.healthTimer) {
            clearInterval(this.healthTimer);
        }
        for (const [id] of this.processes) {
            this.stop(id);
        }
        this.processes.clear();
    }

    // ── Internal ──

    private healthCheck(): void {
        for (const [id, entry] of this.processes) {
            if (entry.managed.status === 'running') {
                entry.managed.lastHealthCheck = Date.now();

                // Check if process is still alive
                try {
                    if (entry.child.pid) {
                        process.kill(entry.child.pid, 0); // Signal 0 = check existence
                    }
                } catch {
                    entry.managed.status = 'crashed';
                    entry.managed.stoppedAt = Date.now();
                    console.warn(`[ProcessManager] Process ${id} is no longer running`);
                }
            }
        }
    }
}
