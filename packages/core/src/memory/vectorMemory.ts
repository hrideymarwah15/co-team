/**
 * Vector Memory Store — Code-Specific RAG with Hybrid Search (BM25 + Embeddings)
 *
 * Indexes code chunks (functions, classes, interfaces, methods) for semantic retrieval:
 *   - Vector embeddings via Ollama (nomic-embed-text) for semantic similarity
 *   - BM25 keyword ranking for precise term matching
 *   - Hybrid search: weighted combination of both scores
 *   - better-sqlite3 for persistent, zero-cloud-dependency storage
 *   - Incremental re-indexing based on file mtime
 *   - DB-based warm start: rebuilds BM25 from stored chunks on restart
 *
 * Distinct from SqliteMemoryProxy which handles general memories (facts, rules, decisions).
 * This module handles CODE-specific retrieval for RAG-augmented perception.
 */

import Database from 'better-sqlite3';
import * as ts from 'typescript';
import * as path from 'path';
import * as fs from 'fs';
import { BM25Engine } from '../core/bm25';
import { CoreFS } from '../core/fs';

// ── Type Definitions ──

export interface CodeChunk {
    id: string;
    filePath: string;
    symbolName: string;
    kind: 'function' | 'class' | 'interface' | 'enum' | 'method' | 'property' | 'type' | 'variable';
    content: string;
    signature: string;
    startLine: number;
    endLine: number;
    embedding: number[];
    mtime: number;
}

export interface HybridSearchResult {
    chunk: CodeChunk;
    bm25Score: number;
    vectorScore: number;
    combinedScore: number;
}

// ── VectorMemoryStore ──

export class VectorMemoryStore {
    private db: Database.Database;
    private bm25: BM25Engine = new BM25Engine();
    private embeddingCache: Map<string, number[]> = new Map();
    private indexedFiles: Map<string, number> = new Map();

    constructor(dbPath: string) {
        const dir = path.dirname(dbPath);
        if (!fs.existsSync(dir)) {
            fs.mkdirSync(dir, { recursive: true });
        }
        this.db = new Database(dbPath);
        this.initializeDB();
        this.warmStartFromDB();
    }

    private initializeDB(): void {
        this.db.exec(`
            CREATE TABLE IF NOT EXISTS code_chunks (
                id TEXT PRIMARY KEY,
                filePath TEXT NOT NULL,
                symbolName TEXT NOT NULL,
                kind TEXT NOT NULL,
                content TEXT NOT NULL,
                signature TEXT NOT NULL,
                startLine INTEGER NOT NULL,
                endLine INTEGER NOT NULL,
                embedding TEXT NOT NULL,
                mtime INTEGER NOT NULL
            )
        `);
        this.db.exec(`CREATE INDEX IF NOT EXISTS idx_chunks_file ON code_chunks(filePath)`);
        this.db.exec(`CREATE INDEX IF NOT EXISTS idx_chunks_symbol ON code_chunks(symbolName)`);
    }

    /**
     * Warm start: rebuild BM25 index and indexedFiles map from stored DB data.
     * Avoids full re-index on extension restart.
     */
    private warmStartFromDB(): void {
        try {
            // Rebuild indexedFiles map
            const fileStmt = this.db.prepare(
                `SELECT filePath, MAX(mtime) as mtime FROM code_chunks GROUP BY filePath`
            );
            const fileRows = fileStmt.all() as Array<{ filePath: string; mtime: number }>;
            for (const row of fileRows) {
                this.indexedFiles.set(row.filePath, row.mtime);
            }

            // Rebuild BM25 index
            const chunkStmt = this.db.prepare(
                `SELECT id, symbolName, kind, signature, filePath FROM code_chunks`
            );
            const chunkRows = chunkStmt.all() as Array<{
                id: string; symbolName: string; kind: string;
                signature: string; filePath: string;
            }>;
            for (const row of chunkRows) {
                const bm25Text = `${row.symbolName} ${row.kind} ${row.signature} ${row.filePath}`;
                this.bm25.addDocument(row.id, bm25Text);
            }

            console.log(
                `[VectorMemory] Warm start: ${this.indexedFiles.size} files, ${chunkRows.length} chunks loaded from DB`
            );
        } catch (err: unknown) {
            const msg = err instanceof Error ? err.message : String(err);
            console.warn('[VectorMemory] Warm start failed (fresh DB):', msg);
        }
    }

    /**
     * Index a single code file: extract chunks, generate embeddings, store in DB + BM25.
     * Skips files that haven't changed since last indexing (mtime check).
     */
    async indexFile(filePath: string, content: string, mtime: number): Promise<void> {
        // Check if file needs re-indexing
        const lastMtime = this.indexedFiles.get(filePath);
        if (lastMtime && lastMtime === mtime) {
            return; // No changes, skip
        }

        // Remove old chunks for this file before re-indexing
        this.removeFileChunks(filePath);

        // Extract code chunks using TypeScript Compiler API
        const chunks = this.extractChunks(content, filePath);

        for (const chunk of chunks) {
            chunk.mtime = mtime;

            // Generate embedding via Ollama
            const embedding = await this.getEmbedding(chunk.content);
            if (embedding.length === 0) continue; // Skip if Ollama unavailable

            chunk.embedding = embedding;
            this.embeddingCache.set(chunk.id, embedding);

            // Store in SQLite
            const stmt = this.db.prepare(`
                INSERT INTO code_chunks
                    (id, filePath, symbolName, kind, content, signature, startLine, endLine, embedding, mtime)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            `);
            stmt.run(
                chunk.id,
                chunk.filePath,
                chunk.symbolName,
                chunk.kind,
                chunk.content,
                chunk.signature,
                chunk.startLine,
                chunk.endLine,
                JSON.stringify(embedding),
                chunk.mtime
            );

            // Add to BM25 index
            const bm25Text = `${chunk.symbolName} ${chunk.kind} ${chunk.signature} ${chunk.filePath}`;
            this.bm25.addDocument(chunk.id, bm25Text);
        }

        this.indexedFiles.set(filePath, mtime);
    }

    /**
     * Index all code files in the workspace.
     * Returns the number of files successfully indexed.
     */
    async indexWorkspace(workspaceRoot: string, maxFiles = 200): Promise<number> {
        const allFiles = await CoreFS.walk(workspaceRoot, workspaceRoot);
        const codeFiles = allFiles.filter(
            f => !f.isDirectory && this.isCodeFile(f.relativePath)
        );

        let indexedCount = 0;
        for (const file of codeFiles.slice(0, maxFiles)) {
            try {
                const mtime = fs.statSync(file.path).mtimeMs;
                const content = await fs.promises.readFile(file.path, 'utf-8');
                await this.indexFile(file.relativePath, content, mtime);
                indexedCount++;
            } catch {
                // Skip unreadable files silently
            }
        }
        return indexedCount;
    }

    /**
     * Hybrid search: combines BM25 keyword ranking + vector cosine similarity.
     * Falls back gracefully if Ollama is unavailable (BM25-only).
     *
     * @param query       Search query string
     * @param limit       Maximum number of results (default 10)
     * @param bm25Weight  Weight for BM25 score (default 0.4)
     * @param vectorWeight Weight for vector similarity score (default 0.6)
     */
    async hybridSearch(
        query: string,
        limit: number = 10,
        bm25Weight: number = 0.4,
        vectorWeight: number = 0.6
    ): Promise<HybridSearchResult[]> {
        // BM25 keyword search
        const bm25Results = this.bm25.topN(query, limit * 3);
        const bm25Map = new Map(bm25Results.map(r => [r.docId, r.score]));

        // Vector embedding search
        const queryEmbedding = await this.getEmbedding(query);
        if (queryEmbedding.length === 0 && bm25Results.length === 0) {
            return [];
        }

        // Get all chunks from DB and score each
        const stmt = this.db.prepare(`SELECT * FROM code_chunks`);
        const rows = stmt.all() as any[];

        const results: HybridSearchResult[] = rows.map(row => {
            const bm25Score = bm25Map.get(row.id) || 0;
            let vectorScore = 0;

            if (queryEmbedding.length > 0) {
                const chunkEmb = JSON.parse(row.embedding) as number[];
                if (chunkEmb.length > 0) {
                    vectorScore = this.cosineSimilarity(queryEmbedding, chunkEmb);
                }
            }

            const combinedScore = bm25Score * bm25Weight + vectorScore * vectorWeight;

            return {
                chunk: {
                    id: row.id,
                    filePath: row.filePath,
                    symbolName: row.symbolName,
                    kind: row.kind,
                    content: row.content,
                    signature: row.signature,
                    startLine: row.startLine,
                    endLine: row.endLine,
                    embedding: JSON.parse(row.embedding) as number[],
                    mtime: row.mtime
                },
                bm25Score,
                vectorScore,
                combinedScore
            };
        });

        // Sort by combined score descending, return top N
        results.sort((a, b) => b.combinedScore - a.combinedScore);
        return results.slice(0, limit);
    }

    /**
     * BM25-only keyword search (fast, no embedding needed).
     * Useful as a fallback when Ollama is unavailable.
     */
    keywordSearch(query: string, limit: number = 10): HybridSearchResult[] {
        const bm25Results = this.bm25.topN(query, limit);

        return bm25Results.map(r => {
            const stmt = this.db.prepare(`SELECT * FROM code_chunks WHERE id = ?`);
            const row = stmt.get(r.docId) as any;
            if (!row) return null;

            return {
                chunk: {
                    id: row.id,
                    filePath: row.filePath,
                    symbolName: row.symbolName,
                    kind: row.kind,
                    content: row.content,
                    signature: row.signature,
                    startLine: row.startLine,
                    endLine: row.endLine,
                    embedding: JSON.parse(row.embedding) as number[],
                    mtime: row.mtime
                },
                bm25Score: r.score,
                vectorScore: 0,
                combinedScore: r.score
            };
        }).filter((r): r is HybridSearchResult => r !== null);
    }

    /** Get the number of indexed chunks. */
    getChunkCount(): number {
        const stmt = this.db.prepare(`SELECT COUNT(*) as count FROM code_chunks`);
        const row = stmt.get() as any;
        return row?.count || 0;
    }

    /** Get the number of indexed files. */
    getFileCount(): number {
        return this.indexedFiles.size;
    }

    // ────────────────────────────────────────────────────
    //  Private: Chunk Management
    // ────────────────────────────────────────────────────

    private removeFileChunks(filePath: string): void {
        // Remove from BM25 index
        const stmt = this.db.prepare(`SELECT id FROM code_chunks WHERE filePath = ?`);
        const rows = stmt.all(filePath) as any[];
        for (const row of rows) {
            this.bm25.removeDocument(row.id);
            this.embeddingCache.delete(row.id);
        }

        // Remove from DB
        const deleteStmt = this.db.prepare(`DELETE FROM code_chunks WHERE filePath = ?`);
        deleteStmt.run(filePath);
    }

    // ────────────────────────────────────────────────────
    //  Private: Embedding Generation
    // ────────────────────────────────────────────────────

    private async getEmbedding(text: string): Promise<number[]> {
        // Check embedding cache first
        const cacheKey = `emb:${this.simpleHash(text)}`;
        const cached = this.embeddingCache.get(cacheKey);
        if (cached) return cached;

        try {
            const response = await fetch('http://localhost:11434/api/embeddings', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    model: 'nomic-embed-text',
                    prompt: text
                })
            });
            const data: any = await response.json();
            const embedding: number[] = data.embedding || [];
            if (embedding.length > 0) {
                this.embeddingCache.set(cacheKey, embedding);
            }
            return embedding;
        } catch (e) {
            console.warn('[VectorMemory] Failed to get embedding from Ollama:', e);
            return [];
        }
    }

    private cosineSimilarity(vecA: number[], vecB: number[]): number {
        let dot = 0;
        let normA = 0;
        let normB = 0;
        for (let i = 0; i < vecA.length; i++) {
            dot += vecA[i] * vecB[i];
            normA += vecA[i] * vecA[i];
            normB += vecB[i] * vecB[i];
        }
        if (normA === 0 || normB === 0) return 0;
        return dot / (Math.sqrt(normA) * Math.sqrt(normB));
    }

    private simpleHash(text: string): string {
        let hash = 0;
        for (let i = 0; i < text.length; i++) {
            hash = ((hash << 5) - hash) + text.charCodeAt(i);
            hash |= 0; // Convert to 32-bit integer
        }
        return hash.toString(36);
    }

    // ────────────────────────────────────────────────────
    //  Private: AST Chunk Extraction
    // ────────────────────────────────────────────────────

    private extractChunks(content: string, filePath: string): CodeChunk[] {
        const sourceFile = ts.createSourceFile(filePath, content, ts.ScriptTarget.Latest, true);
        const chunks: CodeChunk[] = [];

        // ── Helper: extract modifier keywords ──
        function extractModifiers(node: ts.Node): string[] {
            const mods: string[] = [];
            const modifiers = (node as any).modifiers as ts.NodeArray<ts.ModifierLike> | undefined;
            if (!modifiers) return mods;
            for (const m of modifiers) {
                switch (m.kind) {
                    case ts.SyntaxKind.ExportKeyword:    mods.push('export'); break;
                    case ts.SyntaxKind.StaticKeyword:    mods.push('static'); break;
                    case ts.SyntaxKind.AsyncKeyword:     mods.push('async'); break;
                    case ts.SyntaxKind.PrivateKeyword:   mods.push('private'); break;
                    case ts.SyntaxKind.ProtectedKeyword: mods.push('protected'); break;
                    case ts.SyntaxKind.PublicKeyword:    mods.push('public'); break;
                    case ts.SyntaxKind.AbstractKeyword:  mods.push('abstract'); break;
                    case ts.SyntaxKind.ReadonlyKeyword:  mods.push('readonly'); break;
                }
            }
            return mods;
        }

        // ── Visitor: walk AST and extract code chunks ──
        function visit(node: ts.Node): void {
            // ── ClassDeclaration ──
            if (ts.isClassDeclaration(node) && node.name) {
                const name = node.name.text;
                const start = node.getStart(sourceFile);
                const end = node.getEnd();
                if (start >= end) return;

                const codeText = content.substring(start, Math.min(end, start + 2000));
                const lineStart = sourceFile.getLineAndCharacterOfPosition(start).line + 1;
                const lineEnd = sourceFile.getLineAndCharacterOfPosition(end).line + 1;

                // Build signature from heritage
                const heritage = node.heritageClauses;
                const sigParts: string[] = [];
                if (heritage) {
                    for (const clause of heritage) {
                        const kw = clause.token === ts.SyntaxKind.ExtendsKeyword ? 'extends' : 'implements';
                        const types = clause.types.map(t => t.expression.getText(sourceFile)).join(', ');
                        sigParts.push(`${kw} ${types}`);
                    }
                }

                chunks.push({
                    id: `${filePath}:${name}`, filePath, symbolName: name, kind: 'class',
                    content: codeText, signature: sigParts.join(' '),
                    startLine: lineStart, endLine: lineEnd, embedding: [], mtime: 0
                });

                // Extract methods as separate chunks (more granular RAG retrieval)
                for (const member of node.members) {
                    if (ts.isMethodDeclaration(member) && member.name) {
                        const mName = member.name.getText(sourceFile);
                        const mStart = member.getStart(sourceFile);
                        const mEnd = member.getEnd();
                        if (mStart >= mEnd) continue;

                        const mCode = content.substring(mStart, Math.min(mEnd, mStart + 1000));
                        const mLineStart = sourceFile.getLineAndCharacterOfPosition(mStart).line + 1;
                        const mLineEnd = sourceFile.getLineAndCharacterOfPosition(mEnd).line + 1;

                        const params = member.parameters.map(p => {
                            const pName = p.name.getText(sourceFile);
                            const pType = p.type ? ': ' + p.type.getText(sourceFile) : '';
                            return pName + pType;
                        }).join(', ');
                        const retType = member.type ? ': ' + member.type.getText(sourceFile) : '';
                        const mSig = `(${params})${retType}`;

                        chunks.push({
                            id: `${filePath}:${name}.${mName}`, filePath,
                            symbolName: `${name}.${mName}`, kind: 'method',
                            content: mCode, signature: mSig,
                            startLine: mLineStart, endLine: mLineEnd, embedding: [], mtime: 0
                        });
                    }
                }
                return; // Don't recurse into class body (already handled members)
            }

            // ── FunctionDeclaration ──
            if (ts.isFunctionDeclaration(node) && node.name) {
                const name = node.name.text;
                const start = node.getStart(sourceFile);
                const end = node.getEnd();
                if (start >= end) return;

                const codeText = content.substring(start, Math.min(end, start + 1000));
                const lineStart = sourceFile.getLineAndCharacterOfPosition(start).line + 1;
                const lineEnd = sourceFile.getLineAndCharacterOfPosition(end).line + 1;

                const params = node.parameters.map(p => {
                    const pName = p.name.getText(sourceFile);
                    const pType = p.type ? ': ' + p.type.getText(sourceFile) : '';
                    return pName + pType;
                }).join(', ');
                const retType = node.type ? ': ' + node.type.getText(sourceFile) : '';
                const sig = `(${params})${retType}`;

                chunks.push({
                    id: `${filePath}:${name}`, filePath, symbolName: name, kind: 'function',
                    content: codeText, signature: sig,
                    startLine: lineStart, endLine: lineEnd, embedding: [], mtime: 0
                });
                return; // Don't recurse into function body
            }

            // ── InterfaceDeclaration ──
            if (ts.isInterfaceDeclaration(node) && node.name) {
                const name = node.name.text;
                const start = node.getStart(sourceFile);
                const end = node.getEnd();
                if (start >= end) return;

                const codeText = content.substring(start, Math.min(end, start + 1000));
                const lineStart = sourceFile.getLineAndCharacterOfPosition(start).line + 1;
                const lineEnd = sourceFile.getLineAndCharacterOfPosition(end).line + 1;

                const heritage = node.heritageClauses;
                const sigParts: string[] = [];
                if (heritage) {
                    for (const clause of heritage) {
                        const kw = clause.token === ts.SyntaxKind.ExtendsKeyword ? 'extends' : 'implements';
                        const types = clause.types.map(t => t.expression.getText(sourceFile)).join(', ');
                        sigParts.push(`${kw} ${types}`);
                    }
                }

                chunks.push({
                    id: `${filePath}:${name}`, filePath, symbolName: name, kind: 'interface',
                    content: codeText, signature: sigParts.join(' '),
                    startLine: lineStart, endLine: lineEnd, embedding: [], mtime: 0
                });
                return;
            }

            // ── EnumDeclaration ──
            if (ts.isEnumDeclaration(node)) {
                const name = node.name.text;
                const start = node.getStart(sourceFile);
                const end = node.getEnd();
                if (start >= end) return;

                const codeText = content.substring(start, Math.min(end, start + 500));
                const lineStart = sourceFile.getLineAndCharacterOfPosition(start).line + 1;
                const lineEnd = sourceFile.getLineAndCharacterOfPosition(end).line + 1;

                const members = node.members.map(m => m.name.getText(sourceFile));
                const raw = members.join(', ');
                const sig = raw.length > 40 ? raw.substring(0, 37) + '...' : raw;

                chunks.push({
                    id: `${filePath}:${name}`, filePath, symbolName: name, kind: 'enum',
                    content: codeText, signature: sig,
                    startLine: lineStart, endLine: lineEnd, embedding: [], mtime: 0
                });
                return;
            }

            // ── TypeAliasDeclaration ──
            if (ts.isTypeAliasDeclaration(node)) {
                const name = node.name.text;
                const start = node.getStart(sourceFile);
                const end = node.getEnd();
                if (start >= end) return;

                const codeText = content.substring(start, Math.min(end, start + 500));
                const lineStart = sourceFile.getLineAndCharacterOfPosition(start).line + 1;
                const lineEnd = sourceFile.getLineAndCharacterOfPosition(end).line + 1;

                const typeText = node.type.getText(sourceFile);
                const sig = typeText.length > 60 ? typeText.substring(0, 57) + '...' : typeText;

                chunks.push({
                    id: `${filePath}:${name}`, filePath, symbolName: name, kind: 'type',
                    content: codeText, signature: sig,
                    startLine: lineStart, endLine: lineEnd, embedding: [], mtime: 0
                });
                return;
            }

            // ── Exported VariableStatement ──
            if (ts.isVariableStatement(node)) {
                const stmtMods = extractModifiers(node);
                if (stmtMods.includes('export')) {
                    for (const decl of node.declarationList.declarations) {
                        if (ts.isIdentifier(decl.name)) {
                            const nameText = decl.name.text;
                            const start = node.getStart(sourceFile);
                            const end = node.getEnd();
                            if (start >= end) return;

                            const codeText = content.substring(start, Math.min(end, start + 500));
                            const lineStart = sourceFile.getLineAndCharacterOfPosition(start).line + 1;
                            const lineEnd = sourceFile.getLineAndCharacterOfPosition(end).line + 1;
                            const sig = decl.type ? ': ' + decl.type.getText(sourceFile) : '';

                            chunks.push({
                                id: `${filePath}:${nameText}`, filePath, symbolName: nameText,
                                kind: 'variable', content: codeText, signature: sig,
                                startLine: lineStart, endLine: lineEnd, embedding: [], mtime: 0
                            });
                        }
                    }
                }
                return;
            }

            // ── Recurse into container nodes ──
            ts.forEachChild(node, visit);
        }

        ts.forEachChild(sourceFile, visit);
        return chunks;
    }

    private isCodeFile(relativePath: string): boolean {
        const ext = path.extname(relativePath);
        return ['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs'].includes(ext);
    }
}