/**
 * Co-Team Extension Entry Point — v4 Super AI
 * Registers: sidebar webview, commands, status bar, self-mod, system status
 */
import * as vscode from 'vscode';
import { CoTeamViewProvider } from './webview/CoTeamViewProvider';
import { Memory, Orchestrator, ConfigManager } from '@co-team/core';

// Track disposables for cleanup
let processManagerDisposable: vscode.Disposable | undefined;

export function activate(context: vscode.ExtensionContext) {
    let memory: Memory;
    let provider: CoTeamViewProvider;
    let orchestrator: Orchestrator;
    
    try {
        // Load config for workspace
        const workspaceRoot = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath || process.cwd();
        ConfigManager.load(workspaceRoot);
        
        memory = new Memory(context);
        const extensionPath = context.extensionUri.fsPath;
        orchestrator = new Orchestrator(memory, extensionPath, context);
        provider = new CoTeamViewProvider(context.extensionUri, memory, context, orchestrator);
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

    // Toggle auto git checkpoint command
    context.subscriptions.push(
        vscode.commands.registerCommand('coTeam.toggleGitCheckpoint', async () => {
            const current = vscode.workspace.getConfiguration('coTeam').get<boolean>('autoGitCheckpoint', false);
            const newValue = !current;
            await vscode.workspace.getConfiguration('coTeam').update('autoGitCheckpoint', newValue, true);
            vscode.window.showInformationMessage(`Co-Team: Auto Git Checkpoint ${newValue ? 'enabled' : 'disabled'}.`);
        })
    );

    // Manage custom personas command
    context.subscriptions.push(
        vscode.commands.registerCommand('coTeam.managePersonas', async () => {
            const personas = orchestrator.personaRegistry.getAllPersonas();
            const items = personas.map(p => ({
                label: p.enabled ? `✓ ${p.displayName}` : `○ ${p.displayName}`,
                description: p.description.slice(0, 80),
                detail: `Keywords: ${p.keywords.slice(0, 5).join(', ')}`,
                personaName: p.name,
            }));

            const selected = await vscode.window.showQuickPick(items, {
                placeHolder: 'Select a persona to toggle (enable/disable)',
                canPickMany: false,
            });

            if (selected) {
                const persona = orchestrator.personaRegistry.getPersona(selected.personaName);
                if (persona) {
                    const newState = !persona.enabled;
                    if (newState) {
                        orchestrator.personaRegistry.enablePersona(selected.personaName);
                    } else {
                        orchestrator.personaRegistry.disablePersona(selected.personaName);
                    }
                    vscode.window.showInformationMessage(
                        `Co-Team: Persona "${persona.displayName}" ${newState ? 'enabled' : 'disabled'}.`
                    );
                }
            }
        })
    );

    // Semantic commit command
    context.subscriptions.push(
        vscode.commands.registerCommand('coTeam.semanticCommit', async () => {
            try {
                const isRepo = await orchestrator.gitManager.isGitRepo();
                if (!isRepo) {
                    vscode.window.showWarningMessage('Co-Team: Not in a git repository.');
                    return;
                }

                const status = await orchestrator.gitManager.getStatus();
                if (!status.hasChanges) {
                    vscode.window.showInformationMessage('Co-Team: No changes to commit.');
                    return;
                }

                const commitMessage = await orchestrator.gitManager.semanticCommit();
                await orchestrator.gitManager.stage();
                const result = await orchestrator.gitManager.commit(commitMessage);

                if (result.exitCode === 0) {
                    vscode.window.showInformationMessage(`Co-Team: Commit created — "${commitMessage}"`);
                } else {
                    vscode.window.showErrorMessage(`Co-Team: Commit failed — ${result.stderr}`);
                }
            } catch (err: any) {
                vscode.window.showErrorMessage(`Co-Team: Semantic commit failed — ${err.message}`);
            }
        })
    );

    // Rollback last checkpoint command
    context.subscriptions.push(
        vscode.commands.registerCommand('coTeam.rollbackLastCheckpoint', async () => {
            try {
                const snapshots = await orchestrator.gitManager.listSnapshots();
                if (snapshots.length === 0) {
                    vscode.window.showInformationMessage('Co-Team: No checkpoints found.');
                    return;
                }

                const items = snapshots.slice(0, 10).map(s => ({
                    label: s.tag,
                    description: `${s.hash.slice(0, 7)} — ${s.message}`,
                    detail: `Files: ${s.filesChanged.length} changed`,
                    tag: s.tag,
                }));

                const selected = await vscode.window.showQuickPick(items, {
                    placeHolder: 'Select a checkpoint to rollback to',
                });

                if (selected) {
                    const confirm = await vscode.window.showWarningMessage(
                        `Rollback to "${selected.tag}"? This will stash current changes.`,
                        'Rollback',
                        'Cancel'
                    );

                    if (confirm === 'Rollback') {
                        const result = await orchestrator.gitManager.rollbackToSnapshot(selected.tag);
                        if (result.exitCode === 0) {
                            vscode.window.showInformationMessage(`Co-Team: Rolled back to ${selected.tag}`);
                        } else {
                            vscode.window.showErrorMessage(`Co-Team: Rollback failed — ${result.stderr}`);
                        }
                    }
                }
            } catch (err: any) {
                vscode.window.showErrorMessage(`Co-Team: Rollback failed — ${err.message}`);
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