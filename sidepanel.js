// ==========================================
// ✨ MeshChrome Side Panel (Gemini Nano + Cloud API + MESH Analytics)
// ==========================================
document.addEventListener('DOMContentLoaded', () => {
    const bridge = window.MeshChromeBridge;
    const STORAGE_KEY = 'meshChromeAiSettings';

    const settingsBox = document.getElementById('settings-box');
    const toggleSettingsBtn = document.getElementById('toggle-settings');
    const resetChatBtn = document.getElementById('reset-chat');
    const nanoStatusEl = document.getElementById('nano-status');
    const providerSelect = document.getElementById('provider-select');
    const modelSelect = document.getElementById('model-select');
    const modelField = document.getElementById('model-field');
    const apiKeyField = document.getElementById('apikey-field');
    const apiKeyInput = document.getElementById('api-key-input');
    const saveSettingsBtn = document.getElementById('save-settings');

    const scanBtn = document.getElementById('scan-btn');
    const contextStatus = document.getElementById('context-status');
    const quickStatsEl = document.getElementById('quick-stats');
    const stAvg = document.getElementById('st-avg');
    const stQual = document.getElementById('st-qual');
    const stRisk = document.getElementById('st-risk');
    const stBorder = document.getElementById('st-border');
    const anonymizeToggle = document.getElementById('anonymize-toggle');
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
            nanoStatusEl.textContent = 'Nano: нет API';
            nanoStatusEl.title = 'Включи #prompt-api-for-gemini-nano и #optimization-guide-on-device-model в chrome://flags';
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
                nanoStatusEl.textContent = '🟡 Nano: загрузка';
                nanoStatusEl.style.color = 'var(--accent)';
            } else {
                nanoStatusEl.textContent = '⚪ Nano выкл';
                nanoStatusEl.title = 'Включи #prompt-api-for-gemini-nano и #optimization-guide-on-device-model в chrome://flags';
            }
            return state;
        } catch {
            nanoStatusEl.textContent = '⚪ Nano выкл';
            return 'unavailable';
        }
    }

    function destroyNanoSession() {
        if (nanoSession && typeof nanoSession.destroy === 'function') {
            try { nanoSession.destroy(); } catch {}
        }
        nanoSession = null;
    }

    function syncProviderFields() {
        const isApi = providerSelect.value === 'gemini-api';
        modelField.style.display = isApi ? 'flex' : 'none';
        apiKeyField.style.display = isApi ? 'flex' : 'none';
    }

    chrome.storage.local.get([STORAGE_KEY], async (res) => {
        const saved = res?.[STORAGE_KEY] || {};
        const nanoState = await checkNanoAvailability();
        if (saved.provider) {
            providerSelect.value = saved.provider;
        } else {
            providerSelect.value = (nanoState === 'available' || nanoState === 'readily') ? 'chrome-ai' : 'gemini-api';
        }
        if (saved.model) modelSelect.value = saved.model;
        if (saved.apiKey) apiKeyInput.value = saved.apiKey;
        if (typeof saved.anonymize === 'boolean') anonymizeToggle.checked = saved.anonymize;
        syncProviderFields();
    });

    toggleSettingsBtn.addEventListener('click', () => {
        settingsBox.classList.toggle('open');
    });
    providerSelect.addEventListener('change', syncProviderFields);

    resetChatBtn.addEventListener('click', () => {
        destroyNanoSession();
        chatHistory = [];
        messagesEl.innerHTML = '';
        appendMessage('assistant', 'Чат очищен. Контекст журнала сохранён — можно задать новый вопрос.');
    });

    saveSettingsBtn.addEventListener('click', async () => {
        await chrome.storage.local.set({
            [STORAGE_KEY]: {
                provider: providerSelect.value,
                model: modelSelect.value,
                apiKey: apiKeyInput.value.trim(),
                anonymize: anonymizeToggle.checked
            }
        });
        settingsBox.classList.remove('open');
        appendMessage('assistant', 'Настройки сохранены локально.');
    });

    anonymizeToggle.addEventListener('change', async () => {
        const stored = (await chrome.storage.local.get([STORAGE_KEY]))?.[STORAGE_KEY] || {};
        stored.anonymize = anonymizeToggle.checked;
        await chrome.storage.local.set({ [STORAGE_KEY]: stored });
    });

    function appendMessage(role, text, isError = false) {
        const box = document.createElement('div');
        box.className = `msg ${role === 'user' ? 'user' : ''} ${isError ? 'error' : ''}`.trim();

        const meta = document.createElement('div');
        meta.className = 'msg-meta';
        const label = document.createElement('span');
        label.textContent = role === 'user' ? 'Вы' : (isError ? 'Ошибка' : (providerSelect.value === 'chrome-ai' ? 'Gemini Nano (офлайн)' : 'Gemini API'));
        meta.appendChild(label);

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

        const body = document.createElement('div');
        body.textContent = text;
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
        if (nanoSession) return nanoSession;
        const lm = getLanguageModelApi();
        if (!lm || typeof lm.create !== 'function') {
            throw new Error(
                'Встроенный Gemini Nano не включён в Chrome.\n' +
                '1. Открой chrome://flags\n' +
                '2. Включи #optimization-guide-on-device-model (Enabled BypassPerfRequirement)\n' +
                '3. Включи #prompt-api-for-gemini-nano и перезапусти Chrome\n' +
                'Либо переключись на Gemini API в настройках ⚙️.'
            );
        }
        const createOpts = {
            temperature: 0.3,
            topK: 16,
            initialPrompts: [{ role: 'system', content: bridge.buildSystemPrompt() }],
            expectedOutputs: [{ type: 'text', languages: ['ru'] }],
            monitor(m) {
                m.addEventListener('downloadprogress', (e) => {
                    const pct = Math.round((e.loaded || 0) * 100);
                    nanoStatusEl.textContent = `🟡 Nano: ${pct}%`;
                    if (typeof onProgress === 'function') onProgress(`Загружаю Gemini Nano: ${pct}%...`);
                });
            }
        };
        try {
            nanoSession = await lm.create(createOpts);
        } catch {
            // Фоллбэк для более ранних версий Chrome Prompt API без expectedOutputs/initialPrompts
            nanoSession = await lm.create({
                systemPrompt: bridge.buildSystemPrompt(),
                temperature: 0.3,
                topK: 16
            });
        }
        nanoStatusEl.textContent = '🟢 Nano готов';
        nanoStatusEl.style.color = 'var(--ok)';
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
                // В новых версиях Chrome chunk — дельта, в старых — накопленная строка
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

    async function callGeminiApi(prompt) {
        const key = apiKeyInput.value.trim();
        if (!key) {
            settingsBox.classList.add('open');
            throw new Error('Укажи Gemini API Key в настройках ⚙️.');
        }
        const model = encodeURIComponent(modelSelect.value || 'gemini-2.5-flash');
        const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(key)}`;
        const resp = await fetch(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                systemInstruction: { parts: [{ text: bridge.buildSystemPrompt() }] },
                contents: [{ role: 'user', parts: [{ text: prompt }] }],
                generationConfig: { temperature: 0.3 }
            })
        });
        const data = await resp.json().catch(() => ({}));
        if (!resp.ok) {
            throw new Error(data?.error?.message || `HTTP ${resp.status}`);
        }
        const parts = data?.candidates?.[0]?.content?.parts || [];
        const text = parts.map(p => p.text || '').join('').trim();
        if (!text) throw new Error('Пустой ответ от Gemini API.');
        return text;
    }

    async function runPrompt(userLabel, promptBuilder) {
        if (isBusy) return;
        if (!rawContext) {
            await scanActiveTab();
        }
        const isNano = providerSelect.value === 'chrome-ai';
        const useAnonymize = anonymizeToggle.checked && !isNano;
        let payloadData = rawContext;
        let nameMap = null;
        if (rawContext && useAnonymize) {
            const res = bridge.anonymizeJournalData(rawContext);
            payloadData = res.anonymized;
            nameMap = res.map;
        }

        const historyBlock = chatHistory.length > 0
            ? 'Предыдущий диалог:\n' + chatHistory.slice(-3).map(h => `В: ${h.q}\nО: ${h.a.slice(0, 350)}`).join('\n') + '\n\n'
            : '';
        const finalPrompt = historyBlock + promptBuilder(payloadData, { compact: isNano });

        appendMessage('user', userLabel);
        const placeholder = appendMessage('assistant', isNano ? 'Gemini Nano анализирует локально...' : 'Думаю...');
        setBusy(true);

        try {
            const rawReply = isNano
                ? await callChromeLocalAi(finalPrompt, placeholder)
                : await callGeminiApi(finalPrompt);
            const restored = nameMap ? bridge.restoreNames(rawReply, nameMap) : rawReply;
            placeholder.textContent = restored;
            chatHistory.push({ q: userLabel, a: restored });
            if (chatHistory.length > 6) chatHistory = chatHistory.slice(-6);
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
            runPrompt(btn.textContent.trim(), (data, opts) => bridge.buildPresetPrompt(preset, data, opts));
        });
    });

    function handleSend() {
        const text = promptInput.value.trim();
        if (!text) return;
        promptInput.value = '';
        runPrompt(text, (data, { compact }) => {
            const ctx = data
                ? (compact ? bridge.formatCompactForNano(data) : bridge.formatContextForPrompt(data)) + '\n\n'
                : '';
            return `${ctx}Вопрос преподавателя: ${text}\nОтвечай на русском, кратко и по делу. Опирайся на факты выше.`;
        });
    }

    sendBtn.addEventListener('click', handleSend);
    promptInput.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault();
            handleSend();
        }
    });
});
