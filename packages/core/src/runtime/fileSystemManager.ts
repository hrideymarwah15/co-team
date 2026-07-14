/**
 * Smart File System Manager — Intelligent Workspace File Operations
 *
 * Capabilities:
 *   - Read/write/delete files with safe path validation
 *   - Recursive directory scanning with caching
 *   - Project structure detection (framework, language, entry points)
 *   - File content search with regex
 *   - Dependency graph extraction from imports
 *   - Content-addressed caching for repeated reads
 *
 * All paths are validated against the workspace root. No traversal allowed.
 */
import * as path from 'path';
import { getPlatformContext, IFileSystem, FileStat } from '../platform';

export interface FileEntry {
    name: string;
    relativePath: string;
    type: 'file' | 'directory';
    size?: number;
    extension?: string;
    lastModified?: number;
}

export interface DirectoryScan {
    root: string;
    entries: FileEntry[];
    totalFiles: number;
    totalDirs: number;
    filesByExtension: Record<string, number>;
    timestamp: number;
}

export interface ImportGraph {
    file: string;
    imports: Array<{ module: string; isRelative: boolean; symbols: string[] }>;
    exports: string[];
}

export interface ProjectStructure {
    type: 'node' | 'python' | 'go' | 'rust' | 'java' | 'unknown';
    framework: string;
    language: string;
    entryPoints: string[];
    configFiles: string[];
    sourceDirectories: string[];
    testDirectories: string[];
    totalSourceFiles: number;
}

// Cache for file contents
interface CacheEntry {
    content: string;
    timestamp: number;
    size: number;
}

const CACHE_TTL_MS = 30_000; // 30 seconds
const MAX_CACHE_ENTRIES = 100;
const MAX_FILE_SIZE = 1_000_000; // 1MB max readable file
const BINARY_EXTENSIONS = new Set([
    'png', 'jpg', 'jpeg', 'gif', 'ico', 'svg', 'webp', 'bmp',
    'woff', 'woff2', 'ttf', 'eot', 'otf',
    'mp3', 'mp4', 'wav', 'avi', 'mov',
    'zip', 'tar', 'gz', 'rar', '7z',
    'pdf', 'doc', 'docx', 'xls', 'xlsx',
    'exe', 'dll', 'so', 'dylib',
    'sqlite', 'db',
]);

const IGNORE_DIRS = new Set([
    'node_modules', '.git', 'out', 'dist', 'build', '.next', '.nuxt',
    '__pycache__', '.pytest_cache', 'venv', '.venv', 'env',
    'target', 'vendor', '.idea', '.vscode', 'coverage',
    '.turbo', '.cache', '.parcel-cache',
]);

export class FileSystemManager {
    private cache = new Map<string, CacheEntry>();
    private scanCache: DirectoryScan | undefined;
    private workspaceRoot: string;
    private fs: IFileSystem;

    constructor(workspaceRoot: string) {
        this.workspaceRoot = workspaceRoot;
        const ctx = getPlatformContext();
        if (!ctx?.fs) {
            throw new Error('Platform context not initialized. Call setPlatformContext() first.');
        }
        this.fs = ctx.fs;
    }

    // ── File Operations ──

    /** Read a file from the workspace. Returns empty string for binary files. */
    async readFile(relativePath: string): Promise<string> {
        const safe = this.sanitizePath(relativePath);
        const ext = path.extname(safe).slice(1).toLowerCase();

        if (BINARY_EXTENSIONS.has(ext)) {
            return `[binary file: ${safe}]`;
        }

        // Check cache
        const cached = this.cache.get(safe);
        if (cached && Date.now() - cached.timestamp < CACHE_TTL_MS) {
            return cached.content;
        }

        const fullPath = path.join(this.workspaceRoot, safe);
        const content = await this.fs.readFile(fullPath);

        // Don't cache huge files
        if (content.length <= MAX_FILE_SIZE) {
            this.setCache(safe, content);
        }

        return content;
    }

    /** Write a file to the workspace, creating parent directories as needed. */
    async writeFile(relativePath: string, content: string): Promise<boolean> {
        const safe = this.sanitizePath(relativePath);
        const fullPath = path.join(this.workspaceRoot, safe);

        // Create parent directory
        const parentDir = path.dirname(fullPath);
        await this.fs.createDirectory(parentDir);

        // Write
        await this.fs.writeFile(fullPath, content);

        // Invalidate cache
        this.cache.delete(safe);
        this.scanCache = undefined;

        return true;
    }

    /** Delete a file from the workspace. */
    async deleteFile(relativePath: string): Promise<boolean> {
        const safe = this.sanitizePath(relativePath);
        const fullPath = path.join(this.workspaceRoot, safe);

        try {
            await this.fs.stat(fullPath);
            await this.fs.delete(fullPath);
            this.cache.delete(safe);
            this.scanCache = undefined;
            return true;
        } catch {
            return false;
        }
    }

    /** Check if a file exists in the workspace. */
    async fileExists(relativePath: string): Promise<boolean> {
        const safe = this.sanitizePath(relativePath);
        const fullPath = path.join(this.workspaceRoot, safe);
        try {
            await this.fs.stat(fullPath);
            return true;
        } catch {
            return false;
        }
    }

    // ── Directory Scanning ──

    /** Scan the workspace directory structure. Cached for 30 seconds. */
    async scanDirectory(subPath?: string, recursive = true, maxDepth = 5): Promise<DirectoryScan> {
        if (!subPath && this.scanCache && Date.now() - this.scanCache.timestamp < CACHE_TTL_MS) {
            return this.scanCache;
        }

        const rootPath = subPath
            ? path.join(this.workspaceRoot, this.sanitizePath(subPath))
            : this.workspaceRoot;

        const entries: FileEntry[] = [];
        const filesByExtension: Record<string, number> = {};
        let totalFiles = 0;
        let totalDirs = 0;

        await this.walkDirectory(rootPath, '', entries, filesByExtension, recursive, 0, maxDepth);

        for (const e of entries) {
            if (e.type === 'file') { totalFiles++; }
            else { totalDirs++; }
        }

        const scan: DirectoryScan = {
            root: subPath || '.',
            entries,
            totalFiles,
            totalDirs,
            filesByExtension,
            timestamp: Date.now(),
        };

        if (!subPath) {
            this.scanCache = scan;
        }

        return scan;
    }

    // ── Project Intelligence ──

    /** Detect the project structure and type. */
    async detectProjectStructure(): Promise<ProjectStructure> {
        const scan = await this.scanDirectory();
        const files = scan.entries.filter(e => e.type === 'file').map(e => e.relativePath);

        const hasFile = (name: string) => files.some(f => f === name || f.endsWith('/' + name));
        const configFiles: string[] = [];
        const entryPoints: string[] = [];
        const sourceDirectories = new Set<string>();
        const testDirectories = new Set<string>();

        // Detect type
        let type: ProjectStructure['type'] = 'unknown';
        let framework = 'none';
        let language = 'unknown';

        if (hasFile('package.json')) {
            type = 'node';
            language = files.some(f => f.endsWith('.ts') || f.endsWith('.tsx')) ? 'typescript' : 'javascript';
            configFiles.push('package.json');

            if (hasFile('tsconfig.json')) { configFiles.push('tsconfig.json'); }
            if (hasFile('.env.example')) { configFiles.push('.env.example'); }
            if (hasFile('.gitignore')) { configFiles.push('.gitignore'); }

            // Framework detection
            if (hasFile('next.config.js') || hasFile('next.config.mjs') || hasFile('next.config.ts')) {
                framework = 'nextjs';
            } else if (hasFile('vite.config.ts') || hasFile('vite.config.js')) {
                framework = 'vite';
            } else if (hasFile('nuxt.config.ts')) {
                framework = 'nuxt';
            } else if (hasFile('angular.json')) {
                framework = 'angular';
            } else if (hasFile('svelte.config.js')) {
                framework = 'svelte';
            }
        } else if (hasFile('requirements.txt') || hasFile('pyproject.toml') || hasFile('setup.py')) {
            type = 'python';
            language = 'python';
            if (hasFile('requirements.txt')) { configFiles.push('requirements.txt'); }
        } else if (hasFile('go.mod')) {
            type = 'go';
            language = 'go';
            configFiles.push('go.mod');
        } else if (hasFile('Cargo.toml')) {
            type = 'rust';
            language = 'rust';
            configFiles.push('Cargo.toml');
        } else if (hasFile('pom.xml') || hasFile('build.gradle')) {
            type = 'java';
            language = 'java';
        }

        // Detect entry points
        const entryPatterns = ['index.ts', 'index.tsx', 'index.js', 'main.ts', 'app.ts', 'server.ts', 'extension.ts', 'main.py', 'app.py', 'main.go', 'main.rs'];
        for (const ep of entryPatterns) {
            for (const f of files) {
                if (f.endsWith(ep)) { entryPoints.push(f); }
            }
        }

        // Detect source and test directories
        for (const f of files) {
            const dir = path.dirname(f);
            if (dir === '.') { continue; }
            const topDir = dir.split('/')[0];
            if (['src', 'lib', 'app', 'pages', 'components', 'services', 'utils'].includes(topDir)) {
                sourceDirectories.add(topDir);
            }
            if (['test', 'tests', '__tests__', 'spec', 'specs', 'e2e', 'cypress'].includes(topDir)) {
                testDirectories.add(topDir);
            }
        }

        return {
            type,
            framework,
            language,
            entryPoints: entryPoints.slice(0, 10),
            configFiles,
            sourceDirectories: [...sourceDirectories],
            testDirectories: [...testDirectories],
            totalSourceFiles: scan.totalFiles,
        };
    }

    /** Extract import graph from a TypeScript/JavaScript file. */
    async extractImportGraph(relativePath: string): Promise<ImportGraph> {
        const content = await this.readFile(relativePath);
        const imports: ImportGraph['imports'] = [];
        const exports: string[] = [];

        // Parse imports
        const importRegex = /import\s+(?:(?:{([^}]+)}|(\w+))\s+from\s+)?['"]([^'"]+)['"]/g;
        let match: RegExpExecArray | null;
        while ((match = importRegex.exec(content)) !== null) {
            const symbols = match[1]
                ? match[1].split(',').map(s => s.trim().split(/\s+as\s+/)[0])
                : match[2] ? [match[2]] : [];
            const module = match[3];
            imports.push({
                module,
                isRelative: module.startsWith('.') || module.startsWith('/'),
                symbols,
            });
        }

        // Parse require()
        const requireRegex = /(?:const|let|var)\s+(?:{([^}]+)}|(\w+))\s*=\s*require\(['"]([^'"]+)['"]\)/g;
        while ((match = requireRegex.exec(content)) !== null) {
            const symbols = match[1]
                ? match[1].split(',').map(s => s.trim())
                : match[2] ? [match[2]] : [];
            imports.push({
                module: match[3],
                isRelative: match[3].startsWith('.'),
                symbols,
            });
        }

        // Parse exports
        const exportRegex = /export\s+(?:default\s+)?(?:class|function|const|let|var|interface|type|enum)\s+(\w+)/g;
        while ((match = exportRegex.exec(content)) !== null) {
            exports.push(match[1]);
        }

        return { file: relativePath, imports, exports };
    }

    /** Search file contents for a pattern. Returns matches with context. */
    async searchFiles(
        pattern: string | RegExp,
        options?: { include?: string; maxResults?: number; contextLines?: number }
    ): Promise<Array<{ file: string; line: number; text: string; context?: string }>> {
        const results: Array<{ file: string; line: number; text: string; context?: string }> = [];
        const maxResults = options?.maxResults || 30;
        const contextLines = options?.contextLines || 0;
        const regex = typeof pattern === 'string' ? new RegExp(pattern, 'gi') : pattern;

        const includeGlob = options?.include || '**/*.{ts,tsx,js,jsx,json,py,go,rs,css,html,md}';
        const files = await this.fs.findFiles(includeGlob);

        for (const file of files) {
            if (results.length >= maxResults) { break; }
            try {
                const content = await this.fs.readFile(file);
                const lines = content.split('\n');

                for (let i = 0; i < lines.length; i++) {
                    regex.lastIndex = 0;
                    if (regex.test(lines[i])) {
                        let context: string | undefined;
                        if (contextLines > 0) {
                            const start = Math.max(0, i - contextLines);
                            const end = Math.min(lines.length, i + contextLines + 1);
                            context = lines.slice(start, end).join('\n');
                        }
                        results.push({
                            file: path.relative(this.workspaceRoot, file),
                            line: i + 1,
                            text: lines[i].trim().substring(0, 200),
                            context,
                        });
                        if (results.length >= maxResults) { break; }
                    }
                }
            } catch { /* skip unreadable */ }
        }

        return results;
    }

    /**
     * Build a compact file tree string for LLM context.
     */
    async buildFileTree(maxDepth = 3): Promise<string> {
        const scan = await this.scanDirectory(undefined, true, maxDepth);
        const lines: string[] = [];

        // Group by directory
        const dirs = new Map<string, FileEntry[]>();
        for (const entry of scan.entries) {
            const dir = path.dirname(entry.relativePath);
            if (!dirs.has(dir)) { dirs.set(dir, []); }
            dirs.get(dir)!.push(entry);
        }

        for (const [dir, entries] of dirs) {
            if (dir !== '.') {
                lines.push(`${dir}/`);
            }
            for (const entry of entries.slice(0, 20)) {
                const indent = dir === '.' ? '  ' : '    ';
                const name = entry.type === 'directory' ? `${entry.name}/` : entry.name;
                lines.push(`${indent}${name}`);
            }
            if (entries.length > 20) {
                lines.push(`    ... +${entries.length - 20} more`);
            }
        }

        return lines.join('\n');
    }

    /** Clear all caches. */
    clearCache(): void {
        this.cache.clear();
        this.scanCache = undefined;
    }

    // ── Internal ──

    private sanitizePath(p: string): string {
        let normalized = path.normalize(p)
            .replace(/\\/g, '/')
            .replace(/^\/+/, '')
            .replace(/^\.\//, '');

        // Reject directory traversal
        if (normalized.includes('..')) {
            throw new Error(`Path traversal not allowed: ${p}`);
        }

        // Reject absolute paths
        if (path.isAbsolute(normalized)) {
            throw new Error(`Absolute paths not allowed: ${p}`);
        }

        return normalized;
    }

    private setCache(key: string, content: string): void {
        // Evict oldest entries if at capacity
        if (this.cache.size >= MAX_CACHE_ENTRIES) {
            const oldest = [...this.cache.entries()]
                .sort((a, b) => a[1].timestamp - b[1].timestamp)[0];
            if (oldest) { this.cache.delete(oldest[0]); }
        }

        this.cache.set(key, { content, timestamp: Date.now(), size: content.length });
    }

    private async walkDirectory(
        dirPath: string,
        relativePath: string,
        entries: FileEntry[],
        extCount: Record<string, number>,
        recursive: boolean,
        depth: number,
        maxDepth: number,
    ): Promise<void> {
        if (depth > maxDepth) { return; }

        let items: FileStat[];
        try {
            items = await this.fs.listDirectory(dirPath);
        } catch { return; }

        for (const item of items) {
            // Skip ignored directories and hidden files at depth 0
            if (IGNORE_DIRS.has(item.name)) { continue; }
            if (item.name.startsWith('.') && depth === 0 && item.type === 'directory') { continue; }

            const relPath = relativePath ? `${relativePath}/${item.name}` : item.name;

            if (item.type === 'directory') {
                entries.push({ name: item.name, relativePath: relPath, type: 'directory' });
                if (recursive) {
                    const subPath = path.join(dirPath, item.name);
                    await this.walkDirectory(subPath, relPath, entries, extCount, recursive, depth + 1, maxDepth);
                }
            } else if (item.type === 'file') {
                const ext = path.extname(item.name).slice(1).toLowerCase();
                entries.push({ name: item.name, relativePath: relPath, type: 'file', extension: ext });
                extCount[ext] = (extCount[ext] || 0) + 1;
            }
        }
    }
}
