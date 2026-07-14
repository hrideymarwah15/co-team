import * as fs from 'fs/promises';
import * as path from 'path';

export interface CoreFileInfo {
    path: string;
    relativePath: string;
    size: number;
    isDirectory: boolean;
}

/**
 * Helper to convert simple glob patterns to regex.
 */
function globToRegex(glob: string): RegExp {
    // Clean up glob pattern
    let p = glob.replace(/\\/g, '/');
    
    // Handle brace expansions like {ts,tsx}
    const braceRegex = /\{([^}]+)\}/g;
    let braceMatch;
    while ((braceMatch = braceRegex.exec(p)) !== null) {
        const choices = braceMatch[1].split(',').join('|');
        p = p.replace(braceMatch[0], `(${choices})`);
    }

    // Convert wildcards
    // Escape standard regex characters except * and ?
    p = p.replace(/[.+^${}()|[\]\\]/g, '\\$&');
    
    // Replace ** with a placeholder
    p = p.replace(/\*\*/g, '___ANYDIR___');
    // Replace * with placeholder
    p = p.replace(/\*/g, '___FILECHAR___');
    
    // Replace placeholders with regex
    p = p.replace(/___ANYDIR___/g, '.*');
    p = p.replace(/___FILECHAR___/g, '[^/]*');
    
    return new RegExp(`^${p}$`);
}

/**
 * Decoupled file system utility functions using native Node.js APIs
 */
export class CoreFS {
    /**
     * Recursively walks a directory and returns file details.
     */
    static async walk(
        dir: string,
        workspaceRoot: string,
        options?: { ignoreDirs?: Set<string>; ignoreExts?: Set<string>; maxDepth?: number },
        depth = 0
    ): Promise<CoreFileInfo[]> {
        const ignoreDirs = options?.ignoreDirs || new Set(['node_modules', '.git', 'out', 'dist', 'build', '.next']);
        const ignoreExts = options?.ignoreExts || new Set(['.png', '.jpg', '.jpeg', '.gif', '.ico', '.svg', '.woff', '.woff2', '.map', '.lock']);
        const maxDepth = options?.maxDepth ?? 8;

        if (depth > maxDepth) return [];

        let files: CoreFileInfo[] = [];
        try {
            const entries = await fs.readdir(dir, { withFileTypes: true });
            for (const entry of entries) {
                const fullPath = path.join(dir, entry.name);
                const relativePath = path.relative(workspaceRoot, fullPath).replace(/\\/g, '/');

                if (entry.isDirectory()) {
                    if (ignoreDirs.has(entry.name) || entry.name.startsWith('.')) {
                        continue;
                    }
                    // Add directory itself
                    files.push({
                        path: fullPath,
                        relativePath,
                        size: 0,
                        isDirectory: true
                    });
                    // Recurse
                    const subFiles = await this.walk(fullPath, workspaceRoot, options, depth + 1);
                    files.push(...subFiles);
                } else if (entry.isFile()) {
                    const ext = path.extname(entry.name).toLowerCase();
                    if (ignoreExts.has(ext)) {
                        continue;
                    }
                    try {
                        const stat = await fs.stat(fullPath);
                        files.push({
                            path: fullPath,
                            relativePath,
                            size: stat.size,
                            isDirectory: false
                        });
                    } catch (statErr) {
                        console.error(`[CoreFS] Failed to stat file ${fullPath}:`, statErr);
                    }
                }
            }
        } catch (err) {
            console.error(`[CoreFS] Failed to read directory ${dir}:`, err);
        }

        return files;
    }

    /**
     * Finds files matching an include pattern and optional exclude pattern.
     */
    static async findFiles(
        workspaceRoot: string,
        includePattern: string,
        excludePattern?: string,
        maxResults = 100
    ): Promise<string[]> {
        const allFiles = await this.walk(workspaceRoot, workspaceRoot);
        const includeRegex = globToRegex(includePattern);
        const excludeRegex = excludePattern ? globToRegex(excludePattern) : null;

        const matched: string[] = [];
        for (const file of allFiles) {
            if (file.isDirectory) continue;
            const relPath = file.relativePath;
            
            if (includeRegex.test(relPath)) {
                if (excludeRegex && excludeRegex.test(relPath)) {
                    continue;
                }
                matched.push(file.path);
                if (matched.length >= maxResults) {
                    break;
                }
            }
        }
        return matched;
    }

    /**
     * Safe path resolver: ensures path is contained within the workspace root.
     */
    static getSafePath(workspaceRoot: string, relativePath: string): string {
        const normalized = path.normalize(relativePath).replace(/\\/g, '/');
        if (normalized.includes('..') || path.isAbsolute(normalized)) {
            throw new Error(`Path traversal/absolute path not allowed: ${relativePath}`);
        }
        return path.join(workspaceRoot, normalized);
    }
}
