/**
 * Self-Modification Engine
 * Reads the extension's own source code, analyzes it, suggests improvements,
 * and can apply approved changes. The AI improves itself.
 *
 * Only works in development (source directory must be writable).
 */
import * as path from 'path';
import * as fs from 'fs';
import * as cp from 'child_process';
import { ModelRouter } from '../providers/router';
import { SandboxPolicy } from '../runtime/sandboxPolicy';
import { CommandExecutor } from '../executor/commandExecutor';

export interface SelfModSuggestion {
    file: string;
    explanation: string;
    originalCode: string;
    improvedCode: string;
    applied: boolean;
    typeCheckPassed?: boolean;
}

export interface SelfModConfig {
    focusAreas: string[];
    preferredModel: string;
    maxTargets: number;
    sandboxEnabled: boolean;
    typeCheckBeforeApply: boolean;
    analysisPromptTemplate: string;
}

export const DEFAULT_SELFMOD_CONFIG: SelfModConfig = {
    focusAreas: ['performance', 'token efficiency', 'error handling', 'code quality'],
    preferredModel: 'gpt-4o-mini',
    maxTargets: 4,
    sandboxEnabled: true,
    typeCheckBeforeApply: true,
    analysisPromptTemplate: '',
};

export class SelfModEngine {
    private srcPath: string;
    private config: SelfModConfig;
    private sandbox: SandboxPolicy;

    constructor(
        private extensionPath: string,
        private router: ModelRouter,
        config?: Partial<SelfModConfig>,
    ) {
        this.srcPath = path.join(extensionPath, 'src');
        this.config = { ...DEFAULT_SELFMOD_CONFIG, ...config };
        this.sandbox = new SandboxPolicy(extensionPath);
    }

    /** Check if self-modification is possible (source files writable) */
    canSelfMod(): boolean {
        try {
            fs.accessSync(this.srcPath, fs.constants.W_OK);
            return true;
        } catch { return false; }
    }

    /**
     * Phase 5: The Karpathy Loop
     * Continuous cycle: Propose Hypothesis -> Write Code -> Test -> Evaluate -> Commit/Revert
     */
    async runKarpathyLoop(focusFile: string, buildCommand: string): Promise<boolean> {
        console.log(`[SelfMod] Starting Karpathy Loop on ${focusFile}`);
        
        const validation = this.sandbox.validate(buildCommand);
        if (!validation.allowed) {
            console.error(`[SelfMod] Build command blocked by sandbox: ${validation.reason}`);
            return false;
        }

        const suggestions = await this.analyze(focusFile);
        if (suggestions.length === 0) {
            console.log(`[SelfMod] No improvements suggested for ${focusFile}`);
            return false;
        }

        const suggestion = suggestions[0];
        console.log(`[SelfMod] Applying hypothesis: ${suggestion.explanation}`);

        if (!await this.apply(suggestion)) {
            console.log(`[SelfMod] Patch application rejected`);
            return false;
        }

        let testPassed = false;
        try {
            const cmdExecutor = new CommandExecutor(this.extensionPath);
            const buildResult = await cmdExecutor.execute(buildCommand, 120000);
            if (buildResult.exitCode !== 0) {
                throw new Error(buildResult.stderr || 'Build failed');
            }
            testPassed = true;
        } catch (e) {
            console.warn(`[SelfMod] Test failed after modification.`);
            testPassed = false;
        }

        if (testPassed) {
            console.log(`[SelfMod] Hypothesis validated. Change committed.`);
            return true;
        } else {
            console.log(`[SelfMod] Hypothesis failed. Reverting...`);
            this.revert(suggestion);
            return false;
        }
    }

    /**
     * Phase 5: Hyperagent Architecture
     * Allows the system to read and modify its own core orchestrator dynamically.
     */
    async evolveCoreLogic(taskResult: boolean, taskDescription: string): Promise<void> {
        if (taskResult) return;

        console.log(`[SelfMod] Task failed. Evolving core logic...`);
        const orchestratorPath = path.join(this.srcPath, 'orchestrator.ts');
        if (fs.existsSync(orchestratorPath)) {
            const validation = this.sandbox.validate('npm run build');
            if (!validation.allowed) {
                console.error(`[SelfMod] Build command blocked by sandbox policy`);
                return;
            }
            await this.runKarpathyLoop('orchestrator.ts', 'npm run build');
        }
    }

    getConfig(): SelfModConfig {
        return { ...this.config };
    }

    updateConfig(updates: Partial<SelfModConfig>): void {
        this.config = { ...this.config, ...updates };
    }

    /** Read all .ts source files of this extension */
    readOwnSource(): Map<string, string> {
        const sources = new Map<string, string>();
        this.walk(this.srcPath, sources);
        return sources;
    }

    /** Read a specific own file */
    readOwnFile(relativePath: string): string {
        const fullPath = path.join(this.extensionPath, relativePath);
        if (!fs.existsSync(fullPath)) { return ''; }
        return fs.readFileSync(fullPath, 'utf-8');
    }

    /** Analyze own source and suggest improvements */
    async analyze(focus?: string): Promise<SelfModSuggestion[]> {
        const sources = this.readOwnSource();
        const results: SelfModSuggestion[] = [];
        const allFiles = [...sources.keys()].join('\n');

        // Pick files to analyze
        const targets = focus
            ? [...sources.entries()].filter(([k]) => k.toLowerCase().includes(focus.toLowerCase()))
            : [...sources.entries()].slice(0, this.config.maxTargets);

        const basePrompt = this.config.analysisPromptTemplate || [
            'You are a senior TypeScript engineer optimizing a VS Code extension.',
            'Analyze this file and provide ONE high-impact improvement.',
            '',
            `FILE: {file}`,
            '```typescript',
            '{code}',
            '```',
            '',
            `ALL FILES:\n{allFiles}`,
            '',
            'Rules:',
            '- Focus: {focusAreas}',
            '- Return the COMPLETE improved file content in a ```typescript block',
            '- Start response with a one-line EXPLANATION: comment',
            '- Keep same exports and API surface',
            '- NO TODOs, NO placeholders',
            '- If the code is already good, respond with EXPLANATION: No changes needed',
        ].join('\n');

        for (const [file, code] of targets) {
            try {
                const prompt = basePrompt
                    .replace('{file}', file)
                    .replace('{code}', code)
                    .replace('{allFiles}', allFiles)
                    .replace('{focusAreas}', this.config.focusAreas.join(', '));

                const response = await this.router.send(
                    [{ role: 'user', content: prompt }],
                    'coder',
                    { preferredModel: this.config.preferredModel, maxTokens: 4096 }
                );

                const text = response.text;

                // Check if no changes needed
                if (text.includes('No changes needed')) { continue; }

                // Extract code block
                const codeMatch = text.match(/```typescript\n([\s\S]*?)```/);
                const improved = codeMatch ? codeMatch[1].trim() : text.trim();

                // Extract explanation
                const explMatch = text.match(/EXPLANATION:\s*(.+)/i);
                const explanation = explMatch ? explMatch[1].trim() : 'General optimization';

                if (improved && improved !== code.trim()) {
                    results.push({ file, explanation, originalCode: code, improvedCode: improved, applied: false });
                }
            } catch (err) {
                console.error(`[Co-Team SelfMod] Error analyzing ${file}:`, err);
            }
        }

        return results;
    }

    /** Apply a suggested improvement to own source */
    async apply(suggestion: SelfModSuggestion): Promise<boolean> {
        try {
            const fullPath = path.join(this.extensionPath, suggestion.file);

            // Type-check before applying if enabled
            if (this.config.typeCheckBeforeApply) {
                const tempPath = fullPath + '.mod-tmp';
                try {
                    // Backup original
                    if (fs.existsSync(fullPath)) {
                        fs.copyFileSync(fullPath, tempPath);
                    }

                    // Write candidate to disk temporarily
                    fs.writeFileSync(fullPath, suggestion.improvedCode, 'utf-8');

                    // Run type check via sandboxed CommandExecutor
                    try {
                        const executor = new CommandExecutor(this.extensionPath);
                        const result = await executor.execute('npx tsc --noEmit', 60000);
                        if (result.exitCode !== 0) {
                            throw new Error(result.stderr || 'tsc failed');
                        }
                        suggestion.typeCheckPassed = true;
                    } catch {
                        console.error(`[SelfMod] Type check failed for ${suggestion.file}`);
                        suggestion.typeCheckPassed = false;
                        // Restore original
                        if (fs.existsSync(tempPath)) {
                            fs.copyFileSync(tempPath, fullPath);
                            fs.unlinkSync(tempPath);
                        } else {
                            fs.unlinkSync(fullPath);
                        }
                        return false;
                    } finally {
                        // Clean up temp
                        if (fs.existsSync(tempPath)) {
                            fs.unlinkSync(tempPath);
                        }
                    }
                } catch (err) {
                    console.error(`[SelfMod] Error during type check validation:`, err);
                    return false;
                }
            }

            // Backup original
            const backupPath = fullPath + '.bak';
            fs.copyFileSync(fullPath, backupPath);

            // Write improved version
            fs.writeFileSync(fullPath, suggestion.improvedCode, 'utf-8');
            suggestion.applied = true;

            console.log(`[Co-Team SelfMod] ✓ Applied improvement to ${suggestion.file} (backup: .bak)`);
            return true;
        } catch (err) {
            console.error(`[Co-Team SelfMod] ✗ Failed to apply to ${suggestion.file}:`, err);
            return false;
        }
    }

    /** Revert a previously applied improvement */
    revert(suggestion: SelfModSuggestion): boolean {
        try {
            const fullPath = path.join(this.extensionPath, suggestion.file);
            const backupPath = fullPath + '.bak';

            if (fs.existsSync(backupPath)) {
                fs.copyFileSync(backupPath, fullPath);
                fs.unlinkSync(backupPath);
                suggestion.applied = false;
                return true;
            }
            return false;
        } catch { return false; }
    }

    /** Read any workspace file (for the agent to use during tasks) */
    async readWorkspaceFile(filePath: string): Promise<string> {
        try {
            return await fs.promises.readFile(filePath, 'utf-8');
        } catch { return ''; }
    }

    /** Write to any workspace file (for the agent to use during tasks) */
    async writeWorkspaceFile(filePath: string, content: string): Promise<boolean> {
        try {
            const parentDir = path.dirname(filePath);
            await fs.promises.mkdir(parentDir, { recursive: true });
            await fs.promises.writeFile(filePath, content, 'utf-8');
            return true;
        } catch { return false; }
    }

    private walk(dir: string, sources: Map<string, string>): void {
        if (!fs.existsSync(dir)) { return; }
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
            const full = path.join(dir, entry.name);
            if (entry.isDirectory() && !entry.name.startsWith('.')) {
                this.walk(full, sources);
            } else if (entry.name.endsWith('.ts')) {
                const rel = path.relative(this.extensionPath, full);
                sources.set(rel, fs.readFileSync(full, 'utf-8'));
            }
        }
    }
}
