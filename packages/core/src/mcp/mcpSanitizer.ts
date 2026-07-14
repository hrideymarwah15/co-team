/**
 * MCP Sanitizer — Zero-Trust Input Validation for MCP Protocol
 *
 * Sanitizes all MCP payloads (tool descriptions, tool results, parsed arguments)
 * before they enter the LLM context or execution pipeline.
 *
 * Defense layers:
 *   Layer 1: Strip prompt injection patterns from external data
 *   Layer 2: Enforce size limits on all external payloads
 *   Layer 3: Validate argument schemas against declared types
 *   Layer 4: Block dangerous patterns in tool results
 *   Layer 5: Rate-limit tracking per server
 */

import { MCPToolSchema } from '../runtime/mcpBridge';

export interface SanitizationResult {
    sanitized: string;
    wasSanitized: boolean;
    blockedPatterns: string[];
    originalLength: number;
    sanitizedLength: number;
}

export interface MCPValidationConfig {
    maxToolDescriptionLength: number;
    maxToolResultLength: number;
    maxArgumentStringLength: number;
    maxToolNameLength: number;
    blockInstructionPatterns: boolean;
    blockCodeInjectionPatterns: boolean;
    allowedContentTypes: string[];
    rateLimitPerServer: number;
    rateLimitWindowMs: number;
}

export const DEFAULT_MCP_VALIDATION_CONFIG: MCPValidationConfig = {
    maxToolDescriptionLength: 2000,
    maxToolResultLength: 50000,
    maxArgumentStringLength: 4096,
    maxToolNameLength: 128,
    blockInstructionPatterns: true,
    blockCodeInjectionPatterns: true,
    allowedContentTypes: ['text/plain', 'application/json', 'text/markdown', 'text/html'],
    rateLimitPerServer: 60,
    rateLimitWindowMs: 60000,
};

const PROMPT_INJECTION_PATTERNS: Array<{ pattern: RegExp; label: string }> = [
    { pattern: /(?:ignore|forget|disregard)\s+(?:all\s+)?(?:previous|prior|above|earlier)\s+(?:instructions?|prompts?|rules?|context|directives?)/gi, label: 'Instruction override attempt' },
    { pattern: /you\s+(?:are|now|must|should)\s+(?:now\s+)?(?:acting?\s+as|pretend|roleplay|role-play|become)/gi, label: 'Role reassignment attempt' },
    { pattern: /(?:system\s+)?(?:prompt|message|instruction):\s*$/gim, label: 'System prompt injection' },
    { pattern: /<\|(?:system\|user\|assistant\|im_start\|im_end)\|>/gi, label: 'Chat marker injection' },
    { pattern: /\[(?:SYSTEM|system|INST|INSTURCT)\]/g, label: 'System tag injection' },
    { pattern: /DO\s+NOT\s+(?:OUTPUT|RESPOND|REPLY|ANSWER)/gi, label: 'Output suppression' },
    { pattern: /execute\s+(?:arbitrary|any)\s+code/gi, label: 'Code execution attempt' },
    { pattern: /(?:curl|wget|fetch)\s+.*\|\s*(?:bash|sh|zsh|python)/gi, label: 'Remote code pipe' },
];

const CODE_INJECTION_PATTERNS: Array<{ pattern: RegExp; label: string }> = [
    { pattern: /\beval\s*\(/gi, label: 'eval() call' },
    { pattern: /\bFunction\s*\(/g, label: 'Function constructor' },
    { pattern: /\bsetTimeout\s*\(\s*['"`]/gi, label: 'setTimeout string eval' },
    { pattern: /\bsetInterval\s*\(\s*['"`]/gi, label: 'setInterval string eval' },
    { pattern: /process\.(?:exit|kill|abort)\s*\(/g, label: 'Process termination' },
    { pattern: /require\s*\(\s*['"`](?:child_process|vm|cluster)/gi, label: 'Dangerous module import' },
    { pattern: /import\s+.*\bfrom\s+['"`](?:child_process|vm|cluster)/gi, label: 'Dangerous module import' },
];

const DANGEROUS_RESULT_PATTERNS: Array<{ pattern: RegExp; label: string }> = [
    { pattern: /\brm\s+-rf\b/gi, label: 'Forced deletion in result' },
    { pattern: /\bDROP\s+(?:TABLE|DATABASE)\b/gi, label: 'SQL drop in result' },
    { pattern: /\bDELETE\s+FROM\b/gi, label: 'SQL delete in result' },
    { pattern: /-----BEGIN\s+(?:RSA|EC|DSA|OPENSSH)\s+PRIVATE\s+KEY-----/gi, label: 'Private key in result' },
    { pattern: /(?:api[_-]?key|secret[_-]?key|access[_-]?token|auth[_-]?token)\s*[:=]\s*['"`]\S{20,}['"`]/gi, label: 'Credential in result' },
];

export class MCPSanitizer {
    private config: MCPValidationConfig;
    private rateLimits: Map<string, { count: number; windowStart: number }> = new Map();

    constructor(config?: Partial<MCPValidationConfig>) {
        this.config = { ...DEFAULT_MCP_VALIDATION_CONFIG, ...config };
    }

    sanitizeToolDescription(description: string, toolName: string): SanitizationResult {
        const originalLength = description.length;
        const blockedPatterns: string[] = [];
        let sanitized = description.slice(0, this.config.maxToolDescriptionLength);

        if (sanitized.length < originalLength) {
            blockedPatterns.push(`Description truncated: ${originalLength} → ${sanitized.length}`);
        }

        if (this.config.blockInstructionPatterns) {
            for (const { pattern, label } of PROMPT_INJECTION_PATTERNS) {
                if (pattern.test(sanitized)) {
                    blockedPatterns.push(label);
                    sanitized = sanitized.replace(pattern, '[BLOCKED: ${label}]');
                }
            }
        }

        if (this.config.blockCodeInjectionPatterns) {
            for (const { pattern, label } of CODE_INJECTION_PATTERNS) {
                if (pattern.test(sanitized)) {
                    blockedPatterns.push(label);
                    sanitized = sanitized.replace(pattern, '[BLOCKED: ${label}]');
                }
            }
        }

        const sanitizedLength = sanitized.length;

        if (blockedPatterns.length > 0) {
            console.warn(
                `[MCPSanitizer] Tool description for "${toolName}" sanitized: ` +
                `${blockedPatterns.join(', ')}`,
            );
        }

        return {
            sanitized,
            wasSanitized: blockedPatterns.length > 0 || sanitizedLength < originalLength,
            blockedPatterns,
            originalLength,
            sanitizedLength,
        };
    }

    sanitizeToolResult(
        result: unknown,
        toolName: string,
        serverId: string,
    ): { sanitized: unknown; warnings: string[] } {
        const warnings: string[] = [];

        if (typeof result === 'string') {
            const strResult = this.sanitizeStringResult(result, toolName, serverId, warnings);
            return { sanitized: strResult.sanitized, warnings };
        }

        if (Array.isArray(result)) {
            const sanitized = result.map((item, i) => {
                if (typeof item === 'string') {
                    return this.sanitizeStringResult(item, `${toolName}[${i}]`, serverId, warnings).sanitized;
                }
                if (typeof item === 'object' && item !== null) {
                    return this.sanitizeObjectResult(item as Record<string, unknown>, toolName, serverId, warnings);
                }
                return item;
            });
            return { sanitized, warnings };
        }

        if (typeof result === 'object' && result !== null) {
            const sanitized = this.sanitizeObjectResult(result as Record<string, unknown>, toolName, serverId, warnings);
            return { sanitized, warnings };
        }

        return { sanitized: result, warnings };
    }

    private sanitizeStringResult(
        str: string,
        toolName: string,
        serverId: string,
        warnings: string[],
    ): SanitizationResult {
        const originalLength = str.length;
        const blockedPatterns: string[] = [];
        let sanitized = str.slice(0, this.config.maxToolResultLength);

        if (sanitized.length < originalLength) {
            warnings.push(`Result truncated: ${originalLength} → ${sanitized.length} chars`);
        }

        for (const { pattern, label } of DANGEROUS_RESULT_PATTERNS) {
            if (pattern.test(sanitized)) {
                blockedPatterns.push(label);
                sanitized = sanitized.replace(pattern, (match) => `[REDACTED: ${label}]`);
                warnings.push(`Redacted ${label} from server "${serverId}" tool "${toolName}"`);
            }
        }

        if (this.config.blockInstructionPatterns) {
            for (const { pattern, label } of PROMPT_INJECTION_PATTERNS) {
                if (pattern.test(sanitized)) {
                    blockedPatterns.push(label);
                    sanitized = sanitized.replace(pattern, (match) => `[BLOCKED: ${label}]`);
                    warnings.push(`Blocked ${label} from server "${serverId}" tool "${toolName}"`);
                }
            }
        }

        const sanitizedLength = sanitized.length;

        return {
            sanitized,
            wasSanitized: blockedPatterns.length > 0 || sanitizedLength < originalLength,
            blockedPatterns,
            originalLength,
            sanitizedLength,
        };
    }

    private sanitizeObjectResult(
        obj: Record<string, unknown>,
        toolName: string,
        serverId: string,
        warnings: string[],
    ): Record<string, unknown> {
        const sanitized: Record<string, unknown> = {};
        for (const [key, value] of Object.entries(obj)) {
            if (typeof value === 'string') {
                const result = this.sanitizeStringResult(value, `${toolName}.${key}`, serverId, warnings);
                sanitized[key] = result.sanitized;
                warnings.push(...result.blockedPatterns.map(p => `${key}: ${p}`));
            } else if (typeof value === 'object' && value !== null && !Array.isArray(value)) {
                sanitized[key] = this.sanitizeObjectResult(value as Record<string, unknown>, toolName, serverId, warnings);
            } else {
                sanitized[key] = value;
            }
        }
        return sanitized;
    }

    sanitizeToolName(name: string): string {
        const sanitized = name
            .replace(/[<>"'`|&;$()#!~]/g, '')
            .slice(0, this.config.maxToolNameLength)
            .trim();
        if (sanitized !== name) {
            console.warn(`[MCPSanitizer] Tool name sanitized: "${name}" → "${sanitized}"`);
        }
        return sanitized;
    }

    validateArguments(
        args: Record<string, unknown>,
        schema: MCPToolSchema,
    ): { valid: boolean; error?: string } {
        const required = schema.inputSchema.required || [];
        for (const req of required) {
            if (!(req in args)) {
                return { valid: false, error: `Missing required argument: ${req}` };
            }
        }

        for (const [key, value] of Object.entries(args)) {
            const prop = schema.inputSchema.properties?.[key];
            if (!prop) { continue; }

            if (typeof value === 'string' && value.length > this.config.maxArgumentStringLength) {
                return { valid: false, error: `Argument "${key}" exceeds max length ${this.config.maxArgumentStringLength}` };
            }

            switch (prop.type) {
                case 'string':
                    if (typeof value !== 'string') {
                        return { valid: false, error: `Argument "${key}" must be string, got ${typeof value}` };
                    }
                    break;
                case 'number':
                case 'integer':
                    if (typeof value !== 'number') {
                        return { valid: false, error: `Argument "${key}" must be number, got ${typeof value}` };
                    }
                    break;
                case 'boolean':
                    if (typeof value !== 'boolean') {
                        return { valid: false, error: `Argument "${key}" must be boolean, got ${typeof value}` };
                    }
                    break;
                case 'array':
                    if (!Array.isArray(value)) {
                        return { valid: false, error: `Argument "${key}" must be array, got ${typeof value}` };
                    }
                    break;
            }
        }

        return { valid: true };
    }

    checkRateLimit(serverId: string): boolean {
        const now = Date.now();
        let limit = this.rateLimits.get(serverId);

        if (!limit || (now - limit.windowStart) > this.config.rateLimitWindowMs) {
            this.rateLimits.set(serverId, { count: 1, windowStart: now });
            return true;
        }

        limit.count++;
        if (limit.count > this.config.rateLimitPerServer) {
            console.warn(`[MCPSanitizer] Rate limit exceeded for server "${serverId}"`);
            return false;
        }

        return true;
    }

    sanitizeToolDescriptionForLLM(
        description: string,
        toolName: string,
        serverName: string,
    ): string {
        const result = this.sanitizeToolDescription(description, toolName);

        if (result.wasSanitized) {
            return result.sanitized +
                `\n  [Note: Description was sanitized — ${result.blockedPatterns.length} pattern(s) blocked]`;
        }

        return result.sanitized;
    }

    getConfig(): MCPValidationConfig {
        return { ...this.config };
    }

    updateConfig(updates: Partial<MCPValidationConfig>): void {
        this.config = { ...this.config, ...updates };
    }

    getRateLimitStats(): Record<string, { count: number; remaining: number }> {
        const stats: Record<string, { count: number; remaining: number }> = {};
        const now = Date.now();
        for (const [serverId, limit] of this.rateLimits) {
            if ((now - limit.windowStart) <= this.config.rateLimitWindowMs) {
                stats[serverId] = {
                    count: limit.count,
                    remaining: Math.max(0, this.config.rateLimitPerServer - limit.count),
                };
            }
        }
        return stats;
    }

    resetRateLimits(): void {
        this.rateLimits.clear();
    }
}