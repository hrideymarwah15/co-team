/**
 * Incremental Build Mode — Rebuild Only Changed Parts
 *
 * Tracks file hashes from previous builds. When a new build request comes in,
 * compares the new FILES_TO_CREATE against previous outputs and only writes files
 * that have actually changed. Saves time on incremental iterations.
 */
import * as crypto from 'crypto';
import * as path from 'path';
import * as fs from 'fs';

export interface FileHash {
    path: string;
    hash: string;
    lastModified: number;
    size: number;
}

export interface IncrementalResult {
    changed: string[];
    unchanged: string[];
    deleted: string[];
    added: string[];
    totalFiles: number;
    changedFiles: number;
}

export class IncrementalBuilder {
    private fileHashes: Map<string, FileHash> = new Map();
    private storagePath: string | undefined;
    private context: any;

    constructor(storagePathOrContext?: any) {
        if (typeof storagePathOrContext === 'string') {
            this.storagePath = path.join(storagePathOrContext, 'incremental_hashes.json');
        } else if (storagePathOrContext && storagePathOrContext.globalState) {
            this.context = storagePathOrContext;
        } else {
            this.storagePath = path.join(process.cwd(), '.coteam_incremental.json');
        }
        this.loadState();
    }

    /**
     * Compare new file blocks against previous build and return diff.
     * @param fileBlocks Map of file path → content from executor parsing
     */
    diff(fileBlocks: Map<string, string>): IncrementalResult {
        const changed: string[] = [];
        const unchanged: string[] = [];
        const added: string[] = [];
        const previousPaths = new Set(this.fileHashes.keys());

        for (const [filePath, content] of fileBlocks) {
            const newHash = this.hashContent(content);
            const prev = this.fileHashes.get(filePath);

            if (!prev) {
                added.push(filePath);
            } else if (prev.hash !== newHash) {
                changed.push(filePath);
            } else {
                unchanged.push(filePath);
            }

            previousPaths.delete(filePath);
        }

        // Files in previous build but not in new build
        const deleted = Array.from(previousPaths);

        return {
            changed,
            unchanged,
            deleted,
            added,
            totalFiles: fileBlocks.size,
            changedFiles: changed.length + added.length,
        };
    }

    /**
     * Update stored hashes after a successful build.
     * @param fileBlocks The file blocks that were written
     */
    updateHashes(fileBlocks: Map<string, string>): void {
        const now = Date.now();
        for (const [filePath, content] of fileBlocks) {
            this.fileHashes.set(filePath, {
                path: filePath,
                hash: this.hashContent(content),
                lastModified: now,
                size: content.length,
            });
        }
        this.saveState();
    }

    /**
     * Filter file blocks to only include changed/new files.
     * Returns a new Map containing only files that need writing.
     */
    filterChanged(fileBlocks: Map<string, string>): Map<string, string> {
        const result = this.diff(fileBlocks);
        const filtered = new Map<string, string>();

        for (const path of [...result.changed, ...result.added]) {
            const content = fileBlocks.get(path);
            if (content) {
                filtered.set(path, content);
            }
        }

        return filtered;
    }

    /** Get summary of last build */
    getLastBuildSummary(): string {
        if (this.fileHashes.size === 0) { return 'No previous build found.'; }

        const files = Array.from(this.fileHashes.values());
        const lastModified = Math.max(...files.map(f => f.lastModified));
        const totalSize = files.reduce((sum, f) => sum + f.size, 0);

        return `Previous build: ${files.length} files, ${(totalSize / 1024).toFixed(1)}KB, last modified ${new Date(lastModified).toLocaleString()}`;
    }

    /** Clear all stored hashes */
    clear(): void {
        this.fileHashes.clear();
        this.saveState();
    }

    private hashContent(content: string): string {
        return crypto.createHash('sha256').update(content).digest('hex').substring(0, 16);
    }

    private loadState(): void {
        if (this.context) {
            const data = this.context.globalState.get('coTeam.incrementalHashes');
            if (data) {
                this.fileHashes = new Map(data);
            }
        } else if (this.storagePath && fs.existsSync(this.storagePath)) {
            try {
                const data = JSON.parse(fs.readFileSync(this.storagePath, 'utf-8'));
                this.fileHashes = new Map(data);
            } catch (err) {
                console.error('[IncrementalBuilder] Failed to load state:', err);
            }
        }
    }

    private saveState(): void {
        if (this.context) {
            const data = Array.from(this.fileHashes.entries());
            this.context.globalState.update('coTeam.incrementalHashes', data);
        } else if (this.storagePath) {
            try {
                const data = Array.from(this.fileHashes.entries());
                const dir = path.dirname(this.storagePath);
                if (!fs.existsSync(dir)) { fs.mkdirSync(dir, { recursive: true }); }
                fs.writeFileSync(this.storagePath, JSON.stringify(data, null, 2), 'utf-8');
            } catch (err) {
                console.error('[IncrementalBuilder] Failed to save state:', err);
            }
        }
    }
}
