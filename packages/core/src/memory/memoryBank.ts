import * as fs from 'fs/promises';
import * as path from 'path';
import { existsSync } from 'fs';

export interface MemoryBankState {
    projectBrief: string;
    productContext: string;
    systemPatterns: string;
    techContext: string;
    activeContext: string;
    progress: string;
}

/**
 * Manages persistent, human-readable memory banks.
 * Modeled after Cline's 6-file hierarchy to provide
 * long-horizon state continuity across discrete sessions.
 */
export class MemoryBank {
    private memoryDir: string;
    
    private paths: Record<keyof MemoryBankState, string>;
    private templates: Record<keyof MemoryBankState, string>;

    constructor(private workspaceRoot: string) {
        this.memoryDir = path.join(workspaceRoot, '.coteam', 'memory');
        
        this.paths = {
            projectBrief: path.join(this.memoryDir, 'projectbrief.md'),
            productContext: path.join(this.memoryDir, 'productContext.md'),
            systemPatterns: path.join(this.memoryDir, 'systemPatterns.md'),
            techContext: path.join(this.memoryDir, 'techContext.md'),
            activeContext: path.join(this.memoryDir, 'activeContext.md'),
            progress: path.join(this.memoryDir, 'progress.md'),
        };

        this.templates = {
            projectBrief: '# Project Brief\n\nDefine the core goals, requirements, and long-term vision of this project here.',
            productContext: '# Product Context\n\nExplain the project\'s purpose, the problems it solves, and UX goals here.',
            systemPatterns: '# System Patterns\n\nDetail the technical architecture, design patterns, and key decision paths here.',
            techContext: '# Tech Context\n\nOutline the technologies, development environment, dependencies, and constraints here.',
            activeContext: '# Active Context\n\nTrack current session progress, recent decisions, and immediate next steps here.',
            progress: '# Progress\n\nLog what works, what remains to be built, and known issues here.',
        };
    }

    /**
     * Initializes the memory directory and files if they do not exist.
     */
    async init(): Promise<void> {
        try {
            if (!existsSync(this.memoryDir)) {
                await fs.mkdir(this.memoryDir, { recursive: true });
            }

            for (const [key, filePath] of Object.entries(this.paths)) {
                if (!existsSync(filePath)) {
                    await fs.writeFile(filePath, this.templates[key as keyof MemoryBankState], 'utf-8');
                }
            }
        } catch (error) {
            console.error('[MemoryBank] Failed to initialize memory bank:', error);
        }
    }

    /**
     * Reads the current state of all memory banks.
     */
    async read(): Promise<MemoryBankState> {
        try {
            await this.init(); // Ensure they exist

            const [
                projectBrief, productContext, systemPatterns, 
                techContext, activeContext, progress
            ] = await Promise.all([
                fs.readFile(this.paths.projectBrief, 'utf-8'),
                fs.readFile(this.paths.productContext, 'utf-8'),
                fs.readFile(this.paths.systemPatterns, 'utf-8'),
                fs.readFile(this.paths.techContext, 'utf-8'),
                fs.readFile(this.paths.activeContext, 'utf-8'),
                fs.readFile(this.paths.progress, 'utf-8'),
            ]);

            return { 
                projectBrief, productContext, systemPatterns, 
                techContext, activeContext, progress 
            };
        } catch (error) {
            console.error('[MemoryBank] Failed to read memory bank:', error);
            return { 
                projectBrief: '', productContext: '', systemPatterns: '', 
                techContext: '', activeContext: '', progress: '' 
            };
        }
    }

    /**
     * Updates a specific memory bank file.
     */
    async update(key: keyof MemoryBankState, content: string): Promise<void> {
        try {
            await this.init();
            await fs.writeFile(this.paths[key], content, 'utf-8');
        } catch (error) {
            console.error(`[MemoryBank] Failed to update ${key}:`, error);
        }
    }
}
