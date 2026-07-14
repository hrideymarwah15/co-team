import * as path from 'path';
import * as fs from 'fs/promises';
import { existsSync } from 'fs';
import { minimatch } from 'minimatch';
import { getWorkspaceRoot } from '../platform';

export interface FileInfo {
    path: string;
    relativePath: string;
    language: string;
    size: number;
    snippet?: string;
}

export interface WorkspaceContext {
    rootPath: string;
    structure: string;
    relevantFiles: FileInfo[];
    projectType: string;
    languages: string[];
    rules?: string;
}

const IGNORE_DIRS = new Set([
    'node_modules', '.git', 'out', 'dist', 'build', '.next', '__pycache__',
    '.venv', 'coverage', '.cache', '.turbo', '.svelte-kit', '.output',
]);
const IGNORE_EXTS = new Set([
    '.png', '.jpg', '.jpeg', '.gif', '.ico', '.svg', '.woff', '.woff2',
    '.ttf', '.eot', '.map', '.lock', '.min.js', '.min.css',
]);
const MAX_FILE_SIZE = 100_000;
const MAX_FILES = 50;
const MAX_SNIPPET = 3000;
const MAX_CONCURRENT_READS = 5; // Limit concurrent snippet reads

export class WorkspaceScanner {
    private cache: WorkspaceContext | undefined;
    private cacheTime = 0;
    private readonly cacheTTL = 30_000;

    constructor(private workspaceRoot?: string) {}

    private getRootPath(): string {
        if (this.workspaceRoot) {
            return this.workspaceRoot;
        }
        // Use platform abstraction for workspace root
        return getWorkspaceRoot();
    }

    async scan(task?: string): Promise<WorkspaceContext> {
        const now = Date.now();
        if (this.cache && now - this.cacheTime < this.cacheTTL) {
            // Re-score relevance if task changed
            if (task && this.cache.relevantFiles.length > 0) {
                this.cache.relevantFiles = this.scoreRelevance(this.cache.relevantFiles, task);
            }
            return this.cache;
        }

        const rootPath = this.getRootPath();
        if (!rootPath || !existsSync(rootPath)) {
            return { rootPath: '', structure: '(no workspace open)', relevantFiles: [], projectType: 'unknown', languages: [] };
        }

        const allFiles: FileInfo[] = [];
        await this.walkDir(rootPath, rootPath, allFiles);

        const projectType = this.detectProject(allFiles);
        const languages = [...new Set(allFiles.map(f => f.language).filter(Boolean))];
        const structure = this.buildTree(allFiles, rootPath);
        const relevantFiles = task ? this.scoreRelevance(allFiles, task).slice(0, MAX_FILES) : allFiles.slice(0, MAX_FILES);

        // Read snippets in controlled parallelism
        await this.loadSnippets(relevantFiles);
        
        // Load rules from .coteam/rules/*.mdc
        const rules = await this.loadMdcRules(rootPath, relevantFiles);

        this.cache = { rootPath, structure, relevantFiles, projectType, languages, rules };
        this.cacheTime = now;
        return this.cache;
    }

    private async loadSnippets(relevantFiles: FileInfo[]): Promise<void> {
        const fileChunks = this.chunkArray(relevantFiles.slice(0, 15), MAX_CONCURRENT_READS);
        for (const chunk of fileChunks) {
            const readFilePromises = chunk.map(async (file) => {
                try {
                    const content = await this.readFile(file.path);
                    file.snippet = content.slice(0, MAX_SNIPPET);
                } catch (error) {
                    console.error(`Failed to read file snippet for ${file.path}:`, error);
                }
            });
            await Promise.all(readFilePromises);
        }
    }

    private chunkArray<T>(array: T[], chunkSize: number): T[][] {
        const result: T[][] = [];
        for (let i = 0; i < array.length; i += chunkSize) {
            result.push(array.slice(i, i + chunkSize));
        }
        return result;
    }

    private async loadMdcRules(rootPath: string, relevantFiles: FileInfo[]): Promise<string | undefined> {
        const rulesDir = path.join(rootPath, '.coteam', 'rules');
        if (!existsSync(rulesDir)) return undefined;

        try {
            const files = await fs.readdir(rulesDir);
            const mdcFiles = files.filter(f => f.endsWith('.mdc'));
            if (mdcFiles.length === 0) return undefined;

            let combinedRules = '';
            const relevantPaths = relevantFiles.map(f => f.relativePath);

            for (const file of mdcFiles) {
                const content = await fs.readFile(path.join(rulesDir, file), 'utf-8');
                
                // Parse rudimentary YAML frontmatter
                const frontmatterMatch = content.match(/^---\n([\s\S]*?)\n---/);
                let description = path.basename(file, '.mdc');
                let globs: string[] = [];
                let alwaysApply = false;
                let body = content;

                if (frontmatterMatch) {
                    const frontmatter = frontmatterMatch[1];
                    body = content.slice(frontmatterMatch[0].length).trim();
                    
                    const descMatch = frontmatter.match(/description:\s*(.*)/);
                    if (descMatch) description = descMatch[1].trim();

                    const alwaysMatch = frontmatter.match(/alwaysApply:\s*(true|false)/i);
                    if (alwaysMatch) alwaysApply = alwaysMatch[1].toLowerCase() === 'true';

                    const globsMatch = frontmatter.match(/globs:\s*\[(.*?)\]/);
                    if (globsMatch) {
                        globs = globsMatch[1].split(',')
                            .map(g => g.trim().replace(/^["']|["']$/g, ''))
                            .filter(Boolean);
                    }
                }

                // Check if this rule applies
                let applies = alwaysApply;
                if (!applies && globs.length > 0) {
                    for (const relPath of relevantPaths) {
                        if (globs.some(g => minimatch(relPath, g))) {
                            applies = true;
                            break;
                        }
                    }
                }

                if (applies) {
                    combinedRules += `\n### Rule: ${description}\n${body}\n`;
                }
            }
            
            return combinedRules.trim() || undefined;
        } catch (error) {
            console.error(`[WorkspaceScanner] Failed to load .mdc rules:`, error);
            return undefined;
        }
    }

    invalidate() { this.cache = undefined; }

    async readFile(filePath: string): Promise<string> {
        try {
            return await fs.readFile(filePath, 'utf-8');
        } catch (error) {
            console.error(`Failed to read file ${filePath}:`, error);
            return '';
        }
    }

    private async walkDir(dirPath: string, rootPath: string, files: FileInfo[], depth = 0): Promise<void> {
        if (depth > 7 || files.length > 300) { return; }
        try {
            const entries = await fs.readdir(dirPath, { withFileTypes: true });
            for (const entry of entries) {
                const name = entry.name;
                if (name.startsWith('.') && name !== '.env.example') { continue; }
                if (IGNORE_DIRS.has(name)) { continue; }
                
                const childPath = path.join(dirPath, name);
                if (entry.isDirectory()) {
                    await this.walkDir(childPath, rootPath, files, depth + 1);
                } else if (entry.isFile()) {
                    const ext = path.extname(name).toLowerCase();
                    if (IGNORE_EXTS.has(ext)) { continue; }
                    try {
                        const stat = await fs.stat(childPath);
                        if (stat.size > MAX_FILE_SIZE) { continue; }
                        files.push({
                            path: childPath,
                            relativePath: path.relative(rootPath, childPath).replace(/\\/g, '/'),
                            language: this.extLang(ext),
                            size: stat.size,
                        });
                    } catch (error) {
                        console.error(`Failed to stat file ${childPath}:`, error);
                    }
                }
            }
        } catch (error) {
            console.error(`Failed to read directory ${dirPath}:`, error);
        }
    }

    private detectProject(files: FileInfo[]): string {
        const names = new Set(files.map(f => path.basename(f.path)));
        const paths = files.map(f => f.relativePath);
        if (names.has('package.json')) {
            if (paths.some(p => p.includes('next.config'))) { return 'nextjs'; }
            if (paths.some(p => p.includes('vite.config'))) { return 'vite'; }
            if (paths.some(p => p.endsWith('.tsx'))) { return 'react-ts'; }
            return 'node';
        }
        if (names.has('pyproject.toml') || names.has('requirements.txt')) { return 'python'; }
        if (names.has('Cargo.toml')) { return 'rust'; }
        if (names.has('go.mod')) { return 'go'; }
        if (names.has('pom.xml')) { return 'java'; }
        return 'unknown';
    }

    private buildTree(files: FileInfo[], rootPath: string): string {
        const dirs = new Set<string>();
        const lines: string[] = [];
        for (const f of files.slice(0, 60)) {
            const parts = f.relativePath.split('/');
            for (let i = 1; i < parts.length; i++) {
                const dp = parts.slice(0, i).join('/');
                if (!dirs.has(dp)) { dirs.add(dp); lines.push('  '.repeat(i - 1) + parts[i - 1] + '/'); }
            }
            lines.push('  '.repeat(parts.length - 1) + parts[parts.length - 1]);
        }
        return lines.join('\n');
    }

    private scoreRelevance(files: FileInfo[], task: string): FileInfo[] {
        const kw = task.toLowerCase().split(/\s+/).filter(w => w.length > 2);
        return files
            .map(f => {
                let score = 0;
                const lp = f.relativePath.toLowerCase();
                for (const k of kw) { if (lp.includes(k)) { score += 10; } }
                if (lp === 'package.json' || lp === 'tsconfig.json') { score += 5; }
                if (lp.includes('index') || lp.includes('main') || lp.includes('app')) { score += 3; }
                if (lp.includes('config') || lp.includes('env')) { score += 2; }
                if (lp.includes('test') || lp.includes('spec')) { score -= 2; }
                if (['.ts', '.tsx', '.js', '.jsx', '.py', '.rs', '.go'].some(e => f.path.endsWith(e))) { score += 2; }
                return { f, score };
            })
            .sort((a, b) => b.score - a.score)
            .map(x => x.f);
    }

    private extLang(ext: string): string {
        const m: Record<string, string> = {
            '.ts': 'typescript', '.tsx': 'tsx', '.js': 'javascript', '.jsx': 'jsx',
            '.py': 'python', '.rs': 'rust', '.go': 'go', '.java': 'java',
            '.cs': 'csharp', '.rb': 'ruby', '.php': 'php', '.swift': 'swift',
            '.css': 'css', '.scss': 'scss', '.html': 'html', '.json': 'json',
            '.yaml': 'yaml', '.yml': 'yaml', '.md': 'markdown', '.sql': 'sql',
            '.sh': 'shell', '.vue': 'vue', '.svelte': 'svelte',
        };
        return m[ext] || ext.slice(1);
    }
}