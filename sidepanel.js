// ==========================================
// ✨ MeshChrome Side Panel (100% Local Gemini Nano + MESH Analytics)
// ==========================================
document.addEventListener('DOMContentLoaded', () => {
    const bridge = window.MeshChromeBridge;

    const setupBox = document.getElementById('setup-box');
    const toggleSetupBtn = document.getElementById('toggle-setup');
    const resetChatBtn = document.getElementById('reset-chat');
    const nanoStatusEl = document.getElementById('nano-status');

    const scanBtn = document.getElementById('scan-btn');
    const contextStatus = document.getElementById('context-status');
    const quickStatsEl = document.getElementById('quick-stats');
    const stAvg = document.getElementById('st-avg');
    const stQual = document.getElementById('st-qual');
    const stRisk = document.getElementById('st-risk');
    const stBorder = document.getElementById('st-border');
    const presetButtons = Array.from(document.querySelectorAll('.preset-btn'));
    const messagesEl = document.getElementById('messages');
    const promptInput = document.getElementById('prompt-input');
    const sendBtn = document.getElementById('send-btn');

    let rawContext = null;
    let isBusy = false;
    let nanoSession = null;
    let chatHistory = [];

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
            nanoStatusEl.textContent = '⚪ Nano выкл';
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
                nanoStatusEl.textContent = '🟢 Nano готов';
                nanoStatusEl.style.color = 'var(--ok)';
            } else if (state === 'downloadable' || state === 'after-download' || state === 'downloading') {
                nanoStatusEl.textContent = '🟡 Nano: готов к загрузке';
                nanoStatusEl.style.color = 'var(--accent)';
            } else {
                nanoStatusEl.textContent = '⚪ Nano выкл';
                setupBox.classList.add('open');
            }
            return state;
        } catch {
            nanoStatusEl.textContent = '⚪ Nano выкл';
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
                btn.textContent = '✅';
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
        appendMessage('assistant', 'Чат очищен. Контекст журнала сохранён — можно задать новый вопрос.');
    });

    function appendMessage(role, text, isError = false) {
        const box = document.createElement('div');
        box.className = `msg ${role === 'user' ? 'user' : ''} ${isError ? 'error' : ''}`.trim();

        const meta = document.createElement('div');
        meta.className = 'msg-meta';
        const label = document.createElement('span');
        label.textContent = role === 'user' ? 'Вы' : (isError ? 'Ошибка' : 'Gemini Nano (локально)');
        meta.appendChild(label);

        const body = document.createElement('div');
        body.textContent = text;

        if (role !== 'user' && !isError) {
            const copyBtn = document.createElement('button');
            copyBtn.className = 'copy-btn';
            copyBtn.textContent = '📋 Копировать';
            copyBtn.addEventListener('click', () => {
                navigator.clipboard.writeText(body.textContent || '').then(() => {
                    copyBtn.textContent = '✅ Скопировано';
                    setTimeout(() => { copyBtn.textContent = '📋 Копировать'; }, 1500);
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
        presetButtons.forEach(b => { b.disabled = next; });
    }

    function renderQuickStats(data) {
        if (!data || !Array.isArray(data.students) || data.students.length === 0) {
            quickStatsEl.classList.remove('visible');
            return;
        }
        const stats = bridge.analyzeJournalData(data);
        stAvg.textContent = stats.groupAvg !== null ? stats.groupAvg.toFixed(2).replace('.', ',') : '—';
        stQual.textContent = `${stats.qualityPct}%`;
        stRisk.textContent = String(stats.atRisk.length);
        stBorder.textContent = String(stats.borderline.length);
        quickStatsEl.classList.add('visible');
    }

    async function scanActiveTab() {
        setBusy(true);
        contextStatus.textContent = 'Считываю таблицу журнала...';
        try {
            const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
            if (!tab?.id || !tab.url || (!tab.url.includes('school.mos.ru') && !tab.url.includes('dnevnik.mos.ru'))) {
                throw new Error('Открой вкладку МЭШ (school.mos.ru или dnevnik.mos.ru).');
            }
            const results = await chrome.scripting.executeScript({
                target: { tabId: tab.id },
                func: bridge.extractJournalFromPage
            });
            rawContext = results?.[0]?.result || null;
            if (!rawContext) throw new Error('Не удалось прочитать данные страницы.');
            destroyNanoSession();
            chatHistory = [];
            const count = rawContext.students?.length || 0;
            const topicsCount = rawContext.topics?.length || 0;
            contextStatus.textContent = `${rawContext.title} · Студентов: ${count} · Тем: ${topicsCount}`;
            renderQuickStats(rawContext);
        } catch (err) {
            contextStatus.textContent = 'Ошибка чтения: ' + err.message;
        } finally {
            setBusy(false);
        }
    }

    scanBtn.addEventListener('click', scanActiveTab);

    async function ensureNanoSession(onProgress) {
        // Если контекст текущей сессии заполнен > 75%, пересоздаём чистую сессию
        if (nanoSession && typeof nanoSession.inputUsage === 'number' && typeof nanoSession.inputQuota === 'number') {
            if (nanoSession.inputQuota > 0 && (nanoSession.inputUsage / nanoSession.inputQuota) > 0.75) {
                destroyNanoSession();
            }
        }
        if (nanoSession) return nanoSession;

        const lm = getLanguageModelApi();
        if (!lm || typeof lm.create !== 'function') {
            setupBox.classList.add('open');
            throw new Error('Встроенный Gemini Nano не включён в Chrome. Открой инструкцию ❓ выше.');
        }

        const createOpts = {
            temperature: 0.25,
            topK: 16,
            initialPrompts: [{ role: 'system', content: bridge.buildSystemPrompt() }],
            expectedOutputs: [{ type: 'text', languages: ['ru'] }],
            monitor(m) {
                m.addEventListener('downloadprogress', (e) => {
                    const pct = Math.round((e.loaded || 0) * 100);
                    nanoStatusEl.textContent = `🟡 Nano: ${pct}%`;
                    if (typeof onProgress === 'function') onProgress(`Загружаю локальную модель Gemini Nano: ${pct}%...`);
                });
            }
        };
        try {
            nanoSession = await lm.create(createOpts);
        } catch {
            nanoSession = await lm.create({
                systemPrompt: bridge.buildSystemPrompt(),
                temperature: 0.25,
                topK: 16
            });
        }
        nanoStatusEl.textContent = '🟢 Nano готов';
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
        const historyBlock = chatHistory.length > 0
            ? 'Предыдущий обмен:\n' + chatHistory.slice(-2).map(h => `В: ${h.q}\nО: ${h.a.slice(0, 260)}`).join('\n') + '\n\n'
            : '';
        const finalPrompt = historyBlock + promptBuilder(rawContext);

        appendMessage('user', userLabel);
        const placeholder = appendMessage('assistant', 'Gemini Nano анализирует локально...');
        setBusy(true);

        try {
            const reply = await callChromeLocalAi(finalPrompt, placeholder);
            placeholder.textContent = reply || 'Пустой ответ от Gemini Nano.';
            chatHistory.push({ q: userLabel, a: reply });
            if (chatHistory.length > 4) chatHistory = chatHistory.slice(-4);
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
            runPrompt(btn.textContent.trim(), (data) => bridge.buildPresetPrompt(preset, data, { compact: true }));
        });
    });

    function handleSend() {
        const text = promptInput.value.trim();
        if (!text) return;
        promptInput.value = '';
        runPrompt(text, (data) => bridge.buildFreeQuestionPrompt(text, data));
    }

    sendBtn.addEventListener('click', handleSend);
    promptInput.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault();
            handleSend();
        }
    });
});
