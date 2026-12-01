// ==========================================
// ✨ MeshChrome Side Panel (100% Local Gemini Nano + Dynamics + Charts)
// ==========================================
document.addEventListener('DOMContentLoaded', () => {
    const bridge = window.MeshChromeBridge;
    const SNAPSHOTS_KEY = 'meshChromeSnapshots';
    const CURATOR_KEY = 'meshChromeCuratorGroups';
    const AUTOSCAN_KEY = 'meshChromeAutoScan';
    const KNOWLEDGE_KEY = 'meshChromeKnowledge';
    const COMPACT_KEY = 'meshChromeCompactMode';

    // Регистрируем открытую боковую панель в background.js, чтобы повторный клик по кнопке её закрывал
    try {
        const panelPort = chrome.runtime.connect({ name: 'mesh-sidepanel' });
        panelPort.onMessage.addListener((msg) => {
            if (msg?.action === 'close') window.close();
        });
        chrome.windows.getCurrent().then((win) => {
            if (win?.id !== undefined) panelPort.postMessage({ type: 'register', windowId: win.id });
        }).catch(() => {});
    } catch {}

    const setupBox = document.getElementById('setup-box');
    const toggleSetupBtn = document.getElementById('toggle-setup');
    const toggleCompactBtn = document.getElementById('toggle-compact');
    const resetChatBtn = document.getElementById('reset-chat');
    const nanoStatusEl = document.getElementById('nano-status');

    const scanBtn = document.getElementById('scan-btn');
    const autoScanToggle = document.getElementById('auto-scan-toggle');
    const contextStatus = document.getElementById('context-status');
    const quickStatsEl = document.getElementById('quick-stats');
    const stAvg = document.getElementById('st-avg');
    const stQual = document.getElementById('st-qual');
    const stRisk = document.getElementById('st-risk');
    const stBorder = document.getElementById('st-border');
    const curatorInput = document.getElementById('curator-input');
    const studentSelect = document.getElementById('student-select');
    const simBox = document.getElementById('sim-box');
    const simWeight = document.getElementById('sim-weight');
    const simAddedEl = document.getElementById('sim-added');
    const simResultEl = document.getElementById('sim-result');
    const simResetBtn = document.getElementById('sim-reset');
    const simGradeBtns = Array.from(document.querySelectorAll('.sim-grade-btn'));
    const chartBtn = document.getElementById('chart-btn');
    const auditBtn = document.getElementById('audit-btn');
    const batchParentsBtn = document.getElementById('batch-parents-btn');
    const maxSummaryBtn = document.getElementById('max-summary-btn');
    const debtorsBtn = document.getElementById('debtors-btn');
    const charToggleBtn = document.getElementById('char-toggle-btn');
    const charBox = document.getElementById('char-box');
    const charPurpose = document.getElementById('char-purpose');
    const charTagBtns = Array.from(document.querySelectorAll('.char-tag'));
    const charGenerateBtn = document.getElementById('char-generate-btn');
    const memoBtn = document.getElementById('memo-btn');
    const presetButtons = Array.from(document.querySelectorAll('.preset-btn[data-preset]'));
    const messagesEl = document.getElementById('messages');
    const promptInput = document.getElementById('prompt-input');
    const sendBtn = document.getElementById('send-btn');

    let rawContext = null;
    let currentDynamics = null;
    let curatorGroups = [];
    let simMarks = [];
    let pendingGradeCmd = null;
    let isBusy = false;
    let nanoSession = null;
    let chatHistory = [];
    let autoScanTimer = null;

    // Загружаем сохранённые кураторские группы и настройку авто-скана
    chrome.storage.local.get([CURATOR_KEY, AUTOSCAN_KEY, 'meshAbsenceMonitor'], (stored) => {
        const saved = Array.isArray(stored?.[CURATOR_KEY]) ? stored[CURATOR_KEY] : [];
        const monitorGroup = stored?.meshAbsenceMonitor?.groupName || '';
        curatorGroups = saved.length > 0
            ? bridge.normalizeCuratorGroups(saved)
            : bridge.mergeCuratorGroups([], [], monitorGroup);
        if (curatorInput) curatorInput.value = curatorGroups.join(', ');
        if (autoScanToggle && typeof stored?.[AUTOSCAN_KEY] === 'boolean') {
            autoScanToggle.checked = stored[AUTOSCAN_KEY];
        }
        if (!autoScanToggle || autoScanToggle.checked) {
            scheduleAutoScan(250);
        }
    });

    if (toggleCompactBtn) {
        toggleCompactBtn.addEventListener('click', async () => {
            await chrome.storage.local.set({ [COMPACT_KEY]: true });
            try {
                const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
                if (tab?.id) {
                    await chrome.tabs.sendMessage(tab.id, { action: 'openCompactAiPopover' });
                }
            } catch {}
            window.close();
        });
    }

    if (autoScanToggle) {
        autoScanToggle.addEventListener('change', async () => {
            await chrome.storage.local.set({ [AUTOSCAN_KEY]: autoScanToggle.checked });
            if (autoScanToggle.checked) scheduleAutoScan(200);
        });
    }

    if (curatorInput) {
        curatorInput.addEventListener('change', async () => {
            curatorGroups = bridge.normalizeCuratorGroups(curatorInput.value);
            curatorInput.value = curatorGroups.join(', ');
            await chrome.storage.local.set({ [CURATOR_KEY]: curatorGroups });
            destroyNanoSession();
        });
    }

    // Синхронизируем тему с Speedmesh
    chrome.storage.sync.get(['activeTheme', 'menuTheme'], (data) => {
        const theme = data?.activeTheme === 'crimson' || data?.menuTheme === 'crimson' ? 'crimson' : 'dark';
        document.body.setAttribute('data-theme', theme);
    });

    function getLanguageModelApi() {
        return window.LanguageModel || self.ai?.languageModel || null;
    }

    async function checkNanoAvailability() {
        const lm = getLanguageModelApi();
        if (!lm) {
            nanoStatusEl.textContent = 'Nano: выкл';
            setupBox.classList.add('open');
            return 'unavailable';
        }
        try {
            let state = 'unavailable';
            if (typeof lm.availability === 'function') {
                state = await lm.availability({ expectedOutputs: [{ type: 'text', languages: ['ru'] }] })
                    .catch(() => lm.availability());
            } else if (typeof lm.capabilities === 'function') {
                const cap = await lm.capabilities();
                state = cap?.available || 'unavailable';
            }
            if (state === 'available' || state === 'readily') {
                nanoStatusEl.textContent = 'Nano: готов';
                nanoStatusEl.style.color = 'var(--ok)';
            } else if (state === 'downloadable' || state === 'after-download' || state === 'downloading') {
                nanoStatusEl.textContent = 'Nano: готов к загрузке';
                nanoStatusEl.style.color = 'var(--accent)';
            } else {
                nanoStatusEl.textContent = 'Nano: выкл';
                setupBox.classList.add('open');
            }
            return state;
        } catch {
            nanoStatusEl.textContent = 'Nano: выкл';
            setupBox.classList.add('open');
            return 'unavailable';
        }
    }

    checkNanoAvailability();

    toggleSetupBtn.addEventListener('click', () => {
        setupBox.classList.toggle('open');
    });

    document.querySelectorAll('.copy-flag').forEach(btn => {
        btn.addEventListener('click', () => {
            const val = btn.dataset.copy;
            if (!val) return;
            navigator.clipboard.writeText(val).then(() => {
                btn.textContent = 'Готово';
                setTimeout(() => { btn.textContent = 'Копир.'; }, 1200);
            });
        });
    });

    function destroyNanoSession() {
        if (nanoSession && typeof nanoSession.destroy === 'function') {
            try { nanoSession.destroy(); } catch {}
        }
        nanoSession = null;
    }

    resetChatBtn.addEventListener('click', () => {
        destroyNanoSession();
        chatHistory = [];
        messagesEl.innerHTML = '';
        appendMessage('assistant', 'Чат очищен. Контекст журнала и история динамики сохранены.');
    });

    function renderMessageContent(container, text) {
        bridge.renderMarkdownInto(container, text);
    }

    function appendMessage(role, text, isError = false) {
        const box = document.createElement('div');
        box.className = `msg ${role === 'user' ? 'user' : ''} ${isError ? 'error' : ''}`.trim();

        const meta = document.createElement('div');
        meta.className = 'msg-meta';
        const label = document.createElement('span');
        label.textContent = role === 'user' ? 'Вы' : (isError ? 'Ошибка' : 'Gemini Nano (локально)');
        meta.appendChild(label);

        const body = document.createElement('div');
        renderMessageContent(body, text);

        if (role !== 'user' && !isError) {
            const copyBtn = document.createElement('button');
            copyBtn.className = 'copy-btn';
            copyBtn.textContent = 'Копировать';
            copyBtn.addEventListener('click', () => {
                navigator.clipboard.writeText(body.dataset.rawText || body.textContent || '').then(() => {
                    copyBtn.textContent = 'Скопировано';
                    setTimeout(() => { copyBtn.textContent = 'Копировать'; }, 1500);
                });
            });
            meta.appendChild(copyBtn);
        }

        box.appendChild(meta);
        box.appendChild(body);
        messagesEl.appendChild(box);
        messagesEl.scrollTop = messagesEl.scrollHeight;
        return body;
    }

    function setBusy(next) {
        isBusy = next;
        sendBtn.disabled = next;
        scanBtn.disabled = next;
        chartBtn.disabled = next;
        if (auditBtn) auditBtn.disabled = next;
        if (batchParentsBtn) batchParentsBtn.disabled = next;
        if (maxSummaryBtn) maxSummaryBtn.disabled = next;
        if (debtorsBtn) debtorsBtn.disabled = next;
        if (charGenerateBtn) charGenerateBtn.disabled = next;
        if (memoBtn) memoBtn.disabled = next;
        presetButtons.forEach(b => { b.disabled = next; });
    }

    function updateSimulatorUI() {
        if (!simBox) return;
        const name = studentSelect.value;
        const student = name && rawContext?.students
            ? rawContext.students.find(s => s.name === name)
            : null;
        if (!student) {
            simBox.classList.remove('visible');
            return;
        }
        simBox.classList.add('visible');
        const weights = rawContext?.studentWeights?.[student.name] || null;
        const res = bridge.simulateStudentGrade(student, simMarks, weights);
        simAddedEl.textContent = simMarks.length > 0
            ? 'Добавлено: ' + simMarks.map(m => `${m.grade}${m.weight > 1 ? ` (×${m.weight})` : ''}`).join(', ')
            : 'Добавьте оценки для расчёта.';
        const curStr = res.currentAvg !== null ? res.currentAvg.toFixed(2).replace('.', ',') : '—';
        const nextStr = res.nextAvg !== null ? res.nextAvg.toFixed(2).replace('.', ',') : '—';
        const deltaStr = res.delta !== null && res.delta !== 0
            ? ` (${res.delta > 0 ? '+' : ''}${res.delta.toFixed(2).replace('.', ',')})`
            : '';
        const status = res.reachesFive ? 'порог 4,50 пройден (5)'
            : res.reachesFour ? 'порог 3,50 пройден (4)'
            : res.passesAttestation ? 'аттестация пройдена (3)'
            : 'ниже проходного (2)';
        simResultEl.textContent = `Балл: ${curStr} -> ${nextStr}${deltaStr} · ${status}`;
    }

    if (studentSelect) {
        studentSelect.addEventListener('change', () => {
            simMarks = [];
            updateSimulatorUI();
        });
    }
    simGradeBtns.forEach(btn => {
        btn.addEventListener('click', () => {
            const grade = Number(btn.dataset.grade);
            const weight = Number(simWeight?.value || 1);
            simMarks.push({ grade, weight });
            updateSimulatorUI();
        });
    });
    if (simResetBtn) {
        simResetBtn.addEventListener('click', () => {
            simMarks = [];
            updateSimulatorUI();
        });
    }

    function scheduleAutoScan(delayMs = 600) {
        if (autoScanToggle && !autoScanToggle.checked) return;
        if (autoScanTimer) clearTimeout(autoScanTimer);
        autoScanTimer = setTimeout(async () => {
            if (isBusy) return;
            try {
                const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
                if (tab?.url && (tab.url.includes('school.mos.ru') || tab.url.includes('dnevnik.mos.ru'))) {
                    await scanActiveTab();
                }
            } catch {}
        }, delayMs);
    }

    if (chrome.tabs?.onActivated) {
        chrome.tabs.onActivated.addListener(() => scheduleAutoScan(500));
    }
    if (chrome.tabs?.onUpdated) {
        chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
            if (changeInfo.status === 'complete' && tab?.active) {
                scheduleAutoScan(700);
            }
        });
    }

    function populateStudentSelect(data) {
        const prev = studentSelect.value;
        studentSelect.innerHTML = '<option value="">Вся группа</option>';
        const students = Array.isArray(data?.students) ? data.students : [];
        for (const s of students) {
            const opt = document.createElement('option');
            opt.value = s.name;
            opt.textContent = `${s.name}${s.avg ? ` (${s.avg})` : ''}`;
            studentSelect.appendChild(opt);
        }
        if (prev && students.some(s => s.name === prev)) {
            studentSelect.value = prev;
        }
    }

    function renderQuickStats(data, dynamics) {
        if (!data || !Array.isArray(data.students) || data.students.length === 0) {
            quickStatsEl.classList.remove('visible');
            return;
        }
        const stats = bridge.analyzeJournalData(data);
        const deltaStr = (dynamics?.deltaGroupAvg !== null && dynamics?.deltaGroupAvg !== undefined && dynamics.deltaGroupAvg !== 0)
            ? ` (${dynamics.deltaGroupAvg > 0 ? '+' : ''}${dynamics.deltaGroupAvg.toFixed(2).replace('.', ',')})`
            : '';
        stAvg.textContent = (stats.groupAvg !== null ? stats.groupAvg.toFixed(2).replace('.', ',') : '—') + deltaStr;
        stQual.textContent = `${stats.qualityPct}%`;
        stRisk.textContent = String(stats.atRisk.length);
        stBorder.textContent = String(stats.borderline.length);
        quickStatsEl.classList.add('visible');
    }

    async function saveToKnowledgeCache(data) {
        const entry = bridge.buildKnowledgeEntry(data);
        if (!entry) return;
        const stored = (await chrome.storage.local.get([KNOWLEDGE_KEY]))?.[KNOWLEDGE_KEY] || { journals: {}, apiGroups: {} };
        if (!stored.journals) stored.journals = {};
        stored.journals[entry.key] = entry;
        // Ограничиваем кэш 30 последними страницами
        const keys = Object.keys(stored.journals);
        if (keys.length > 30) {
            keys.sort((a, b) => (stored.journals[a].updatedAt || 0) - (stored.journals[b].updatedAt || 0));
            for (const oldKey of keys.slice(0, keys.length - 30)) {
                delete stored.journals[oldKey];
            }
        }
        await chrome.storage.local.set({ [KNOWLEDGE_KEY]: stored });
    }

    async function fetchLiveGroupFromAnyMeshTab(groupName) {
        try {
            const tabs = await chrome.tabs.query({ url: ['*://school.mos.ru/*', '*://*.school.mos.ru/*'] });
            const targetTab = tabs.find(t => t.active && !t.discarded) || tabs.find(t => !t.discarded);
            if (!targetTab?.id) return null;
            const res = await chrome.scripting.executeScript({
                target: { tabId: targetTab.id },
                func: bridge.fetchGroupDataFromMeshApi,
                args: [groupName]
            });
            const data = res?.[0]?.result || null;
            if (data?.found) {
                const stored = (await chrome.storage.local.get([KNOWLEDGE_KEY]))?.[KNOWLEDGE_KEY] || { journals: {}, apiGroups: {} };
                if (!stored.apiGroups) stored.apiGroups = {};
                stored.apiGroups[bridge.normalizeGroupToken(groupName)] = data;
                await chrome.storage.local.set({ [KNOWLEDGE_KEY]: stored });
            }
            return data;
        } catch {
            return null;
        }
    }

    async function updateSnapshotsAndDynamics(data) {
        const key = bridge.getJournalKey(data.url, data.title);
        const stored = (await chrome.storage.local.get([SNAPSHOTS_KEY]))?.[SNAPSHOTS_KEY] || {};
        const prevHistory = Array.isArray(stored[key]) ? stored[key] : [];
        const snapshot = bridge.createSnapshot(data);
        const nextHistory = bridge.mergeSnapshotHistory(prevHistory, snapshot, 15);
        stored[key] = nextHistory;
        await chrome.storage.local.set({ [SNAPSHOTS_KEY]: stored });
        return bridge.computeDynamics(data, nextHistory);
    }

    async function scanActiveTab() {
        setBusy(true);
        contextStatus.textContent = 'Считываю открытую вкладку МЭШ...';
        try {
            const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
            if (!tab?.id || !tab.url || (!tab.url.includes('school.mos.ru') && !tab.url.includes('dnevnik.mos.ru'))) {
                throw new Error('Открой вкладку МЭШ (school.mos.ru или dnevnik.mos.ru).');
            }
            const results = await chrome.scripting.executeScript({
                target: { tabId: tab.id },
                func: bridge.extractPageContext
            });
            rawContext = results?.[0]?.result || null;
            if (!rawContext) throw new Error('Не удалось прочитать данные страницы.');
            destroyNanoSession();
            chatHistory = [];

            // Автодополнение кураторских групп, если открыта страница руководства группой
            if (rawContext.detectedCuratorGroups?.length) {
                const merged = bridge.mergeCuratorGroups(curatorGroups, rawContext.detectedCuratorGroups);
                if (merged.length !== curatorGroups.length) {
                    curatorGroups = merged;
                    if (curatorInput) curatorInput.value = curatorGroups.join(', ');
                    await chrome.storage.local.set({ [CURATOR_KEY]: curatorGroups });
                }
            }

            const count = rawContext.students?.length || 0;
            const topicsCount = rawContext.topics?.length || 0;
            simMarks = [];
            saveToKnowledgeCache(rawContext).catch(() => {});
            if (count > 0) {
                currentDynamics = await updateSnapshotsAndDynamics(rawContext);
                populateStudentSelect(rawContext);
                studentSelect.style.display = 'block';
                const snaps = currentDynamics?.snapshotsCount || 1;
                contextStatus.textContent = `${rawContext.title} · Студентов: ${count} · Тем: ${topicsCount} · Снимков: ${snaps}`;
                renderQuickStats(rawContext, currentDynamics);
                updateSimulatorUI();
            } else {
                currentDynamics = null;
                populateStudentSelect({ students: [] });
                studentSelect.style.display = 'none';
                quickStatsEl.classList.remove('visible');
                updateSimulatorUI();
                const typeNames = {
                    schedule: 'расписание',
                    homework: 'домашние задания',
                    ktp: 'КТП',
                    help: 'справка',
                    crm: 'МЦРПО CRM',
                    curator: 'кураторство',
                    general: 'страница МЭШ'
                };
                const typeLabel = typeNames[rawContext.pageType] || 'страница МЭШ';
                contextStatus.textContent = `${rawContext.title} (${typeLabel}, ${rawContext.pageText?.length || 0} симв.)`;
            }
        } catch (err) {
            contextStatus.textContent = 'Ошибка чтения: ' + err.message;
        } finally {
            setBusy(false);
        }
    }

    scanBtn.addEventListener('click', scanActiveTab);

    function createSvgEl(tag, attrs = {}) {
        const el = document.createElementNS('http://www.w3.org/2000/svg', tag);
        for (const [k, v] of Object.entries(attrs)) {
            el.setAttribute(k, String(v));
        }
        return el;
    }

    function renderGroupChartSvg(data, dynamics) {
        const dist = bridge.getGradeDistribution(data);
        const bars = [
            { label: '«5»', count: dist.five, color: '#3fb950' },
            { label: '«4»', count: dist.four, color: '#58a6ff' },
            { label: '«3»', count: dist.three, color: '#f59e0b' },
            { label: '«2»', count: dist.two, color: '#f85149' },
            { label: 'н/а', count: dist.none, color: '#8b949e' }
        ];
        const maxCount = Math.max(1, ...bars.map(b => b.count));
        const hasSeries = dynamics?.series && dynamics.series.filter(s => s.groupAvg !== null).length >= 2;
        const height = hasSeries ? 220 : 125;
        const svg = createSvgEl('svg', { viewBox: `0 0 300 ${height}` });

        // 1. Столбчатая диаграмма распределения
        bars.forEach((b, i) => {
            const x = 16 + i * 56;
            const barH = Math.round((b.count / maxCount) * 72);
            const y = 92 - barH;
            svg.appendChild(createSvgEl('rect', { x, y, width: 38, height: Math.max(barH, 2), rx: 4, fill: b.color }));
            const valText = createSvgEl('text', { x: x + 19, y: y - 5, 'text-anchor': 'middle', fill: 'currentColor', 'font-size': 11, 'font-weight': 700 });
            valText.textContent = String(b.count);
            svg.appendChild(valText);
            const lblText = createSvgEl('text', { x: x + 19, y: 110, 'text-anchor': 'middle', fill: '#8b949e', 'font-size': 10 });
            lblText.textContent = b.label;
            svg.appendChild(lblText);
        });

        // 2. Линия динамики среднего балла по снимкам
        if (hasSeries) {
            const pts = dynamics.series.filter(s => s.groupAvg !== null);
            const title = createSvgEl('text', { x: 12, y: 132, fill: '#8b949e', 'font-size': 10 });
            title.textContent = `Динамика среднего балла (${pts.length} снимков)`;
            svg.appendChild(title);

            const coords = pts.map((p, idx) => {
                const x = 20 + (idx / Math.max(1, pts.length - 1)) * 260;
                const y = 200 - ((Math.min(5, Math.max(2, p.groupAvg)) - 2) / 3) * 55;
                return { x, y, val: p.groupAvg, day: p.day.slice(5) };
            });
            const poly = createSvgEl('polyline', {
                fill: 'none',
                stroke: '#58a6ff',
                'stroke-width': 2.5,
                points: coords.map(c => `${c.x.toFixed(1)},${c.y.toFixed(1)}`).join(' ')
            });
            svg.appendChild(poly);
            coords.forEach(c => {
                svg.appendChild(createSvgEl('circle', { cx: c.x, cy: c.y, r: 3.5, fill: '#3fb950' }));
                const t = createSvgEl('text', { x: c.x, y: 214, 'text-anchor': 'middle', fill: '#8b949e', 'font-size': 9 });
                t.textContent = c.day;
                svg.appendChild(t);
            });
        }
        return svg;
    }

    function renderStudentChartSvg(student) {
        const marks = Array.isArray(student.marks) ? student.marks : [];
        const svg = createSvgEl('svg', { viewBox: '0 0 300 135' });
        // Ориентиры 3.0 и 4.5
        [5, 4, 3, 2].forEach(g => {
            const y = 108 - ((g - 2) / 3) * 84;
            svg.appendChild(createSvgEl('line', { x1: 24, y1: y, x2: 288, y2: y, stroke: '#30363d', 'stroke-dasharray': '3,3' }));
            const lbl = createSvgEl('text', { x: 10, y: y + 3, fill: '#8b949e', 'font-size': 10 });
            lbl.textContent = String(g);
            svg.appendChild(lbl);
        });
        if (marks.length === 0) {
            const empty = createSvgEl('text', { x: 150, y: 70, 'text-anchor': 'middle', fill: '#8b949e', 'font-size': 11 });
            empty.textContent = 'Оценок пока нет';
            svg.appendChild(empty);
            return svg;
        }
        const coords = marks.map((m, idx) => {
            const x = marks.length === 1 ? 156 : 30 + (idx / (marks.length - 1)) * 252;
            const y = 108 - ((Math.min(5, Math.max(2, m)) - 2) / 3) * 84;
            return { x, y, m };
        });
        if (coords.length >= 2) {
            svg.appendChild(createSvgEl('polyline', {
                fill: 'none',
                stroke: '#58a6ff',
                'stroke-width': 2.5,
                points: coords.map(c => `${c.x.toFixed(1)},${c.y.toFixed(1)}`).join(' ')
            }));
        }
        coords.forEach(c => {
            const color = c.m >= 5 ? '#3fb950' : c.m === 4 ? '#58a6ff' : c.m === 3 ? '#f59e0b' : '#f85149';
            svg.appendChild(createSvgEl('circle', { cx: c.x, cy: c.y, r: 4, fill: color }));
        });
        const caption = createSvgEl('text', { x: 156, y: 128, 'text-anchor': 'middle', fill: '#8b949e', 'font-size': 10 });
        caption.textContent = `Оценки по порядку (${marks.length} шт.)`;
        svg.appendChild(caption);
        return svg;
    }

    async function renderChartCard(studentName = '') {
        if (!rawContext) {
            await scanActiveTab();
        }
        if (!rawContext) return;
        const box = document.createElement('div');
        box.className = 'msg chart-card';

        const meta = document.createElement('div');
        meta.className = 'msg-meta';
        const label = document.createElement('span');
        const target = studentName
            ? (rawContext.students || []).find(s => s.name === studentName)
            : null;
        label.textContent = target ? `График: ${target.name}` : `График успеваемости группы`;
        meta.appendChild(label);
        box.appendChild(meta);

        box.appendChild(target ? renderStudentChartSvg(target) : renderGroupChartSvg(rawContext, currentDynamics));

        const note = document.createElement('div');
        note.className = 'chart-note';
        note.textContent = target
            ? `${bridge.formatStudentCard(target)}\n${bridge.formatDynamicsForNano(currentDynamics, target.name)}`
            : bridge.formatDynamicsForNano(currentDynamics);
        box.appendChild(note);

        messagesEl.appendChild(box);
        messagesEl.scrollTop = messagesEl.scrollHeight;
    }

    chartBtn.addEventListener('click', () => {
        renderChartCard(studentSelect.value);
    });

    if (auditBtn) {
        auditBtn.addEventListener('click', async () => {
            if (!rawContext) await scanActiveTab();
            if (!rawContext || !rawContext.students?.length) {
                appendMessage('assistant', 'Аудит доступен на вкладке с открытым журналом МЭШ.');
                return;
            }
            const audit = bridge.auditJournal(rawContext);
            appendMessage('assistant', bridge.formatAuditReport(audit));
        });
    }

    if (batchParentsBtn) {
        batchParentsBtn.addEventListener('click', async () => {
            if (!rawContext) await scanActiveTab();
            if (!rawContext || !rawContext.students?.length) {
                appendMessage('assistant', 'Пакетные уведомления формируются по открытому журналу МЭШ.');
                return;
            }
            const notices = bridge.buildBatchParentNotices(rawContext, currentDynamics);
            if (notices.length === 0) {
                appendMessage('assistant', 'Студентов в зоне риска и с частыми прогулами не найдено.');
                return;
            }
            const box = document.createElement('div');
            box.className = 'msg';
            const meta = document.createElement('div');
            meta.className = 'msg-meta';
            const title = document.createElement('span');
            title.textContent = `Пакет уведомлений родителям (${notices.length})`;
            meta.appendChild(title);
            const copyAllBtn = document.createElement('button');
            copyAllBtn.className = 'copy-btn';
            copyAllBtn.textContent = 'Копировать все';
            copyAllBtn.addEventListener('click', () => {
                const full = notices.map(n => `--- ${n.name} (${n.reason}) ---\n${n.text}`).join('\n\n');
                navigator.clipboard.writeText(full).then(() => {
                    copyAllBtn.textContent = 'Скопировано';
                    setTimeout(() => { copyAllBtn.textContent = 'Копировать все'; }, 1500);
                });
            });
            meta.appendChild(copyAllBtn);
            box.appendChild(meta);

            for (const n of notices) {
                const item = document.createElement('div');
                item.className = 'batch-item';
                const head = document.createElement('div');
                head.className = 'batch-head';
                const nameSpan = document.createElement('span');
                nameSpan.textContent = `${n.name} (${n.reason})`;
                head.appendChild(nameSpan);
                const cp = document.createElement('button');
                cp.className = 'copy-btn';
                cp.textContent = 'Копировать';
                cp.addEventListener('click', () => {
                    navigator.clipboard.writeText(n.text).then(() => {
                        cp.textContent = 'Скопировано';
                        setTimeout(() => { cp.textContent = 'Копировать'; }, 1200);
                    });
                });
                head.appendChild(cp);
                const textDiv = document.createElement('div');
                textDiv.textContent = n.text;
                item.appendChild(head);
                item.appendChild(textDiv);
                box.appendChild(item);
            }
            messagesEl.appendChild(box);
            messagesEl.scrollTop = messagesEl.scrollHeight;
        });
    }

    if (maxSummaryBtn) {
        maxSummaryBtn.addEventListener('click', async () => {
            const stored = await chrome.storage.local.get(['meshAbsenceMonitorState']);
            const monitorState = stored?.meshAbsenceMonitorState || null;
            const summary = bridge.buildMaxAbsenceSummary({
                curatorGroups,
                monitorState,
                journalData: rawContext
            });

            const box = document.createElement('div');
            box.className = 'msg';
            const meta = document.createElement('div');
            meta.className = 'msg-meta';
            const title = document.createElement('span');
            title.textContent = 'Сводка пропусков для MAX';
            meta.appendChild(title);
            box.appendChild(meta);

            const body = document.createElement('div');
            body.textContent = summary.text;
            box.appendChild(body);

            const bar = document.createElement('div');
            bar.className = 'action-bar';
            const openMaxBtn = document.createElement('button');
            openMaxBtn.className = 'primary-btn';
            openMaxBtn.textContent = 'Копировать и открыть MAX';
            openMaxBtn.addEventListener('click', async () => {
                try { await navigator.clipboard.writeText(summary.text); } catch {}
                openMaxBtn.textContent = 'Скопировано, открываю MAX...';
                const tabs = await chrome.tabs.query({ url: '*://web.max.ru/*' });
                if (tabs.length > 0 && tabs[0].id) {
                    await chrome.tabs.update(tabs[0].id, { active: true });
                } else {
                    await chrome.tabs.create({ url: 'https://web.max.ru/' });
                }
                setTimeout(() => { openMaxBtn.textContent = 'Копировать и открыть MAX'; }, 1500);
            });
            bar.appendChild(openMaxBtn);
            box.appendChild(bar);

            messagesEl.appendChild(box);
            messagesEl.scrollTop = messagesEl.scrollHeight;
        });
    }

    if (debtorsBtn) {
        debtorsBtn.addEventListener('click', async () => {
            const stored = await chrome.storage.local.get(['meshMentorLastSummary']);
            const registry = bridge.buildDebtorsRegistry(stored?.meshMentorLastSummary || null);
            appendMessage('assistant', bridge.formatDebtorsReport(registry));
        });
    }

    if (charToggleBtn && charBox) {
        charToggleBtn.addEventListener('click', () => {
            const isOpen = charBox.classList.toggle('open');
            charToggleBtn.classList.toggle('active', isOpen);
        });
    }

    charTagBtns.forEach(btn => {
        btn.addEventListener('click', () => {
            btn.classList.toggle('selected');
        });
    });

    if (charGenerateBtn) {
        charGenerateBtn.addEventListener('click', () => {
            const selectedStudent = studentSelect.value;
            const tags = charTagBtns.filter(b => b.classList.contains('selected')).map(b => b.dataset.tag).filter(Boolean);
            const purpose = charPurpose?.value || 'Для администрации / СП';
            const label = selectedStudent
                ? `Характеристика: ${selectedStudent}`
                : `Характеристика (${purpose})`;
            runPrompt(label, (data, dynamics) => bridge.buildCharacteristicPrompt(data, selectedStudent, {
                tags,
                purpose,
                dynamics,
                curatorGroups
            }));
        });
    }

    if (memoBtn) {
        memoBtn.addEventListener('click', async () => {
            const selectedStudent = studentSelect.value;
            const stored = await chrome.storage.local.get(['meshMentorLastSummary']);
            const debtorsRegistry = bridge.buildDebtorsRegistry(stored?.meshMentorLastSummary || null);
            const label = selectedStudent
                ? `Служебная записка: ${selectedStudent}`
                : 'Служебная записка по неуспевающим';
            runPrompt(label, (data, dynamics) => bridge.buildMemoPrompt(data, {
                studentName: selectedStudent,
                dynamics,
                debtorsRegistry,
                curatorGroups
            }));
        });
    }

    async function ensureNanoSession(onProgress) {
        if (nanoSession && typeof nanoSession.inputUsage === 'number' && typeof nanoSession.inputQuota === 'number') {
            if (nanoSession.inputQuota > 0 && (nanoSession.inputUsage / nanoSession.inputQuota) > 0.75) {
                destroyNanoSession();
            }
        }
        if (nanoSession) return nanoSession;

        const lm = getLanguageModelApi();
        if (!lm || typeof lm.create !== 'function') {
            setupBox.classList.add('open');
            throw new Error('Встроенный Gemini Nano не включён в Chrome. Открой раздел «Помощь» выше.');
        }

        const createOpts = {
            temperature: 0.25,
            topK: 16,
            initialPrompts: [{ role: 'system', content: bridge.buildSystemPrompt(curatorGroups) }],
            expectedOutputs: [{ type: 'text', languages: ['ru'] }],
            monitor(m) {
                m.addEventListener('downloadprogress', (e) => {
                    const pct = Math.round((e.loaded || 0) * 100);
                    nanoStatusEl.textContent = `Nano: ${pct}%`;
                    if (typeof onProgress === 'function') onProgress(`Загружаю локальную модель Gemini Nano: ${pct}%...`);
                });
            }
        };
        try {
            nanoSession = await lm.create(createOpts);
        } catch {
            nanoSession = await lm.create({
                systemPrompt: bridge.buildSystemPrompt(curatorGroups),
                temperature: 0.25,
                topK: 16
            });
        }
        nanoStatusEl.textContent = 'Nano: готов';
        nanoStatusEl.style.color = 'var(--ok)';
        setupBox.classList.remove('open');
        return nanoSession;
    }

    async function callChromeLocalAi(prompt, placeholderEl) {
        const session = await ensureNanoSession((statusText) => {
            placeholderEl.textContent = statusText;
        });
        if (typeof session.promptStreaming === 'function') {
            const stream = session.promptStreaming(prompt);
            let fullText = '';
            for await (const chunk of stream) {
                if (fullText && chunk.startsWith(fullText)) {
                    fullText = chunk;
                } else {
                    fullText += chunk;
                }
                placeholderEl.textContent = fullText;
                messagesEl.scrollTop = messagesEl.scrollHeight;
            }
            return fullText.trim();
        }
        return (await session.prompt(prompt)).trim();
    }

    async function runPrompt(userLabel, promptBuilder) {
        if (isBusy) return;
        if (!rawContext) {
            await scanActiveTab();
        }
        if (!rawContext) return;
        const historyBlock = chatHistory.length > 0
            ? 'Предыдущий обмен:\n' + chatHistory.slice(-2).map(h => `В: ${h.q}\nО: ${h.a.slice(0, 240)}`).join('\n') + '\n\n'
            : '';
        const finalPrompt = historyBlock + promptBuilder(rawContext, currentDynamics);

        appendMessage('user', userLabel);
        const placeholder = appendMessage('assistant', 'Gemini Nano анализирует локально...');
        setBusy(true);

        try {
            const reply = await callChromeLocalAi(finalPrompt, placeholder);
            renderMessageContent(placeholder, reply || 'Пустой ответ от Gemini Nano.');
            chatHistory.push({ q: userLabel, a: reply });
            if (chatHistory.length > 4) chatHistory = chatHistory.slice(-4);
            if (reply && /(?:дз|домашн|задани)/i.test(userLabel)) {
                const bar = document.createElement('div');
                bar.className = 'action-bar';
                const fillBtn = document.createElement('button');
                fillBtn.className = 'tool-btn';
                fillBtn.textContent = 'Вставить в поле ДЗ в МЭШ';
                fillBtn.onclick = async () => {
                    try { await navigator.clipboard.writeText(reply); } catch {}
                    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
                    if (!tab?.id) return;
                    const resArr = await chrome.scripting.executeScript({
                        target: { tabId: tab.id },
                        func: bridge.fillHomeworkFieldOnPage,
                        args: [reply]
                    });
                    const r = resArr?.[0]?.result;
                    fillBtn.textContent = r?.ok ? 'Вставлено в поле ДЗ' : (r?.error || 'Скопировано в буфер');
                    setTimeout(() => { fillBtn.textContent = 'Вставить в поле ДЗ в МЭШ'; }, 2500);
                };
                bar.appendChild(fillBtn);
                placeholder.parentElement.appendChild(bar);
            }
            if (reply && /(?:характеристик|служебн|служебк|докладн)/i.test(userLabel)) {
                const bar = document.createElement('div');
                bar.className = 'action-bar';
                const dlBtn = document.createElement('button');
                dlBtn.className = 'tool-btn';
                dlBtn.textContent = 'Скачать .txt';
                dlBtn.onclick = () => {
                    const isMemo = /(?:служебн|служебк|докладн)/i.test(userLabel);
                    const fileName = isMemo ? 'служебная_записка.txt' : 'характеристика.txt';
                    const blob = new Blob([reply], { type: 'text/plain;charset=utf-8' });
                    const url = URL.createObjectURL(blob);
                    const a = document.createElement('a');
                    a.href = url;
                    a.download = fileName;
                    document.body.appendChild(a);
                    a.click();
                    a.remove();
                    setTimeout(() => URL.revokeObjectURL(url), 1000);
                };
                bar.appendChild(dlBtn);
                placeholder.parentElement.appendChild(bar);
            }
        } catch (err) {
            destroyNanoSession();
            placeholder.parentElement.classList.add('error');
            placeholder.textContent = err.message;
        } finally {
            setBusy(false);
        }
    }

    presetButtons.forEach(btn => {
        btn.addEventListener('click', () => {
            const preset = btn.dataset.preset;
            const selectedStudent = studentSelect.value;
            const label = selectedStudent ? `${btn.textContent.trim()} (${selectedStudent})` : btn.textContent.trim();
            runPrompt(label, (data, dynamics) => bridge.buildPresetPrompt(preset, data, {
                compact: true,
                dynamics,
                studentName: selectedStudent,
                curatorGroups
            }));
        });
    });

    function showGradeConfirmation(entries, column) {
        pendingGradeCmd = null;
        const colLabel = column.month ? `${column.label} (${column.month})` : column.label;
        const lines = [
            `### Подтверждение выставления оценок`,
            `Урок: **${colLabel}**`,
            ...entries.slice(0, 12).map(e => `- **${e.name}** -> **${e.grade}**`),
            entries.length > 12 ? `- ...и ещё ${entries.length - 12} студ.` : ''
        ].filter(Boolean).join('\n');

        const body = appendMessage('assistant', lines);
        const bar = document.createElement('div');
        bar.className = 'action-bar';

        const confirmBtn = document.createElement('button');
        confirmBtn.className = 'primary-btn';
        confirmBtn.textContent = `Выставить (${entries.length})`;
        const cancelBtn = document.createElement('button');
        cancelBtn.className = 'tool-btn';
        cancelBtn.textContent = 'Отмена';

        cancelBtn.onclick = () => {
            bar.remove();
            appendMessage('assistant', 'Выставление отменено.');
        };

        confirmBtn.onclick = async () => {
            confirmBtn.disabled = true;
            cancelBtn.disabled = true;
            confirmBtn.textContent = 'Выставляю...';
            try {
                const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
                if (!tab?.id) throw new Error('Вкладка журнала не найдена.');
                const payload = entries.map(e => ({ name: e.name, grade: e.grade, colIndex: column.colIndex, weight: 1 }));
                const resArr = await chrome.scripting.executeScript({
                    target: { tabId: tab.id },
                    func: bridge.submitGradesOnPage,
                    args: [payload]
                });
                const res = resArr?.[0]?.result;
                if (!res) throw new Error('Не получен ответ от вкладки журнала.');
                bar.remove();
                if (res.error) {
                    appendMessage('assistant', res.error, true);
                    return;
                }
                const failed = (res.results || []).filter(r => !r.ok);
                const report = [
                    `### Выставление завершено`,
                    `- Успешно: **${res.okCount}**`,
                    `- Ошибок: **${res.failCount}**`,
                    ...failed.slice(0, 6).map(f => `- ${f.name}: ${f.error}`),
                    res.okCount > 0 ? '\nОбновите страницу журнала, чтобы увидеть новые оценки в таблице МЭШ.' : ''
                ].filter(Boolean).join('\n');
                appendMessage('assistant', report);
            } catch (err) {
                bar.remove();
                appendMessage('assistant', err.message, true);
            }
        };

        bar.appendChild(confirmBtn);
        bar.appendChild(cancelBtn);
        body.parentElement.appendChild(bar);
        messagesEl.scrollTop = messagesEl.scrollHeight;
    }

    function askDateForGrades(cmd) {
        pendingGradeCmd = cmd;
        const avail = bridge.getAvailableLessonColumns(rawContext);
        const listPreview = cmd.entries.slice(0, 6).map(e => `**${e.name}** -> **${e.grade}**`).join(', ')
            + (cmd.entries.length > 6 ? ` и ещё ${cmd.entries.length - 6}` : '');
        const text = `На какую дату выставить оценки (${listPreview})?\n\nВыберите урок ниже или напишите дату в чат (например: **14** или **14.11**).`;
        const body = appendMessage('assistant', text);

        if (avail.length > 0) {
            const chips = document.createElement('div');
            chips.className = 'date-chips';
            avail.slice(-10).forEach(col => {
                const chip = document.createElement('button');
                chip.type = 'button';
                chip.className = 'date-chip';
                chip.textContent = col.month ? `${col.label} (${col.month.slice(0, 3)})` : col.label;
                chip.onclick = () => {
                    chips.remove();
                    showGradeConfirmation(cmd.entries, col);
                };
                chips.appendChild(chip);
            });
            body.parentElement.appendChild(chips);
            messagesEl.scrollTop = messagesEl.scrollHeight;
        }
    }

    async function handleSend() {
        const text = promptInput.value.trim();
        if (!text) return;
        promptInput.value = '';
        if (!rawContext) {
            await scanActiveTab();
        }

        // Если ждём от пользователя дату для выставления оценок
        if (pendingGradeCmd && rawContext?.students?.length > 0) {
            appendMessage('user', text);
            if (/^(?:отмена|не надо|стоп|cancel)$/i.test(text)) {
                pendingGradeCmd = null;
                appendMessage('assistant', 'Выставление отменено.');
                return;
            }
            const cols = bridge.matchLessonColumnsByDate(rawContext, text);
            if (cols.length === 1) {
                showGradeConfirmation(pendingGradeCmd.entries, cols[0]);
                return;
            }
            if (cols.length > 1) {
                const body = appendMessage('assistant', `Найдено несколько уроков на «${text}». Уточните колонку:`);
                const chips = document.createElement('div');
                chips.className = 'date-chips';
                cols.slice(0, 10).forEach(col => {
                    const chip = document.createElement('button');
                    chip.type = 'button';
                    chip.className = 'date-chip';
                    chip.textContent = col.month ? `${col.label} (${col.month})` : col.label;
                    chip.onclick = () => {
                        chips.remove();
                        showGradeConfirmation(pendingGradeCmd.entries, col);
                    };
                    chips.appendChild(chip);
                });
                body.parentElement.appendChild(chips);
                messagesEl.scrollTop = messagesEl.scrollHeight;
                return;
            }
            appendMessage('assistant', `Колонка с датой «${text}» не найдена в открытом журнале. Выберите дату кнопкой выше или напишите «отмена».`);
            return;
        }

        // Проверяем команду выставления оценок ("поставь Иванову 5", "выстави всем 4")
        if (rawContext?.students?.length > 0) {
            const gradeCmd = bridge.parseGradeCommand(text, rawContext);
            if (gradeCmd) {
                appendMessage('user', text);
                if (gradeCmd.entries.length === 0) {
                    appendMessage('assistant', 'Не удалось найти указанного студента в открытом журнале. Уточните фамилию или откройте нужный журнал.');
                    return;
                }
                if (gradeCmd.dateQuery) {
                    const cols = bridge.matchLessonColumnsByDate(rawContext, gradeCmd.dateQuery);
                    if (cols.length === 1) {
                        showGradeConfirmation(gradeCmd.entries, cols[0]);
                        return;
                    }
                }
                askDateForGrades(gradeCmd);
                return;
            }
        }

        // Проверяем, спрашивает ли пользователь про ДРУГУЮ (неоткрытую) группу
        const localStore = await chrome.storage.local.get([KNOWLEDGE_KEY, 'meshMentorLastSummary', 'meshAbsenceMonitorState']);
        let resolved = bridge.resolveContextForQuery(text, {
            activeData: rawContext,
            knowledge: localStore?.[KNOWLEDGE_KEY] || null,
            mentorSummary: localStore?.meshMentorLastSummary || null,
            monitorState: localStore?.meshAbsenceMonitorState || null,
            curatorGroups
        });

        if (resolved.mode === 'cross-group') {
            appendMessage('user', text);
            const placeholder = appendMessage('assistant', `Подтягиваю данные по группе ${resolved.requestedGroup}...`);
            setBusy(true);
            try {
                if (resolved.needsLiveFetch) {
                    const liveGroupData = await fetchLiveGroupFromAnyMeshTab(resolved.requestedGroup);
                    resolved = bridge.resolveContextForQuery(text, {
                        activeData: rawContext,
                        knowledge: (await chrome.storage.local.get([KNOWLEDGE_KEY]))?.[KNOWLEDGE_KEY] || localStore?.[KNOWLEDGE_KEY] || null,
                        mentorSummary: localStore?.meshMentorLastSummary || null,
                        monitorState: localStore?.meshAbsenceMonitorState || null,
                        liveGroupData,
                        curatorGroups
                    });
                }
                // Сбрасываем сессию Nano, чтобы предыдущая открытая группа не смешивалась с запрошенной
                destroyNanoSession();
                const crossPrompt = `ФАКТЫ:\n${resolved.contextText}\n\nВОПРОС ПРЕПОДАВАТЕЛЯ: ${text}\nОтветь кратко, без смайликов и строго по фактам группы ${resolved.requestedGroup}.`;
                const reply = await callChromeLocalAi(crossPrompt, placeholder);
                renderMessageContent(placeholder, reply || 'Пустой ответ от Gemini Nano.');
                chatHistory = [{ q: text, a: reply }];
            } catch (err) {
                destroyNanoSession();
                placeholder.parentElement.classList.add('error');
                placeholder.textContent = err.message;
            } finally {
                setBusy(false);
            }
            return;
        }

        if (!rawContext) return;

        const intent = bridge.detectIntent(text);
        const mentioned = bridge.findMentionedStudents(text, rawContext);
        const focusedStudent = mentioned[0]?.name || studentSelect.value || '';

        if (intent === 'chart' && rawContext.students?.length > 0) {
            appendMessage('user', text);
            await renderChartCard(focusedStudent);
            return;
        }
        if (intent === 'table' || intent === 'parent' || intent === 'dynamics' || intent === 'summary' || intent === 'risks' || intent === 'homework' || intent === 'characteristic' || intent === 'memo') {
            const debtorsRegistry = intent === 'memo'
                ? bridge.buildDebtorsRegistry(localStore?.meshMentorLastSummary || null)
                : null;
            runPrompt(text, (data, dynamics) => bridge.buildPresetPrompt(intent, data, {
                compact: true,
                dynamics,
                studentName: focusedStudent,
                curatorGroups,
                debtorsRegistry
            }));
            return;
        }
        runPrompt(text, (data) => bridge.buildFreeQuestionPrompt(text, data, { curatorGroups }));
    }

    sendBtn.addEventListener('click', handleSend);
    promptInput.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault();
            handleSend();
        }
    });
});
