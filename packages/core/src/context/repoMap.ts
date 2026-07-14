/**
 * Repository Map Generator — Global AST Signature Map for the Workspace
 *
 * Competitive analysis (June 2026):
 *   Aider:  tree-sitter → directed symbol graph → PageRank → token-budgeted rendering
 *   Cursor: RAG pipeline → vector embeddings → cloud-based Turbopuffer search
 *   Cline:  On-demand agentic exploration (no pre-built map)
 *
 * Co-Team approach:
 *   TypeScript Compiler API (zero native deps) → import-graph in-degree ranking
 *   → token-budgeted rendering → mtime-based caching
 *
 * This module implements Phases A–D from the audit:
 *   A) Rich skeleton quality (modifiers, return types, enums, properties)
 *   B) Token-budgeted output (stop when budget reached)
 *   C) File importance scoring (simplified PageRank via import in-degree)
 *   D) mtime-based caching (skip re-parsing unchanged files)
 */
import * as path from 'path';
import * as fs from 'fs/promises';
import { existsSync, statSync } from 'fs';
import { CoreFS, CoreFileInfo } from '../core/fs';
import { Compressor } from './compressor';

interface CachedSkeleton {
    skeleton: string;
    mtime: number;
    imports: string[];  // relative paths this file imports
}

export class RepoMapGenerator {
    /** mtime-keyed cache: avoids re-parsing files that haven't changed */
    private cache: Map<string, CachedSkeleton> = new Map();

    constructor(private workspaceRoot: string) {}

    /**
     * Generate a token-budgeted, importance-ranked AST map of the workspace.
     *
     * @param maxTokens  Maximum approximate token budget for the output (default 1024)
     * @param maxFiles   Hard cap on number of files to scan (default 200)
     */
    async generate(maxTokens = 1024, maxFiles = 200): Promise<string> {
        if (!this.workspaceRoot || !existsSync(this.workspaceRoot)) {
            return '(no workspace root)';
        }

        try {
            const allFiles = await CoreFS.walk(this.workspaceRoot, this.workspaceRoot);
            const codeFiles = allFiles.filter(f => !f.isDirectory && this.isCodeFile(f.relativePath));

            // ── Phase 1: Parse skeletons and extract import edges (with caching) ──
            const parsed: { file: CoreFileInfo; skeleton: string; imports: string[] }[] = [];

            for (const file of codeFiles.slice(0, maxFiles)) {
                try {
                    const cached = this.cache.get(file.path);
                    let mtime: number;
                    try {
                        mtime = statSync(file.path).mtimeMs;
                    } catch {
                        continue;
                    }

                    // Cache hit: file hasn't changed
                    if (cached && cached.mtime === mtime) {
                        if (cached.skeleton.trim()) {
                            parsed.push({ file, skeleton: cached.skeleton, imports: cached.imports });
                        }
                        continue;
                    }

                    // Cache miss: parse the file
                    const content = await fs.readFile(file.path, 'utf-8');
                    const ext = path.extname(file.path);
                    const skeleton = Compressor.extractSkeleton(content, ext);
                    const imports = this.extractImportPaths(content, file.relativePath);

                    // Store in cache
                    this.cache.set(file.path, { skeleton, mtime, imports });

                    if (skeleton.trim()) {
                        parsed.push({ file, skeleton, imports });
                    }
                } catch {
                    // Skip unreadable files silently
                }
            }

            // ── Phase 2: Build import graph and compute in-degree scores ──
            const inDegree = new Map<string, number>();
            for (const entry of parsed) {
                // Ensure every file starts with 0
                if (!inDegree.has(entry.file.relativePath)) {
                    inDegree.set(entry.file.relativePath, 0);
                }
                for (const imp of entry.imports) {
                    inDegree.set(imp, (inDegree.get(imp) || 0) + 1);
                }
            }

            // ── Phase 3: Sort by importance ──
            // Priority order:
            //   1. Entry-point files (index, main, app, server) get a bonus
            //   2. Files with highest in-degree (most imported by others)
            //   3. Alphabetical tiebreaker
            parsed.sort((a, b) => {
                const scoreA = (inDegree.get(a.file.relativePath) || 0) + this.entryPointBonus(a.file.relativePath);
                const scoreB = (inDegree.get(b.file.relativePath) || 0) + this.entryPointBonus(b.file.relativePath);
                if (scoreB !== scoreA) return scoreB - scoreA;
                return a.file.relativePath.localeCompare(b.file.relativePath);
            });

            // ── Phase 4: Render with token budget ──
            const header = '=== REPO MAP ===';
            const lines: string[] = [header];
            let usedTokens = Compressor.tokens(header);

            for (const entry of parsed) {
                const fileHeader = `\n📄 ${entry.file.relativePath}:`;
                const indentedSkeleton = entry.skeleton
                    .split('\n')
                    .map(l => `  ${l}`)
                    .join('\n');
                const block = fileHeader + '\n' + indentedSkeleton;
                const blockTokens = Compressor.tokens(block);

                if (usedTokens + blockTokens > maxTokens) {
                    // If we haven't added anything yet, add a truncated version
                    if (lines.length <= 1) {
                        lines.push(block.substring(0, (maxTokens - usedTokens) * 4));
                    }
                    break;
                }

                lines.push(block);
                usedTokens += blockTokens;
            }

            return lines.join('\n');
        } catch (err: any) {
            console.error('[RepoMapGenerator] Failed to generate map:', err);
            return `(Failed to generate repository map: ${err.message})`;
        }
    }

    /**
     * Extract relative import paths from TS/JS source code.
     * Only extracts local relative imports (starting with ./ or ../).
     */
    private extractImportPaths(code: string, currentFileRelPath: string): string[] {
        const imports: string[] = [];
        const importRegex = /(?:import|from)\s+['"](\.[^'"]+)['"]/g;
        let match: RegExpExecArray | null;

        while ((match = importRegex.exec(code)) !== null) {
            const rawImport = match[1];
            const currentDir = path.dirname(currentFileRelPath);
            let resolved = path.posix.normalize(path.posix.join(currentDir, rawImport));

            // Resolve extension-less imports (TypeScript convention)
            if (!path.extname(resolved)) {
                // Try .ts, .tsx, .js, .jsx, /index.ts
                for (const ext of ['.ts', '.tsx', '.js', '.jsx']) {
                    if (this.cache.has(path.join(this.workspaceRoot, resolved + ext))) {
                        resolved = resolved + ext;
                        break;
                    }
                }
            }

            imports.push(resolved);
        }

        return imports;
    }

    /** Give entry-point files a ranking bonus so they appear first */
    private entryPointBonus(relativePath: string): number {
        const basename = path.basename(relativePath, path.extname(relativePath)).toLowerCase();
        const entryPoints = new Set(['index', 'main', 'app', 'server', 'extension', 'orchestrator', 'cli']);
        if (entryPoints.has(basename)) return 10;
        // Config files are also high-value context
        if (basename.includes('config') || basename.includes('types')) return 5;
        return 0;
    }

    private isCodeFile(relativePath: string): boolean {
        const ext = path.extname(relativePath).toLowerCase();
        const codeExtensions = new Set([
            '.ts', '.tsx', '.js', '.jsx', '.py', '.rs', '.go', '.java',
            '.cs', '.rb', '.php', '.swift', '.cpp', '.h', '.c'
        ]);
        return codeExtensions.has(ext);
    }
}
