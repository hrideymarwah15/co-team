/* ==========================================
   Co-Team Dashboard JS Engine
   SSE Connection, UI Toggles & Stats Parsers
   ========================================== */

document.addEventListener('DOMContentLoaded', () => {
    // ── Elements ──
    const navDashboard = document.getElementById('nav-dashboard');
    const navFiles = document.getElementById('nav-files');
    const navSettings = document.getElementById('nav-settings');

    const sectionDashboard = document.getElementById('section-dashboard');
    const sectionFiles = document.getElementById('section-files');
    const sectionSettings = document.getElementById('section-settings');

    const pageTitle = document.getElementById('page-title');
    const runForm = document.getElementById('run-task-form');
    const taskInput = document.getElementById('task-input');
    const btnLaunch = document.getElementById('btn-launch');
    const logStream = document.getElementById('log-stream');
    const logCounter = document.getElementById('log-counter');
    const btnRefreshStatus = document.getElementById('btn-refresh-status');
    const statusModeBadge = document.getElementById('status-mode');

    const fileList = document.getElementById('workspace-file-list');
    const fileDetailsCard = document.getElementById('workspace-details-card');
    const settingsContainer = document.getElementById('settings-container');

    // ── Navigation Toggles ──
    function switchSection(activeBtn, activeSection, title) {
        [navDashboard, navFiles, navSettings].forEach(btn => btn.classList.remove('active'));
        [sectionDashboard, sectionFiles, sectionSettings].forEach(sec => sec.classList.remove('active'));
        
        activeBtn.classList.add('active');
        activeSection.classList.add('active');
        pageTitle.textContent = title;
    }

    navDashboard.addEventListener('click', () => switchSection(navDashboard, sectionDashboard, 'Agent Workspace Pipeline'));
    navFiles.addEventListener('click', () => {
        switchSection(navFiles, sectionFiles, 'Workspace Structure');
        loadWorkspaceFiles();
    });
    navSettings.addEventListener('click', () => {
        switchSection(navSettings, sectionSettings, 'Configuration Settings');
        loadSystemStatus();
    });

    btnRefreshStatus.addEventListener('click', () => {
        loadSystemStatus();
        loadWorkspaceFiles();
    });

    // ── Pipeline State Helper ──
    function updatePipelineUI(activeStep, status = 'active') {
        // Reset all steps to default states if restarting
        if (activeStep === 'start') {
            document.querySelectorAll('.pipeline-step').forEach(step => {
                step.className = 'pipeline-step';
                step.querySelector('.step-status').textContent = 'Pending';
            });
            return;
        }

        const stepEl = document.getElementById(`step-${activeStep}`);
        if (!stepEl) return;

        if (status === 'active') {
            // Mark preceding steps as completed
            const steps = ['perception', 'reasoning', 'agents', 'evaluation', 'synthesis'];
            const idx = steps.indexOf(activeStep);
            for (let i = 0; i < idx; i++) {
                const prevEl = document.getElementById(`step-${steps[i]}`);
                if (prevEl) {
                    prevEl.className = 'pipeline-step completed';
                    prevEl.querySelector('.step-status').textContent = 'Completed';
                }
            }
            stepEl.className = 'pipeline-step active';
            stepEl.querySelector('.step-status').textContent = 'Executing';
        } else if (status === 'completed') {
            stepEl.className = 'pipeline-step completed';
            stepEl.querySelector('.step-status').textContent = 'Completed';
        } else if (status === 'failed') {
            stepEl.className = 'pipeline-step failed';
            stepEl.querySelector('.step-status').textContent = 'Failed';
        }
    }

    // ── SSE Logs Streamer ──
    let eventCount = 0;

    function addLogLine(message, type = '') {
        if (eventCount === 0) {
            logStream.innerHTML = '';
        }
        eventCount++;
        logCounter.textContent = `${eventCount} events`;

        const logLine = document.createElement('div');
        logLine.className = `log-line ${type}`;
        logLine.textContent = `[${new Date().toLocaleTimeString()}] ${message}`;
        logStream.appendChild(logLine);
        logStream.scrollTop = logStream.scrollHeight;
    }

    // ── Run Task Handler ──
    runForm.addEventListener('submit', (e) => {
        e.preventDefault();
        const task = taskInput.value.trim();
        if (!task) return;

        // Disable input
        taskInput.disabled = true;
        btnLaunch.disabled = true;
        btnLaunch.textContent = 'Running Team... ⏳';

        // Clear and initialize UI
        eventCount = 0;
        logCounter.textContent = '0 events';
        logStream.innerHTML = '<div class="log-placeholder">Establishing connection to agent stream...</div>';
        updatePipelineUI('start');

        // Connect to server event stream
        const url = `/api/run?task=${encodeURIComponent(task)}`;
        const eventSource = new EventSource(url);

        eventSource.onmessage = (event) => {
            try {
                const data = JSON.parse(event.data);
                
                if (data.step === 'start') {
                    addLogLine(data.message, 'start');
                    updatePipelineUI('perception', 'active');
                } else if (data.step === 'perception') {
                    addLogLine(data.message, 'perception');
                    updatePipelineUI('perception', 'active');
                } else if (data.step === 'reasoning') {
                    addLogLine(data.message, 'reasoning');
                    updatePipelineUI('reasoning', 'active');
                } else if (data.step === 'evaluation') {
                    addLogLine(data.message, 'evaluation');
                    updatePipelineUI('evaluation', 'active');
                } else if (data.step === 'synthesis') {
                    addLogLine(data.message, 'synthesis');
                    updatePipelineUI('synthesis', 'active');
                } else if (data.step === 'executing') {
                    addLogLine(data.message, 'executing');
                    updatePipelineUI('synthesis', 'active');
                } else if (data.step === 'agent') {
                    // Update matching role or add logs
                    const roleClass = data.role ? data.role.toLowerCase() : '';
                    addLogLine(`[Agent ${data.role || 'System'}] ${data.message}`, roleClass);
                    updatePipelineUI('agents', 'active');
                } else if (data.step === 'done') {
                    const res = data.result;
                    if (res.success) {
                        updatePipelineUI('synthesis', 'completed');
                        addLogLine(`🎉 Success! Task finished in ${(res.latencyMs / 1000).toFixed(1)}s. Quality Score: ${res.quality}/100. Tokens: ${res.tokens}`, 'success');
                        if (res.filesChanged && res.filesChanged.length > 0) {
                            addLogLine(`Modified Files: ${res.filesChanged.join(', ')}`, 'success');
                        }
                    } else {
                        updatePipelineUI('synthesis', 'failed');
                        addLogLine(`❌ Failed: ${res.error || 'Unknown execution error'}`, 'error');
                    }
                    eventSource.close();
                    cleanupRunState();
                } else if (data.step === 'error') {
                    addLogLine(`❌ Error: ${data.message}`, 'error');
                    eventSource.close();
                    cleanupRunState();
                }
            } catch (err) {
                addLogLine(`Failed to parse event data: ${event.data}`, 'error');
            }
        };

        eventSource.onerror = (err) => {
            addLogLine('❌ Connection to server agent stream closed or timed out.', 'error');
            eventSource.close();
            cleanupRunState();
        };
    });

    function cleanupRunState() {
        taskInput.disabled = false;
        btnLaunch.disabled = false;
        btnLaunch.textContent = 'Launch Agent Team 🚀';
    }

    // ── Load System Settings ──
    async function loadSystemStatus() {
        try {
            const res = await fetch('/api/status');
            const status = await res.json();
            
            // Update Mode Badge
            statusModeBadge.textContent = status.config.mode.toUpperCase();

            // Populate Settings panel
            settingsContainer.innerHTML = `
                <div class="settings-group">
                    <h4>Workspace Metadata</h4>
                    <div class="settings-field">
                        <span class="field-label">Workspace Root</span>
                        <span class="field-value">${status.workspaceRoot}</span>
                    </div>
                    <div class="settings-field">
                        <span class="field-label">Last Checked</span>
                        <span class="field-value">${new Date(status.timestamp).toLocaleString()}</span>
                    </div>
                </div>

                <div class="settings-group">
                    <h4>Agent Model Engine</h4>
                    <div class="settings-field">
                        <span class="field-label">Routing Mode</span>
                        <span class="field-value badge">${status.config.mode}</span>
                    </div>
                    <div class="settings-field">
                        <span class="field-label">OpenRouter Key Configured</span>
                        <span class="field-value">${status.config.hasOpenRouterKey ? '✅ Yes' : '❌ No'}</span>
                    </div>
                    <div class="settings-field">
                        <span class="field-label">Ollama Endpoint</span>
                        <span class="field-value">${status.config.ollamaEndpoint}</span>
                    </div>
                    <div class="settings-field">
                        <span class="field-label">Ollama Default Model</span>
                        <span class="field-value">${status.config.ollamaModel || '(auto-detect)'}</span>
                    </div>
                </div>
            `;
        } catch (err) {
            settingsContainer.innerHTML = `<div class="log-line error">Failed to load status details: ${err.message}</div>`;
        }
    }

    // ── Load Files Listing ──
    async function loadWorkspaceFiles() {
        try {
            const res = await fetch('/api/workspace');
            const data = await res.json();

            if (!data.files || data.files.length === 0) {
                fileList.innerHTML = '<li class="placeholder-text">No files detected in current directory</li>';
                return;
            }

            fileList.innerHTML = '';
            data.files.forEach(file => {
                const li = document.createElement('li');
                li.className = 'file-item';
                li.innerHTML = `
                    <span class="file-name">📄 ${file.relativePath}</span>
                    <span class="file-meta">${(file.size / 1024).toFixed(1)} KB</span>
                `;
                
                li.addEventListener('click', () => {
                    // Toggle highlight
                    document.querySelectorAll('.file-item').forEach(el => el.classList.remove('selected'));
                    li.classList.add('selected');

                    // Render details
                    fileDetailsCard.innerHTML = `
                        <div class="details-grid">
                            <span class="details-label">Relative Path</span>
                            <span class="details-value">${file.relativePath}</span>

                            <span class="details-label">Language</span>
                            <span class="details-value badge">${file.language}</span>

                            <span class="details-label">Size (Bytes)</span>
                            <span class="details-value">${file.size}</span>

                            <span class="details-label">Full Path</span>
                            <span class="details-value">${file.path}</span>
                        </div>
                    `;
                });

                fileList.appendChild(li);
            });
        } catch (err) {
            fileList.innerHTML = `<li class="log-line error">Failed to load files: ${err.message}</li>`;
        }
    }

    // Initialize state
    loadSystemStatus();
});
