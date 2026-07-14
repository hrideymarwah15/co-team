import express from 'express';
import * as path from 'path';
import { fileURLToPath } from 'url';
import { Orchestrator, ConfigManager, WorkspaceScanner, Memory } from '@co-team/core';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export function startServer(port = 3000) {
    const app = express();
    app.use(express.json({ limit: '10mb' }));

    // Serve static files from the web directory
    const publicPath = path.join(__dirname, '../web');
    app.use(express.static(publicPath));

    // Fallback to index.html for UI
    app.get('/', (req, res) => {
        res.sendFile(path.join(publicPath, 'index.html'));
    });

    // ── API Endpoints ──

    // SSE endpoint to run a task
    app.get('/api/run', async (req, res) => {
        const task = req.query.task as string;
        if (!task) {
            res.status(400).json({ error: 'Missing task parameter' });
            return;
        }

        // Set up Server-Sent Events headers
        res.setHeader('Content-Type', 'text/event-stream');
        res.setHeader('Cache-Control', 'no-cache');
        res.setHeader('Connection', 'keep-alive');
        res.flushHeaders();

        // Load config for workspace root
        const workspaceRoot = process.cwd();
        ConfigManager.load(workspaceRoot);

        const extensionPath = path.join(__dirname, '..', '..', 'core');
        const memory = new Memory(workspaceRoot);
        const orchestrator = new Orchestrator(memory, extensionPath);

        try {
            res.write(`data: ${JSON.stringify({ step: 'start', message: 'Initializing Co-Team parallel pipeline... pipeline...' })}\n\n`);

            const result = await orchestrator.run(task, (event) => {
                res.write(`data: ${JSON.stringify(event)}\n\n`);
            });

            res.write(`data: ${JSON.stringify({ step: 'done', result })}\n\n`);
            res.end();
        } catch (err: any) {
            res.write(`data: ${JSON.stringify({ step: 'error', message: err.message || 'Critical pipeline execution error' })}\n\n`);
            res.end();
        }
    });

    // GET status of the agent system
    app.get('/api/status', async (req, res) => {
        try {
            const workspaceRoot = process.cwd();
            const config = ConfigManager.load(workspaceRoot);
            
            res.json({
                workspaceRoot,
                config: {
                    mode: config.mode,
                    ollamaEndpoint: config.ollamaEndpoint,
                    ollamaModel: config.ollamaModel,
                    hasOpenRouterKey: !!config.openRouterApiKey
                },
                timestamp: Date.now()
            });
        } catch (err: any) {
            res.status(500).json({ error: err.message });
        }
    });

    // GET workspace file tree / structure
    app.get('/api/workspace', async (req, res) => {
        try {
            const scanner = new WorkspaceScanner(process.cwd());
            const context = await scanner.scan();
            res.json({
                rootPath: context.rootPath,
                projectType: context.projectType,
                languages: context.languages,
                files: context.relevantFiles.map(f => ({
                    path: f.path,
                    relativePath: f.relativePath,
                    language: f.language,
                    size: f.size
                }))
            });
        } catch (err: any) {
            res.status(500).json({ error: err.message });
        }
    });

    // Start server
    app.listen(port, () => {
        console.log(`==================================================`);
        console.log(`🚀 Co-Team Server started on http://localhost:${port}`);
        console.log(`==================================================`);
    });
}