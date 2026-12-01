// Shared UI for operations in this MESH tab. Tasks are never replayed after reload.
(function () {
    if (window.MeshTasks) return;
    const tasks = new Map();
    let sequence = 0;
    let root, launcher, drawer, list, controls, empty;
    const labels = { running: 'В работе', stopping: 'Останавливается', done: 'Готово', error: 'Ошибка', cancelled: 'Остановлено' };
    const active = task => task.status === 'running' || task.status === 'stopping';

    function ensureBottomDock() {
        let dock = document.getElementById('mesh-bottom-dock');
        if (!dock) {
            dock = document.createElement('div');
            dock.id = 'mesh-bottom-dock';
            dock.style.cssText = 'position:fixed; bottom:6px; left:50%; transform:translateX(-50%); z-index:9999999; display:flex; align-items:flex-end; justify-content:center; gap:8px; pointer-events:none;';
            document.body.append(dock);
        }
        return dock;
    }

    function ensureUI() {
        if (root?.isConnected) return;
        const style = document.createElement('style');
        style.textContent = `
            #mesh-task-center { position:relative; z-index:9999998; pointer-events:auto; color:var(--mesh-tc-text, #e2e8f0); font:13px/1.45 system-ui,sans-serif; }
            #mesh-task-center * { box-sizing:border-box; }
            #mesh-task-center button { font:inherit; cursor:pointer; border:1px solid var(--mesh-tc-border, #475569); border-radius:9px; padding:7px 11px; background:var(--mesh-tc-btn-bg, #334155); color:var(--mesh-tc-btn-text, #f8fafc); }
            #mesh-task-center button:hover { background:var(--mesh-tc-btn-hover, #475569); }
            #mesh-task-center button:focus-visible { outline:2px solid var(--mesh-tc-accent, #a5b4fc); outline-offset:3px; }
            #mesh-task-center button:disabled { cursor:default; opacity:.6; }
            .mesh-dock-actions { display:flex; align-items:center; gap:8px; }
            #mesh-task-center .mesh-dock-btn {
                display:inline-flex; align-items:center; justify-content:center; height:34px; padding:0 14px;
                border-radius:999px; font-size:12px; font-weight:600; line-height:1; white-space:nowrap;
                border:1px solid var(--mesh-tc-border, #475569);
                background:var(--mesh-tc-btn-bg, #1e293b);
                color:var(--mesh-tc-btn-text, #f8fafc);
                box-shadow:0 4px 16px var(--mesh-tc-shadow, #0f172a44);
                transition:background-color .15s ease, border-color .15s ease;
            }
            #mesh-task-center .mesh-dock-btn:hover {
                background:var(--mesh-tc-btn-hover, #334155);
                border-color:var(--mesh-tc-accent, #818cf8);
            }
            #mesh-task-launcher { margin:0; }
            #mesh-task-drawer { position:absolute; bottom:calc(100% + 10px); left:50%; transform:translateX(-50%); width:min(390px,calc(100vw - 32px)); max-height:calc(100vh - 150px); overflow:auto; background:var(--mesh-tc-surface, #0f172a); border:1px solid var(--mesh-tc-border, #475569); border-radius:16px; box-shadow:0 14px 45px var(--mesh-tc-shadow, #0f172a55); }
            #mesh-task-drawer[hidden] { display:none !important; }
            #mesh-ai-popover {
                position:absolute; bottom:calc(100% + 10px); left:50%; transform:translateX(-50%);
                width:min(420px,calc(100vw - 32px));
                background:var(--mesh-tc-surface, #0f172a);
                border:1px solid var(--mesh-tc-border, #475569);
                border-radius:14px;
                box-shadow:0 14px 45px var(--mesh-tc-shadow, #0f172a66);
                padding:10px;
                display:flex; flex-direction:column; gap:8px;
                animation:meshPopoverRise .16s ease-out;
            }
            #mesh-ai-popover[hidden] { display:none !important; }
            @keyframes meshPopoverRise {
                from { opacity:0; transform:translate(-50%, 8px); }
                to { opacity:1; transform:translate(-50%, 0); }
            }
            .mesh-ai-pop-head { display:flex; align-items:center; justify-content:space-between; gap:8px; font-size:12px; color:var(--mesh-tc-muted, #94a3b8); }
            .mesh-ai-pop-actions { display:flex; align-items:center; gap:6px; }
            #mesh-task-center .mesh-ai-pop-mini-btn { padding:3px 8px; font-size:11px; border-radius:7px; }
            #mesh-ai-pop-reply {
                max-height:240px; overflow:auto; padding:8px 10px; border-radius:10px;
                background:var(--mesh-tc-elevated, #1e293b);
                border:1px solid var(--mesh-tc-border-subtle, #334155);
                font-size:12px; line-height:1.45; white-space:pre-wrap; word-break:break-word;
            }
            #mesh-ai-pop-reply[hidden] { display:none !important; }
            #mesh-ai-pop-reply table { width:100%; border-collapse:collapse; font-size:11px; margin:4px 0; }
            #mesh-ai-pop-reply th, #mesh-ai-pop-reply td { border:1px solid var(--mesh-tc-border-subtle, #334155); padding:4px 6px; text-align:left; }
            #mesh-ai-pop-reply th { background:var(--mesh-tc-surface, #0f172a); font-weight:600; }
            #mesh-ai-pop-reply .md-heading { margin:8px 0 4px; font-size:12px; font-weight:700; border-bottom:1px solid var(--mesh-tc-border-subtle, #334155); padding-bottom:2px; }
            #mesh-ai-pop-reply .md-heading:first-child { margin-top:0; }
            #mesh-ai-pop-reply .md-para { margin:4px 0; line-height:1.5; }
            #mesh-ai-pop-reply .md-list { margin:4px 0; padding-left:16px; line-height:1.5; }
            #mesh-ai-pop-reply .md-list li { margin:2px 0; }
            #mesh-ai-pop-reply .mesh-pop-chips { display:flex; flex-wrap:wrap; gap:5px; margin-top:6px; }
            #mesh-task-center .mesh-pop-chip { padding:3px 7px; font-size:11px; border-radius:6px; }
            .mesh-ai-pop-form { display:flex; gap:6px; align-items:center; }
            #mesh-ai-pop-input {
                flex:1; min-width:0; height:34px; padding:0 10px; border-radius:9px;
                border:1px solid var(--mesh-tc-border, #475569);
                background:var(--mesh-tc-elevated, #1e293b);
                color:var(--mesh-tc-text, #f8fafc);
                font:12px/1.3 system-ui,sans-serif; outline:none;
            }
            #mesh-ai-pop-input:focus { border-color:var(--mesh-tc-accent, #818cf8); }
            .mesh-task-header { display:flex; align-items:center; justify-content:space-between; padding:13px 15px; border-bottom:1px solid var(--mesh-tc-border-subtle, #334155); }
            #mesh-task-list, #mesh-task-controls { padding:0 12px; }
            .mesh-task-row { margin:12px 0; padding:12px; background:var(--mesh-tc-elevated, #1e293b); border:1px solid var(--mesh-tc-border-subtle, #334155); border-radius:12px; overflow-wrap:anywhere; }
            .mesh-task-title { font-weight:650; margin-bottom:5px; }
            .mesh-task-status { color:var(--mesh-tc-accent, #a5b4fc); font-size:11px; }
            .mesh-task-row[data-status="error"] .mesh-task-status { color:var(--mesh-tc-error, #fca5a5); }
            .mesh-task-row[data-status="done"] .mesh-task-status { color:var(--mesh-tc-done, #6ee7b7); }
            .mesh-task-message { color:var(--mesh-tc-message, #cbd5e1); margin:6px 0; white-space:pre-wrap; }
            .mesh-task-row progress { width:100%; height:6px; accent-color:var(--mesh-tc-progress, #818cf8); }
            .mesh-task-actions { display:flex; gap:6px; margin-top:8px; flex-wrap:wrap; }
            #mesh-task-empty { padding:14px; margin:0; color:var(--mesh-tc-muted, #94a3b8); }
            #mesh-task-center #mesh-robot-panel, #mesh-task-center #mesh-ktp-panel {
                position:static !important; inset:auto !important; transform:none !important; width:100% !important; max-width:100% !important;
                margin:12px 0 !important; padding:12px !important; border:1px solid var(--mesh-tc-border-subtle, #334155) !important; border-radius:12px !important;
                background:var(--mesh-tc-elevated, #1e293b) !important; color:var(--mesh-tc-text, #e2e8f0) !important; box-shadow:none !important; gap:10px !important; flex-wrap:wrap !important; transition:none !important;
            }
            #mesh-task-center #mesh-robot-panel > div { margin-left:0 !important; max-width:100%; flex-wrap:wrap; }
            #mesh-task-center #mesh-robot-panel button { padding:7px 10px !important; font-size:12px !important; }
            #mesh-task-center #mesh-robot-panel select { max-width:100%; }
        `;
        (document.head || document.documentElement).append(style);
        root = document.createElement('div');
        root.id = 'mesh-task-center';
        root.innerHTML = `<section id="mesh-task-drawer" aria-label="Центр задач" hidden>
            <div class="mesh-task-header"><strong>Центр задач</strong><button type="button" id="mesh-task-close" aria-label="Свернуть центр задач">×</button></div>
            <div id="mesh-task-controls"></div><div id="mesh-task-list" aria-live="polite"></div>
            <p id="mesh-task-empty">Здесь появятся текущие задачи и их результаты.</p>
            <div class="mesh-task-header"><small>Задачи этой вкладки</small><button type="button" id="mesh-task-clear">Убрать завершённые</button></div>
        </section><section id="mesh-ai-popover" aria-label="Быстрый запрос MeshChrome AI" hidden>
            <div class="mesh-ai-pop-head">
                <strong>MeshChrome Nano</strong>
                <div class="mesh-ai-pop-actions">
                    <button type="button" id="mesh-ai-pop-copy" class="mesh-ai-pop-mini-btn" hidden>Копировать</button>
                    <button type="button" id="mesh-ai-pop-expand" class="mesh-ai-pop-mini-btn">Полная панель</button>
                    <button type="button" id="mesh-ai-pop-close" class="mesh-ai-pop-mini-btn" aria-label="Свернуть">×</button>
                </div>
            </div>
            <div id="mesh-ai-pop-reply" hidden></div>
            <form class="mesh-ai-pop-form" id="mesh-ai-pop-form">
                <input type="text" id="mesh-ai-pop-input" placeholder="Спросить по этой странице или любой группе..." autocomplete="off">
                <button type="submit" id="mesh-ai-pop-send" class="mesh-ai-pop-mini-btn" style="height:34px;padding:0 12px;">Отправить</button>
            </form>
        </section><div class="mesh-dock-actions"><button type="button" id="mesh-task-launcher" class="mesh-dock-btn" aria-expanded="false" aria-controls="mesh-task-drawer">Задачи</button><button type="button" id="mesh-ai-launcher" class="mesh-dock-btn" aria-label="Открыть боковую панель MeshChrome AI">MeshChrome AI</button></div>`;
        ensureBottomDock().append(root);
        launcher = root.querySelector('#mesh-task-launcher');
        const aiLauncher = root.querySelector('#mesh-ai-launcher');
        const aiPopover = root.querySelector('#mesh-ai-popover');
        const aiInput = root.querySelector('#mesh-ai-pop-input');
        const aiSend = root.querySelector('#mesh-ai-pop-send');
        const aiReply = root.querySelector('#mesh-ai-pop-reply');
        const aiCopy = root.querySelector('#mesh-ai-pop-copy');
        const aiExpand = root.querySelector('#mesh-ai-pop-expand');
        const aiClose = root.querySelector('#mesh-ai-pop-close');
        const aiForm = root.querySelector('#mesh-ai-pop-form');

        let compactNanoSession = null;
        let compactBusy = false;
        let compactPendingGrade = null;

        function renderCompactReply(text) {
            const bridge = window.MeshChromeBridge;
            aiReply.hidden = false;
            aiReply.dataset.rawText = String(text || '');
            if (aiCopy) aiCopy.hidden = !text;
            if (bridge && typeof bridge.renderMarkdownInto === 'function') {
                bridge.renderMarkdownInto(aiReply, text);
            } else {
                aiReply.textContent = String(text || '');
            }
        }

        function showCompactGradeConfirm(entries, column) {
            compactPendingGrade = null;
            const colLabel = column.month ? `${column.label} (${column.month})` : column.label;
            renderCompactReply(
                `### Выставить оценки на «${colLabel}»?\n` +
                entries.slice(0, 8).map(e => `- **${e.name}** -> **${e.grade}**`).join('\n')
            );
            const chips = document.createElement('div');
            chips.className = 'mesh-pop-chips';
            const okBtn = document.createElement('button');
            okBtn.type = 'button';
            okBtn.className = 'mesh-pop-chip';
            okBtn.textContent = `Подтвердить (${entries.length})`;
            const cancelBtn = document.createElement('button');
            cancelBtn.type = 'button';
            cancelBtn.className = 'mesh-pop-chip';
            cancelBtn.textContent = 'Отмена';
            cancelBtn.onclick = () => renderCompactReply('Выставление отменено.');
            okBtn.onclick = async () => {
                okBtn.disabled = true;
                cancelBtn.disabled = true;
                okBtn.textContent = 'Выставляю...';
                const payload = entries.map(e => ({ name: e.name, grade: e.grade, colIndex: column.colIndex, weight: 1 }));
                const res = await window.MeshChromeBridge.submitGradesOnPage(payload);
                if (res.error) renderCompactReply(res.error);
                else renderCompactReply(`### Готово\n- Выставлено: **${res.okCount}**\n- Ошибок: **${res.failCount}**`);
            };
            chips.append(okBtn, cancelBtn);
            aiReply.append(chips);
        }

        function askCompactDate(cmd, activeData) {
            compactPendingGrade = { cmd, activeData };
            const preview = cmd.entries.slice(0, 5).map(e => `**${e.name}** -> **${e.grade}**`).join(', ');
            renderCompactReply(`На какую дату поставить (${preview})?\nВыберите урок ниже или введите дату:`);
            const avail = window.MeshChromeBridge.getAvailableLessonColumns(activeData);
            if (avail.length > 0) {
                const chips = document.createElement('div');
                chips.className = 'mesh-pop-chips';
                avail.slice(-8).forEach(col => {
                    const b = document.createElement('button');
                    b.type = 'button';
                    b.className = 'mesh-pop-chip';
                    b.textContent = col.month ? `${col.label} (${col.month.slice(0, 3)})` : col.label;
                    b.onclick = () => showCompactGradeConfirm(cmd.entries, col);
                    chips.append(b);
                });
                aiReply.append(chips);
            }
        }

        function setCompactOpen(open) {
            if (!aiPopover) return;
            aiPopover.hidden = !open;
            if (open) {
                drawer.hidden = true;
                launcher.setAttribute('aria-expanded', 'false');
                setTimeout(() => aiInput?.focus(), 30);
            }
        }

        async function runCompactQuestion(question) {
            if (compactBusy || !question) return;
            const bridge = window.MeshChromeBridge;
            if (bridge && compactPendingGrade) {
                if (/^(?:отмена|не надо|стоп|cancel)$/i.test(question)) {
                    compactPendingGrade = null;
                    renderCompactReply('Выставление отменено.');
                    return;
                }
                const cols = bridge.matchLessonColumnsByDate(compactPendingGrade.activeData, question);
                if (cols.length === 1) {
                    showCompactGradeConfirm(compactPendingGrade.cmd.entries, cols[0]);
                    return;
                }
                renderCompactReply(`Колонка с датой «${question}» не найдена. Введите другую дату или «отмена».`);
                return;
            }
            if (bridge) {
                const activeSnap = bridge.extractPageContext();
                if (activeSnap?.students?.length > 0) {
                    const gCmd = bridge.parseGradeCommand(question, activeSnap);
                    if (gCmd) {
                        if (gCmd.entries.length === 0) {
                            renderCompactReply('Студент не найден в открытом журнале. Уточните фамилию.');
                            return;
                        }
                        if (gCmd.dateQuery) {
                            const cols = bridge.matchLessonColumnsByDate(activeSnap, gCmd.dateQuery);
                            if (cols.length === 1) {
                                showCompactGradeConfirm(gCmd.entries, cols[0]);
                                return;
                            }
                        }
                        askCompactDate(gCmd, activeSnap);
                        return;
                    }
                }
            }
            compactBusy = true;
            aiSend.disabled = true;
            aiInput.disabled = true;
            renderCompactReply('Gemini Nano анализирует локально...');
            try {
                const lm = window.LanguageModel || self.ai?.languageModel;
                if (!lm || typeof lm.create !== 'function') {
                    throw new Error('Встроенный Gemini Nano не включён в Chrome. Нажмите «Полная панель» -> «Помощь».');
                }
                const bridge = window.MeshChromeBridge;
                const activeData = bridge ? bridge.extractPageContext() : { title: document.title, url: location.href, students: [] };
                let localStore = {};
                try {
                    localStore = await chrome.storage.local.get(['meshChromeKnowledge', 'meshMentorLastSummary', 'meshAbsenceMonitorState', 'meshChromeCuratorGroups']);
                } catch {}
                const curatorGroups = Array.isArray(localStore.meshChromeCuratorGroups) ? localStore.meshChromeCuratorGroups : [];
                let resolved = bridge ? bridge.resolveContextForQuery(question, {
                    activeData,
                    knowledge: localStore.meshChromeKnowledge || null,
                    mentorSummary: localStore.meshMentorLastSummary || null,
                    monitorState: localStore.meshAbsenceMonitorState || null,
                    curatorGroups
                }) : null;

                if (resolved && resolved.mode === 'cross-group' && resolved.needsLiveFetch && typeof bridge.fetchGroupDataFromMeshApi === 'function') {
                    renderCompactReply(`Подтягиваю данные по группе ${resolved.requestedGroup}...`);
                    const liveGroupData = await bridge.fetchGroupDataFromMeshApi(resolved.requestedGroup).catch(() => null);
                    resolved = bridge.resolveContextForQuery(question, {
                        activeData,
                        knowledge: localStore.meshChromeKnowledge || null,
                        mentorSummary: localStore.meshMentorLastSummary || null,
                        monitorState: localStore.meshAbsenceMonitorState || null,
                        liveGroupData,
                        curatorGroups
                    });
                }

                const systemPrompt = bridge ? bridge.buildSystemPrompt(curatorGroups) : 'Отвечай кратко на русском языке.';
                if (compactNanoSession && resolved?.mode === 'cross-group') {
                    try { compactNanoSession.destroy(); } catch {}
                    compactNanoSession = null;
                }
                if (!compactNanoSession) {
                    try {
                        compactNanoSession = await lm.create({
                            temperature: 0.25,
                            topK: 16,
                            initialPrompts: [{ role: 'system', content: systemPrompt }],
                            expectedOutputs: [{ type: 'text', languages: ['ru'] }]
                        });
                    } catch {
                        compactNanoSession = await lm.create({ systemPrompt, temperature: 0.25, topK: 16 });
                    }
                }

                let finalPrompt;
                if (resolved && resolved.mode === 'cross-group') {
                    finalPrompt = `ФАКТЫ:\n${resolved.contextText}\n\nВОПРОС ПРЕПОДАВАТЕЛЯ: ${question}\nОтветь кратко, без смайликов и строго по фактам группы ${resolved.requestedGroup}.`;
                } else if (bridge) {
                    const intent = bridge.detectIntent(question);
                    const mentioned = typeof bridge.findMentionedStudents === 'function' ? bridge.findMentionedStudents(question, activeData) : [];
                    const focusedStudent = mentioned[0]?.name || '';
                    const debtorsRegistry = intent === 'memo' && typeof bridge.buildDebtorsRegistry === 'function'
                        ? bridge.buildDebtorsRegistry(localStore.meshMentorLastSummary || null)
                        : null;
                    finalPrompt = ['table', 'summary', 'risks', 'homework', 'parent', 'dynamics', 'characteristic', 'memo'].includes(intent)
                        ? bridge.buildPresetPrompt(intent, activeData, { compact: true, curatorGroups, studentName: focusedStudent, debtorsRegistry })
                        : bridge.buildFreeQuestionPrompt(question, activeData, { curatorGroups });
                } else {
                    finalPrompt = question;
                }

                let replyText = '';
                if (typeof compactNanoSession.promptStreaming === 'function') {
                    for await (const chunk of compactNanoSession.promptStreaming(finalPrompt)) {
                        replyText = (replyText && chunk.startsWith(replyText)) ? chunk : replyText + chunk;
                        aiReply.textContent = replyText;
                    }
                } else {
                    replyText = await compactNanoSession.prompt(finalPrompt);
                }
                renderCompactReply((replyText || 'Пустой ответ от Gemini Nano.').trim());
            } catch (err) {
                if (compactNanoSession) { try { compactNanoSession.destroy(); } catch {} compactNanoSession = null; }
                renderCompactReply(err?.message || 'Ошибка Gemini Nano');
            } finally {
                compactBusy = false;
                aiSend.disabled = false;
                aiInput.disabled = false;
                aiInput.focus();
            }
        }

        if (aiForm) {
            aiForm.addEventListener('submit', (e) => {
                e.preventDefault();
                const q = (aiInput.value || '').trim();
                if (!q) return;
                aiInput.value = '';
                runCompactQuestion(q);
            });
        }
        if (aiCopy) {
            aiCopy.onclick = () => {
                navigator.clipboard?.writeText(aiReply.dataset.rawText || aiReply.textContent || '').then(() => {
                    aiCopy.textContent = 'Скопировано';
                    setTimeout(() => { aiCopy.textContent = 'Копировать'; }, 1200);
                });
            };
        }
        if (aiClose) aiClose.onclick = () => setCompactOpen(false);
        if (aiExpand) {
            aiExpand.onclick = () => {
                setCompactOpen(false);
                if (typeof chrome !== 'undefined' && chrome.storage?.local) {
                    chrome.storage.local.set({ meshChromeCompactMode: false });
                }
                if (typeof chrome !== 'undefined' && chrome.runtime?.sendMessage) {
                    chrome.runtime.sendMessage({ action: 'toggleMeshSidePanel', forceOpen: true });
                }
            };
        }
        if (aiLauncher) {
            aiLauncher.onclick = () => {
                if (typeof chrome === 'undefined' || !chrome.storage?.local) {
                    setCompactOpen(aiPopover.hidden);
                    return;
                }
                chrome.storage.local.get(['meshChromeCompactMode'], (res) => {
                    if (res?.meshChromeCompactMode === true) {
                        setCompactOpen(aiPopover.hidden);
                    } else if (chrome.runtime?.sendMessage) {
                        chrome.runtime.sendMessage({ action: 'toggleMeshSidePanel' });
                    }
                });
            };
        }
        if (typeof chrome !== 'undefined' && chrome.runtime?.onMessage) {
            chrome.runtime.onMessage.addListener((msg) => {
                if (msg?.action === 'openCompactAiPopover') {
                    setCompactOpen(true);
                }
            });
        }
        drawer = root.querySelector('#mesh-task-drawer');
        list = root.querySelector('#mesh-task-list');
        controls = root.querySelector('#mesh-task-controls');
        empty = root.querySelector('#mesh-task-empty');
        launcher.onclick = () => setOpen(drawer.hidden);
        root.querySelector('#mesh-task-close').onclick = () => { setOpen(false); launcher.focus(); };
        root.querySelector('#mesh-task-clear').onclick = () => {
            for (const [id, task] of tasks) if (!active(task)) { task.row.remove(); tasks.delete(id); }
            refresh();
        };
        root.addEventListener('keydown', event => {
            if (event.key === 'Escape') {
                setOpen(false);
                setCompactOpen(false);
                launcher.focus();
            }
        });
    }

    function setOpen(open) {
        ensureUI();
        drawer.hidden = !open;
        launcher.setAttribute('aria-expanded', String(open));
    }

    function refresh() {
        const running = [...tasks.values()].filter(active).length;
        const errors = [...tasks.values()].filter(task => task.status === 'error').length;
        launcher.textContent = running ? `Задачи · ${running} в работе` : errors ? `Задачи · ошибок: ${errors}` : 'Задачи';
        empty.hidden = tasks.size > 0;
    }

    function render(task) {
        task.row.dataset.status = task.status;
        task.row.querySelector('.mesh-task-status').textContent = labels[task.status];
        task.row.querySelector('.mesh-task-message').textContent = task.message;
        const progress = task.row.querySelector('progress');
        progress.hidden = !(task.total > 0);
        if (task.total > 0) { progress.max = task.total; progress.value = Math.min(task.current, task.total); }
        const count = task.row.querySelector('.mesh-task-count');
        count.textContent = task.total > 0 ? `${task.current} / ${task.total}` : '';
        const stop = task.row.querySelector('.mesh-task-stop');
        stop.hidden = !task.cancellable || !active(task);
        stop.disabled = task.cancelled;
        refresh();
    }

    window.MeshTasks = {
        open: () => setOpen(true),
        attachPanel(panel) {
            ensureUI();
            if (panel.parentElement !== controls) controls.append(panel);
        },
        start({ title, total = 0, message = '', cancellable = false, onCancel } = {}) {
            ensureUI();
            // Bound session history without discarding active operations.
            const completed = [...tasks.values()].filter(task => !active(task));
            while (completed.length >= 10) { const old = completed.shift(); old.row.remove(); tasks.delete(old.id); }
            const task = { id: ++sequence, status: 'running', title, total, current: 0, message, cancelled: false, cancellable: cancellable || !!onCancel };
            task.row = document.createElement('article');
            task.row.className = 'mesh-task-row';
            task.row.innerHTML = '<div class="mesh-task-title"></div><span class="mesh-task-status"></span> <span class="mesh-task-count"></span><div class="mesh-task-message"></div><progress aria-label="Прогресс задачи"></progress><div class="mesh-task-actions"><button type="button" class="mesh-task-stop">Остановить</button></div>';
            task.row.querySelector('.mesh-task-title').textContent = title;
            task.row.querySelector('.mesh-task-stop').onclick = () => {
                if (!active(task) || task.cancelled) return;
                task.cancelled = true;
                task.status = 'stopping';
                task.message = 'Завершаем текущий запрос…';
                try { onCancel?.(); } finally { render(task); }
            };
            tasks.set(task.id, task);
            list.prepend(task.row);
            render(task);
            setOpen(true);
            return {
                get cancelled() { return task.cancelled; },
                update(values) {
                    if (!active(task)) return;
                    for (const key of ['message', 'current', 'total']) if (values[key] !== undefined) task[key] = values[key];
                    render(task);
                },
                finish(status = 'done', message = '') {
                    if (!active(task)) return;
                    task.status = ['done', 'error', 'cancelled'].includes(status) ? status : 'error';
                    task.message = message;
                    if (task.status === 'done') task.current = task.total;
                    render(task);
                },
                action(label, callback) {
                    const button = document.createElement('button');
                    button.type = 'button'; button.textContent = label;
                    button.onclick = async () => {
                        button.disabled = true;
                        try { await callback(); } catch (error) {
                            task.message = 'Не удалось выполнить действие: ' + error.message;
                            render(task);
                        } finally { button.disabled = false; }
                    };
                    task.row.querySelector('.mesh-task-actions').append(button);
                }
            };
        }
    };
    if (document.body) ensureUI();
})();
