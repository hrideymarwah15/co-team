import * as path from 'path';
import * as fs from 'fs';
import { fileURLToPath } from 'url';
import { Orchestrator, ConfigManager, Memory, createNodePlatformContext, setPlatformContext } from '@co-team/core';

function showHelp() {
    console.log(`
🤖 Co-Team Standalone CLI (coteam)
==================================

Usage:
  coteam <command> [options]

Commands:
  init                  Initialize a new .coteam environment in current directory
  run "<task>"          Run Co-Team to execute an autonomous multi-agent task
  server [--port <n>]   Start local Express server and dashboard

Options:
  --help, -h            Show this help information
`);
}

async function main() {
    const args = process.argv.slice(2);
    if (args.length === 0 || args.includes('--help') || args.includes('-h')) {
        showHelp();
        return;
    }

    const command = args[0];

    switch (command) {
        case 'init': {
            console.log('Initializing Co-Team local project...');
            const cwd = process.cwd();
            const configDir = path.join(cwd, '.coteam');
            if (!fs.existsSync(configDir)) {
                fs.mkdirSync(configDir, { recursive: true });
                console.log('✓ Created .coteam/ configuration directory');
            } else {
                console.log('ℹ .coteam/ directory already exists');
            }

            const envPath = path.join(cwd, '.env');
            if (!fs.existsSync(envPath)) {
                const defaultEnv = `# Co-Team Configuration env template
COTEAM_MODE=balanced
# Get an OpenRouter API key from https://openrouter.ai/keys (Free models available)
OPENROUTER_API_KEY=
OLLAMA_ENDPOINT=http://localhost:11434
OLLAMA_MODEL=
`;
                fs.writeFileSync(envPath, defaultEnv, 'utf-8');
                console.log('✓ Created template .env file. Open .env to set your OpenRouter API Key.');
            } else {
                console.log('ℹ .env file already exists');
            }
            console.log('\n🎉 Co-Team project initialized successfully!');
            break;
        }

        case 'run': {
            const task = args[1];
            if (!task) {
                console.error('Error: Please specify a task description. Example: coteam run "add comments to utils.ts"');
                process.exit(1);
            }

            console.log(`🚀 Starting Co-Team multi-agent pipeline for task: "${task}"`);
            
            // Load environment settings
            ConfigManager.load(process.cwd());

            // extensionPath points to the core package (where agents.md lives)
            const __filename = fileURLToPath(import.meta.url);
            const __dirname = path.dirname(__filename);
            const extensionPath = path.join(__dirname, '..', '..', 'core');
            const memory = new Memory(process.cwd());
            const orchestrator = new Orchestrator(memory, extensionPath);
            const startTime = Date.now();

            try {
                const result = await orchestrator.run(task, (event) => {
                    const roleTag = event.role ? ` [${event.role}]` : '';
                    console.log(`[${event.step.toUpperCase()}]${roleTag} ${event.message}`);
                });

                console.log('\n==================================================');
                const hasErrors = result.execution.errors && result.execution.errors.length > 0;
                if (!hasErrors && result.qualityScore >= 60) {
                    console.log('🎉 Task Completed Successfully!');
                    console.log(`Quality Score: ${result.qualityScore}/100`);
                    console.log(`Duration: ${((Date.now() - startTime) / 1000).toFixed(1)}s`);
                    console.log(`Tokens Used: ${result.tokenUsage.input + result.tokenUsage.output}`);
                    if (result.execution.files && result.execution.files.length > 0) {
                        console.log('Files Modified:');
                        result.execution.files.forEach((f: any) => console.log(`  - ${f.path}`));
                    }
                } else {
                    const errorMsg = hasErrors ? result.execution.errors.join(', ') : 'Quality score below threshold';
                    console.error('❌ Task Execution Failed:', errorMsg);
                }
                console.log('==================================================');
            } catch (err: any) {
                console.error('❌ Critical Error during execution:', err.message || err);
                process.exit(1);
            }
            break;
        }

        case 'server': {
            const portIdx = args.indexOf('--port');
            let port = 3000;
            if (portIdx > 0 && args[portIdx + 1]) {
                port = parseInt(args[portIdx + 1], 10);
            }

            console.log(`Starting Co-Team server on port ${port}...`);
            // Dynamic import Express server code
            try {
                const { startServer } = await import('@co-team/server');
                startServer(port);
            } catch (err: any) {
                console.error('❌ Failed to launch Express server:', err.message || err);
                process.exit(1);
            }
            break;
        }

        default:
            console.error(`Unknown command: "${command}"`);
            showHelp();
            process.exit(1);
    }
}

main().catch(err => {
    console.error('Fatal CLI Error:', err);
    process.exit(1);
});