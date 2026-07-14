import * as fs from 'fs/promises';
import * as path from 'path';
import { existsSync } from 'fs';
import { FileWritePolicy } from '../runtime/fileWritePolicy';
import { getWorkspaceRoot, showInfo, showWarning, showError } from '../platform';

export interface FileOperation {
    filePath: string;
    action: 'create' | 'edit' | 'delete';
    content: string;
}

export interface ExecutionResult {
    executed: boolean;
    files: FileOperation[];
    errors: string[];
    deleted: string[];
}

/**
 * Parses FILES_TO_CREATE and FILES_TO_DELETE from the executive output.
 * Writes/edits/deletes files in workspace.
 * Robust parsing handles markdown fences, varied whitespace, and edge cases.
 */
export class Executor {
    private fileWritePolicy: FileWritePolicy;

    constructor(private workspaceRoot?: string) {
        this.fileWritePolicy = new FileWritePolicy();
    }

    private getRootPath(): string {
        if (this.workspaceRoot) {
            return this.workspaceRoot;
        }
        return getWorkspaceRoot();
    }

    /**
     * Parse FILES_TO_CREATE from executive output and write files to workspace.
     */
    async execute(executiveOutput: string): Promise<ExecutionResult> {
        console.log('[Co-Team Executor] Starting file creation...');
        
        const rootPath = this.getRootPath();
        if (!rootPath || !existsSync(rootPath)) {
            const err = 'No workspace folder open or workspace folder does not exist. Cannot create files.';
            console.error('[Co-Team Executor] ' + err);
            await showError('Co-Team: ' + err);
            return { executed: false, files: [], errors: [err], deleted: [] };
        }

        console.log('[Co-Team Executor] Workspace root:', rootPath);
        
        const operations = this.parseFilesToCreate(executiveOutput);
        const deletions = this.parseFilesToDelete(executiveOutput);
        console.log('[Co-Team Executor] Parsed', operations.length, 'file operations,', deletions.length, 'deletions');

        if (operations.length === 0 && deletions.length === 0) {
            console.log('[Co-Team Executor] No FILES_TO_CREATE section found in executive output');
            const preview = executiveOutput.slice(0, 800);
            console.log('[Co-Team Executor] Output preview:', preview);
            return { executed: false, files: [], errors: ['No files found in output. Check executive response format.'], deleted: [] };
        }

        const errors: string[] = [];
        const created: string[] = [];
        const deleted: string[] = [];

        // Handle deletions first
        for (const filePath of deletions) {
            try {
                let cleaned = filePath.replace(/\\/g, '/').replace(/^\/+/, '').replace(/^\.\//, '');
                if (cleaned.includes('..') || !cleaned || cleaned === '/' || cleaned === '.') {
                    errors.push(`Skipped unsafe delete path: ${filePath}`);
                    continue;
                }
                const fullPath = path.join(rootPath, cleaned);
                try {
                    await fs.stat(fullPath);
                    await fs.unlink(fullPath);
                    deleted.push(cleaned);
                    console.log(`[Co-Team] ✓ Deleted file: ${cleaned}`);
                } catch {
                    errors.push(`File not found for deletion: ${cleaned}`);
                }
            } catch (err: any) {
                errors.push(`Failed to delete ${filePath}: ${err.message}`);
            }
        }

        for (const op of operations) {
            try {
                // Sanitize path: reject absolute paths and traversal
                let cleaned = op.filePath.replace(/\\/g, '/').replace(/^\/+/, '');
                cleaned = cleaned.replace(/^\.\//, '');
                if (cleaned.includes('..')) {
                    errors.push(`Skipped unsafe path: ${op.filePath}`);
                    continue;
                }
                if (!cleaned || cleaned === '/' || cleaned === '.') {
                    errors.push(`Skipped invalid path: ${op.filePath}`);
                    continue;
                }

                if (this.fileWritePolicy.isBlockedPath(cleaned)) {
                    errors.push(`Skipped sensitive file path: ${cleaned}`);
                    continue;
                }

                op.filePath = cleaned;

                const fullPath = path.join(rootPath, cleaned);

                const policyResult = this.fileWritePolicy.validate(cleaned, op.content, rootPath);
                if (!policyResult.allowed) {
                    errors.push(`File write policy blocked "${cleaned}": ${policyResult.reason}`);
                    continue;
                }

                const contentToWrite = policyResult.sanitizedContent || op.content;

                // Determine action for UI display
                if (existsSync(fullPath)) {
                    op.action = 'edit';
                } else {
                    op.action = 'create';
                }

                // Create parent directories
                const parentDir = path.dirname(fullPath);
                await fs.mkdir(parentDir, { recursive: true });

                // Write file to disk
                await fs.writeFile(fullPath, contentToWrite, 'utf-8');
                
                created.push(op.filePath);
                console.log(`[Co-Team] ✓ Created file: ${op.filePath} (${contentToWrite.length} chars)`);
            } catch (err: any) {
                errors.push(`Failed to write ${op.filePath}: ${err.message}`);
                console.error(`[Co-Team] ✗ Failed to create ${op.filePath}:`, err.message);
            }
        }

        console.log(`[Co-Team Executor] ✓ Execution complete. Created ${created.length} files.`);
        
        if (created.length > 0) {
            const fileList = created.length <= 5 ? created.join(', ') : `${created.slice(0, 5).join(', ')} +${created.length - 5} more`;
            await showInfo(
                `Co-Team: Created ${created.length} file(s): ${fileList}`,
                'Open Files'
            ).then((selection: string | undefined) => {
                if (selection === 'Open Files' && created.length > 0) {
                    // In VS Code adapter, this would open the file
                    console.log('[Executor] Open Files action selected for:', created[0]);
                }
            });
        }
        
        if (errors.length > 0) {
            await showWarning(
                `Co-Team: Created ${created.length} files with ${errors.length} error(s). Check Debug Console.`
            );
        }
        
        return { executed: true, files: operations, errors, deleted };
    }

    /**
     * Parse FILES_TO_DELETE section for file paths to remove.
     */
    private parseFilesToDelete(executiveOutput: string): string[] {
        const marker = /##\s*FILES_TO_DELETE/i;
        const markerMatch = marker.exec(executiveOutput);
        if (!markerMatch) { return []; }

        const section = executiveOutput.slice(markerMatch.index + markerMatch[0].length);
        const endMatch = section.match(/\n##\s/);
        const deleteSection = endMatch ? section.slice(0, endMatch.index) : section;

        const paths: string[] = [];
        const lines = deleteSection.split('\n');
        for (const line of lines) {
            const trimmed = line.replace(/^[-*•]\s*/, '').trim();
            // Match file paths like [path/to/file.ext] or just path/to/file.ext
            const bracketMatch = trimmed.match(/^\[([^\]]+)\]$/);
            const pathStr = bracketMatch ? bracketMatch[1] : trimmed;
            if (pathStr && /\.\w+$/.test(pathStr) && !pathStr.includes(' ')) {
                paths.push(pathStr);
            }
        }
        return paths;
    }

    /** Read a workspace file and return its contents */
    async readWorkspaceFile(filePath: string): Promise<string> {
        const rootPath = this.getRootPath();
        if (!rootPath) { return ''; }
        try {
            const fullPath = path.join(rootPath, filePath);
            return await fs.readFile(fullPath, 'utf-8');
        } catch { return ''; }
    }

    /**
     * Parse the [path] ... [path] ... format from FILES_TO_CREATE section.
     * Handles: markdown fences, varied whitespace, nested folders.
     */
    private parseFilesToCreate(executiveOutput: string): FileOperation[] {
        console.log('[Co-Team Executor] Parsing FILES_TO_CREATE section...');
        
        // Find the FILES_TO_CREATE section
        const marker = /##\s*FILES_TO_CREATE/i;
        const markerMatch = marker.exec(executiveOutput);
        if (!markerMatch) {
            console.log('[Co-Team Executor] No ## FILES_TO_CREATE marker found');
            // Try alternate marker patterns
            const altMarker = /FILES.TO.CREATE/i;
            const altMatch = altMarker.exec(executiveOutput);
            if (!altMatch) {
                // Last resort: try to find [path/file.ext] patterns anywhere
                return this.fallbackParse(executiveOutput);
            }
            // Use alt match position
            return this.extractFileBlocks(executiveOutput.slice(altMatch.index));
        }

        return this.extractFileBlocks(executiveOutput.slice(markerMatch.index + markerMatch[0].length));
    }

    /**
     * Extract [path] blocks from a section string.
     * Supports both [path/file.ext] bracket format and ### path/file.ext markdown heading format.
     */
    private extractFileBlocks(section: string): FileOperation[] {
        const operations: FileOperation[] = [];

        // Format 1: [path/to/file.ext] bracket style (canonical executive format)
        const fileBlockRegex = /\[([^\]]+\.[\w]+)\]\s*\n([\s\S]*?)(?=\n\s*\[[\w\-./]+\.[\w]+\]|$)/g;
        let match: RegExpExecArray | null;

        while ((match = fileBlockRegex.exec(section)) !== null) {
            const filePath = match[1].trim();
            let content = this.stripCodeFences(match[2]).trim();
            if (filePath && content.length > 5 && this.looksLikeCode(content, filePath)) {
                operations.push({ filePath, action: 'create', content });
                console.log('[Co-Team Executor] Parsed file:', filePath, `(${content.length} chars)`);
            } else if (filePath && content.length > 5) {
                console.warn('[Co-Team Executor] Skipped non-code block:', filePath);
            }
        }

        if (operations.length > 0) {
            console.log('[Co-Team Executor] Total files parsed:', operations.length);
            return operations;
        }

        // Format 2: ### path/to/file.ext markdown heading + ```lang\n...\n``` (Ollama output style)
        const mdOps = this.markdownHeadingParse(section);
        if (mdOps.length > 0) {
            console.log('[Co-Team Executor] Total files parsed (markdown headings):', mdOps.length);
            return mdOps;
        }

        // Format 3: line-by-line fallback
        return this.lineByLineParse(section);
    }

    /**
     * Parse ### path/file.ext heading + fenced code block format produced by Ollama/local models.
     * Example:
     *   ### packages/server/src/config/db.ts
     *   ```typescript
     *   export const db = ...
     *   ```
     */
    private markdownHeadingParse(section: string): FileOperation[] {
        const operations: FileOperation[] = [];
        // Match "### path/file.ext" (with optional leading ##) followed by a code fence
        const headingBlockRegex = /^#{1,4}\s+((?:[\w.][\w./-]*\/)?[\w.-]+\.[\w]+)\s*\n```[\w-]*\n([\s\S]*?)\n```/gm;
        let match: RegExpExecArray | null;
        while ((match = headingBlockRegex.exec(section)) !== null) {
            const filePath = match[1].trim();
            const content = match[2].trim();
            if (filePath && content.length > 5 && this.looksLikeCode(content, filePath)) {
                operations.push({ filePath, action: 'create', content });
                console.log('[Co-Team Executor] Parsed file (md heading):', filePath, `(${content.length} chars)`);
            }
        }
        return operations;
    }

    /**
     * Line-by-line parsing fallback for tricky formatting.
     */
    private lineByLineParse(section: string): FileOperation[] {
        const operations: FileOperation[] = [];
        const lines = section.split('\n');
        let currentFile: string | null = null;
        let currentContent: string[] = [];
        let inCodeFence = false;

        for (const line of lines) {
            // Detect [path/file.ext] markers
            const pathMatch = line.match(/^\s*\[([^\]]+\.[\w]+)\]\s*$/);
            
            if (pathMatch && !inCodeFence) {
                // Save previous file if any
                if (currentFile && currentContent.length > 0) {
                    const content = this.stripCodeFences(currentContent.join('\n')).trim();
                    if (content.length > 5) {
                        operations.push({ filePath: currentFile, action: 'create', content });
                    }
                }
                currentFile = pathMatch[1].trim();
                currentContent = [];
                continue;
            }

            // Track code fences to avoid false positive path matches inside code
            if (line.trim().startsWith('```')) {
                inCodeFence = !inCodeFence;
            }

            if (currentFile) {
                currentContent.push(line);
            }
        }

        // Don't forget the last file
        if (currentFile && currentContent.length > 0) {
            const content = this.stripCodeFences(currentContent.join('\n')).trim();
            if (content.length > 5) {
                operations.push({ filePath: currentFile, action: 'create', content });
            }
        }

        return operations;
    }

    /**
     * Fallback: scan entire output for [file.ext] patterns or ### heading blocks when no section marker found.
     */
    private fallbackParse(output: string): FileOperation[] {
        console.log('[Co-Team Executor] Using fallback parser...');
        // Try markdown heading format first (common in Ollama output)
        const mdOps = this.markdownHeadingParse(output);
        if (mdOps.length > 0) { return mdOps; }
        return this.lineByLineParse(output);
    }

    /**
     * Strip markdown code fences (```language ... ```) from content.
     */
    private stripCodeFences(content: string): string {
        // Remove opening fence: ```typescript, ```json, ```js, etc.
        let cleaned = content.replace(/^```[\w\-]*\s*\n?/gm, '');
        // Remove closing fence
        cleaned = cleaned.replace(/\n?```\s*$/gm, '');
        // Also handle triple-backtick lines in the middle (nested fences)
        cleaned = cleaned.replace(/^```\s*$/gm, '');
        return cleaned;
    }

    /**
     * Heuristic: does this content look like actual code/config rather than a description?
     */
    private looksLikeCode(content: string, filePath: string): boolean {
        const ext = filePath.split('.').pop()?.toLowerCase() || '';
        
        // JSON files
        if (ext === 'json') {
            return content.trim().startsWith('{') || content.trim().startsWith('[');
        }
        
        // Markdown files — anything goes
        if (ext === 'md') { return true; }
        
        // Config files (gitignore, env, etc.)
        if (filePath.startsWith('.') || ext === 'env' || ext === 'example') { return true; }
        
        // Shell scripts
        if (ext === 'sh' || ext === 'bash') { return true; }
        
        // HTML/CSS
        if (ext === 'html' || ext === 'css' || ext === 'scss') { return true; }
        
        // For code files: check for common code patterns
        const codeSignals = [
            /^import\s/m, /^export\s/m, /^const\s/m, /^let\s/m, /^function\s/m,
            /^class\s/m, /^interface\s/m, /^type\s/m, /^from\s/m,
            /^def\s/m, /^async\s/m, /^return\s/m, /^if\s*\(/m,
            /require\(/, /module\.exports/, /=>/,
            /^<\w/m, // JSX/HTML
        ];
        
        return codeSignals.some(p => p.test(content));
    }
}