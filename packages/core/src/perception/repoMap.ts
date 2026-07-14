/**
 * Enhanced Repository Map Generator — Aider-style Symbol Graph + BM25 Filtering
 *
 * Competitive advantage over Cursor's RAG:
 *   - Symbol-level directed graph (not just file-level)
 *   - Cross-file reference tracking (imports, extends, implements)
 *   - BM25 query-relevance filtering (show only symbols relevant to the task)
 *   - Token-budgeted rendering with importance ranking
 *   - Zero cloud dependency — all local, all fast
 *
 * This is the perception-layer enhancement over the basic file-level repo map
 * in src/context/repoMap.ts. That module provides file-level skeletons;
 * this module provides symbol-level graph structure with query filtering.
 */

import * as ts from 'typescript';
import * as path from 'path';
import * as fs from 'fs/promises';
import { existsSync, statSync } from 'fs';
import { CoreFS, CoreFileInfo } from '../core/fs';
import { BM25Engine } from '../core/bm25';
import { Compressor } from '../context/compressor';

// ── Type Definitions ──

interface SymbolNode {
    id: string;           // "relativePath:SymbolName"
    name: string;
    kind: 'class' | 'function' | 'interface' | 'enum' | 'type' | 'method' | 'property' | 'variable';
    filePath: string;     // relative path
    modifiers: string[];
    signature: string;
    heritage: Array<{ kind: 'extends' | 'implements'; names: string[] }>;
    line: number;
}

interface SymbolEdge {
    fromId: string;
    toId: string;
    type: 'imports' | 'extends' | 'implements' | 'uses-type';
}

interface ImportInfo {
    sourcePath: string;
    importedNames: string[];
    isDefault: boolean;
}

interface FileSymbolData {
    relativePath: string;
    mtime: number;
    symbols: SymbolNode[];
    imports: ImportInfo[];
    exportedNames: string[];
}

interface CachedFileData {
    data: FileSymbolData;
    mtime: number;
}

// ── EnhancedRepoMapGenerator ──

export class EnhancedRepoMapGenerator {
    private fileData: Map<string, FileSymbolData> = new Map();
    private symbolIndex: Map<string, SymbolNode> = new Map();
    private edges: SymbolEdge[] = [];
    private bm25: BM25Engine = new BM25Engine();
    private cache: Map<string, CachedFileData> = new Map();
    private graphBuilt: boolean = false;

    constructor(private workspaceRoot: string) {}

    /**
     * Build the full symbol graph from the workspace.
     * Can be called once; subsequent generate() calls filter from this graph.
     */
    async buildGraph(maxFiles = 200): Promise<void> {
        if (!this.workspaceRoot || !existsSync(this.workspaceRoot)) return;

        // Reset state
        this.fileData.clear();
        this.symbolIndex.clear();
        this.edges = [];
        this.bm25.clear();
        this.graphBuilt = false;

        try {
            const allFiles = await CoreFS.walk(this.workspaceRoot, this.workspaceRoot);
            const codeFiles = allFiles.filter(
                f => !f.isDirectory && this.isCodeFile(f.relativePath)
            );

            // ── Phase 1: Parse each file, extract symbols and imports (with caching) ──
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
                        if (cached.data.symbols.length > 0) {
                            this.registerFileData(cached.data);
                        }
                        continue;
                    }

                    // Cache miss: parse the file
                    const content = await fs.readFile(file.path, 'utf-8');
                    const data = this.parseFile(content, file.relativePath);
                    data.mtime = mtime;
                    this.cache.set(file.path, { data, mtime });
                    if (data.symbols.length > 0) {
                        this.registerFileData(data);
                    }
                } catch {
                    // Skip unreadable files silently
                }
            }

            // ── Phase 2: Build edges from imports and heritage ──
            this.buildEdges();

            // ── Phase 3: Index all symbol signatures into BM25 ──
            for (const [id, node] of this.symbolIndex) {
                const docText = `${node.name} ${node.kind} ${node.modifiers.join(' ')} ${node.signature} ${node.filePath}`;
                this.bm25.addDocument(id, docText);
            }

            this.graphBuilt = true;
        } catch (err: unknown) {
            const msg = err instanceof Error ? err.message : String(err);
            console.error('[EnhancedRepoMap] Failed to build graph:', msg);
        }
    }

    /**
     * Generate a query-filtered, token-budgeted repo map string.
     * If no query is given, shows the full importance-ranked map.
     */
    async generate(query?: string, maxTokens = 1024): Promise<string> {
        if (!this.graphBuilt) {
            await this.buildGraph();
        }
        if (this.symbolIndex.size === 0) {
            return '(empty workspace)';
        }

        // ── Compute importance scores ──
        const importance = this.computeImportance();

        // ── Determine which symbols to show ──
        let rankedSymbols: Array<{ node: SymbolNode; score: number }>;

        if (query && query.trim()) {
            // BM25-filtered: show symbols relevant to the query
            const bm25Results = this.bm25.topN(query, 50);
            const bm25Map = new Map(bm25Results.map(r => [r.docId, r.score]));

            rankedSymbols = [];
            for (const [id, node] of this.symbolIndex) {
                const bm25Score = bm25Map.get(id) || 0;
                const impScore = importance.get(id) || 0;
                // Combined: BM25 relevance * 3 + importance * 1
                const combined = bm25Score * 3 + impScore;
                if (combined > 0) {
                    rankedSymbols.push({ node, score: combined });
                }
            }
        } else {
            // No query: show all symbols ranked by importance
            rankedSymbols = [];
            for (const [id, node] of this.symbolIndex) {
                rankedSymbols.push({ node, score: importance.get(id) || 0 });
            }
        }

        // Sort by score descending
        rankedSymbols.sort((a, b) => b.score - a.score);

        // ── Group by file for rendering ──
        const byFile = new Map<string, Array<{ node: SymbolNode; score: number }>>();
        for (const entry of rankedSymbols) {
            const arr = byFile.get(entry.node.filePath) || [];
            arr.push(entry);
            byFile.set(entry.node.filePath, arr);
        }

        // Sort files by their best symbol score
        const fileOrder = [...byFile.entries()]
            .sort((a, b) => b[1][0].score - a[1][0].score);

        // ── Render with token budget ──
        const header = query
            ? `=== REPO GRAPH (query: "${query}") ===`
            : '=== REPO GRAPH ===';
        const lines: string[] = [header];
        let usedTokens = Compressor.tokens(header);

        for (const [filePath, symbols] of fileOrder) {
            const fileData = this.fileData.get(filePath);
            const inDeg = fileData ? this.fileInDegree(filePath) : 0;
            const fileHeader = `\n📄 ${filePath} [imported-by: ${inDeg}]`;

            if (usedTokens + Compressor.tokens(fileHeader) > maxTokens) {
                break;
            }
            lines.push(fileHeader);
            usedTokens += Compressor.tokens(fileHeader);

            // Show imports for this file
            if (fileData && fileData.imports.length > 0) {
                const importLine = `  ← imports: ${fileData.imports.map(i =>
                    `${i.sourcePath}${i.importedNames.length > 0 ? ':' + i.importedNames.join(',') : ''}`
                ).join(', ')}`;
                if (usedTokens + Compressor.tokens(importLine) <= maxTokens) {
                    lines.push(importLine);
                    usedTokens += Compressor.tokens(importLine);
                }
            }

            // Show symbols
            for (const { node } of symbols) {
                const mods = node.modifiers.length > 0 ? node.modifiers.join(' ') + ' ' : '';
                const symbolLine = `  → ${mods}${node.kind} ${node.name}${node.signature ? ' ' + node.signature : ''}`;
                if (usedTokens + Compressor.tokens(symbolLine) > maxTokens) {
                    break;
                }
                lines.push(symbolLine);
                usedTokens += Compressor.tokens(symbolLine);
            }
        }

        return lines.join('\n');
    }

    /** Get the raw symbol index for other modules (e.g., vectorMemory). */
    getSymbolIndex(): Map<string, SymbolNode> {
        return this.symbolIndex;
    }

    /** Get the raw edges for other modules. */
    getEdges(): SymbolEdge[] {
        return this.edges;
    }

    /** Get the raw file data for other modules. */
    getFileData(): Map<string, FileSymbolData> {
        return this.fileData;
    }

    /** Clear the mtime cache (force full re-parse on next buildGraph). */
    clearCache(): void {
        this.cache.clear();
        this.graphBuilt = false;
    }

    // ────────────────────────────────────────────────────
    //  Private: AST Parsing
    // ────────────────────────────────────────────────────

    private parseFile(content: string, relativePath: string): FileSymbolData {
        const sourceFile = ts.createSourceFile(
            relativePath,
            content,
            ts.ScriptTarget.Latest,
            true // setParentNodes
        );

        const symbols: SymbolNode[] = [];
        const exportedNames: string[] = [];
        const imports: ImportInfo[] = [];

        // ── Extract import declarations ──
        for (const stmt of sourceFile.statements) {
            if (ts.isImportDeclaration(stmt)) {
                const moduleSpecifier = stmt.moduleSpecifier;
                if (!ts.isStringLiteral(moduleSpecifier)) continue;

                const sourcePath = this.resolveImportPath(moduleSpecifier.text, relativePath);
                if (!sourcePath) continue;

                const importClause = stmt.importClause;
                const importedNames: string[] = [];
                let isDefault = false;

                if (importClause) {
                    if (importClause.name) {
                        isDefault = true;
                        importedNames.push(importClause.name.text);
                    }
                    if (importClause.namedBindings) {
                        if (ts.isNamedImports(importClause.namedBindings)) {
                            for (const el of importClause.namedBindings.elements) {
                                importedNames.push(el.name.text);
                            }
                        } else if (ts.isNamespaceImport(importClause.namedBindings)) {
                            importedNames.push('*');
                        }
                    }
                }

                imports.push({ sourcePath, importedNames, isDefault });
            }
        }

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

        // ── Helper: extract heritage (extends/implements) ──
        function extractHeritage(
            node: ts.ClassDeclaration | ts.InterfaceDeclaration
        ): Array<{ kind: 'extends' | 'implements'; names: string[] }> {
            const result: Array<{ kind: 'extends' | 'implements'; names: string[] }> = [];
            const heritage = node.heritageClauses;
            if (!heritage) return result;
            for (const clause of heritage) {
                const kind = clause.token === ts.SyntaxKind.ExtendsKeyword ? 'extends' : 'implements';
                const names = clause.types.map(t => t.expression.getText(sourceFile));
                result.push({ kind, names });
            }
            return result;
        }

        // ── Visitor: walk AST and extract symbol nodes ──
        function visit(node: ts.Node): void {
            // ── ClassDeclaration ──
            if (ts.isClassDeclaration(node) && node.name) {
                const mods = extractModifiers(node);
                const heritage = extractHeritage(node);
                const name = node.name.text;
                const id = `${relativePath}:${name}`;
                const sigParts = heritage.map(h => `${h.kind} ${h.names.join(', ')}`);
                const sig = sigParts.join(' ');

                symbols.push({
                    id, name, kind: 'class', filePath: relativePath,
                    modifiers: mods, signature: sig, heritage,
                    line: sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1
                });
                if (mods.includes('export')) exportedNames.push(name);

                // Visit class members
                for (const member of node.members) {
                    if (ts.isMethodDeclaration(member) && member.name) {
                        const mMods = extractModifiers(member);
                        const mName = member.name.getText(sourceFile);
                        const params = member.parameters.map(p => {
                            const pName = p.name.getText(sourceFile);
                            const pType = p.type ? ': ' + p.type.getText(sourceFile) : '';
                            return pName + pType;
                        }).join(', ');
                        const retType = member.type ? ': ' + member.type.getText(sourceFile) : '';
                        const mSig = `(${params})${retType}`;

                        symbols.push({
                            id: `${id}.${mName}`, name: mName, kind: 'method', filePath: relativePath,
                            modifiers: mMods, signature: mSig, heritage: [],
                            line: sourceFile.getLineAndCharacterOfPosition(member.getStart(sourceFile)).line + 1
                        });
                    } else if (ts.isPropertyDeclaration(member) && member.name) {
                        const pMods = extractModifiers(member);
                        const pName = member.name.getText(sourceFile);
                        const pSig = member.type ? ': ' + member.type.getText(sourceFile) : '';

                        symbols.push({
                            id: `${id}.${pName}`, name: pName, kind: 'property', filePath: relativePath,
                            modifiers: pMods, signature: pSig, heritage: [],
                            line: sourceFile.getLineAndCharacterOfPosition(member.getStart(sourceFile)).line + 1
                        });
                    }
                }
                return; // Don't recurse into class body (already handled members)
            }

            // ── FunctionDeclaration ──
            if (ts.isFunctionDeclaration(node) && node.name) {
                const mods = extractModifiers(node);
                const name = node.name.text;
                const params = node.parameters.map(p => {
                    const pName = p.name.getText(sourceFile);
                    const pType = p.type ? ': ' + p.type.getText(sourceFile) : '';
                    return pName + pType;
                }).join(', ');
                const retType = node.type ? ': ' + node.type.getText(sourceFile) : '';
                const sig = `(${params})${retType}`;

                symbols.push({
                    id: `${relativePath}:${name}`, name, kind: 'function', filePath: relativePath,
                    modifiers: mods, signature: sig, heritage: [],
                    line: sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1
                });
                if (mods.includes('export')) exportedNames.push(name);
                return; // Don't recurse into function body
            }

            // ── InterfaceDeclaration ──
            if (ts.isInterfaceDeclaration(node) && node.name) {
                const mods = extractModifiers(node);
                const heritage = extractHeritage(node);
                const name = node.name.text;
                const sigParts = heritage.map(h => `${h.kind} ${h.names.join(', ')}`);
                const sig = sigParts.join(' ');

                symbols.push({
                    id: `${relativePath}:${name}`, name, kind: 'interface', filePath: relativePath,
                    modifiers: mods, signature: sig, heritage,
                    line: sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1
                });
                if (mods.includes('export')) exportedNames.push(name);

                // Interface members (property + method signatures)
                for (const member of node.members) {
                    if (ts.isPropertySignature(member) && member.name) {
                        const pName = member.name.getText(sourceFile);
                        const pSig = member.type ? ': ' + member.type.getText(sourceFile) : '';
                        symbols.push({
                            id: `${relativePath}:${name}.${pName}`, name: pName, kind: 'property',
                            filePath: relativePath, modifiers: mods, signature: pSig, heritage: [],
                            line: sourceFile.getLineAndCharacterOfPosition(member.getStart(sourceFile)).line + 1
                        });
                    } else if (ts.isMethodSignature(member) && member.name) {
                        const mName = member.name.getText(sourceFile);
                        const params = member.parameters.map(p => {
                            const pName = p.name.getText(sourceFile);
                            const pType = p.type ? ': ' + p.type.getText(sourceFile) : '';
                            return pName + pType;
                        }).join(', ');
                        const retType = member.type ? ': ' + member.type.getText(sourceFile) : '';
                        const mSig = `(${params})${retType}`;
                        symbols.push({
                            id: `${relativePath}:${name}.${mName}`, name: mName, kind: 'method',
                            filePath: relativePath, modifiers: mods, signature: mSig, heritage: [],
                            line: sourceFile.getLineAndCharacterOfPosition(member.getStart(sourceFile)).line + 1
                        });
                    }
                }
                return;
            }

            // ── EnumDeclaration ──
            if (ts.isEnumDeclaration(node)) {
                const mods = extractModifiers(node);
                const name = node.name.text;
                const members = node.members.map(m => m.name.getText(sourceFile));
                const raw = members.join(', ');
                const sig = raw.length > 40 ? raw.substring(0, 37) + '...' : raw;

                symbols.push({
                    id: `${relativePath}:${name}`, name, kind: 'enum', filePath: relativePath,
                    modifiers: mods, signature: sig, heritage: [],
                    line: sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1
                });
                if (mods.includes('export')) exportedNames.push(name);
                return;
            }

            // ── TypeAliasDeclaration ──
            if (ts.isTypeAliasDeclaration(node)) {
                const mods = extractModifiers(node);
                const name = node.name.text;
                const typeText = node.type.getText(sourceFile);
                const sig = typeText.length > 60 ? typeText.substring(0, 57) + '...' : typeText;

                symbols.push({
                    id: `${relativePath}:${name}`, name, kind: 'type', filePath: relativePath,
                    modifiers: mods, signature: sig, heritage: [],
                    line: sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1
                });
                if (mods.includes('export')) exportedNames.push(name);
                return;
            }

            // ── Exported VariableStatement ──
            if (ts.isVariableStatement(node)) {
                const stmtMods = extractModifiers(node);
                if (stmtMods.includes('export')) {
                    for (const decl of node.declarationList.declarations) {
                        if (ts.isIdentifier(decl.name)) {
                            const nameText = decl.name.text;
                            const sig = decl.type ? ': ' + decl.type.getText(sourceFile) : '';

                            symbols.push({
                                id: `${relativePath}:${nameText}`, name: nameText, kind: 'variable',
                                filePath: relativePath, modifiers: stmtMods, signature: sig, heritage: [],
                                line: sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1
                            });
                            exportedNames.push(nameText);
                        }
                    }
                }
                return;
            }

            // ── Recurse into container nodes (SourceFile, ModuleBlock, etc.) ──
            ts.forEachChild(node, visit);
        }

        ts.forEachChild(sourceFile, visit);

        return { relativePath, mtime: 0, symbols, imports, exportedNames };
    }

    // ────────────────────────────────────────────────────
    //  Private: Graph Construction
    // ────────────────────────────────────────────────────

    private registerFileData(data: FileSymbolData): void {
        this.fileData.set(data.relativePath, data);
        for (const sym of data.symbols) {
            this.symbolIndex.set(sym.id, sym);
        }
    }

    private buildEdges(): void {
        this.edges = [];

        // Build global export map for fast heritage/import resolution
        const exportMap = new Map<string, Array<{ filePath: string; symbolId: string }>>();
        for (const [filePath, data] of this.fileData) {
            for (const sym of data.symbols) {
                // Only top-level exported symbols (not methods/properties)
                if (sym.modifiers.includes('export') && sym.kind !== 'method' && sym.kind !== 'property') {
                    const entries = exportMap.get(sym.name) || [];
                    entries.push({ filePath, symbolId: sym.id });
                    exportMap.set(sym.name, entries);
                }
            }
        }

        // ── Import edges ──
        for (const [filePath, data] of this.fileData) {
            for (const imp of data.imports) {
                // File-level import edge
                this.edges.push({ fromId: filePath, toId: imp.sourcePath, type: 'imports' });

                // Symbol-level import edges
                for (const name of imp.importedNames) {
                    if (name === '*') continue;
                    const entries = exportMap.get(name);
                    if (entries) {
                        for (const entry of entries) {
                            if (entry.filePath === imp.sourcePath) {
                                this.edges.push({
                                    fromId: filePath,
                                    toId: entry.symbolId,
                                    type: 'imports'
                                });
                            }
                        }
                    }
                }
            }
        }

        // ── Heritage edges (extends/implements) ──
        for (const [, data] of this.fileData) {
            for (const sym of data.symbols) {
                for (const h of sym.heritage) {
                    for (const name of h.names) {
                        const entries = exportMap.get(name);
                        if (entries) {
                            for (const entry of entries) {
                                this.edges.push({
                                    fromId: sym.id,
                                    toId: entry.symbolId,
                                    type: h.kind
                                });
                            }
                        }
                    }
                }
            }
        }
    }

    private computeImportance(): Map<string, number> {
        const inDegree = new Map<string, number>();

        // Initialize all symbols with 0
        for (const id of this.symbolIndex.keys()) {
            inDegree.set(id, 0);
        }

        // Count in-degree from edges
        for (const edge of this.edges) {
            const current = inDegree.get(edge.toId) || 0;
            inDegree.set(edge.toId, current + 1);
        }

        // Entry-point bonus
        for (const [id, node] of this.symbolIndex) {
            const bonus = this.entryPointBonus(node.filePath);
            inDegree.set(id, (inDegree.get(id) || 0) + bonus);
        }

        // File importance propagation: symbols in highly-imported files get bonus
        const fileInDeg = new Map<string, number>();
        for (const edge of this.edges) {
            if (edge.type === 'imports') {
                fileInDeg.set(edge.toId, (fileInDeg.get(edge.toId) || 0) + 1);
            }
        }
        for (const [id, node] of this.symbolIndex) {
            const fileBonus = (fileInDeg.get(node.filePath) || 0) * 0.5;
            inDegree.set(id, (inDegree.get(id) || 0) + fileBonus);
        }

        return inDegree;
    }

    private fileInDegree(filePath: string): number {
        let count = 0;
        for (const edge of this.edges) {
            if (edge.type === 'imports' && edge.toId === filePath) count++;
        }
        return count;
    }

    // ────────────────────────────────────────────────────
    //  Private: Import Resolution
    // ────────────────────────────────────────────────────

    private resolveImportPath(importSpecifier: string, fromFile: string): string | null {
        // Only resolve relative imports (./ or ../)
        if (!importSpecifier.startsWith('./') && !importSpecifier.startsWith('../')) {
            return null;
        }

        const fromDir = path.dirname(fromFile);
        let resolved = path.normalize(path.join(fromDir, importSpecifier));

        // Add extension if missing
        if (!path.extname(resolved)) {
            const extensions = ['.ts', '.tsx', '.js', '.jsx'];
            for (const ext of extensions) {
                const withExt = resolved + ext;
                if (this.fileData.has(withExt) || existsSync(path.join(this.workspaceRoot, withExt))) {
                    resolved = withExt;
                    break;
                }
            }
        }

        return resolved;
    }

    private entryPointBonus(relativePath: string): number {
        const basename = path.basename(relativePath, path.extname(relativePath));
        const entryPoints = ['index', 'main', 'app', 'server', 'mod', 'types'];
        return entryPoints.includes(basename) ? 2 : 0;
    }

    private isCodeFile(relativePath: string): boolean {
        const ext = path.extname(relativePath);
        return ['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs'].includes(ext);
    }
}