/**
 * BM25 (Best Matching 25) — Keyword Ranking Algorithm
 *
 * Pure TypeScript implementation — zero external dependencies.
 * Used by SymbolGraphGenerator (repo map) and VectorMemory (RAG search).
 *
 * Algorithm: Okapi BM25 with parameterized k1 and b constants.
 *   Score(D, Q) = Σ IDF(qi) · (f(qi,D) · (k1+1)) / (f(qi,D) + k1·(1-b+b·|D|/avgdl))
 *
 * Where:
 *   f(qi,D) = term frequency of query term qi in document D
 *   |D|     = document length (in terms)
 *   avgdl   = average document length across corpus
 *   k1      = term frequency saturation parameter (default 1.2)
 *   b       = length normalization parameter (default 0.75)
 *   IDF(qi) = log((N - n(qi) + 0.5) / (n(qi) + 0.5) + 1)
 */
export class BM25Engine {
    private k1: number;
    private b: number;
    private docCount = 0;
    private avgDocLength = 0;
    private termDocFreq: Map<string, number> = new Map();
    private docTerms: Map<string, { terms: string[]; termFreq: Map<string, number> }> = new Map();

    constructor(k1 = 1.2, b = 0.75) {
        this.k1 = k1;
        this.b = b;
    }

    /** Add a document to the BM25 index */
    addDocument(docId: string, text: string): void {
        const terms = this.tokenize(text);
        const termFreq = new Map<string, number>();
        for (const term of terms) {
            termFreq.set(term, (termFreq.get(term) || 0) + 1);
        }

        this.docTerms.set(docId, { terms, termFreq });
        this.docCount++;
        this.avgDocLength = (this.avgDocLength * (this.docCount - 1) + terms.length) / this.docCount;

        for (const term of new Set(terms)) {
            this.termDocFreq.set(term, (this.termDocFreq.get(term) || 0) + 1);
        }
    }

    /** Remove a document from the BM25 index */
    removeDocument(docId: string): void {
        const docData = this.docTerms.get(docId);
        if (!docData) return;

        for (const term of new Set(docData.terms)) {
            const freq = this.termDocFreq.get(term);
            if (freq !== undefined) {
                if (freq <= 1) {
                    this.termDocFreq.delete(term);
                } else {
                    this.termDocFreq.set(term, freq - 1);
                }
            }
        }

        const totalTerms = this.avgDocLength * this.docCount;
        this.docCount--;
        this.avgDocLength = this.docCount > 0 ? (totalTerms - docData.terms.length) / this.docCount : 0;

        this.docTerms.delete(docId);
    }

    /** Score a query against all indexed documents, returning a map of docId → score */
    score(query: string): Map<string, number> {
        const queryTerms = this.tokenize(query);
        const scores = new Map<string, number>();

        if (this.docCount === 0 || queryTerms.length === 0) return scores;

        for (const [docId, docData] of this.docTerms) {
            let score = 0;
            const docLength = docData.terms.length;

            for (const qt of queryTerms) {
                const tf = docData.termFreq.get(qt) || 0;
                if (tf === 0) continue;

                const df = this.termDocFreq.get(qt) || 0;
                const idf = Math.log((this.docCount - df + 0.5) / (df + 0.5) + 1);
                const numerator = tf * (this.k1 + 1);
                const denominator = tf + this.k1 * (1 - this.b + this.b * docLength / this.avgDocLength);
                score += idf * numerator / denominator;
            }

            if (score > 0) {
                scores.set(docId, score);
            }
        }

        return scores;
    }

    /** Get top-N scoring documents for a query */
    topN(query: string, n: number): Array<{ docId: string; score: number }> {
        const scores = this.score(query);
        const sorted = [...scores.entries()].sort((a, b) => b[1] - a[1]);
        return sorted.slice(0, n).map(([docId, score]) => ({ docId, score }));
    }

    /** Simple tokenizer: lowercase, split on non-alphanumeric, filter short tokens */
    private tokenize(text: string): string[] {
        return text
            .toLowerCase()
            .replace(/[^\w\s]/g, ' ')
            .split(/\s+/)
            .filter(t => t.length >= 2);
    }

    /** Clear the entire index */
    clear(): void {
        this.docCount = 0;
        this.avgDocLength = 0;
        this.termDocFreq.clear();
        this.docTerms.clear();
    }

    /** Number of documents in the index */
    get size(): number {
        return this.docCount;
    }

    /** Average document length */
    get averageDocLength(): number {
        return this.avgDocLength;
    }
}