/**
 * Enhanced Sandbox Policy — Chain-of-Trust Command Validation
 *
 * Multi-layer security for command execution:
 *   Layer 1: Blocklist — reject known destructive patterns
 *   Layer 2: Allowlist — only permit explicitly approved commands
 *   Layer 3: Argument validation — sanitize all arguments
 *   Layer 4: Path containment — lock all paths to workspace root
 *   Layer 5: Resource limits — timeout, output size, process count caps
 *   Layer 6: Audit trail — log all command executions for review
 *
 * Used by CommandExecutor, GitManager, ProcessManager.
 */

export type CommandCategory = 'build' | 'test' | 'lint' | 'git' | 'package' | 'filesystem' | 'runtime' | 'deploy';

export interface SandboxRule {
    command: string;
    category: CommandCategory;
    description: string;
    maxTimeoutMs: number;
    maxOutputBytes: number;
    allowArgs: boolean;
    argPattern?: RegExp;
    requiresWorkspace: boolean;
}

export interface ValidationResult {
    allowed: boolean;
    rule?: SandboxRule;
    reason: string;
    sanitizedCommand?: string;
    layer: 'blocklist' | 'allowlist' | 'argument' | 'path' | 'resource';
}

export interface AuditEntry {
    timestamp: number;
    command: string;
    allowed: boolean;
    reason: string;
    layer: string;
    exitCode?: number;
    durationMs?: number;
}

/** Patterns that are ALWAYS blocked — no exceptions */
const BLOCKLIST_PATTERNS: Array<{ pattern: RegExp; reason: string }> = [
    { pattern: /\brm\s+(-[a-zA-Z]*r[a-zA-Z]*f|--force|-[a-zA-Z]*f[a-zA-Z]*r)/i, reason: 'Recursive forced deletion' },
    { pattern: /\brm\s+-[a-zA-Z]*\s+[/*]/, reason: 'Bulk file deletion' },
    { pattern: /\bsudo\b/i, reason: 'Elevated privileges' },
    { pattern: /\bchmod\s+[0-7]{3,4}/i, reason: 'Permission modification' },
    { pattern: /\bchown\b/i, reason: 'Ownership modification' },
    { pattern: /\bmkfs\b/i, reason: 'Filesystem formatting' },
    { pattern: /\bdd\s+if=/i, reason: 'Raw disk operations' },
    { pattern: />\s*\/dev\//i, reason: 'Device file access' },
    { pattern: /\bshutdown\b/i, reason: 'System shutdown' },
    { pattern: /\breboot\b/i, reason: 'System reboot' },
    { pattern: /\bkill\s+-9\b/i, reason: 'Forced process kill' },
    { pattern: /\bcurl\b.*\|\s*(bash|sh|zsh)/i, reason: 'Pipe remote code to shell' },
    { pattern: /\bwget\b.*\|\s*(bash|sh|zsh)/i, reason: 'Pipe remote code to shell' },
    { pattern: /\beval\b/i, reason: 'Dynamic code execution' },
    { pattern: /`[^`]*`/, reason: 'Command substitution backticks' },
    { pattern: /\$\(/, reason: 'Command substitution' },
    { pattern: /&&\s*rm\b/i, reason: 'Chained deletion' },
    { pattern: /;\s*rm\b/i, reason: 'Chained deletion' },
    { pattern: /\|.*\bsh\b/i, reason: 'Piping to shell' },
    { pattern: /\bformat\b/i, reason: 'Format command' },
    { pattern: />\s*\/etc\//i, reason: 'System file modification' },
    { pattern: /\bnc\s+-/i, reason: 'Netcat (potential reverse shell)' },
    { pattern: /\btelnet\b/i, reason: 'Telnet access' },
    { pattern: /\bbase64\s+-d/i, reason: 'Base64 decode execution' },
    { pattern: /\bpoweroff\b/i, reason: 'System power off' },
    { pattern: /\bpasswd\b/i, reason: 'Password modification' },
    { pattern: /\bcrontab\b/i, reason: 'Cron job modification' },
    { pattern: /\bwget\b/i, reason: 'File download via wget' },
    { pattern: />\s*~\/\.ssh\//i, reason: 'SSH directory access' },
    { pattern: /\.\.\/\.\.\//, reason: 'Parent directory traversal' },
    { pattern: /\bexport\s+\S+=\S*\$/, reason: 'Environment variable injection' },
];

/** Explicitly allowed command rules */
const ALLOWLIST: SandboxRule[] = [
    // Package management
    { command: 'npm', category: 'package', description: 'Node.js package manager', maxTimeoutMs: 180_000, maxOutputBytes: 100_000, allowArgs: true, argPattern: /^(install|ci|run|test|init|ls|outdated|audit|update|prune|rebuild|start|exec|pkg)(\s|$)/, requiresWorkspace: true },
    { command: 'pnpm', category: 'package', description: 'pnpm package manager', maxTimeoutMs: 180_000, maxOutputBytes: 100_000, allowArgs: true, argPattern: /^(install|add|remove|run|test|build|dev|start|ls|update|audit)(\s|$)/, requiresWorkspace: true },
    { command: 'yarn', category: 'package', description: 'Yarn package manager', maxTimeoutMs: 180_000, maxOutputBytes: 100_000, allowArgs: true, argPattern: /^(install|add|remove|run|test|build|dev|start|upgrade|audit)(\s|$)/, requiresWorkspace: true },
    { command: 'pip', category: 'package', description: 'Python package manager', maxTimeoutMs: 120_000, maxOutputBytes: 50_000, allowArgs: true, argPattern: /^(install|uninstall|freeze|list|show)(\s|$)/, requiresWorkspace: true },
    { command: 'pip3', category: 'package', description: 'Python 3 package manager', maxTimeoutMs: 120_000, maxOutputBytes: 50_000, allowArgs: true, argPattern: /^(install|uninstall|freeze|list|show)(\s|$)/, requiresWorkspace: true },

    // Build tools
    { command: 'npx', category: 'build', description: 'Node.js package executor', maxTimeoutMs: 120_000, maxOutputBytes: 100_000, allowArgs: true, argPattern: /^(tsc|prisma|vite|next|jest|vitest|eslint|prettier|turbo|drizzle-kit|tailwindcss)(\s|$)/, requiresWorkspace: true },
    { command: 'tsc', category: 'build', description: 'TypeScript compiler', maxTimeoutMs: 60_000, maxOutputBytes: 50_000, allowArgs: true, requiresWorkspace: true },
    { command: 'node', category: 'runtime', description: 'Node.js runtime', maxTimeoutMs: 30_000, maxOutputBytes: 50_000, allowArgs: true, argPattern: /^[a-zA-Z0-9_./\-]+\.(js|ts|mjs|cjs)(\s|$)/, requiresWorkspace: true },
    { command: 'python3', category: 'runtime', description: 'Python runtime', maxTimeoutMs: 30_000, maxOutputBytes: 50_000, allowArgs: true, argPattern: /^[a-zA-Z0-9_./\-]+\.py(\s|$)/, requiresWorkspace: true },
    { command: 'python', category: 'runtime', description: 'Python runtime', maxTimeoutMs: 30_000, maxOutputBytes: 50_000, allowArgs: true, argPattern: /^[a-zA-Z0-9_./\-]+\.py(\s|$)/, requiresWorkspace: true },

    // Git
    { command: 'git', category: 'git', description: 'Git version control', maxTimeoutMs: 30_000, maxOutputBytes: 50_000, allowArgs: true, argPattern: /^(status|diff|log|branch|add|commit|checkout|stash|tag|remote|fetch|pull|show|rev-parse|merge-base|shortlog|describe|ls-files|config\s+--get|init|cherry-pick|rebase|reset\s+--soft|merge|push\s+origin)(\s|$)/, requiresWorkspace: true },

    // Filesystem (read-only)
    { command: 'ls', category: 'filesystem', description: 'List directory', maxTimeoutMs: 5_000, maxOutputBytes: 20_000, allowArgs: true, requiresWorkspace: true },
    { command: 'cat', category: 'filesystem', description: 'Read file', maxTimeoutMs: 5_000, maxOutputBytes: 50_000, allowArgs: true, requiresWorkspace: true },
    { command: 'head', category: 'filesystem', description: 'Read file head', maxTimeoutMs: 5_000, maxOutputBytes: 10_000, allowArgs: true, requiresWorkspace: true },
    { command: 'tail', category: 'filesystem', description: 'Read file tail', maxTimeoutMs: 5_000, maxOutputBytes: 10_000, allowArgs: true, requiresWorkspace: true },
    { command: 'find', category: 'filesystem', description: 'Find files', maxTimeoutMs: 10_000, maxOutputBytes: 20_000, allowArgs: true, requiresWorkspace: true },
    { command: 'grep', category: 'filesystem', description: 'Search files', maxTimeoutMs: 10_000, maxOutputBytes: 20_000, allowArgs: true, requiresWorkspace: true },
    { command: 'wc', category: 'filesystem', description: 'Count lines/words', maxTimeoutMs: 5_000, maxOutputBytes: 5_000, allowArgs: true, requiresWorkspace: true },

    // Docker
    { command: 'docker', category: 'deploy', description: 'Docker container management', maxTimeoutMs: 300_000, maxOutputBytes: 50_000, allowArgs: true, argPattern: /^(build|run|ps|images|logs|stop|start|inspect|compose|exec)(\s|$)/, requiresWorkspace: true },
];

const MAX_AUDIT_ENTRIES = 500;

export class SandboxPolicy {
    private audit: AuditEntry[] = [];
    private workspaceRoot: string;

    constructor(workspaceRoot: string) {
        this.workspaceRoot = workspaceRoot;
    }

    /**
     * Multi-layer validation of a command.
     * Returns a ValidationResult indicating whether the command is allowed.
     */
    validate(command: string): ValidationResult {
        const trimmed = command.trim();

        // Layer 1: Blocklist check
        for (const { pattern, reason } of BLOCKLIST_PATTERNS) {
            if (pattern.test(trimmed)) {
                this.logAudit(trimmed, false, reason, 'blocklist');
                return { allowed: false, reason: `BLOCKED: ${reason}`, layer: 'blocklist' };
            }
        }

        // Layer 2: Allowlist check
        const baseCmd = this.extractBaseCommand(trimmed);
        const rule = ALLOWLIST.find(r => r.command === baseCmd);
        if (!rule) {
            this.logAudit(trimmed, false, `Command "${baseCmd}" not in allowlist`, 'allowlist');
            return { allowed: false, reason: `Command "${baseCmd}" is not permitted`, layer: 'allowlist' };
        }

        // Layer 3: Argument validation
        if (rule.argPattern) {
            const args = trimmed.slice(baseCmd.length).trim();
            if (args && !rule.argPattern.test(args)) {
                this.logAudit(trimmed, false, `Arguments do not match allowed pattern for ${baseCmd}`, 'argument');
                return { allowed: false, reason: `Arguments not allowed for "${baseCmd}": ${args.slice(0, 50)}`, layer: 'argument' };
            }
        }

        // Layer 4: Path containment — ensure no path escapes workspace
        if (rule.requiresWorkspace) {
            const pathViolation = this.checkPathContainment(trimmed);
            if (pathViolation) {
                this.logAudit(trimmed, false, pathViolation, 'path');
                return { allowed: false, reason: pathViolation, layer: 'path' };
            }
        }

        // All layers passed
        this.logAudit(trimmed, true, `Allowed by rule: ${rule.description}`, 'resource');
        return {
            allowed: true,
            rule,
            reason: `Allowed: ${rule.description}`,
            sanitizedCommand: trimmed,
            layer: 'resource',
        };
    }

    /**
     * Get resource limits for a validated command.
     */
    getLimits(rule: SandboxRule): { timeoutMs: number; maxOutput: number } {
        return {
            timeoutMs: rule.maxTimeoutMs,
            maxOutput: rule.maxOutputBytes,
        };
    }

    /**
     * Get the audit trail.
     */
    getAuditTrail(limit?: number): AuditEntry[] {
        const entries = [...this.audit];
        return limit ? entries.slice(-limit) : entries;
    }

    /**
     * Record execution outcome for audit trail.
     */
    recordExecution(command: string, exitCode: number, durationMs: number): void {
        const entry = this.audit.find(
            e => e.command === command.trim() && !e.exitCode
        );
        if (entry) {
            entry.exitCode = exitCode;
            entry.durationMs = durationMs;
        }
    }

    /**
     * Get security statistics.
     */
    getStats(): {
        totalCommands: number;
        allowed: number;
        blocked: number;
        byCategory: Record<string, number>;
        recentBlocked: AuditEntry[];
    } {
        const total = this.audit.length;
        const allowed = this.audit.filter(a => a.allowed).length;
        const blocked = total - allowed;

        const byCategory: Record<string, number> = {};
        for (const entry of this.audit.filter(a => a.allowed)) {
            byCategory[entry.layer] = (byCategory[entry.layer] || 0) + 1;
        }

        const recentBlocked = this.audit
            .filter(a => !a.allowed)
            .slice(-10);

        return { totalCommands: total, allowed, blocked, byCategory, recentBlocked };
    }

    /**
     * Check if a specific command category is enabled.
     */
    isCategoryEnabled(category: CommandCategory): boolean {
        return ALLOWLIST.some(r => r.category === category);
    }

    /**
     * Get all allowed commands for LLM context injection.
     */
    static getAllowedCommandsSummary(): string {
        const groups: Record<string, string[]> = {};
        for (const rule of ALLOWLIST) {
            if (!groups[rule.category]) { groups[rule.category] = []; }
            groups[rule.category].push(
                `${rule.command}: ${rule.description} (timeout: ${rule.maxTimeoutMs / 1000}s)`
            );
        }

        return Object.entries(groups)
            .map(([cat, cmds]) => `## ${cat.toUpperCase()}\n${cmds.map(c => `  - ${c}`).join('\n')}`)
            .join('\n\n');
    }

    // ── Internal ──

    private extractBaseCommand(command: string): string {
        return command.trim().split(/\s+/)[0];
    }

    private checkPathContainment(command: string): string | null {
        // Check for absolute paths outside workspace
        const absPathMatch = command.match(/(?:\s|=)(\/[^\s]+)/g);
        if (absPathMatch) {
            for (const match of absPathMatch) {
                const absPath = match.trim().replace(/^=/, '');
                if (!absPath.startsWith(this.workspaceRoot) && !absPath.startsWith('/dev/null')) {
                    return `Path "${absPath}" is outside workspace boundary`;
                }
            }
        }

        // Check for directory traversal — block all ../ usage
        if (/\.\.\//.test(command) || /\.\.\\/.test(command)) {
            return 'Directory traversal (..) is not permitted';
        }

        return null;
    }

    private logAudit(command: string, allowed: boolean, reason: string, layer: string): void {
        this.audit.push({
            timestamp: Date.now(),
            command,
            allowed,
            reason,
            layer,
        });

        // Cap audit trail
        if (this.audit.length > MAX_AUDIT_ENTRIES) {
            this.audit = this.audit.slice(-MAX_AUDIT_ENTRIES);
        }
    }
}
