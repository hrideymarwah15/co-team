/**
 * Enhanced Memory — Conversation History + Token Stats
 * Persists across sessions. Searchable. Tracks token efficiency.
 */
import * as path from 'path';
import * as fs from 'fs';
import { AgentResult } from '../agents/base';
import { TokenUsage } from '../providers/types';

interface ConversationEntry {
    id: string;
    task: string;
    results: AgentResult[];
    summary: string;
    tokenUsage: TokenUsage;
    mode: string;
    complexity: string;
    qualityScore: number;
    createdAt: number;
}

export class Memory {
    private storagePath: string;
    private conversations: ConversationEntry[] = [];

    constructor(storagePathOrContext: any) {
        if (typeof storagePathOrContext === 'string') {
            this.storagePath = path.join(storagePathOrContext, 'memory.json');
        } else if (storagePathOrContext && storagePathOrContext.globalStorageUri) {
            this.storagePath = path.join(storagePathOrContext.globalStorageUri.fsPath, 'memory.json');
        } else {
            this.storagePath = path.join(process.cwd(), '.coteam_memory.json');
        }
        this.load();
    }

    private load(): void {
        try {
            const dir = path.dirname(this.storagePath);
            if (!fs.existsSync(dir)) { fs.mkdirSync(dir, { recursive: true }); }
            if (fs.existsSync(this.storagePath)) {
                this.conversations = JSON.parse(fs.readFileSync(this.storagePath, 'utf-8'));
            }
        } catch { this.conversations = []; }
    }

    private save(): void {
        try {
            const dir = path.dirname(this.storagePath);
            if (!fs.existsSync(dir)) { fs.mkdirSync(dir, { recursive: true }); }
            fs.writeFileSync(this.storagePath, JSON.stringify(this.conversations, null, 2), 'utf-8');
        } catch (err) { console.error('[Co-Team Memory] save failed:', err); }
    }

    store(task: string, results: AgentResult[], summary: string, tokenUsage: TokenUsage, mode: string, complexity: string, qualityScore = 50): string {
        const id = `conv_${Date.now()}`;
        this.conversations.push({ id, task, results, summary, tokenUsage, mode, complexity, qualityScore, createdAt: Date.now() });
        // Keep max 50 conversations
        if (this.conversations.length > 50) { this.conversations = this.conversations.slice(-50); }
        this.save();
        return id;
    }

    getAll(): ConversationEntry[] { return [...this.conversations]; }
    getRecent(count = 5): ConversationEntry[] { return this.conversations.slice(-count); }
    getById(id: string): ConversationEntry | undefined { return this.conversations.find(c => c.id === id); }

    /** Search conversations by keyword */
    search(query: string): ConversationEntry[] {
        const lower = query.toLowerCase();
        return this.conversations.filter(c =>
            c.task.toLowerCase().includes(lower) ||
            c.summary.toLowerCase().includes(lower)
        );
    }

    /** Get aggregate token stats + quality metrics */
    getStats(): { totalConversations: number; totalCopilotTokens: number; totalFreeTokens: number; totalLocalTokens: number; avgTokensPerTask: number; avgQuality: number; bestQuality: number } {
        const total = this.conversations.length;
        let copilot = 0, free = 0, local = 0, qualitySum = 0, bestQuality = 0;
        for (const c of this.conversations) {
            if (c.tokenUsage) {
                copilot += c.tokenUsage.copilotTokens || 0;
                free += c.tokenUsage.freeTokens || 0;
                local += c.tokenUsage.localTokens || 0;
            }
            const q = c.qualityScore || 50;
            qualitySum += q;
            if (q > bestQuality) { bestQuality = q; }
        }
        return {
            totalConversations: total,
            totalCopilotTokens: copilot,
            totalFreeTokens: free,
            totalLocalTokens: local,
            avgTokensPerTask: total > 0 ? Math.round((copilot + free + local) / total) : 0,
            avgQuality: total > 0 ? Math.round(qualitySum / total) : 0,
            bestQuality,
        };
    }

    clear(): void { this.conversations = []; this.save(); }
}
