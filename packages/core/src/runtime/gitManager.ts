/**
 * Git Intelligence Manager — Autonomous Version Control
 *
 * Capabilities:
 *   - Smart auto-commit with change analysis
 *   - Branch creation and management
 *   - Version snapshots (tagged) for rollback
 *   - Diff analysis with semantic understanding
 *   - File history tracking
 *   - Conflict detection before operations
 *   - LLM-powered semantic commit messages (Phase 3)
 *   - Pre/post execution checkpoint & commit (Phase 3)
 *   - Auto-branch management (Phase 3)
 *   - Compact diff summary for LLM context (Phase 3)
 *
 * All operations are sandboxed through CommandExecutor.
 * Git ops beyond the allowlist use child_process.exec directly
 * with workspace root as cwd, still with path/command sanitization.
 */
import { CommandExecutor, CommandResult } from '../executor/commandExecutor';
import { ModelRouter } from '../providers/router';
import { LLMMessage } from '../providers/types';
import * as cp from 'child_process';
import { getWorkspaceRoot } from '../platform';

export interface GitStatus {
    branch: string;
    staged: string[];
    modified: string[];
    untracked: string[];
    deleted: string[];
    hasChanges: boolean;
    ahead: number;
    behind: number;
    isRepo: boolean;
}

export interface GitDiff {
    file: string;
    additions: number;
    deletions: number;
    hunks: Array<{ header: string; content: string }>;
}

export interface GitCommitInfo {
    hash: string;
    shortHash: string;
    message: string;
    author: string;
    date: string;
    filesChanged: number;
}

export interface GitSnapshot {
    tag: string;
    hash: string;
    message: string;
    timestamp: number;
    filesChanged: string[];
}

export interface GitBranchInfo {
    name: string;
    isCurrent: boolean;
    lastCommit: string;
    behindMain: number;
}

export interface PreExecutionCheckpointResult {
    branchName: string;
    snapshotTag: string;
    snapshotHash: string;
    originalBranch: string;
    isNewBranch: boolean;
}

export interface PostExecutionCommitResult {
    commitHash: string;
    commitMessage: string;
    filesChanged: string[];
    usedLLM: boolean;
}

const MAX_EXEC_OUTPUT = 50000;
const SANITIZE_BRANCH_REGEX = /[^a-zA-Z0-9\-_/]/g;

export class GitManager {
    private executor: CommandExecutor;
    private modelRouter: ModelRouter | undefined;
    private snapshotCounter = 0;
    private _workspaceRoot: string | undefined;

    constructor(modelRouter?: ModelRouter, workspaceRoot?: string) {
        this.executor = new CommandExecutor(workspaceRoot);
        this.modelRouter = modelRouter;
        this._workspaceRoot = workspaceRoot;
    }

    private get workspaceRoot(): string {
        if (!this._workspaceRoot) {
            this._workspaceRoot = getWorkspaceRoot() || process.cwd();
        }
        return this._workspaceRoot || process.cwd();
    }

    /**
     * Execute a git command directly via child_process.exec, bypassing
     * the CommandExecutor allowlist. Commands are sanitized for safety.
     * Used for git ops that aren't in the CommandExecutor allowlist.
     */
    private async execGit(command: string, timeout = 15000): Promise<CommandResult> {
        const startMs = Date.now();

        const GIT_BLOCKED = [
            /\brm\s+(-rf?|--force)/i,
            /\bpush\b/i,
            /\breset\s+--hard/i,
            /\bclean\b/i,
            /\breflog\b.*expire/i,
        ];
        for (const pattern of GIT_BLOCKED) {
            if (pattern.test(command)) {
                return {
                    command,
                    stdout: '',
                    stderr: `Blocked by git safety rule: ${pattern.source}`,
                    exitCode: -1,
                    durationMs: Date.now() - startMs,
                    timedOut: false,
                    allowed: false,
                };
            }
        }

        if (!command.startsWith('git ')) {
            return {
                command,
                stdout: '',
                stderr: 'Only git commands are permitted via execGit',
                exitCode: -1,
                durationMs: Date.now() - startMs,
                timedOut: false,
                allowed: false,
            };
        }

        return new Promise<CommandResult>((resolve) => {
            const proc = cp.exec(command, {
                cwd: this.workspaceRoot,
                timeout,
                maxBuffer: MAX_EXEC_OUTPUT,
                env: { ...process.env },
            });

            let stdout = '';
            let stderr = '';
            let timedOut = false;

            proc.stdout?.on('data', (data: string) => {
                stdout += data;
                if (stdout.length > MAX_EXEC_OUTPUT) {
                    stdout = stdout.substring(0, MAX_EXEC_OUTPUT) + '\n... (output truncated)';
                }
            });

            proc.stderr?.on('data', (data: string) => {
                stderr += data;
                if (stderr.length > MAX_EXEC_OUTPUT) {
                    stderr = stderr.substring(0, MAX_EXEC_OUTPUT) + '\n... (output truncated)';
                }
            });

            const timer = setTimeout(() => {
                timedOut = true;
                proc.kill('SIGTERM');
                setTimeout(() => proc.kill('SIGKILL'), 5000);
            }, timeout);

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

    /** Sanitize a string for use as a git branch/tag name */
    private sanitizeName(name: string): string {
        return name
            .toLowerCase()
            .trim()
            .replace(/\s+/g, '-')
            .replace(SANITIZE_BRANCH_REGEX, '')
            .replace(/-+/g, '-')
            .replace(/^-+|-+$/g, '')
            .substring(0, 60);
    }

    // ── Status & Info ──

    /** Get comprehensive git status */
    async getStatus(): Promise<GitStatus> {
        const result = await this.executor.execute('git status --porcelain -b');
        if (!result.allowed || result.exitCode !== 0) {
            return {
                branch: 'unknown',
                staged: [],
                modified: [],
                untracked: [],
                deleted: [],
                hasChanges: false,
                ahead: 0,
                behind: 0,
                isRepo: false,
            };
        }

        const lines = result.stdout.split('\n').filter(Boolean);
        let branch = 'unknown';
        let ahead = 0;
        let behind = 0;
        const staged: string[] = [];
        const modified: string[] = [];
        const untracked: string[] = [];
        const deleted: string[] = [];

        for (const line of lines) {
            if (line.startsWith('## ')) {
                const branchMatch = line.match(/^## (\S+)/);
                if (branchMatch) {
                    branch = branchMatch[1].split('...')[0];
                }
                const aheadMatch = line.match(/ahead (\d+)/);
                if (aheadMatch) { ahead = parseInt(aheadMatch[1], 10); }
                const behindMatch = line.match(/behind (\d+)/);
                if (behindMatch) { behind = parseInt(behindMatch[1], 10); }
                continue;
            }

            const status = line.substring(0, 2);
            const file = line.substring(3).trim();

            if ('MADRC'.includes(status[0])) {
                staged.push(file);
            }
            if (status[1] === 'M') {
                modified.push(file);
            } else if (status[1] === 'D') {
                deleted.push(file);
            } else if (status === '??') {
                untracked.push(file);
            }
        }

        return {
            branch,
            staged,
            modified,
            untracked,
            deleted,
            hasChanges: staged.length + modified.length + untracked.length + deleted.length > 0,
            ahead,
            behind,
            isRepo: true,
        };
    }

    /** Get diff for specific file or all changes */
    async getDiff(file?: string): Promise<GitDiff[]> {
        const cmd = file ? `git diff -- ${file}` : 'git diff';
        const result = await this.executor.execute(cmd);
        if (!result.allowed || result.exitCode !== 0) { return []; }

        return this.parseDiff(result.stdout);
    }

    /** Get staged diff */
    async getStagedDiff(): Promise<GitDiff[]> {
        const result = await this.executor.execute('git diff --cached');
        if (!result.allowed || result.exitCode !== 0) { return []; }
        return this.parseDiff(result.stdout);
    }

    /** Get recent commit history */
    async getLog(count = 10): Promise<GitCommitInfo[]> {
        const result = await this.executor.execute(
            `git log --oneline -${Math.min(count, 50)} --format="%H|%h|%s|%an|%ci|%n"`
        );
        if (!result.allowed || result.exitCode !== 0) { return []; }

        const commits: GitCommitInfo[] = [];
        for (const line of result.stdout.split('\n').filter(Boolean)) {
            const parts = line.split('|');
            if (parts.length >= 5) {
                commits.push({
                    hash: parts[0],
                    shortHash: parts[1],
                    message: parts[2],
                    author: parts[3],
                    date: parts[4],
                    filesChanged: 0,
                });
            }
        }
        return commits;
    }

    /** Get list of branches */
    async getBranches(): Promise<GitBranchInfo[]> {
        const result = await this.executor.execute('git branch -v');
        if (!result.allowed || result.exitCode !== 0) { return []; }

        const branches: GitBranchInfo[] = [];
        for (const line of result.stdout.split('\n').filter(Boolean)) {
            const isCurrent = line.startsWith('*');
            const cleaned = line.replace(/^\*?\s+/, '');
            const parts = cleaned.split(/\s+/);
            if (parts.length >= 2) {
                branches.push({
                    name: parts[0],
                    isCurrent,
                    lastCommit: parts.slice(1).join(' '),
                    behindMain: 0,
                });
            }
        }
        return branches;
    }

    // ── Git Operations ──

    /** Stage specific files or all changes */
    async stage(files?: string[]): Promise<CommandResult> {
        if (files && files.length > 0) {
            for (const f of files) {
                if (f.includes('..')) {
                    return { command: 'git add', stdout: '', stderr: 'Path traversal not allowed', exitCode: -1, durationMs: 0, timedOut: false, allowed: false };
                }
            }
            return this.executor.execute(`git add ${files.join(' ')}`);
        }
        return this.executor.execute('git add -A');
    }

    /** Create a commit with auto-generated or provided message */
    async commit(message?: string): Promise<CommandResult> {
        const commitMsg = message || await this.generateCommitMessage();
        const escapedMsg = commitMsg.replace(/'/g, "'\\''");
        return this.executor.execute(`git commit -m '${escapedMsg}'`);
    }

    /**
     * Smart auto-commit: analyze changes, generate meaningful message, commit.
     * Returns the commit result and generated message.
     */
    async autoCommit(): Promise<{ result: CommandResult; message: string }> {
        const status = await this.getStatus();
        if (!status.hasChanges) {
            return {
                result: { command: 'auto-commit', stdout: 'No changes to commit', stderr: '', exitCode: 0, durationMs: 0, timedOut: false, allowed: true },
                message: '',
            };
        }

        await this.stage();
        const message = await this.generateCommitMessage();
        const result = await this.commit(message);

        return { result, message };
    }

    /** Create a new branch and optionally switch to it */
    async createBranch(name: string, checkout = true): Promise<CommandResult> {
        const safeName = name.replace(SANITIZE_BRANCH_REGEX, '-');
        const cmd = checkout
            ? `git checkout -b ${safeName}`
            : `git branch ${safeName}`;
        return this.executor.execute(cmd);
    }

    /** Switch to an existing branch */
    async checkoutBranch(name: string): Promise<CommandResult> {
        const safeName = name.replace(/[^a-zA-Z0-9\-_/.]/g, '-');
        return this.executor.execute(`git checkout ${safeName}`);
    }

    /** Create a version snapshot (lightweight tag) for rollback */
    async createSnapshot(label?: string): Promise<GitSnapshot> {
        this.snapshotCounter++;
        const timestamp = Date.now();
        const tag = label
            ? `snapshot/${label.replace(/[^a-zA-Z0-9\-_]/g, '-')}`
            : `snapshot/auto-${timestamp}`;

        const status = await this.getStatus();

        if (status.hasChanges) {
            await this.stage();
            await this.commit(`snapshot: ${label || 'auto-save'}`);
        }

        const hashResult = await this.executor.execute('git rev-parse HEAD');
        const hash = hashResult.stdout.trim();

        await this.executor.execute(`git tag ${tag}`);

        return {
            tag,
            hash,
            message: label || 'auto-save',
            timestamp,
            filesChanged: [...status.staged, ...status.modified, ...status.untracked],
        };
    }

    /** Rollback to a specific snapshot tag */
    async rollbackToSnapshot(tag: string): Promise<CommandResult> {
        const verifyResult = await this.executor.execute(`git tag -l ${tag}`);
        if (!verifyResult.stdout.trim()) {
            return { command: 'rollback', stdout: '', stderr: `Tag "${tag}" not found`, exitCode: -1, durationMs: 0, timedOut: false, allowed: true };
        }

        await this.executor.execute('git stash');
        return this.executor.execute(`git checkout ${tag}`);
    }

    /** List all snapshots */
    async listSnapshots(): Promise<GitSnapshot[]> {
        const result = await this.executor.execute('git tag -l "snapshot/*" --sort=-creatordate');
        if (!result.allowed || result.exitCode !== 0) { return []; }

        const snapshots: GitSnapshot[] = [];
        for (const tag of result.stdout.split('\n').filter(Boolean)) {
            const hashResult = await this.executor.execute(`git rev-parse ${tag}`);
            snapshots.push({
                tag,
                hash: hashResult.stdout.trim(),
                message: tag.replace('snapshot/', ''),
                timestamp: Date.now(),
                filesChanged: [],
            });
        }
        return snapshots;
    }

    /** Stash current changes */
    async stash(message?: string): Promise<CommandResult> {
        if (message) {
            const escapedMsg = message.replace(/'/g, "'\\''");
            return this.executor.execute(`git stash push -m '${escapedMsg}'`);
        }
        return this.executor.execute('git stash');
    }

    /** Pop the latest stash */
    async stashPop(): Promise<CommandResult> {
        return this.executor.execute('git stash pop');
    }

    // ── Analysis ──

    /** Analyze changes and produce a summary for LLM context */
    async analyzeChanges(): Promise<string> {
        const status = await this.getStatus();
        if (!status.hasChanges) { return 'No changes detected.'; }

        const diff = await this.getDiff();
        const parts: string[] = [];

        parts.push(`Branch: ${status.branch}`);
        parts.push(`Modified: ${status.modified.length}, Staged: ${status.staged.length}, Untracked: ${status.untracked.length}, Deleted: ${status.deleted.length}`);

        if (diff.length > 0) {
            parts.push('\nChanges:');
            for (const d of diff.slice(0, 10)) {
                parts.push(`  ${d.file}: +${d.additions} -${d.deletions}`);
            }
            if (diff.length > 10) {
                parts.push(`  ... +${diff.length - 10} more files`);
            }
        }

        return parts.join('\n');
    }

    /** Check if current directory is a git repository */
    async isGitRepo(): Promise<boolean> {
        const result = await this.executor.execute('git rev-parse --is-inside-work-tree');
        return result.allowed && result.exitCode === 0 && result.stdout.trim() === 'true';
    }

    /** Initialize a new git repository */
    async init(): Promise<CommandResult> {
        return this.executor.execute('git init');
    }

    // ── Phase 3: Git-Native Autonomy ──

    /**
     * Generate a semantic commit message using the LLM.
     * Falls back to heuristic generation if no ModelRouter is available
     * or if the LLM call fails.
     */
    async semanticCommit(): Promise<string> {
        if (!this.modelRouter) {
            return this.generateCommitMessage();
        }

        const diffSummary = await this.getDiffSummaryForLLM();
        if (diffSummary.trim() === '' || diffSummary.includes('No changes detected')) {
            return 'chore: no changes';
        }

        const messages: LLMMessage[] = [
            {
                role: 'system',
                content: 'You are a commit message generator. Follow the Conventional Commits specification. Output ONLY the commit message — no explanation, no markdown, no quotes. Format: type(scope): description. Types: feat, fix, refactor, docs, style, test, chore, perf, ci, build. Scope is optional but recommended. Description should be imperative mood, lowercase, no period, max 72 chars total including type/scope.',
            },
            {
                role: 'user',
                content: `Generate a semantic commit message for these changes:\n\n${diffSummary}`,
            },
        ];

        try {
            const response = await this.modelRouter.send(messages, 'git-commit', {
                maxTokens: 100,
                temperature: 0.3,
                preferredModel: 'google/gemini-2.5-flash:free',
            });

            const msg = response.text.trim();
            if (msg && msg.length > 0 && msg.length <= 200) {
                const sanitized = msg
                    .replace(/\n+/g, ' ')
                    .replace(/["']/g, '')
                    .trim();
                if (sanitized.match(/^(feat|fix|refactor|docs|style|test|chore|perf|ci|build)(\(.+\))?:\s*.+/)) {
                    return sanitized;
                }
                return `chore: ${sanitized}`;
            }
        } catch (err) {
            console.warn('[Co-Team GitManager] LLM commit generation failed, falling back to heuristic:', err);
        }

        return this.generateCommitMessage();
    }

    /**
     * Pre-execution checkpoint: create a feature branch and safety snapshot
     * before any agent modifications. Enables rollback if execution goes wrong.
     */
    async preExecutionCheckpoint(taskDescription: string): Promise<PreExecutionCheckpointResult> {
        const isRepo = await this.isGitRepo();
        if (!isRepo) {
            const initResult = await this.execGit('git init');
            if (initResult.exitCode !== 0) {
                throw new Error(`Failed to initialize git repo: ${initResult.stderr}`);
            }
        }

        const status = await this.getStatus();

        const originalBranch = status.branch === 'unknown' || !status.isRepo
            ? (await this.execGit('git rev-parse --abbrev-ref HEAD')).stdout.trim() || 'main'
            : status.branch;

        const branchName = `coteam/${this.sanitizeName(taskDescription)}`;
        let isNewBranch = false;

        const currentBranchResult = await this.execGit('git rev-parse --abbrev-ref HEAD');
        const currentBranch = currentBranchResult.stdout.trim();

        if (currentBranch === branchName || currentBranch.startsWith('coteam/')) {
            isNewBranch = false;
        } else {
            const branchCheck = await this.execGit(`git branch --list ${branchName}`);
            if (branchCheck.stdout.trim()) {
                await this.execGit(`git checkout ${branchName}`);
                isNewBranch = false;
            } else {
                const createResult = await this.execGit(`git checkout -b ${branchName}`);
                if (createResult.exitCode !== 0) {
                    throw new Error(`Failed to create branch "${branchName}": ${createResult.stderr}`);
                }
                isNewBranch = true;
            }
        }

        const snapshotTag = `coteam-checkpoint/${this.sanitizeName(taskDescription)}-${Date.now()}`;

        if (status.hasChanges) {
            await this.execGit('git add -A');
            const checkpointMsg = `coteam-checkpoint: pre-execution state for "${taskDescription}"`;
            const escapedMsg = checkpointMsg.replace(/'/g, "'\\''");
            await this.execGit(`git commit -m '${escapedMsg}'`);
        }

        const hashResult = await this.execGit('git rev-parse HEAD');
        const snapshotHash = hashResult.stdout.trim();

        await this.execGit(`git tag ${snapshotTag}`);

        return {
            branchName,
            snapshotTag,
            snapshotHash,
            originalBranch,
            isNewBranch,
        };
    }

    /**
     * Post-execution commit: stage all changes after agent execution,
     * generate a semantic commit message (LLM or heuristic), and commit.
     */
    async postExecutionCommit(taskDescription: string, filesChanged: string[]): Promise<PostExecutionCommitResult> {
        await this.execGit('git add -A');

        const commitMessage = await this.semanticCommit();
        const usedLLM = this.modelRouter !== undefined;

        const escapedMsg = commitMessage.replace(/'/g, "'\\''");
        const commitResult = await this.execGit(`git commit -m '${escapedMsg}'`);

        if (commitResult.exitCode !== 0 && commitResult.stderr.includes('nothing to commit')) {
            return {
                commitHash: '',
                commitMessage: 'no changes to commit',
                filesChanged: [],
                usedLLM: false,
            };
        }

        const hashResult = await this.execGit('git rev-parse HEAD');
        const commitHash = hashResult.stdout.trim();

        return {
            commitHash,
            commitMessage,
            filesChanged,
            usedLLM,
        };
    }

    /**
     * Generate a compact diff summary optimized for LLM context windows.
     * Limited to ~500 lines, focusing on file names, add/delete counts,
     * and key hunk headers. Avoids token overflow in LLM prompts.
     */
    async getDiffSummaryForLLM(): Promise<string> {
        const status = await this.getStatus();
        if (!status.hasChanges) { return 'No changes detected.'; }

        const MAX_DIFF_LINES = 500;
        const rawDiffResult = await this.execGit('git diff HEAD');
        let rawDiff = rawDiffResult.stdout;

        if (!rawDiff || rawDiff.trim() === '') {
            const unstagedResult = await this.execGit('git diff');
            rawDiff = unstagedResult.stdout;
        }

        const diffLines = rawDiff.split('\n');
        const totalLines = diffLines.length;

        const fileSummaryParts: string[] = [];
        const diffParts: string[] = [];

        const parsedDiffs = this.parseDiff(rawDiff);
        fileSummaryParts.push(`Files changed: ${parsedDiffs.length}`);
        for (const d of parsedDiffs) {
            fileSummaryParts.push(`  ${d.file}: +${d.additions} -${d.deletions} (${d.hunks.length} hunks)`);
        }

        if (status.staged.length > 0) {
            fileSummaryParts.push(`Staged: ${status.staged.join(', ')}`);
        }
        if (status.untracked.length > 0) {
            fileSummaryParts.push(`Untracked: ${status.untracked.join(', ')}`);
        }
        if (status.deleted.length > 0) {
            fileSummaryParts.push(`Deleted: ${status.deleted.join(', ')}`);
        }

        const fileSummary = fileSummaryParts.join('\n');
        const fileSummaryLines = fileSummary.split('\n').length;
        const remainingLines = MAX_DIFF_LINES - fileSummaryLines - 10;

        if (remainingLines <= 0) {
            return fileSummary;
        }

        const headerLines: string[] = [];
        let contentLinesCount = 0;

        for (const line of diffLines) {
            if (line.startsWith('diff --git') || line.startsWith('@@') || line.startsWith('---') || line.startsWith('+++')) {
                headerLines.push(line);
            } else if (line.startsWith('+') || line.startsWith('-')) {
                if (contentLinesCount < remainingLines) {
                    headerLines.push(line);
                    contentLinesCount++;
                }
            } else if (contentLinesCount < remainingLines) {
                headerLines.push(line);
                contentLinesCount++;
            }

            if (contentLinesCount >= remainingLines) {
                break;
            }
        }

        let diffContent = headerLines.join('\n');
        if (totalLines > MAX_DIFF_LINES) {
            diffContent += `\n... (diff truncated: ${totalLines} total lines, showing ${headerLines.length})`;
        }

        return `${fileSummary}\n\nDiff:\n${diffContent}`;
    }

    /**
     * Auto-branch management: create a feature branch with a sanitized name
     * derived from the task description. If already on a coteam/ branch,
     * stays on it. Otherwise creates and switches to the new branch.
     */
    async autoBranch(taskDescription: string): Promise<{ branchName: string; isNew: boolean }> {
        const isRepo = await this.isGitRepo();
        if (!isRepo) {
            await this.execGit('git init');
        }

        const branchName = `coteam/${this.sanitizeName(taskDescription)}`;

        const currentBranchResult = await this.execGit('git rev-parse --abbrev-ref HEAD');
        const currentBranch = currentBranchResult.stdout.trim();

        if (currentBranch === branchName) {
            return { branchName, isNew: false };
        }

        if (currentBranch.startsWith('coteam/')) {
            return { branchName: currentBranch, isNew: false };
        }

        const branchCheck = await this.execGit(`git branch --list ${branchName}`);
        if (branchCheck.stdout.trim()) {
            await this.execGit(`git checkout ${branchName}`);
            return { branchName, isNew: false };
        }

        const createResult = await this.execGit(`git checkout -b ${branchName}`);
        if (createResult.exitCode !== 0) {
            throw new Error(`Failed to create branch "${branchName}": ${createResult.stderr}`);
        }

        return { branchName, isNew: true };
    }

    /** Set or replace the ModelRouter instance for semantic commit generation */
    setModelRouter(router: ModelRouter): void {
        this.modelRouter = router;
    }

    /** Check if a ModelRouter is configured for LLM-powered commits */
    hasModelRouter(): boolean {
        return this.modelRouter !== undefined;
    }

    // ── Internal ──

    /** Generate a commit message based on current diff (heuristic) */
    private async generateCommitMessage(): Promise<string> {
        const status = await this.getStatus();
        const allFiles = [...status.staged, ...status.modified, ...status.untracked];

        if (allFiles.length === 0) { return 'chore: no changes'; }

        const extensions = allFiles.map(f => f.split('.').pop()?.toLowerCase() || '');
        const hasCode = extensions.some(e => ['ts', 'tsx', 'js', 'jsx', 'py', 'go', 'rs', 'java'].includes(e));
        const hasConfig = extensions.some(e => ['json', 'yaml', 'yml', 'toml', 'xml'].includes(e));
        const hasStyles = extensions.some(e => ['css', 'scss', 'sass', 'less'].includes(e));
        const hasDocs = extensions.some(e => ['md', 'txt', 'rst'].includes(e));
        const hasTests = allFiles.some(f => f.includes('test') || f.includes('spec'));

        let prefix = 'chore';
        if (hasTests) { prefix = 'test'; }
        else if (hasDocs && !hasCode) { prefix = 'docs'; }
        else if (hasStyles && !hasCode) { prefix = 'style'; }
        else if (hasConfig && !hasCode) { prefix = 'config'; }
        else if (hasCode) {
            if (status.untracked.length > status.modified.length) { prefix = 'feat'; }
            else { prefix = 'update'; }
        }

        const fileCount = allFiles.length;
        if (fileCount === 1) {
            return `${prefix}: update ${allFiles[0]}`;
        }

        const dirs = new Set(allFiles.map(f => f.split('/').slice(0, -1).join('/')).filter(Boolean));
        if (dirs.size === 1) {
            return `${prefix}: update ${fileCount} files in ${[...dirs][0]}`;
        }

        return `${prefix}: update ${fileCount} files across ${dirs.size} directories`;
    }

    /** Parse unified diff output into structured format */
    private parseDiff(diffOutput: string): GitDiff[] {
        const diffs: GitDiff[] = [];
        const fileSections = diffOutput.split(/^diff --git /m).filter(Boolean);

        for (const section of fileSections) {
            const fileMatch = section.match(/a\/(.+?) b\//);
            if (!fileMatch) { continue; }

            const file = fileMatch[1];
            let additions = 0;
            let deletions = 0;
            const hunks: GitDiff['hunks'] = [];

            let currentHunk: { header: string; content: string } | null = null;

            for (const line of section.split('\n')) {
                if (line.startsWith('@@')) {
                    if (currentHunk) { hunks.push(currentHunk); }
                    currentHunk = { header: line, content: '' };
                } else if (currentHunk) {
                    currentHunk.content += line + '\n';
                    if (line.startsWith('+') && !line.startsWith('+++')) { additions++; }
                    if (line.startsWith('-') && !line.startsWith('---')) { deletions++; }
                }
            }
            if (currentHunk) { hunks.push(currentHunk); }

            diffs.push({ file, additions, deletions, hunks: hunks.slice(0, 5) });
        }

        return diffs;
    }
}