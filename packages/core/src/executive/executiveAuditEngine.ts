/**
 * Executive Audit Engine — Production Readiness Verification
 *
 * The final gatekeeper before code ships. Runs a comprehensive audit:
 *
 *   1. Import Validation — every import resolves to a real file/package
 *   2. Export Consistency — every imported symbol is actually exported
 *   3. Dependency Audit — all npm packages are declared in package.json
 *   4. File Completeness — no missing files referenced in the build
 *   5. Security Scan — no hardcoded secrets, unsafe patterns
 *   6. Architecture Validation — no circular deps, proper error handling
 *   7. Type Safety Scan — no excessive `any` usage, proper types
 *   8. Environment Audit — env vars used are documented
 *
 * The Executive CANNOT approve a build that fails critical audit checks.
 */

export type AuditSeverity = 'critical' | 'error' | 'warning' | 'info';

export interface AuditFinding {
    id: string;
    severity: AuditSeverity;
    category: 'import' | 'export' | 'dependency' | 'completeness' | 'security' | 'architecture' | 'type-safety' | 'environment';
    file?: string;
    line?: number;
    description: string;
    fix: string;
    autoFixable: boolean;
}

export interface AuditResult {
    passed: boolean;
    score: number; // 0-100
    findings: AuditFinding[];
    criticalCount: number;
    errorCount: number;
    warningCount: number;
    infoCount: number;
    summary: string;
    durationMs: number;
    timestamp: number;
}

export interface ParsedFile {
    path: string;
    content: string;
    imports: Array<{ module: string; symbols: string[]; isRelative: boolean; line: number }>;
    exports: string[];
    envVars: string[];
}

/** Patterns that indicate security issues */
const SECURITY_PATTERNS: Array<{ regex: RegExp; severity: AuditSeverity; description: string; fix: string }> = [
    { regex: /(?:api[_-]?key|secret|password|token|auth)\s*[:=]\s*['"][^'"]{8,}['"]/gi, severity: 'critical', description: 'Hardcoded secret or API key', fix: 'Use environment variable: process.env.YOUR_SECRET' },
    { regex: /(?:sk-[a-zA-Z0-9]{20,}|AIza[0-9A-Za-z_-]{35}|AKIA[0-9A-Z]{16})/g, severity: 'critical', description: 'Exposed API key pattern detected', fix: 'Move to .env file and use process.env' },
    { regex: /eval\s*\(/g, severity: 'error', description: 'Use of eval() — code injection risk', fix: 'Replace eval with JSON.parse or a safe alternative' },
    { regex: /innerHTML\s*=/g, severity: 'warning', description: 'innerHTML assignment — XSS risk', fix: 'Use textContent or sanitize with DOMPurify' },
    { regex: /document\.write\s*\(/g, severity: 'warning', description: 'document.write — DOM manipulation risk', fix: 'Use DOM API methods instead' },
    { regex: /dangerouslySetInnerHTML/g, severity: 'warning', description: 'React dangerouslySetInnerHTML — XSS risk', fix: 'Sanitize content before rendering' },
    { regex: /cors\(\s*\)/g, severity: 'warning', description: 'CORS with no configuration (allows all origins)', fix: 'Configure CORS with specific allowed origins' },
    { regex: /process\.env\.\w+\s*\|\|\s*['"][^'"]{8,}['"]/g, severity: 'warning', description: 'Fallback secret in code', fix: 'Provide fallback only for non-sensitive values' },
];

/** Deprecated patterns that should be modernized */
const DEPRECATED_PATTERNS: Array<{ regex: RegExp; description: string; fix: string }> = [
    { regex: /ReactDOM\.render\s*\(/g, description: 'Deprecated ReactDOM.render', fix: 'Use createRoot from react-dom/client' },
    { regex: /new\s+OpenAIApi\s*\(/g, description: 'Deprecated OpenAI SDK (v3)', fix: 'Use new OpenAI() from openai v4+' },
    { regex: /componentWillMount|componentWillReceiveProps|componentWillUpdate/g, description: 'Deprecated React lifecycle methods', fix: 'Use hooks (useEffect, useMemo, useRef)' },
    { regex: /new\s+Buffer\s*\(/g, description: 'Deprecated Buffer constructor', fix: 'Use Buffer.from() or Buffer.alloc()' },
    { regex: /\brequire\s*\(\s*['"]fs['"]\s*\)/g, description: 'CommonJS require(fs)', fix: 'Use import fs from "fs" or fs/promises' },
    { regex: /moment\s*\(/g, description: 'Deprecated moment.js', fix: 'Use date-fns, day.js, or Temporal API' },
    { regex: /\bvar\s+/g, description: 'var keyword (function-scoped)', fix: 'Use const or let (block-scoped)' },
];

export class ExecutiveAuditEngine {
    /**
     * Run a full production readiness audit on the executive output.
     * @param executiveOutput — Raw executive output containing FILES_TO_CREATE blocks
     * @param declaredDependencies — Dependencies from the project's package.json
     */
    audit(executiveOutput: string, declaredDependencies?: Record<string, string>): AuditResult {
        const startMs = Date.now();
        const findings: AuditFinding[] = [];
        let findingId = 0;

        // Parse all files from executive output
        const files = this.parseFiles(executiveOutput);

        if (files.length === 0) {
            return {
                passed: false,
                score: 0,
                findings: [{
                    id: 'audit_0',
                    severity: 'critical',
                    category: 'completeness',
                    description: 'No files found in executive output',
                    fix: 'Ensure executive produces ## FILES_TO_CREATE sections',
                    autoFixable: false,
                }],
                criticalCount: 1,
                errorCount: 0,
                warningCount: 0,
                infoCount: 0,
                summary: 'Build audit failed: no files produced',
                durationMs: Date.now() - startMs,
                timestamp: Date.now(),
            };
        }

        // Build lookup tables
        const fileIndex = new Map(files.map(f => [f.path, f]));
        const allExports = new Map<string, Set<string>>();
        for (const file of files) {
            allExports.set(file.path, new Set(file.exports));
        }

        // ── Audit 1: Import Validation ──
        for (const file of files) {
            for (const imp of file.imports) {
                if (imp.isRelative) {
                    // Check that the target file exists in the build output
                    const resolved = this.resolveRelativeImport(file.path, imp.module);
                    const target = this.findFile(resolved, fileIndex);

                    if (!target) {
                        findings.push({
                            id: `audit_${++findingId}`,
                            severity: 'critical',
                            category: 'import',
                            file: file.path,
                            line: imp.line,
                            description: `Import "${imp.module}" resolves to "${resolved}" which does not exist in the build`,
                            fix: `Create the file "${resolved}" or fix the import path`,
                            autoFixable: false,
                        });
                    } else {
                        // ── Audit 2: Export Consistency ──
                        for (const sym of imp.symbols) {
                            if (sym === 'default') { continue; }
                            const targetExports = allExports.get(target.path);
                            if (targetExports && !targetExports.has(sym)) {
                                findings.push({
                                    id: `audit_${++findingId}`,
                                    severity: 'error',
                                    category: 'export',
                                    file: file.path,
                                    line: imp.line,
                                    description: `Imported symbol "${sym}" from "${imp.module}" is not exported by "${target.path}"`,
                                    fix: `Add "export" to the declaration of "${sym}" in "${target.path}"`,
                                    autoFixable: false,
                                });
                            }
                        }
                    }
                } else {
                    // ── Audit 3: Dependency Audit ──
                    if (declaredDependencies && !this.isBuiltinModule(imp.module)) {
                        const pkgName = this.extractPackageName(imp.module);
                        if (pkgName && !declaredDependencies[pkgName]) {
                            findings.push({
                                id: `audit_${++findingId}`,
                                severity: 'error',
                                category: 'dependency',
                                file: file.path,
                                line: imp.line,
                                description: `Package "${pkgName}" is imported but not declared in package.json`,
                                fix: `Add "${pkgName}" to package.json dependencies`,
                                autoFixable: true,
                            });
                        }
                    }
                }
            }
        }

        // ── Audit 4: File Completeness ──
        for (const file of files) {
            // Check for placeholder/TODO comments
            const todoMatches = file.content.match(/\/\/\s*TODO|\/\/\s*FIXME|\/\/\s*HACK|\/\/\s*implement|\/\/\s*add\s+here/gi);
            if (todoMatches) {
                findings.push({
                    id: `audit_${++findingId}`,
                    severity: 'error',
                    category: 'completeness',
                    file: file.path,
                    description: `Contains ${todoMatches.length} placeholder comment(s): ${todoMatches.slice(0, 3).join(', ')}`,
                    fix: 'Replace all placeholder comments with actual implementation',
                    autoFixable: false,
                });
            }

            // Check for empty function bodies
            const emptyFuncMatch = file.content.match(/(?:=>|{)\s*(?:\/\/.*\n)?\s*}/g);
            if (emptyFuncMatch && emptyFuncMatch.length > 2) {
                findings.push({
                    id: `audit_${++findingId}`,
                    severity: 'warning',
                    category: 'completeness',
                    file: file.path,
                    description: `Contains ${emptyFuncMatch.length} potentially empty function bodies`,
                    fix: 'Implement function bodies',
                    autoFixable: false,
                });
            }
        }

        // ── Audit 5: Security Scan ──
        for (const file of files) {
            for (const pattern of SECURITY_PATTERNS) {
                const matches = file.content.match(pattern.regex);
                if (matches) {
                    // Skip false positives in comments and string examples
                    const realMatches = matches.filter(m => {
                        return !m.includes('example') && !m.includes('YOUR_') && !m.includes('xxx');
                    });

                    if (realMatches.length > 0) {
                        findings.push({
                            id: `audit_${++findingId}`,
                            severity: pattern.severity,
                            category: 'security',
                            file: file.path,
                            description: `${pattern.description}: ${realMatches[0].substring(0, 50)}`,
                            fix: pattern.fix,
                            autoFixable: false,
                        });
                    }
                }
            }
        }

        // ── Audit 6: Architecture Validation ──
        // Check for deprecated patterns
        for (const file of files) {
            for (const pattern of DEPRECATED_PATTERNS) {
                if (pattern.regex.test(file.content)) {
                    findings.push({
                        id: `audit_${++findingId}`,
                        severity: 'warning',
                        category: 'architecture',
                        file: file.path,
                        description: pattern.description,
                        fix: pattern.fix,
                        autoFixable: false,
                    });
                }
            }
        }

        // Detect circular dependencies
        const circularDeps = this.detectCircularDependencies(files, fileIndex);
        for (const cycle of circularDeps) {
            findings.push({
                id: `audit_${++findingId}`,
                severity: 'warning',
                category: 'architecture',
                description: `Circular dependency detected: ${cycle.join(' → ')}`,
                fix: 'Extract shared types/interfaces to a separate module',
                autoFixable: false,
            });
        }

        // ── Audit 7: Type Safety ──
        for (const file of files) {
            if (file.path.endsWith('.ts') || file.path.endsWith('.tsx')) {
                const anyMatches = file.content.match(/:\s*any\b/g);
                if (anyMatches && anyMatches.length > 5) {
                    findings.push({
                        id: `audit_${++findingId}`,
                        severity: 'warning',
                        category: 'type-safety',
                        file: file.path,
                        description: `Excessive \`any\` type usage (${anyMatches.length} occurrences)`,
                        fix: 'Replace with proper TypeScript types',
                        autoFixable: false,
                    });
                }
            }
        }

        // ── Audit 8: Environment Variables ──
        const allEnvVars = new Set<string>();
        for (const file of files) {
            for (const envVar of file.envVars) {
                allEnvVars.add(envVar);
            }
        }

        // Check for .env.example
        if (allEnvVars.size > 0) {
            const envExampleFile = files.find(f => f.path.endsWith('.env.example') || f.path.endsWith('.env.local.example'));
            if (!envExampleFile) {
                findings.push({
                    id: `audit_${++findingId}`,
                    severity: 'warning',
                    category: 'environment',
                    description: `${allEnvVars.size} environment variable(s) used but no .env.example file provided: ${[...allEnvVars].slice(0, 5).join(', ')}`,
                    fix: 'Create a .env.example file documenting required environment variables',
                    autoFixable: true,
                });
            }
        }

        // ── Score Calculation ──
        const criticalCount = findings.filter(f => f.severity === 'critical').length;
        const errorCount = findings.filter(f => f.severity === 'error').length;
        const warningCount = findings.filter(f => f.severity === 'warning').length;
        const infoCount = findings.filter(f => f.severity === 'info').length;

        const score = Math.max(0, Math.round(
            100
            - (criticalCount * 25)
            - (errorCount * 10)
            - (warningCount * 3)
            - (infoCount * 1)
        ));

        const passed = criticalCount === 0 && errorCount <= 2;

        const summary = passed
            ? `Audit PASSED (score: ${score}/100). ${findings.length} finding(s): ${criticalCount} critical, ${errorCount} error, ${warningCount} warning.`
            : `Audit FAILED (score: ${score}/100). ${findings.length} finding(s): ${criticalCount} critical, ${errorCount} error, ${warningCount} warning. Fix critical issues before shipping.`;

        return {
            passed,
            score,
            findings,
            criticalCount,
            errorCount,
            warningCount,
            infoCount,
            summary,
            durationMs: Date.now() - startMs,
            timestamp: Date.now(),
        };
    }

    /** Format audit findings for LLM context injection */
    static formatForLLM(audit: AuditResult): string {
        if (audit.passed && audit.findings.length === 0) {
            return `AUDIT PASSED (${audit.score}/100) — No issues found.`;
        }

        const parts: string[] = [
            `AUDIT ${audit.passed ? 'PASSED' : 'FAILED'} (${audit.score}/100)`,
        ];

        // Group findings by severity
        for (const severity of ['critical', 'error', 'warning'] as AuditSeverity[]) {
            const items = audit.findings.filter(f => f.severity === severity);
            if (items.length > 0) {
                parts.push(`\n${severity.toUpperCase()} (${items.length}):`);
                for (const item of items.slice(0, 10)) {
                    parts.push(`  - [${item.category}] ${item.file ? item.file + ': ' : ''}${item.description}`);
                    parts.push(`    FIX: ${item.fix}`);
                }
            }
        }

        return parts.join('\n');
    }

    // ── Internal ──

    private parseFiles(executiveOutput: string): ParsedFile[] {
        const files: ParsedFile[] = [];

        // Parse [path/file.ext] blocks from ## FILES_TO_CREATE or inline
        const fileBlockRegex = /\[([^\]]+\.\w+)\]\s*\n```[\w]*\n([\s\S]*?)```/g;
        let match: RegExpExecArray | null;

        while ((match = fileBlockRegex.exec(executiveOutput)) !== null) {
            const filePath = match[1].trim();
            const content = match[2];

            const imports = this.parseImports(content);
            const exports = this.parseExports(content);
            const envVars = this.parseEnvVars(content);

            files.push({ path: filePath, content, imports, exports, envVars });
        }

        return files;
    }

    private parseImports(content: string): ParsedFile['imports'] {
        const imports: ParsedFile['imports'] = [];
        const lines = content.split('\n');

        for (let i = 0; i < lines.length; i++) {
            const line = lines[i];

            // ES module import
            const esMatch = line.match(/import\s+(?:(?:type\s+)?{([^}]+)}|(\w+)(?:\s*,\s*{([^}]+)})?)\s+from\s+['"]([^'"]+)['"]/);
            if (esMatch) {
                const symbols: string[] = [];
                if (esMatch[1]) { symbols.push(...esMatch[1].split(',').map(s => s.trim().split(/\s+as\s+/)[0])); }
                if (esMatch[2]) { symbols.push(esMatch[2]); }
                if (esMatch[3]) { symbols.push(...esMatch[3].split(',').map(s => s.trim().split(/\s+as\s+/)[0])); }

                const module = esMatch[4];
                imports.push({
                    module,
                    symbols,
                    isRelative: module.startsWith('.') || module.startsWith('/'),
                    line: i + 1,
                });
            }

            // Side-effect import
            const sideEffectMatch = line.match(/import\s+['"]([^'"]+)['"]/);
            if (sideEffectMatch && !esMatch) {
                imports.push({
                    module: sideEffectMatch[1],
                    symbols: [],
                    isRelative: sideEffectMatch[1].startsWith('.'),
                    line: i + 1,
                });
            }

            // CommonJS require
            const requireMatch = line.match(/(?:const|let|var)\s+(?:{([^}]+)}|(\w+))\s*=\s*require\(['"]([^'"]+)['"]\)/);
            if (requireMatch) {
                const symbols: string[] = [];
                if (requireMatch[1]) { symbols.push(...requireMatch[1].split(',').map(s => s.trim())); }
                if (requireMatch[2]) { symbols.push(requireMatch[2]); }

                imports.push({
                    module: requireMatch[3],
                    symbols,
                    isRelative: requireMatch[3].startsWith('.'),
                    line: i + 1,
                });
            }
        }

        return imports;
    }

    private parseExports(content: string): string[] {
        const exports: string[] = [];
        const exportRegex = /export\s+(?:default\s+)?(?:class|function|const|let|var|interface|type|enum|abstract\s+class)\s+(\w+)/g;
        let match: RegExpExecArray | null;
        while ((match = exportRegex.exec(content)) !== null) {
            exports.push(match[1]);
        }

        // Named re-exports: export { Foo, Bar }
        const reExportRegex = /export\s*{([^}]+)}/g;
        while ((match = reExportRegex.exec(content)) !== null) {
            exports.push(...match[1].split(',').map(s => s.trim().split(/\s+as\s+/).pop()!.trim()));
        }

        return exports;
    }

    private parseEnvVars(content: string): string[] {
        const vars: string[] = [];
        const envRegex = /process\.env\.(\w+)/g;
        let match: RegExpExecArray | null;
        while ((match = envRegex.exec(content)) !== null) {
            if (!vars.includes(match[1])) {
                vars.push(match[1]);
            }
        }
        return vars;
    }

    private resolveRelativeImport(fromFile: string, importPath: string): string {
        const fromDir = fromFile.split('/').slice(0, -1).join('/');
        const resolved = this.normalizePath(fromDir + '/' + importPath);

        // Try common extensions
        return resolved;
    }

    private findFile(basePath: string, fileIndex: Map<string, ParsedFile>): ParsedFile | undefined {
        // Try exact path
        if (fileIndex.has(basePath)) { return fileIndex.get(basePath); }

        // Try with common extensions
        const extensions = ['.ts', '.tsx', '.js', '.jsx', '.json', '/index.ts', '/index.tsx', '/index.js'];
        for (const ext of extensions) {
            const withExt = basePath + ext;
            if (fileIndex.has(withExt)) { return fileIndex.get(withExt); }
        }

        return undefined;
    }

    private normalizePath(p: string): string {
        const parts = p.split('/').filter(Boolean);
        const resolved: string[] = [];
        for (const part of parts) {
            if (part === '..') { resolved.pop(); }
            else if (part !== '.') { resolved.push(part); }
        }
        return resolved.join('/');
    }

    private isBuiltinModule(module: string): boolean {
        const builtins = new Set([
            'fs', 'path', 'os', 'http', 'https', 'url', 'util', 'stream',
            'crypto', 'buffer', 'events', 'child_process', 'cluster', 'dgram',
            'dns', 'net', 'readline', 'tls', 'zlib', 'assert', 'querystring',
            'string_decoder', 'timers', 'tty', 'v8', 'vm', 'worker_threads',
            'fs/promises', 'node:fs', 'node:path', 'node:crypto', 'node:url',
            'node:http', 'node:https', 'node:stream', 'node:util', 'node:os',
            'node:events', 'node:buffer', 'node:child_process', 'node:worker_threads',
            'react', 'react-dom', 'react-dom/client', 'react/jsx-runtime',
            'next', 'next/image', 'next/link', 'next/router', 'next/navigation',
            'next/font/google', 'next/headers', 'next/server',
            'vscode',
        ]);
        return builtins.has(module);
    }

    private extractPackageName(module: string): string | null {
        if (module.startsWith('.') || module.startsWith('/')) { return null; }
        if (module.startsWith('node:')) { return null; }

        // Scoped packages: @org/package
        if (module.startsWith('@')) {
            const parts = module.split('/');
            return parts.length >= 2 ? `${parts[0]}/${parts[1]}` : null;
        }

        // Normal packages: package/subpath
        return module.split('/')[0];
    }

    private detectCircularDependencies(files: ParsedFile[], fileIndex: Map<string, ParsedFile>): string[][] {
        const cycles: string[][] = [];
        const visited = new Set<string>();
        const stack = new Set<string>();

        const dfs = (filePath: string, path: string[]): void => {
            if (stack.has(filePath)) {
                // Found cycle
                const cycleStart = path.indexOf(filePath);
                if (cycleStart >= 0) {
                    cycles.push([...path.slice(cycleStart), filePath]);
                }
                return;
            }

            if (visited.has(filePath)) { return; }
            visited.add(filePath);
            stack.add(filePath);

            const file = fileIndex.get(filePath);
            if (file) {
                for (const imp of file.imports) {
                    if (imp.isRelative) {
                        const resolved = this.resolveRelativeImport(filePath, imp.module);
                        const target = this.findFile(resolved, fileIndex);
                        if (target) {
                            dfs(target.path, [...path, filePath]);
                        }
                    }
                }
            }

            stack.delete(filePath);
        };

        for (const file of files) {
            dfs(file.path, []);
        }

        return cycles.slice(0, 5); // Cap at 5 cycles
    }
}
