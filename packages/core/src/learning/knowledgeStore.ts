import * as path from 'path';
import * as fs from 'fs';

export interface KnowledgeEntry {
    id: string;
    type: 'pattern' | 'solution' | 'error-fix' | 'documentation' | 'convention';
    title: string;
    content: string;
    tags: string[];
    tfidfVector: number[];
    quality: number; // 0-100
    usageCount: number;
    lastUsed: number;
    createdAt: number;
}

export interface SearchResult {
    entry: KnowledgeEntry;
    score: number; // 0-1 similarity
}

export interface KnowledgeStats {
    totalEntries: number;
    byType: Record<string, number>;
    avgQuality: number;
    vocabularySize: number;
    totalUsage: number;
}

const MAX_ENTRIES = 500;
const MAX_VOCABULARY = 5000;
const MIN_WORD_LENGTH = 2;
const STOP_WORDS = new Set([
    'the', 'a', 'an', 'is', 'are', 'was', 'were', 'be', 'been', 'being',
    'have', 'has', 'had', 'do', 'does', 'did', 'will', 'would', 'could',
    'should', 'may', 'might', 'shall', 'can', 'need', 'dare', 'ought',
    'to', 'of', 'in', 'for', 'on', 'with', 'at', 'by', 'from', 'as',
    'into', 'through', 'during', 'before', 'after', 'above', 'below',
    'and', 'but', 'or', 'not', 'no', 'nor', 'so', 'yet', 'both', 'either',
    'this', 'that', 'these', 'those', 'it', 'its', 'they', 'them', 'their',
    'we', 'us', 'our', 'you', 'your', 'he', 'she', 'him', 'her', 'me', 'my',
    'if', 'then', 'else', 'when', 'up', 'out', 'about', 'which', 'what',
]);

export class KnowledgeStore {
    private entries: KnowledgeEntry[] = [];
    private vocabulary: Map<string, number> = new Map(); // word → index
    private idf: Map<string, number> = new Map(); // word → inverse document frequency
    private context: any;
    private storagePath: string | undefined;

    constructor(storagePathOrContext?: any) {
        if (typeof storagePathOrContext === 'string') {
            this.storagePath = path.join(storagePathOrContext, 'knowledge_store.json');
        } else if (storagePathOrContext && storagePathOrContext.globalState) {
            this.context = storagePathOrContext;
        } else {
            this.storagePath = path.join(process.cwd(), '.coteam_knowledge.json');
        }
        this.loadStore();
    }

    // ── Indexing ──

    /** Add a new knowledge entry */
    add(entry: Omit<KnowledgeEntry, 'id' | 'tfidfVector' | 'usageCount' | 'lastUsed' | 'createdAt'>): KnowledgeEntry {
        const fullEntry: KnowledgeEntry = {
            ...entry,
            id: `k_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
            tfidfVector: [],
            usageCount: 0,
            lastUsed: 0,
            createdAt: Date.now(),
        };

        // Compute TF-IDF vector
        fullEntry.tfidfVector = this.computeTFIDF(entry.content + ' ' + entry.title + ' ' + entry.tags.join(' '));

        this.entries.push(fullEntry);

        // Enforce max entries (evict lowest quality + least used)
        if (this.entries.length > MAX_ENTRIES) {
            this.evict();
        }

        // Rebuild IDF periodically
        if (this.entries.length % 50 === 0) {
            this.rebuildIDF();
        }

        this.saveStore();
        return fullEntry;
    }

    /** Index a code solution from a successful build */
    indexSolution(task: string, codeOutput: string, qualityScore: number, tags?: string[]): KnowledgeEntry {
        return this.add({
            type: 'solution',
            title: task.substring(0, 200),
            content: this.extractKeyPatterns(codeOutput),
            tags: tags || this.autoTag(task + ' ' + codeOutput),
            quality: qualityScore,
        });
    }

    /** Index an error → fix mapping from auto-debug */
    indexErrorFix(error: string, fix: string, qualityScore: number): KnowledgeEntry {
        return this.add({
            type: 'error-fix',
            title: `Fix: ${error.substring(0, 100)}`,
            content: `ERROR: ${error}\n\nFIX: ${fix}`,
            tags: this.autoTag(error + ' ' + fix),
            quality: qualityScore,
        });
    }

    /** Index a code pattern (design pattern, architecture decision, etc.) */
    indexPattern(name: string, description: string, codeExample: string, tags?: string[]): KnowledgeEntry {
        return this.add({
            type: 'pattern',
            title: name,
            content: `${description}\n\nExample:\n${codeExample}`,
            tags: tags || this.autoTag(name + ' ' + description),
            quality: 80,
        });
    }

    /** Index documentation */
    indexDocumentation(title: string, content: string, tags?: string[]): KnowledgeEntry {
        return this.add({
            type: 'documentation',
            title,
            content: content.substring(0, 5000), // Cap content size
            tags: tags || this.autoTag(content),
            quality: 90,
        });
    }

    // ── Retrieval ──

    /** Search for relevant knowledge entries */
    search(query: string, options?: { type?: KnowledgeEntry['type']; maxResults?: number; minScore?: number }): SearchResult[] {
        const maxResults = options?.maxResults || 5;
        const minScore = options?.minScore || 0.1;

        const queryVector = this.computeTFIDF(query);

        let candidates = this.entries;
        if (options?.type) {
            candidates = candidates.filter(e => e.type === options.type);
        }

        const scored = candidates.map(entry => ({
            entry,
            score: this.cosineSimilarity(queryVector, entry.tfidfVector),
        }));

        // Sort by score descending
        scored.sort((a, b) => b.score - a.score);

        // Filter by minimum score and limit results
        const results = scored
            .filter(r => r.score >= minScore)
            .slice(0, maxResults);

        // Update usage counts
        for (const result of results) {
            result.entry.usageCount++;
            result.entry.lastUsed = Date.now();
        }

        if (results.length > 0) {
            this.saveStore();
        }

        return results;
    }

    /** Find similar solutions to a task */
    findSimilarSolutions(task: string, maxResults = 3): SearchResult[] {
        return this.search(task, { type: 'solution', maxResults, minScore: 0.15 });
    }

    /** Find relevant error fixes */
    findErrorFixes(error: string, maxResults = 3): SearchResult[] {
        return this.search(error, { type: 'error-fix', maxResults, minScore: 0.2 });
    }

    /** Build a context string with relevant knowledge for a task */
    buildContext(task: string, maxTokens = 500): string {
        const results = this.search(task, { maxResults: 5, minScore: 0.1 });
        if (results.length === 0) { return ''; }

        const parts: string[] = ['--- RELEVANT KNOWLEDGE ---'];

        let tokenCount = 10; // Header
        for (const r of results) {
            const entry = r.entry;
            const block = `\n[${entry.type}] ${entry.title} (score: ${(r.score * 100).toFixed(0)}%, quality: ${entry.quality}%):\n${entry.content}`;
            const blockTokens = Math.ceil(block.length / 4);

            if (tokenCount + blockTokens > maxTokens) {
                // Try truncated version
                const remaining = (maxTokens - tokenCount) * 4;
                if (remaining > 100) {
                    parts.push(block.substring(0, remaining) + '\n...(truncated)');
                }
                break;
            }

            parts.push(block);
            tokenCount += blockTokens;
        }

        return parts.join('\n');
    }

    // ── Statistics ──

    getStats(): KnowledgeStats {
        const byType: Record<string, number> = {};
        let totalQuality = 0;
        let totalUsage = 0;

        for (const entry of this.entries) {
            byType[entry.type] = (byType[entry.type] || 0) + 1;
            totalQuality += entry.quality;
            totalUsage += entry.usageCount;
        }

        return {
            totalEntries: this.entries.length,
            byType,
            avgQuality: this.entries.length > 0 ? Math.round(totalQuality / this.entries.length) : 0,
            vocabularySize: this.vocabulary.size,
            totalUsage,
        };
    }

    /** Clear all stored knowledge */
    clear(): void {
        this.entries = [];
        this.vocabulary.clear();
        this.idf.clear();
        this.saveStore();
    }

    // ── TF-IDF Engine ──

    private computeTFIDF(text: string): number[] {
        const words = this.tokenize(text);
        const tf = new Map<string, number>();

        // Compute term frequency
        for (const word of words) {
            tf.set(word, (tf.get(word) || 0) + 1);
        }

        // Normalize TF
        const maxTf = Math.max(...tf.values(), 1);

        // Build vocabulary index for new words
        for (const word of tf.keys()) {
            if (!this.vocabulary.has(word) && this.vocabulary.size < MAX_VOCABULARY) {
                this.vocabulary.set(word, this.vocabulary.size);
            }
        }

        // Compute TF-IDF vector
        const vector = new Array(this.vocabulary.size).fill(0);
        for (const [word, count] of tf) {
            const idx = this.vocabulary.get(word);
            if (idx !== undefined) {
                const normalizedTf = count / maxTf;
                const idfVal = this.idf.get(word) || Math.log(this.entries.length + 1);
                vector[idx] = normalizedTf * idfVal;
            }
        }

        return vector;
    }

    private rebuildIDF(): void {
        const docCount = this.entries.length + 1;
        const docFreq = new Map<string, number>();

        for (const entry of this.entries) {
            const words = new Set(this.tokenize(entry.content + ' ' + entry.title));
            for (const word of words) {
                docFreq.set(word, (docFreq.get(word) || 0) + 1);
            }
        }

        this.idf.clear();
        for (const [word, freq] of docFreq) {
            this.idf.set(word, Math.log(docCount / (freq + 1)));
        }

        // Re-compute vectors for all entries
        for (const entry of this.entries) {
            entry.tfidfVector = this.computeTFIDF(entry.content + ' ' + entry.title + ' ' + entry.tags.join(' '));
        }
    }

    private cosineSimilarity(a: number[], b: number[]): number {
        const len = Math.min(a.length, b.length);
        if (len === 0) { return 0; }

        let dotProduct = 0;
        let normA = 0;
        let normB = 0;

        for (let i = 0; i < len; i++) {
            dotProduct += a[i] * b[i];
            normA += a[i] * a[i];
            normB += b[i] * b[i];
        }

        const denom = Math.sqrt(normA) * Math.sqrt(normB);
        return denom > 0 ? dotProduct / denom : 0;
    }

    private tokenize(text: string): string[] {
        return text
            .toLowerCase()
            .replace(/[^a-z0-9\s_-]/g, ' ')
            .split(/\s+/)
            .filter(w => w.length >= MIN_WORD_LENGTH && !STOP_WORDS.has(w));
    }

    // ── Utility ──

    private extractKeyPatterns(code: string): string {
        // Extract key patterns: imports, exports, class/function signatures
        const lines = code.split('\n');
        const key: string[] = [];
        const sigPatterns = /^\s*(import|export|class|interface|type|function|const|async|router\.|app\.)/;

        for (const line of lines) {
            if (sigPatterns.test(line)) {
                key.push(line.trim());
            }
        }

        return key.slice(0, 50).join('\n');
    }

    private autoTag(text: string): string[] {
        const words = this.tokenize(text);
        const freq = new Map<string, number>();

        for (const word of words) {
            freq.set(word, (freq.get(word) || 0) + 1);
        }

        // Return top 10 most frequent words as tags
        return [...freq.entries()]
            .sort((a, b) => b[1] - a[1])
            .slice(0, 10)
            .map(([word]) => word);
    }

    private evict(): void {
        // Score each entry: quality * 0.4 + recency * 0.3 + usage * 0.3
        const now = Date.now();
        const maxAge = 30 * 24 * 60 * 60 * 1000; // 30 days

        this.entries.sort((a, b) => {
            const scoreA = (a.quality / 100) * 0.4
                + (1 - Math.min(1, (now - a.lastUsed) / maxAge)) * 0.3
                + (Math.min(1, a.usageCount / 10)) * 0.3;
            const scoreB = (b.quality / 100) * 0.4
                + (1 - Math.min(1, (now - b.lastUsed) / maxAge)) * 0.3
                + (Math.min(1, b.usageCount / 10)) * 0.3;
            return scoreB - scoreA;
        });

        // Keep top MAX_ENTRIES
        this.entries = this.entries.slice(0, MAX_ENTRIES);
    }

    // ── Persistence ──

    private loadStore(): void {
        if (this.context) {
            const data = this.context.globalState.get('coTeam.knowledgeStore');
            if (data) {
                this.entries = data.entries || [];
                this.vocabulary = new Map(data.vocabulary || []);
                this.idf = new Map(data.idf || []);
            }
        } else if (this.storagePath && fs.existsSync(this.storagePath)) {
            try {
                const data = JSON.parse(fs.readFileSync(this.storagePath, 'utf-8'));
                this.entries = data.entries || [];
                this.vocabulary = new Map(data.vocabulary || []);
                this.idf = new Map(data.idf || []);
            } catch {
                this.entries = [];
            }
        }
    }

    private saveStore(): void {
        if (this.context) {
            this.context.globalState.update('coTeam.knowledgeStore', {
                entries: this.entries,
                vocabulary: [...this.vocabulary.entries()],
                idf: [...this.idf.entries()],
            });
        } else if (this.storagePath) {
            try {
                const dir = path.dirname(this.storagePath);
                if (!fs.existsSync(dir)) { fs.mkdirSync(dir, { recursive: true }); }
                fs.writeFileSync(this.storagePath, JSON.stringify({
                    entries: this.entries,
                    vocabulary: [...this.vocabulary.entries()],
                    idf: [...this.idf.entries()],
                }, null, 2), 'utf-8');
            } catch (err) {
                console.error('[KnowledgeStore] Save failed:', err);
            }
        }
    }
}
