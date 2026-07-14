/**
 * Shared Memory Utilities
 * Deduplicated embedding generation and similarity functions.
 * Used by SqliteMemoryProxy, VectorMemoryStore, and UnifiedMemoryStore.
 */

import { execSync } from 'child_process';

export interface EmbeddingResult {
    vector: number[];
    model: string;
    latencyMs: number;
}

const OLLAMA_ENDPOINT = process.env.OLLAMA_ENDPOINT || 'http://localhost:11434';
const OLLAMA_MODEL = process.env.OLLAMA_MODEL || 'all-minilm:l6-v2';

let embeddingCache = new Map<string, { vector: number[]; timestamp: number }>();
const CACHE_TTL_MS = 300_000; // 5 minutes
const MAX_CACHE_SIZE = 500;

export function clearEmbeddingCache(): void {
    embeddingCache.clear();
}

export function getEmbeddingCacheSize(): number {
    return embeddingCache.size;
}

export async function getEmbedding(text: string): Promise<EmbeddingResult> {
    const cacheKey = text.slice(0, 200).trim();

    const cached = embeddingCache.get(cacheKey);
    if (cached && (Date.now() - cached.timestamp) < CACHE_TTL_MS) {
        return {
            vector: cached.vector,
            model: OLLAMA_MODEL,
            latencyMs: 0,
        };
    }

    const startMs = Date.now();
    const sanitized = JSON.stringify(text.slice(0, 4096));

    try {
        const response = await fetch(`${OLLAMA_ENDPOINT}/api/embeddings`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ model: OLLAMA_MODEL, prompt: sanitized }),
            signal: AbortSignal.timeout(15_000),
        });

        if (!response.ok) {
            throw new Error(`Ollama embeddings returned status ${response.status}`);
        }

        const data = await response.json() as { embedding?: number[] };
        const vector = data.embedding || [];

        if (vector.length === 0) {
            throw new Error('Ollama returned empty embedding');
        }

        // Evict oldest entries if cache is full
        if (embeddingCache.size >= MAX_CACHE_SIZE) {
            const oldest = [...embeddingCache.entries()]
                .sort((a, b) => a[1].timestamp - b[1].timestamp)[0];
            if (oldest) {
                embeddingCache.delete(oldest[0]);
            }
        }

        embeddingCache.set(cacheKey, { vector, timestamp: Date.now() });

        const latencyMs = Date.now() - startMs;
        return { vector, model: OLLAMA_MODEL, latencyMs };
    } catch (err: any) {
        console.error(`[MemoryUtils] Embedding generation failed: ${err.message}`);
        throw err;
    }
}

export function cosineSimilarity(a: number[], b: number[]): number {
    if (a.length === 0 || b.length === 0) { return 0; }
    if (a.length !== b.length) {
        const minLen = Math.min(a.length, b.length);
        const aSliced = a.slice(0, minLen);
        const bSliced = b.slice(0, minLen);
        return computeCosine(aSliced, bSliced);
    }
    return computeCosine(a, b);
}

function computeCosine(a: number[], b: number[]): number {
    let dotProduct = 0;
    let normA = 0;
    let normB = 0;

    for (let i = 0; i < a.length; i++) {
        dotProduct += a[i] * b[i];
        normA += a[i] * a[i];
        normB += b[i] * b[i];
    }

    if (normA === 0 || normB === 0) { return 0; }
    return dotProduct / (Math.sqrt(normA) * Math.sqrt(normB));
}

export function jaccardSimilarity(a: string[], b: string[]): number {
    if (a.length === 0 && b.length === 0) { return 1; }
    const setA = new Set(a);
    const setB = new Set(b);
    const intersection = new Set([...setA].filter(x => setB.has(x)));
    const union = new Set([...setA, ...setB]);
    return intersection.size / union.size;
}

export function textSimilarity(a: string, b: string): number {
    const tokensA = new Set(a.toLowerCase().split(/\W+/).filter(t => t.length > 1));
    const tokensB = new Set(b.toLowerCase().split(/\W+/).filter(t => t.length > 1));
    const intersection = new Set([...tokensA].filter(t => tokensB.has(t)));
    const union = new Set([...tokensA, ...tokensB]);
    if (union.size === 0) { return 0; }
    return intersection.size / union.size;
}

export function normalizeVector(vector: number[]): number[] {
    const magnitude = Math.sqrt(vector.reduce((sum, v) => sum + v * v, 0));
    if (magnitude === 0) { return vector; }
    return vector.map(v => v / magnitude);
}

export function vectorDotProduct(a: number[], b: number[]): number {
    const len = Math.min(a.length, b.length);
    let sum = 0;
    for (let i = 0; i < len; i++) {
        sum += a[i] * b[i];
    }
    return sum;
}

export function isOllamaAvailable(): boolean {
    try {
        const result = execSync(`curl -s -o /dev/null -w "%{http_code}" ${OLLAMA_ENDPOINT}/api/tags`, {
            timeout: 3000,
            stdio: 'pipe',
            encoding: 'utf-8',
        }).trim();
        return result === '200';
    } catch {
        return false;
    }
}