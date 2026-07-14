import Database from 'better-sqlite3';
import { getEmbedding as getEmbeddingUtil, cosineSimilarity } from './utils';
import * as fs from 'fs';
import * as path from 'path';

export interface MemoryRecord {
    id: string;
    type: 'fact' | 'rule' | 'decision' | 'conversation';
    content: string;
    embedding: string; // Stored as JSON array string for basic DBs
    timestamp: number;
}

/**
 * Intelligent Memory Proxy
 * Uses local SQLite database with semantic embeddings to store facts, development rules, and decisions.
 */
export class SqliteMemoryProxy {
    private db: Database.Database;

    constructor(dbPath: string) {
        // Ensure directory exists
        const dir = path.dirname(dbPath);
        if (!fs.existsSync(dir)) {
            fs.mkdirSync(dir, { recursive: true });
        }
        
        this.db = new Database(dbPath);
        this.initializeDB();
    }

    private initializeDB() {
        this.db.exec(`
            CREATE TABLE IF NOT EXISTS memories (
                id TEXT PRIMARY KEY,
                type TEXT NOT NULL,
                content TEXT NOT NULL,
                embedding TEXT NOT NULL,
                timestamp INTEGER NOT NULL
            )
        `);
    }

    private async getEmbedding(text: string): Promise<number[]> {
        try {
            const result = await getEmbeddingUtil(text);
            return result.vector;
        } catch (e) {
            console.warn('[SqliteMemoryProxy] Failed to get embedding:', e);
            return [];
        }
    }

    private cosineSimilarity(vecA: number[], vecB: number[]): number {
        let dotProduct = 0;
        let normA = 0;
        let normB = 0;
        for (let i = 0; i < vecA.length; i++) {
            dotProduct += vecA[i] * vecB[i];
            normA += vecA[i] * vecA[i];
            normB += vecB[i] * vecB[i];
        }
        if (normA === 0 || normB === 0) return 0;
        return dotProduct / (Math.sqrt(normA) * Math.sqrt(normB));
    }

    /** Extract memories autonomously from text */
    async storeMemory(type: MemoryRecord['type'], content: string) {
        const embedding = await this.getEmbedding(content);
        if (embedding.length === 0) return;

        const stmt = this.db.prepare(`
            INSERT INTO memories (id, type, content, embedding, timestamp)
            VALUES (?, ?, ?, ?, ?)
        `);

        stmt.run(
            `mem_${Date.now()}_${Math.floor(Math.random() * 1000)}`,
            type,
            content,
            JSON.stringify(embedding),
            Date.now()
        );
    }

    /** Retrieve semantically relevant memories */
    async retrieveRelevant(query: string, limit: number = 5): Promise<MemoryRecord[]> {
        const queryEmbedding = await this.getEmbedding(query);
        if (queryEmbedding.length === 0) return [];

        const stmt = this.db.prepare(`SELECT * FROM memories`);
        const rows = stmt.all() as any[];

        const scored = rows.map(row => {
            const embedding = JSON.parse(row.embedding) as number[];
            const score = this.cosineSimilarity(queryEmbedding, embedding);
            return { ...row, score };
        });

        // Sort by highest similarity
        scored.sort((a, b) => b.score - a.score);

        return scored.slice(0, limit).map(row => ({
            id: row.id,
            type: row.type,
            content: row.content,
            embedding: row.embedding,
            timestamp: row.timestamp
        }));
    }
}
