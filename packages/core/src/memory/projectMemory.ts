import * as path from 'path';
import * as fs from 'fs';
import { CoreFS } from '../core/fs';
import { getWorkspaceRoot } from '../platform';

export interface ProjectConvention {
    category: 'naming' | 'structure' | 'style' | 'pattern' | 'dependency' | 'tooling';
    rule: string;
    confidence: number; // 0–1
    examples: string[];
    detectedAt: number;
}

export interface ProjectIssue {
    id: string;
    description: string;
    resolution?: string;
    file?: string;
    resolvedAt?: number;
    createdAt: number;
}

export interface FileRelation {
    source: string;
    target: string;
    type: 'imports' | 'extends' | 'implements' | 'routes' | 'tests';
}

export interface ProjectProfile {
    name: string;
    type: string; // 'nextjs' | 'vite' | 'express' | etc.
    framework: string;
    language: string;
    conventions: ProjectConvention[];
    issues: ProjectIssue[];
    fileRelations: FileRelation[];
    dependencies: Record<string, string>;
    preferences: Record<string, string>;
    lastUpdated: number;
    buildCount: number;
}

const DEFAULT_PROFILE: ProjectProfile = {
    name: '',
    type: 'unknown',
    framework: 'unknown',
    language: 'typescript',
    conventions: [],
    issues: [],
    fileRelations: [],
    dependencies: {},
    preferences: {},
    lastUpdated: Date.now(),
    buildCount: 0,
};

export class ProjectMemory {
    private profile: ProjectProfile;
    private context: any;
    private storagePath: string | undefined;

    constructor(storagePathOrContext?: any) {
        if (typeof storagePathOrContext === 'string') {
            this.storagePath = path.join(storagePathOrContext, 'project_profile.json');
        } else if (storagePathOrContext && storagePathOrContext.globalState) {
            this.context = storagePathOrContext;
        } else {
            this.storagePath = path.join(process.cwd(), '.coteam_project.json');
        }
        this.profile = this.loadProfile();
    }

    private getRootPath(): string {
        if (this.storagePath) {
            return path.dirname(this.storagePath);
        }
        // Use platform abstraction for workspace root
        return getWorkspaceRoot();
    }

    /** Get the current project profile */
    getProfile(): ProjectProfile {
        return { ...this.profile };
    }

    /** Update project name and basic info */
    updateBasicInfo(name: string, type: string, framework: string, language: string): void {
        this.profile.name = name;
        this.profile.type = type;
        this.profile.framework = framework;
        this.profile.language = language;
        this.profile.lastUpdated = Date.now();
        this.save();
    }

    /** Add a detected convention */
    addConvention(convention: Omit<ProjectConvention, 'detectedAt'>): void {
        // Check for duplicate
        const existing = this.profile.conventions.find(
            c => c.category === convention.category && c.rule === convention.rule,
        );
        if (existing) {
            // Boost confidence if seen again
            existing.confidence = Math.min(1.0, existing.confidence + 0.1);
            existing.examples = [...new Set([...existing.examples, ...convention.examples])].slice(0, 5);
        } else {
            this.profile.conventions.push({
                ...convention,
                detectedAt: Date.now(),
            });
        }

        // Keep max 50 conventions
        if (this.profile.conventions.length > 50) {
            this.profile.conventions.sort((a, b) => b.confidence - a.confidence);
            this.profile.conventions = this.profile.conventions.slice(0, 50);
        }

        this.save();
    }

    /** Record a known issue */
    recordIssue(description: string, file?: string): string {
        const id = `issue_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;
        this.profile.issues.push({
            id,
            description,
            file,
            createdAt: Date.now(),
        });

        // Keep max 100 issues
        if (this.profile.issues.length > 100) {
            this.profile.issues = this.profile.issues.slice(-100);
        }

        this.save();
        return id;
    }

    /** Resolve an issue */
    resolveIssue(id: string, resolution: string): void {
        const issue = this.profile.issues.find(i => i.id === id);
        if (issue) {
            issue.resolution = resolution;
            issue.resolvedAt = Date.now();
            this.save();
        }
    }

    /** Add a file relationship */
    addFileRelation(relation: FileRelation): void {
        const exists = this.profile.fileRelations.some(
            r => r.source === relation.source && r.target === relation.target && r.type === relation.type,
        );
        if (!exists) {
            this.profile.fileRelations.push(relation);
        }

        // Keep max 200 relations
        if (this.profile.fileRelations.length > 200) {
            this.profile.fileRelations = this.profile.fileRelations.slice(-200);
        }

        this.save();
    }

    /** Update dependency information */
    updateDependencies(deps: Record<string, string>): void {
        this.profile.dependencies = { ...this.profile.dependencies, ...deps };
        this.save();
    }

    /** Set a project preference */
    setPreference(key: string, value: string): void {
        this.profile.preferences[key] = value;
        this.save();
    }

    /** Increment build count */
    incrementBuildCount(): void {
        this.profile.buildCount++;
        this.profile.lastUpdated = Date.now();
        this.save();
    }

    /**
     * Detect conventions from workspace files.
     * Called once on first build or when explicitly requested.
     */
    async detectConventions(): Promise<ProjectConvention[]> {
        const detected: ProjectConvention[] = [];
        const root = this.getRootPath();
        if (!root || !fs.existsSync(root)) { return detected; }

        // Detect project type from package.json
        try {
            const pkgPath = path.join(root, 'package.json');
            if (fs.existsSync(pkgPath)) {
                const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf-8'));

                if (pkg.dependencies?.next) {
                    detected.push({ category: 'pattern', rule: 'Uses Next.js App Router', confidence: 0.9, examples: ['next.config.ts'], detectedAt: Date.now() });
                    this.profile.framework = 'nextjs';
                }
                if (pkg.dependencies?.express) {
                    detected.push({ category: 'pattern', rule: 'Uses Express.js backend', confidence: 0.9, examples: ['server.ts'], detectedAt: Date.now() });
                    this.profile.framework = 'express';
                }
                if (pkg.devDependencies?.tailwindcss || pkg.dependencies?.tailwindcss) {
                    detected.push({ category: 'style', rule: 'Uses Tailwind CSS for styling', confidence: 0.95, examples: ['tailwind.config.ts'], detectedAt: Date.now() });
                }
                if (pkg.devDependencies?.prisma) {
                    detected.push({ category: 'dependency', rule: 'Uses Prisma ORM for database', confidence: 0.95, examples: ['prisma/schema.prisma'], detectedAt: Date.now() });
                }
                if (pkg.devDependencies?.jest || pkg.devDependencies?.vitest) {
                    const framework = pkg.devDependencies?.vitest ? 'Vitest' : 'Jest';
                    detected.push({ category: 'tooling', rule: `Uses ${framework} for testing`, confidence: 0.9, examples: [], detectedAt: Date.now() });
                }

                this.updateDependencies({ ...pkg.dependencies, ...pkg.devDependencies });
            }
        } catch { /* no package.json */ }

        // Detect naming conventions from file listing
        try {
            const tsFiles = await CoreFS.findFiles(root, '**/*.{ts,tsx}', '**/node_modules/**', 50);
            const fileNames = tsFiles.map(f => path.basename(f));

            const camelCase = fileNames.filter(f => /^[a-z]/.test(f));
            const pascalCase = fileNames.filter(f => /^[A-Z]/.test(f));

            if (camelCase.length > pascalCase.length * 2) {
                detected.push({
                    category: 'naming',
                    rule: 'Files use camelCase naming convention',
                    confidence: 0.8,
                    examples: camelCase.slice(0, 3),
                    detectedAt: Date.now(),
                });
            } else if (pascalCase.length > camelCase.length * 2) {
                detected.push({
                    category: 'naming',
                    rule: 'Files use PascalCase naming convention',
                    confidence: 0.8,
                    examples: pascalCase.slice(0, 3),
                    detectedAt: Date.now(),
                });
            }
        } catch { /* skip */ }

        // Store detected conventions
        for (const conv of detected) {
            this.addConvention(conv);
        }

        return detected;
    }

    /**
     * Build a context string for LLM prompt injection.
     * Summarizes project knowledge in a compact format.
     */
    buildContext(maxTokens: number = 500): string {
        const parts: string[] = ['--- PROJECT MEMORY ---'];

        if (this.profile.name) {
            parts.push(`Project: ${this.profile.name} (${this.profile.type}, ${this.profile.framework})`);
        }
        parts.push(`Builds: ${this.profile.buildCount}, Language: ${this.profile.language}`);

        // High-confidence conventions
        const topConventions = this.profile.conventions
            .filter(c => c.confidence >= 0.7)
            .slice(0, 10);
        if (topConventions.length > 0) {
            parts.push('\nConventions:');
            for (const c of topConventions) {
                parts.push(`  - [${c.category}] ${c.rule}`);
            }
        }

        // Unresolved issues
        const openIssues = this.profile.issues.filter(i => !i.resolvedAt).slice(-5);
        if (openIssues.length > 0) {
            parts.push('\nKnown Issues:');
            for (const i of openIssues) {
                parts.push(`  - ${i.description}${i.file ? ` (${i.file})` : ''}`);
            }
        }

        // Preferences
        const prefEntries = Object.entries(this.profile.preferences);
        if (prefEntries.length > 0) {
            parts.push('\nPreferences:');
            for (const [k, v] of prefEntries.slice(0, 10)) {
                parts.push(`  - ${k}: ${v}`);
            }
        }

        let result = parts.join('\n');

        // Rough token estimation (1 token ≈ 4 chars)
        const maxChars = maxTokens * 4;
        if (result.length > maxChars) {
            result = result.substring(0, maxChars) + '\n... (truncated)';
        }

        return result;
    }

    /** Clear all project memory */
    clear(): void {
        this.profile = { ...DEFAULT_PROFILE, lastUpdated: Date.now() };
        this.save();
    }

    private loadProfile(): ProjectProfile {
        if (this.context) {
            const data = this.context.globalState.get('coTeam.projectProfile');
            return data ? { ...DEFAULT_PROFILE, ...data } : { ...DEFAULT_PROFILE };
        } else if (this.storagePath && fs.existsSync(this.storagePath)) {
            try {
                return JSON.parse(fs.readFileSync(this.storagePath, 'utf-8'));
            } catch {
                return { ...DEFAULT_PROFILE };
            }
        }
        return { ...DEFAULT_PROFILE };
    }

    private save(): void {
        if (this.context) {
            this.context.globalState.update('coTeam.projectProfile', this.profile);
        } else if (this.storagePath) {
            try {
                const dir = path.dirname(this.storagePath);
                if (!fs.existsSync(dir)) { fs.mkdirSync(dir, { recursive: true }); }
                fs.writeFileSync(this.storagePath, JSON.stringify(this.profile, null, 2), 'utf-8');
            } catch (err) {
                console.error('[ProjectMemory] Save failed:', err);
            }
        }
    }
}
