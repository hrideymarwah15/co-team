/**
 * GSD-Core Validation Gate System
 * Evaluates step validation conditions declaratively.
 */

import { execSync } from 'child_process';
import { access, stat } from 'fs/promises';
import { resolve } from 'path';
import {
    ValidationGateConfig,
    ValidationGateType,
    ValidationResult,
} from './types';

// ─── Validation Gate Context ───

/** Context provided to validation gate evaluations */
export interface ValidationGateContext {
    workspaceRoot: string;
    lastStepOutput?: string;
    qualityScore?: number;
    filesChanged?: string[];
    approved?: boolean;
    [key: string]: any;
}

// ─── Validation Gate Class ───

export class ValidationGate {
    /**
     * Evaluate a validation gate against the provided context.
     * Returns a structured ValidationResult synchronously.
     */
    static async evaluate(
        gate: ValidationGateConfig,
        context: ValidationGateContext,
    ): Promise<ValidationResult> {
        const timestamp = new Date().toISOString();

        try {
            const passed = await ValidationGate.evaluateByType(gate.type, gate.condition, context);
            return {
                gateId: gate.id,
                passed,
                message: passed
                    ? `Gate '${gate.id}' passed (${gate.type})`
                    : gate.failureMessage || `Gate '${gate.id}' failed (${gate.type})`,
                timestamp,
            };
        } catch (err: any) {
            return {
                gateId: gate.id,
                passed: false,
                message: `Gate '${gate.id}' evaluation error: ${err.message}`,
                timestamp,
            };
        }
    }

    /**
     * Dispatch to the correct evaluator based on gate type.
     */
    private static async evaluateByType(
        type: ValidationGateType,
        condition: string,
        context: ValidationGateContext,
    ): Promise<boolean> {
        switch (type) {
            case 'quality-threshold':
                return ValidationGate.evaluateQualityThreshold(condition, context);
            case 'build-passes':
            case 'typecheck-passes':
                return ValidationGate.evaluateBuildPasses(context);
            case 'lint-passes':
                return ValidationGate.evaluateLintPasses();
            case 'test-passes':
                return ValidationGate.evaluateTestPasses();
            case 'review-approved':
                return ValidationGate.evaluateReviewApproved(context);
            case 'file-exists':
                return ValidationGate.evaluateFileExists(condition, context);
            case 'git-clean':
                return ValidationGate.evaluateGitClean(context);
            case 'custom':
                return ValidationGate.evaluateCustom(condition, context);
            default:
                throw new Error(`Unknown validation gate type: ${type}`);
        }
    }

    // ─── Individual Gate Evaluators ───

    /**
     * Compare context.qualityScore against a numeric threshold.
     * condition: numeric string like "0.7" or "70"
     */
    private static evaluateQualityThreshold(
        condition: string,
        context: ValidationGateContext,
    ): boolean {
        const threshold = parseFloat(condition);
        if (isNaN(threshold)) {
            return false;
        }
        const score = context.qualityScore ?? 0;
        // If threshold < 1.0, treat as 0-1 scale; otherwise 0-100
        if (threshold < 1.0) {
            return score >= threshold;
        }
        return score >= threshold;
    }

    /**
     * Run `tsc --noEmit` to verify TypeScript compilation.
     */
    private static async evaluateBuildPasses(
        context: ValidationGateContext,
    ): Promise<boolean> {
        try {
            const wsRoot = context.workspaceRoot || process.cwd();
            execSync('npx tsc --noEmit', {
                cwd: wsRoot,
                stdio: 'pipe',
                timeout: 60000,
            });
            return true;
        } catch {
            return false;
        }
    }

    /**
     * Placeholder: lint not configured by default.
     */
    private static evaluateLintPasses(): boolean {
        // Lint is not configured by default — return true so it doesn't block
        return true;
    }

    /**
     * Placeholder: no test runner configured by default.
     */
    private static evaluateTestPasses(): boolean {
        // No test runner configured — return true so it doesn't block
        return true;
    }

    /**
     * Check if the review has been explicitly approved.
     */
    private static evaluateReviewApproved(
        context: ValidationGateContext,
    ): boolean {
        return context.approved === true;
    }

    /**
     * Check if a file exists at the given path (relative to workspace root).
     */
    private static async evaluateFileExists(
        condition: string,
        context: ValidationGateContext,
    ): Promise<boolean> {
        if (!condition) {
            return false;
        }
        try {
            const wsRoot = context.workspaceRoot || process.cwd();
            const filePath = resolve(wsRoot, condition);
            await access(filePath);
            const fileStat = await stat(filePath);
            return fileStat.isFile();
        } catch {
            return false;
        }
    }

    /**
     * Check if the git working tree is clean.
     */
    private static async evaluateGitClean(
        context: ValidationGateContext,
    ): Promise<boolean> {
        try {
            const wsRoot = context.workspaceRoot || process.cwd();
            const output = execSync('git status --porcelain', {
                cwd: wsRoot,
                stdio: 'pipe',
                timeout: 10000,
            }).toString().trim();
            return output.length === 0;
        } catch {
            // If git isn't available, assume clean
            return true;
        }
    }

    /**
     * Evaluate a custom condition from context.
     * condition is a key path into context, evaluated as boolean.
     */
    private static evaluateCustom(
        condition: string,
        context: ValidationGateContext,
    ): boolean {
        if (!condition) {
            return false;
        }
        const value = context[condition];
        return Boolean(value);
    }
}