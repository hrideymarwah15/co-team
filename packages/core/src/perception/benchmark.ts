/**
 * Benchmark — Lightweight performance metrics tracker (avg, p50, p95, p99)
 * 
 * Accumulates timing samples and computes aggregate statistics.
 * Designed for in-code performance tracking of the perception pipeline.
 */
export interface BenchmarkStats {
    count: number;
    avg: number;
    p50: number;
    p95: number;
    p99: number;
    min: number;
    max: number;
    total: number;
}

export class Benchmark {
    private samples: number[] = [];
    private maxSamples: number;

    constructor(maxSamples = 1000) {
        this.maxSamples = maxSamples;
    }

    /** Record a duration sample in milliseconds */
    record(durationMs: number): void {
        this.samples.push(durationMs);
        if (this.samples.length > this.maxSamples) {
            this.samples.shift();
        }
    }

    /** Compute aggregate statistics from recorded samples */
    stats(): BenchmarkStats {
        if (this.samples.length === 0) {
            return { count: 0, avg: 0, p50: 0, p95: 0, p99: 0, min: 0, max: 0, total: 0 };
        }

        const sorted = [...this.samples].sort((a, b) => a - b);
        const count = sorted.length;
        const total = sorted.reduce((sum, v) => sum + v, 0);
        const avg = total / count;

        const percentile = (p: number): number => {
            const index = Math.ceil((p / 100) * count) - 1;
            return sorted[Math.max(0, Math.min(index, count - 1))];
        };

        return {
            count,
            avg: Math.round(avg * 100) / 100,
            p50: percentile(50),
            p95: percentile(95),
            p99: percentile(99),
            min: sorted[0],
            max: sorted[count - 1],
            total: Math.round(total * 100) / 100,
        };
    }

    /** Clear all recorded samples */
    reset(): void {
        this.samples = [];
    }

    /** Number of samples currently stored */
    get size(): number {
        return this.samples.length;
    }
}