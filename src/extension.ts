/**
 * Co-Team Extension Entry Point — v4 Super AI
 * Registers: sidebar webview, commands, status bar, self-mod, system status
 */
import * as vscode from 'vscode';
import { CoTeamViewProvider } from './webview/CoTeamViewProvider';
import { Memory } from './memory/memory';

// Track disposables for cleanup
let processManagerDisposable: vscode.Disposable | undefined;

export function activate(context: vscode.ExtensionContext) {
    let memory: Memory;
    let provider: CoTeamViewProvider;
    try {
        memory = new Memory(context);
        provider = new CoTeamViewProvider(context.extensionUri, memory, context);
    } catch (err: any) {
        console.error('[Co-Team] Activation failed during initialization:', err);
        vscode.window.showErrorMessage(`Co-Team failed to initialize: ${err.message}`);
        return;
    }

    // Sidebar webview
    context.subscriptions.push(
        vscode.window.registerWebviewViewProvider(CoTeamViewProvider.viewType, provider)
    );

    // Open panel command
    context.subscriptions.push(
        vscode.commands.registerCommand('coTeam.start', () => {
            vscode.commands.executeCommand('workbench.view.extension.coTeam');
        })
    );

    // Self-improve command (from command palette)
    context.subscriptions.push(
        vscode.commands.registerCommand('coTeam.selfImprove', async () => {
            const focus = await vscode.window.showInputBox({
                prompt: 'Focus area for self-improvement (leave blank for auto)',
                placeHolder: 'e.g., orchestrator, agents, providers...',
            });
            provider.triggerSelfMod(focus || undefined);
        })
    );

    // Set OpenRouter API Key command
    context.subscriptions.push(
        vscode.commands.registerCommand('coTeam.setApiKey', async () => {
            const key = await vscode.window.showInputBox({
                prompt: 'Enter your OpenRouter API key (free at openrouter.ai)',
                password: true,
                placeHolder: 'sk-or-...',
            });
            if (key) {
                await vscode.workspace.getConfiguration('coTeam').update('openRouterApiKey', key, true);
                vscode.window.showInformationMessage('Co-Team: OpenRouter API key saved.');
            }
        })
    );

    // System status command — shows Super Controller diagnostics
    context.subscriptions.push(
        vscode.commands.registerCommand('coTeam.systemStatus', () => {
            const orchestrator = provider.getOrchestrator?.();
            if (!orchestrator) {
                vscode.window.showInformationMessage('Co-Team: No active orchestrator.');
                return;
            }

            const state = orchestrator.superController.getSystemState();
            const knowledgeStats = orchestrator.knowledgeStore.getStats();
            const shouldImprove = orchestrator.superController.shouldSelfImprove();

            const statusLines = [
                `System Status`,
                `─────────────────`,
                `Total Runs: ${state.totalRuns}`,
                `Avg Quality: ${state.avgQuality}/100`,
                `Success Rate: ${(state.successRate * 100).toFixed(0)}%`,
                `Avg Latency: ${(state.avgLatency / 1000).toFixed(1)}s`,
                ``,
                `Knowledge Base: ${knowledgeStats.totalEntries} entries`,
                `  Types: ${Object.entries(knowledgeStats.byType).map(([k, v]) => `${k}=${v}`).join(', ')}`,
                ``,
                `Self-Improvement: ${shouldImprove.should ? 'RECOMMENDED' : 'Not needed'}`,
                `  Reason: ${shouldImprove.reason}`,
            ];

            const panel = vscode.window.createOutputChannel('Co-Team System Status');
            panel.clear();
            panel.appendLine(statusLines.join('\n'));
            panel.show();
        })
    );

    // Git snapshot command — create a version snapshot for rollback
    context.subscriptions.push(
        vscode.commands.registerCommand('coTeam.gitSnapshot', async () => {
            const orchestrator = provider.getOrchestrator?.();
            if (!orchestrator) {
                vscode.window.showWarningMessage('Co-Team: No active orchestrator.');
                return;
            }

            const label = await vscode.window.showInputBox({
                prompt: 'Snapshot label (optional)',
                placeHolder: 'e.g., before-refactor',
            });

            try {
                const snapshot = await orchestrator.gitManager.createSnapshot(label || undefined);
                vscode.window.showInformationMessage(
                    `Co-Team: Snapshot created — ${snapshot.tag} (${snapshot.hash.slice(0, 7)})`
                );
            } catch (err: any) {
                vscode.window.showErrorMessage(`Co-Team: Snapshot failed — ${err.message}`);
            }
        })
    );

    // Status bar item
    const statusBar = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 50);
    statusBar.text = '$(hubot) Co-Team';
    statusBar.tooltip = 'Co-Team Super AI — Multi-Agent Engineering System';
    statusBar.command = 'coTeam.start';
    statusBar.show();
    context.subscriptions.push(statusBar);

    // Update status bar with mode
    const updateStatus = () => {
        const mode = vscode.workspace.getConfiguration('coTeam').get<string>('mode') || 'balanced';
        statusBar.text = `$(hubot) Co-Team [${mode}]`;
    };
    updateStatus();
    context.subscriptions.push(
        vscode.workspace.onDidChangeConfiguration(e => {
            if (e.affectsConfiguration('coTeam')) { updateStatus(); }
        })
    );

    console.log('[Co-Team] Extension activated — Super AI v4 ready.');
}

export function deactivate() {
    // Clean up process manager
    processManagerDisposable?.dispose();
}
