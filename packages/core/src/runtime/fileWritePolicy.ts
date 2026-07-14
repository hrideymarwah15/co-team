/**
 * File Write Policy — Security Validation for LLM-Generated File Writes
 *
 * Validates file paths and content before writing to disk, blocking:
 *   - Sensitive file patterns (.env, credentials, private keys)
 *   - Hardcoded secrets in content
 *   - Paths outside workspace
 *   - Files exceeding size limits
 */

import * as path from 'path';

export interface FileWriteValidationResult {
    allowed: boolean;
    reason: string;
    sanitizedContent?: string;
    detections: FileWriteDetection[];
}

export interface FileWriteDetection {
    type: 'blocked-path' | 'secret-in-content' | 'path-traversal' | 'size-exceeded' | 'dangerous-pattern';
    detail: string;
    line?: number;
}

export interface FileWritePolicyConfig {
    maxFileSize: number;
    enforceSecretScanning: boolean;
    enforcePathFiltering: boolean;
}

export const DEFAULT_FILE_WRITE_POLICY_CONFIG: FileWritePolicyConfig = {
    maxFileSize: 100000,
    enforceSecretScanning: true,
    enforcePathFiltering: true,
};

const BLOCKED_PATH_PATTERNS: Array<{ pattern: RegExp; reason: string }> = [
    { pattern: /(?:^|\/)\.env(?:\.\w+)?$/, reason: 'Environment file (may contain secrets)' },
    { pattern: /\.pem$/i, reason: 'Private key file' },
    { pattern: /(?:^|\/)(?:id_rsa|id_ecdsa|id_ed25519|id_dsa)(?:\.pub)?$/, reason: 'SSH key file' },
    { pattern: /(?:^|\/).*secret.*$/i, reason: 'File with "secret" in name' },
    { pattern: /(?:^|\/).*credential.*$/i, reason: 'File with "credential" in name' },
    { pattern: /(?:^|\/)\.aws\/credentials$/, reason: 'AWS credentials file' },
    { pattern: /(?:^|\/)\.npmrc$/, reason: 'npm configuration (may contain auth tokens)' },
    { pattern: /(?:^|\/)\.netrc$/, reason: 'Network credentials file' },
    { pattern: /(?:^|\/).*token.*$/i, reason: 'File with "token" in name' },
    { pattern: /(?:^|\/).*password.*$/i, reason: 'File with "password" in name' },
    { pattern: /(?:^|\/)service[_-]?account.*\.json$/i, reason: 'Service account key file' },
    { pattern: /(?:^|\/)google[_-]?application[_-]?credentials\.json$/i, reason: 'Google credentials file' },
];

const SECRET_CONTENT_PATTERNS: Array<{ pattern: RegExp; label: string }> = [
    { pattern: /(?:API[_-]?KEY|api[_-]?key|SECRET[_-]?KEY|secret[_-]?key)\s*[:=]\s*['"`]([^'"`]{20,})['"`]/g, label: 'Hardcoded API key/secret' },
    { pattern: /(?:ACCESS[_-]TOKEN|AUTH[_-]TOKEN|access[_-]?token|auth[_-]?token)\s*[:=]\s*['"`]([^'"`]{20,})['"`]/g, label: 'Hardcoded access token' },
    { pattern: /(?:DATABASE[_-]URL|MONGODB[_-]URI|MONGO[_-]URL)\s*[:=]\s*['"`]mongodb(?:\+srv)?:\/\/\S+['"`]/g, label: 'Hardcoded database URL with credentials' },
    { pattern: /(?:PASSWORD|PWD|password|pwd|DB[_-]?PASSWORD)\s*[:=]\s*['"`]([^'"`]{6,})['"`]/g, label: 'Hardcoded password' },
    { pattern: /-----BEGIN\s+(?:RSA|EC|DSA|OPENSSH|PGP)\s+PRIVATE\s+KEY-----/g, label: 'Private key in content' },
    { pattern: /(?:ghp_|gho_|ghu_|ghs_|ghr_)[a-zA-Z0-9]{36,}/g, label: 'GitHub token' },
    { pattern: /(?:sk-[a-zA-Z0-9]{32,})/g, label: 'OpenAI/Stripe-style API key' },
    { pattern: /(?:Bearer\s+[a-zA-Z0-9\-_\.]{20,})/g, label: 'Bearer token' },
];

const DANGEROUS_CODE_PATTERNS: Array<{ pattern: RegExp; label: string }> = [
    { pattern: /\beval\s*\(/g, label: 'eval() usage' },
    { pattern: /\bnew\s+Function\s*\(/g, label: 'Function constructor' },
    { pattern: /\bdocument\.write\s*\(/g, label: 'document.write (XSS vector)' },
    { pattern: /\binnerHTML\s*=/g, label: 'innerHTML assignment (XSS vector)' },
    { pattern: /\bexecSync\s*\(\s*['"`]/g, label: 'Unsafe execSync with string' },
    { pattern: /\bexec\s*\(\s*['"`]/g, label: 'Unsafe exec with string' },
];

export class FileWritePolicy {
    private config: FileWritePolicyConfig;

    constructor(config?: Partial<FileWritePolicyConfig>) {
        this.config = { ...DEFAULT_FILE_WRITE_POLICY_CONFIG, ...config };
    }

    validate(filePath: string, content: string, workspaceRoot?: string): FileWriteValidationResult {
        const detections: FileWriteDetection[] = [];

        const normalized = filePath.replace(/\\/g, '/').replace(/^\/+/, '').replace(/^\.\//, '');

        if (normalized.includes('..')) {
            detections.push({
                type: 'path-traversal',
                detail: `Path traversal detected: ${filePath}`,
            });
            return { allowed: false, reason: 'Path traversal detected', detections };
        }

        if (!normalized || normalized === '/' || normalized === '.') {
            detections.push({
                type: 'blocked-path',
                detail: `Invalid path: ${filePath}`,
            });
            return { allowed: false, reason: 'Invalid file path', detections };
        }

        if (this.config.enforcePathFiltering) {
            for (const { pattern, reason } of BLOCKED_PATH_PATTERNS) {
                if (pattern.test(normalized)) {
                    detections.push({
                        type: 'blocked-path',
                        detail: `${reason}: ${filePath}`,
                    });
                    return { allowed: false, reason, detections };
                }
            }
        }

        if (content.length > this.config.maxFileSize) {
            detections.push({
                type: 'size-exceeded',
                detail: `File size ${content.length} exceeds max ${this.config.maxFileSize}`,
            });
            return {
                allowed: false,
                reason: `File exceeds maximum size of ${this.config.maxFileSize} bytes`,
                detections,
            };
        }

        let sanitizedContent = content;

        if (this.config.enforceSecretScanning) {
            for (const { pattern, label } of SECRET_CONTENT_PATTERNS) {
                const matches = content.match(pattern);
                if (matches) {
                    for (const match of matches) {
                        const lineNum = this.findLine(content, match);
                        detections.push({
                            type: 'secret-in-content',
                            detail: `${label} found`,
                            line: lineNum,
                        });
                    }
                    sanitizedContent = sanitizedContent.replace(
                        pattern,
                        `[REDACTED: ${label}]`,
                    );
                }
            }
        }

        for (const { pattern, label } of DANGEROUS_CODE_PATTERNS) {
            const matches = content.match(pattern);
            if (matches) {
                for (const match of matches) {
                    const lineNum = this.findLine(content, match);
                    detections.push({
                        type: 'dangerous-pattern',
                        detail: `${label} found`,
                        line: lineNum,
                    });
                }
            }
        }

        if (detections.some(d => d.type === 'dangerous-pattern')) {
            console.warn(
                `[FileWritePolicy] Dangerous patterns detected in ${filePath}: ` +
                detections.filter(d => d.type === 'dangerous-pattern').map(d => d.detail).join(', '),
            );
        }

        if (detections.filter(d => d.type === 'secret-in-content').length > 0) {
            console.error(
                `[FileWritePolicy] SECRETS DETECTED in ${filePath}: ` +
                detections.filter(d => d.type === 'secret-in-content').map(d => d.detail).join(', '),
            );
            return {
                allowed: false,
                reason: 'Secrets detected in file content',
                sanitizedContent,
                detections,
            };
        }

        return {
            allowed: true,
            reason: 'File passed all validation checks',
            sanitizedContent: detections.length > 0 ? sanitizedContent : undefined,
            detections,
        };
    }

    isBlockedPath(filePath: string): boolean {
        const normalized = filePath.replace(/\\/g, '/').replace(/^\/+/, '').replace(/^\.\//, '');
        if (normalized.includes('..')) { return true; }
        for (const { pattern } of BLOCKED_PATH_PATTERNS) {
            if (pattern.test(normalized)) { return true; }
        }
        return false;
    }

    getBlockedPathPatterns(): Array<{ pattern: string; reason: string }> {
        return BLOCKED_PATH_PATTERNS.map(p => ({
            pattern: p.pattern.source,
            reason: p.reason,
        }));
    }

    updateConfig(updates: Partial<FileWritePolicyConfig>): void {
        this.config = { ...this.config, ...updates };
    }

    getConfig(): FileWritePolicyConfig {
        return { ...this.config };
    }

    private findLine(content: string, match: string): number | undefined {
        const index = content.indexOf(match);
        if (index === -1) { return undefined; }
        return content.slice(0, index).split('\n').length;
    }
}