document.addEventListener('DOMContentLoaded', () => {
    // Устанавливаем актуальную версию в шапке
    const badge = document.querySelector('.version-badge');
    if (badge) badge.textContent = 'v' + chrome.runtime.getManifest().version;

    const monitorEnabled = document.getElementById('absenceMonitorEnabled');
    const monitorGroup = document.getElementById('absenceMonitorGroup');
    const monitorMinutes = document.getElementById('absenceMonitorMinutes');
    const monitorButton = document.getElementById('absenceMonitorCheck');
    const monitorStatus = document.getElementById('absenceMonitorStatus');
    function renderMonitor(result) {
        if (!result?.settings) return;
        monitorEnabled.checked = result.settings.enabled;
        monitorGroup.value = result.settings.groupName;
        monitorMinutes.value = String(result.settings.minutes);
        const state = result.state || {};
        monitorStatus.textContent = !result.settings.enabled ? 'Монитор выключен.' : state.error ? state.error : state.checkedAt
            ? `Проверено: ${new Date(state.checkedAt).toLocaleTimeString('ru-RU')}. Сегодня «н»: ${state.count ?? 0}.`
            : 'Ожидание первой проверки. Текущие пропуски будут запомнены без уведомления.';
    }
    async function monitorRequest(action, settings) {
        const elements = [monitorEnabled, monitorGroup, monitorMinutes, monitorButton];
        elements.forEach(el => { el.disabled = true; });
        try {
            const result = await chrome.runtime.sendMessage({ action, settings });
            if (!result?.ok) throw new Error(result?.error || 'Нет ответа расширения');
            renderMonitor(result);
        } catch (error) { monitorStatus.textContent = error.message; }
        finally { elements.forEach(el => { el.disabled = false; }); }
    }
    monitorRequest('getAbsenceMonitor');
    const saveMonitor = () => monitorRequest('setAbsenceMonitor', { enabled: monitorEnabled.checked, groupName: monitorGroup.value.trim(), minutes: Number(monitorMinutes.value) });
    [monitorEnabled, monitorGroup, monitorMinutes].forEach(el => el.addEventListener('change', saveMonitor));
    monitorButton.addEventListener('click', () => monitorRequest('checkAbsenceMonitor'));
    chrome.storage.onChanged.addListener((changes, area) => {
        if (area === 'local' && changes.meshAbsenceMonitorState?.newValue) renderMonitor({ settings: { enabled: monitorEnabled.checked, groupName: monitorGroup.value, minutes: Number(monitorMinutes.value) }, state: changes.meshAbsenceMonitorState.newValue });
    });

    const cleanupSelect = document.getElementById('cookieCleanupHours');
    const cleanupButton = document.getElementById('clearMeshCookies');
    const cleanupStatus = document.getElementById('cookieCleanupStatus');
    const clearCacheOnLoadToggle = document.getElementById('clearCacheOnLoad');
    function renderCleanup(data) {
        cleanupSelect.value = String(data.hours);
        if (clearCacheOnLoadToggle) {
            clearCacheOnLoadToggle.checked = data.clearCacheOnLoad === true;
        }
        const last = data.last;
        const scheduleText = !data.hours ? 'Автоочистка выключена.'
            : data.deferred ? 'Очистка отложена до закрытия всех вкладок МЭШ.'
            : Number.isFinite(Number(data.nextAt)) ? `Следующая очистка: ${new Date(Number(data.nextAt)).toLocaleString('ru-RU')}.`
            : 'Очистка запланирована.';
        const lastText = last
            ? `Последняя очистка: ${new Date(last.at).toLocaleString('ru-RU')}. Удалено: ${last.removed}. Ошибок: ${last.failed}.`
            : 'Очистка ещё не выполнялась.';
        cleanupStatus.textContent = scheduleText + ' ' + lastText;
    }
    async function cleanupRequest(action, extra = {}) {
        cleanupSelect.disabled = cleanupButton.disabled = true;
        if (clearCacheOnLoadToggle) clearCacheOnLoadToggle.disabled = true;
        try {
            const result = await chrome.runtime.sendMessage({ action, ...extra });
            if (!result?.ok) throw new Error(result?.error || 'Нет ответа от расширения');
            renderCleanup(result);
        } catch (error) {
            cleanupStatus.textContent = 'Ошибка: ' + error.message;
        } finally {
            cleanupSelect.disabled = cleanupButton.disabled = false;
            if (clearCacheOnLoadToggle) clearCacheOnLoadToggle.disabled = false;
        }
    }
    cleanupRequest('getCookieCleanup');
    cleanupSelect.addEventListener('change', () => {
        cleanupRequest('setCookieCleanup', { hours: Number(cleanupSelect.value) });
    });
    if (clearCacheOnLoadToggle) {
        clearCacheOnLoadToggle.addEventListener('change', () => {
            cleanupRequest('setCacheOnLoad', { enabled: clearCacheOnLoadToggle.checked });
        });
    }
    cleanupButton.addEventListener('click', () => {
        if (confirm('Очистить куки МЭШ сейчас, даже если журнал открыт? Может понадобиться повторный вход.')) {
            cleanupRequest('clearMeshCookies');
        }
    });
    chrome.storage.onChanged.addListener((changes, area) => {
        if (area === 'local' && changes.meshCookieCleanup?.newValue) {
            renderCleanup(changes.meshCookieCleanup.newValue);
        }
    });

    // Проверка обновлений через background service worker (бейдж NEW + скачивание ZIP / git pull)
    const updateBanner = document.getElementById('update-banner');
    const updateBannerText = document.getElementById('update-banner-text');
    const updateDownloadBtn = document.getElementById('update-download-btn');
    const updateGitBtn = document.getElementById('update-git-btn');
    const updateDismissBtn = document.getElementById('update-dismiss-btn');

    chrome.runtime?.sendMessage?.({ action: 'getSpeedmeshUpdate' }, (info) => {
        if (chrome.runtime.lastError || !info?.hasUpdate || !updateBanner) return;
        updateBanner.style.display = 'flex';
        if (updateBannerText) updateBannerText.textContent = `Доступна v${info.version}`;

        const dismissUpdate = () => {
            updateBanner.style.display = 'none';
            chrome.runtime.sendMessage({ action: 'dismissSpeedmeshUpdate', version: info.version });
        };

        if (updateDownloadBtn) {
            updateDownloadBtn.onclick = () => {
                chrome.tabs.create({ url: info.zipUrl || 'https://github.com/dan9zpam/speedmesh-pro/releases' });
                dismissUpdate();
            };
        }
        if (updateGitBtn) {
            updateGitBtn.onclick = async () => {
                try {
                    await navigator.clipboard?.writeText?.('git pull origin main');
                } catch {}
                showToast('Скопировано: git pull origin main');
                chrome.tabs.create({ url: 'chrome://extensions/' });
                dismissUpdate();
            };
        }
        if (updateDismissBtn) {
            updateDismissBtn.onclick = dismissUpdate;
        }
    });

    // Плашка утреннего напоминания о невыставленных оценках
    const missingBanner = document.getElementById('missing-grades-banner');
    const missingText = document.getElementById('missing-grades-text');
    const missingOpenBtn = document.getElementById('missing-grades-open-btn');
    const missingDismissBtn = document.getElementById('missing-grades-dismiss-btn');

    chrome.runtime?.sendMessage?.({ action: 'getMissingGradesSummary' }, (res) => {
        if (chrome.runtime.lastError || !res || res.dismissedToday || !res.totalDays || !missingBanner) return;
        missingBanner.style.display = 'flex';
        const first = res.items?.[0];
        if (missingText) {
            missingText.textContent = first
                ? `Без оценок: ${res.totalDays} дн. (${first.groupName}: ${first.dates.slice(0, 2).join(', ')})`
                : `Без оценок: ${res.totalDays} дн.`;
        }
        if (missingOpenBtn && first?.url) {
            missingOpenBtn.onclick = () => chrome.tabs.create({ url: first.url });
        }
        if (missingDismissBtn) {
            missingDismissBtn.onclick = () => {
                missingBanner.style.display = 'none';
                chrome.runtime.sendMessage({ action: 'dismissMissingGradesToday' });
            };
        }
    });

    const toggles = [
        'autoGrader', 'autoGreenHouses', 'highlightGrades', 'ktpModule', 'calcAttendance', 'visitsScanner', 'calculatorMode', 'stickyMode', 
        'speedUp', 'minecraftFont', 'apiSpyMode', 'architectMode', 'randomizerMode', 
        'timerMode', 'ghostMode'
    ];

    const uiElements = {};
    toggles.forEach(key => { uiElements[key] = document.getElementById(key); });

    chrome.storage.sync.get([...toggles, 'timerNoteText', 'timerTheme', 'menuTheme', 'activeTheme'], (data) => {
        if (data.menuTheme) {
            document.body.setAttribute('data-theme', data.menuTheme);
            if (document.getElementById('menuTheme')) document.getElementById('menuTheme').value = data.menuTheme;
        }
        if (document.getElementById('meshTheme') && data.activeTheme !== undefined) {
            document.getElementById('meshTheme').value = data.activeTheme;
        }

        toggles.forEach(key => {
            if (uiElements[key]) {
                const defaultState = ['speedUp', 'apiSpyMode', 'architectMode', 'ghostMode', 'minecraftFont'].includes(key) ? false : true;
                uiElements[key].checked = data[key] !== undefined ? data[key] : defaultState;
            }
        });

        if (document.getElementById('timerNote') && data.timerNoteText !== undefined) document.getElementById('timerNote').value = data.timerNoteText;
        if (document.getElementById('timerTheme') && data.timerTheme !== undefined) document.getElementById('timerTheme').value = data.timerTheme;
    });

    let toastTimer = null;
    function showToast(text = "✅ Сохранено!") {
        const toast = document.getElementById('toast');
        if (!toast) return;
        toast.textContent = text;
        toast.classList.add('show');
        clearTimeout(toastTimer);
        toastTimer = setTimeout(() => toast.classList.remove('show'), 1500);
    }

    function isSpoMeshUrl(url) {
        try {
            const u = new URL(url);
            if (!['http:', 'https:'].includes(u.protocol) || u.hostname !== 'school.mos.ru') return false;
            return u.pathname === '/spo' || u.pathname.startsWith('/spo/');
        } catch {
            return false;
        }
    }

    function notifyContentScript(message, warnOnOtherTab = false) {
        chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
            if (tabs[0]?.id && isSpoMeshUrl(tabs[0].url)) {
                chrome.tabs.sendMessage(tabs[0].id, message).catch(() => {});
            } else if (warnOnOtherTab) {
                showToast("⚠️ Откройте вкладку school.mos.ru/spo!");
            }
        });
    }

    toggles.forEach(key => {
        if (uiElements[key]) {
            uiElements[key].addEventListener('change', (e) => {
                const isChecked = e.target.checked;
                chrome.storage.sync.set({ [key]: isChecked }, () => {
                    showToast();
                    if (key === 'ghostMode') {
                        setTimeout(() => alert("Для применения 'Режима невидимки' необходимо обновить страницу журнала (F5)."), 300);
                    }
                });
                
                if (key === 'autoGrader' || key === 'architectMode') {
                    chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
                        if (tabs[0]?.id && isSpoMeshUrl(tabs[0].url)) {
                            chrome.tabs.reload(tabs[0].id);
                        }
                    });
                } else {
                    notifyContentScript({ action: 'updateSettings', settings: { [key]: isChecked } });
                }
            });
        }
    });

    ['timerNote'].forEach(id => {
        const el = document.getElementById(id);
        if (el) {
            el.addEventListener('input', (e) => {
                chrome.storage.sync.set({ [id + 'Text']: e.target.value });
                notifyContentScript({ action: 'updateTimerData' });
            });
        }
    });

    const timerThemeSelect = document.getElementById('timerTheme');
    if (timerThemeSelect) {
        timerThemeSelect.addEventListener('change', (e) => {
            chrome.storage.sync.set({ timerTheme: e.target.value });
            notifyContentScript({ action: 'updateTimerData' });
        });
    }

    const menuThemeSelect = document.getElementById('menuTheme');
    if (menuThemeSelect) {
        menuThemeSelect.addEventListener('change', (e) => {
            const theme = e.target.value;
            document.body.setAttribute('data-theme', theme);
            chrome.storage.sync.set({ menuTheme: theme });
        });
    }

    const meshThemeSelect = document.getElementById('meshTheme');
    if (meshThemeSelect) {
        meshThemeSelect.addEventListener('change', (e) => {
            const theme = e.target.value;
            chrome.storage.sync.set({ activeTheme: theme });
            notifyContentScript({ action: 'updateTheme', theme: theme });
            showToast("🎨 Тема МЭШ сохранена!");
        });
    }

    const scanBtn = document.getElementById('runScannerBtn');
    if (scanBtn) {
        scanBtn.addEventListener('click', () => {
            notifyContentScript({action: "runFeatureScanner"});
            showToast("🔍 Сканирование запущено...");
        });
    }

    document.getElementById('refreshPageBtn')?.addEventListener('click', () => {
        chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
            if (tabs[0]?.id && isSpoMeshUrl(tabs[0].url)) {
                chrome.tabs.reload(tabs[0].id);
            }
        });
    });

    document.getElementById('resetArchBtn')?.addEventListener('click', () => {
        if (confirm('Внимание! Это удалит все скрытые элементы и вернет оригинальный дизайн страницы. Продолжить?')) {
            notifyContentScript({ action: 'resetDesign' });
            showToast("✅ Дизайн сброшен");
        }
    });

    document.getElementById('buildChartBtn')?.addEventListener('click', () => {
        notifyContentScript({ action: 'buildChart' });
        showToast("📊 Строим график...");
    });

    document.getElementById('buildSummaryBtn')?.addEventListener('click', () => {
        notifyContentScript({ action: 'buildSummarySheet' });
        showToast("📊 Сводная ведомость...");
    });

    document.getElementById('btn-guide')?.addEventListener('click', () => { 
        chrome.tabs.create({ url: chrome.runtime.getURL("guide.html") }); 
    });
    
    document.getElementById('btn-trophies')?.addEventListener('click', () => { 
        notifyContentScript({ action: 'showTrophies' }, true); 
    });

    document.getElementById('btn-rollback')?.addEventListener('click', async () => {
        if (confirm('Сбросить все настройки, достижения и оформление до исходного состояния?')) {
            await chrome.storage.local.clear();
            await chrome.storage.sync.clear();
            notifyContentScript({ action: 'rollbackData' });
            showToast("🔄 Откат завершен!");
            setTimeout(() => {
                chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
                    if (tabs[0]?.id && isSpoMeshUrl(tabs[0].url)) {
                        chrome.tabs.reload(tabs[0].id);
                    }
                });
            }, 1000);
        }
    });

    // --- МАШИНА ВРЕМЕНИ (Подмена даты) ---
    // Переключение вкладок меню (Главное / Внешний вид / Инструменты)
    const tabBtns = Array.from(document.querySelectorAll('.tab-btn[data-tab]'));
    const tabPanels = Array.from(document.querySelectorAll('.tab-panel[data-panel]'));
    function activateTab(tabId) {
        tabBtns.forEach(btn => {
            const active = btn.dataset.tab === tabId;
            btn.classList.toggle('active', active);
            btn.setAttribute('aria-selected', String(active));
        });
        tabPanels.forEach(panel => {
            panel.classList.toggle('active', panel.dataset.panel === tabId);
        });
    }
    tabBtns.forEach(btn => {
        btn.addEventListener('click', () => activateTab(btn.dataset.tab));
    });

    // Просмотр и редактирование локальной памяти Gemini Nano
    const AI_MEMORY_KEY = 'meshAiMemory';
    const aiMemoryList = document.getElementById('aiMemoryList');
    const aiMemoryCount = document.getElementById('aiMemoryCount');
    const aiMemoryInput = document.getElementById('aiMemoryInput');
    const aiMemoryAddBtn = document.getElementById('aiMemoryAddBtn');
    const aiMemoryClearBtn = document.getElementById('aiMemoryClearBtn');
    let aiMemories = [];

    function extractPopupMemKey(text) {
        const m = String(text || '').trim().match(/^([^:\n—\-]{2,48})\s*(?::|—|\s-\s)\s*\S/);
        return m ? m[1].replace(/\s+/g, ' ').trim().toLowerCase() : '';
    }

    function renderAiMemory() {
        if (!aiMemoryList) return;
        if (aiMemoryCount) aiMemoryCount.textContent = String(aiMemories.length);
        if (aiMemoryClearBtn) aiMemoryClearBtn.style.display = aiMemories.length > 0 ? 'block' : 'none';
        aiMemoryList.innerHTML = '';
        if (aiMemories.length === 0) {
            const empty = document.createElement('div');
            empty.className = 'card-desc';
            empty.textContent = 'Память пуста. Напишите в MeshChrome AI «Запомни: ...» или добавьте запись ниже.';
            aiMemoryList.append(empty);
            return;
        }
        aiMemories.forEach((item, idx) => {
            const row = document.createElement('div');
            row.className = 'memory-item';
            const txt = document.createElement('span');
            txt.style.flex = '1';
            txt.textContent = item.text;
            const edit = document.createElement('button');
            edit.type = 'button';
            edit.className = 'memory-del';
            edit.title = 'Редактировать запись';
            edit.textContent = '✎';
            edit.onclick = () => {
                row.innerHTML = '';
                const inp = document.createElement('input');
                inp.type = 'text';
                inp.className = 'premium-input';
                inp.maxLength = 1000;
                inp.value = item.text;
                inp.style.flex = '1';
                const ok = document.createElement('button');
                ok.type = 'button';
                ok.className = 'memory-del';
                ok.title = 'Сохранить';
                ok.textContent = '✓';
                const commit = () => {
                    const next = inp.value.trim().slice(0, 1000);
                    if (!next) { renderAiMemory(); return; }
                    aiMemories[idx] = { ...item, text: next, updatedAt: Date.now() };
                    chrome.storage.local.set({ [AI_MEMORY_KEY]: aiMemories }, () => {
                        renderAiMemory();
                        showToast('Запись обновлена');
                    });
                };
                ok.onclick = commit;
                inp.addEventListener('keydown', (e) => {
                    if (e.key === 'Enter') { e.preventDefault(); commit(); }
                    if (e.key === 'Escape') { e.preventDefault(); renderAiMemory(); }
                });
                row.append(inp, ok);
                inp.focus();
            };
            const del = document.createElement('button');
            del.type = 'button';
            del.className = 'memory-del';
            del.title = 'Удалить запись';
            del.textContent = '×';
            del.onclick = () => {
                aiMemories = aiMemories.filter((_, i) => i !== idx);
                chrome.storage.local.set({ [AI_MEMORY_KEY]: aiMemories }, () => {
                    renderAiMemory();
                    showToast('Запись удалена');
                });
            };
            row.append(txt, edit, del);
            aiMemoryList.append(row);
        });
    }

    function loadAiMemory() {
        if (!aiMemoryList) return;
        chrome.storage.local.get([AI_MEMORY_KEY], (stored) => {
            const raw = Array.isArray(stored?.[AI_MEMORY_KEY]) ? stored[AI_MEMORY_KEY] : [];
            aiMemories = raw
                .map(x => (typeof x === 'string' ? { id: 'mem_' + Date.now(), text: x.trim(), createdAt: Date.now() } : x))
                .filter(x => x && String(x.text || '').trim());
            renderAiMemory();
        });
    }
    loadAiMemory();

    if (aiMemoryAddBtn && aiMemoryInput) {
        const addMemoryItem = () => {
            const text = aiMemoryInput.value.trim().slice(0, 1000);
            if (!text) return;
            const now = Date.now();
            const key = extractPopupMemKey(text);
            const lower = text.toLowerCase();
            let replaced = false;
            const idx = aiMemories.findIndex(m =>
                m.text.toLowerCase() === lower || (key && extractPopupMemKey(m.text) === key)
            );
            if (idx !== -1) {
                aiMemories[idx] = { ...aiMemories[idx], text, updatedAt: now };
                replaced = true;
            } else {
                aiMemories = aiMemories.concat([{ id: 'mem_' + now, text, createdAt: now, updatedAt: now }]).slice(-500);
            }
            aiMemoryInput.value = '';
            chrome.storage.local.set({ [AI_MEMORY_KEY]: aiMemories }, () => {
                renderAiMemory();
                showToast(replaced ? 'Запись обновлена в памяти' : 'Сохранено в память Nano');
            });
        };
        aiMemoryAddBtn.addEventListener('click', addMemoryItem);
        aiMemoryInput.addEventListener('keydown', (e) => {
            if (e.key === 'Enter') { e.preventDefault(); addMemoryItem(); }
        });
    }
    if (aiMemoryClearBtn) {
        aiMemoryClearBtn.addEventListener('click', () => {
            aiMemories = [];
            chrome.storage.local.set({ [AI_MEMORY_KEY]: [] }, () => {
                renderAiMemory();
                showToast('Память очищена');
            });
        });
    }
    chrome.storage.onChanged.addListener((changes, area) => {
        if (area === 'local' && changes[AI_MEMORY_KEY]) loadAiMemory();
    });

    const dateInput = document.getElementById('fakeDate');
    const saveDateBtn = document.getElementById('saveDateBtn');
    const resetDateBtn = document.getElementById('resetDateBtn');

    if (dateInput && saveDateBtn && resetDateBtn) {
        chrome.storage.local.get(['fakeDate'], (result) => {
            dateInput.value = result.fakeDate || new Date().toISOString().split('T')[0];
        });

        const runOnPage = (func, arg, toastText) => {
            chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
                if (!tabs[0]?.id || !isSpoMeshUrl(tabs[0].url)) {
                    showToast("⚠️ Откройте вкладку school.mos.ru/spo!");
                    return;
                }
                chrome.scripting.executeScript({
                    target: { tabId: tabs[0].id },
                    world: 'MAIN',
                    func: func,
                    args: arg ? [arg] : []
                }, () => {
                    if (chrome.runtime.lastError) {
                        showToast("❌ Ошибка: " + chrome.runtime.lastError.message);
                        return;
                    }
                    showToast(toastText);
                    setTimeout(() => {
                        chrome.tabs.reload(tabs[0].id, () => window.close());
                    }, 500);
                });
            });
        };

        saveDateBtn.addEventListener('click', () => {
            const selectedDate = dateInput.value;
            if (selectedDate) {
                chrome.storage.local.set({ fakeDate: selectedDate }, () => {
                    runOnPage((val) => { window.localStorage.setItem('__mesh_spoofed_date', val); }, selectedDate, "✅ Дата применена!");
                });
            }
        });

        resetDateBtn.addEventListener('click', () => {
            chrome.storage.local.remove('fakeDate', () => {
                runOnPage(() => { window.localStorage.removeItem('__mesh_spoofed_date'); }, null, "🔄 Дата сброшена!");
            });
        });
    }

    // --- Экспорт / импорт настроек (бэкап) ---
    const BACKUP_LOCAL_KEYS = [
        'meshAiMemory', 'meshAiQuickActions', 'meshChromeCuratorGroups',
        'meshHwTemplates', 'meshOllamaConfig', 'meshAbsenceMonitor',
        'timerCustomTheme', 'timerCustomBg', 'timerCustomText',
        'timerOpacity', 'timerScale', 'timerRadius', 'timerGlass'
    ];
    const exportBtn = document.getElementById('exportSettingsBtn');
    const importBtn = document.getElementById('importSettingsBtn');
    const importFile = document.getElementById('importSettingsFile');

    if (exportBtn) {
        exportBtn.addEventListener('click', () => {
            chrome.storage.sync.get(null, (syncData) => {
                chrome.storage.local.get(BACKUP_LOCAL_KEYS, (localData) => {
                    const payload = {
                        schema: 'speedmesh-backup-v1',
                        version: chrome.runtime.getManifest?.().version || '3.9.0',
                        exportedAt: new Date().toISOString(),
                        sync: syncData || {},
                        local: localData || {}
                    };
                    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json;charset=utf-8' });
                    const url = URL.createObjectURL(blob);
                    const a = document.createElement('a');
                    a.href = url;
                    a.download = `speedmesh-backup-${new Date().toISOString().slice(0, 10)}.json`;
                    document.body.appendChild(a);
                    a.click();
                    a.remove();
                    setTimeout(() => URL.revokeObjectURL(url), 1000);
                    showToast('✅ Бэкап сохранён');
                });
            });
        });
    }

    if (importBtn && importFile) {
        importBtn.addEventListener('click', () => importFile.click());
        importFile.addEventListener('change', async (e) => {
            const file = e.target.files?.[0];
            importFile.value = '';
            if (!file) return;
            try {
                const parsed = JSON.parse(await file.text());
                if (parsed?.schema !== 'speedmesh-backup-v1' || typeof parsed.sync !== 'object' || typeof parsed.local !== 'object') {
                    throw new Error('Неверный формат файла');
                }
                const safeLocal = {};
                BACKUP_LOCAL_KEYS.forEach(k => {
                    if (parsed.local[k] !== undefined) safeLocal[k] = parsed.local[k];
                });
                chrome.storage.sync.set(parsed.sync || {}, () => {
                    chrome.storage.local.set(safeLocal, () => {
                        showToast('✅ Настройки импортированы');
                        loadAiMemory();
                        loadOllamaConfig();
                        refreshAiEngineStatus();
                    });
                });
            } catch (err) {
                showToast('❌ Ошибка импорта: ' + (err?.message || 'невалидный JSON'));
            }
        });
    }

    // --- Фолбэк Ollama (строго localhost / 127.0.0.1) ---
    const ollamaEnabled = document.getElementById('ollamaEnabled');
    const ollamaUrl = document.getElementById('ollamaUrl');
    const ollamaModel = document.getElementById('ollamaModel');

    function isLocalOllamaUrl(raw) {
        try {
            const u = new URL(raw);
            return u.protocol === 'http:' && (u.hostname === 'localhost' || u.hostname === '127.0.0.1');
        } catch {
            return false;
        }
    }

    function loadOllamaConfig() {
        if (!ollamaEnabled) return;
        chrome.storage.local.get(['meshOllamaConfig'], (res) => {
            const cfg = res?.meshOllamaConfig || {};
            ollamaEnabled.checked = cfg.enabled === true;
            if (ollamaUrl) ollamaUrl.value = cfg.url || 'http://localhost:11434';
            if (ollamaModel) ollamaModel.value = cfg.model || 'qwen2.5:3b';
        });
    }

    function saveOllamaConfig() {
        if (!ollamaEnabled) return;
        const url = (ollamaUrl?.value || 'http://localhost:11434').trim().replace(/\/+$/, '');
        if (!isLocalOllamaUrl(url)) {
            showToast('⚠️ Ollama URL должен быть http://localhost или 127.0.0.1');
            return;
        }
        const cfg = {
            enabled: ollamaEnabled.checked,
            url,
            model: (ollamaModel?.value || 'qwen2.5:3b').trim() || 'qwen2.5:3b'
        };
        chrome.storage.local.set({ meshOllamaConfig: cfg }, () => {
            showToast('✅ Настройки Ollama сохранены');
            refreshAiEngineStatus();
        });
    }

    async function refreshAiEngineStatus() {
        const nanoChip = document.getElementById('aiChipNano');
        const ollamaChip = document.getElementById('aiChipOllama');
        if (!nanoChip && !ollamaChip) return;

        let nanoReady = false;
        try {
            const lm = window.LanguageModel || self.ai?.languageModel;
            if (lm) {
                if (typeof lm.availability === 'function') {
                    const st = await lm.availability();
                    nanoReady = st === 'available' || st === 'readily';
                } else if (typeof lm.capabilities === 'function') {
                    const cap = await lm.capabilities();
                    nanoReady = cap?.available === 'readily' || cap?.available === 'available';
                }
            }
        } catch {}

        let ollamaReady = false;
        try {
            const cfg = await new Promise(resolve => chrome.storage.local.get(['meshOllamaConfig'], r => resolve(r?.meshOllamaConfig || null)));
            if (cfg?.enabled && isLocalOllamaUrl(String(cfg.url || ''))) {
                const ac = typeof AbortController !== 'undefined' ? new AbortController() : null;
                const timer = ac ? setTimeout(() => ac.abort(), 1500) : null;
                try {
                    const origin = new URL(String(cfg.url)).origin;
                    const res = await fetch(`${origin}/api/tags`, ac ? { signal: ac.signal } : undefined);
                    ollamaReady = Boolean(res?.ok);
                } finally {
                    if (timer) clearTimeout(timer);
                }
            }
        } catch {}

        const nanoActive = nanoReady;
        const ollamaActive = !nanoReady && ollamaReady;
        if (nanoChip) {
            nanoChip.classList.toggle('active', nanoActive);
            nanoChip.title = nanoActive ? 'Активен: встроенный Gemini Nano' : 'Gemini Nano недоступен или не включён';
        }
        if (ollamaChip) {
            ollamaChip.classList.toggle('active', ollamaActive);
            ollamaChip.title = ollamaActive
                ? 'Активен: локальный Ollama'
                : (ollamaReady ? 'Ollama готов (в резерве, сейчас активен Gemini Nano)' : 'Ollama выключен или не отвечает');
        }
    }

    if (ollamaEnabled) {
        loadOllamaConfig();
        [ollamaEnabled, ollamaUrl, ollamaModel].forEach(el => el?.addEventListener('change', saveOllamaConfig));
    }
    refreshAiEngineStatus();

    // --- Мастер настройки и диагностический отчёт ---
    document.getElementById('openOnboardingBtn')?.addEventListener('click', () => {
        notifyContentScript({ action: 'openOnboarding' }, true);
    });

    document.getElementById('reportMeshIssueBtn')?.addEventListener('click', () => {
        chrome.tabs.query({ active: true, currentWindow: true }, async (tabs) => {
            const tab = tabs?.[0];
            let diag = {
                version: chrome.runtime.getManifest?.().version || '3.9.0',
                userAgent: navigator.userAgent,
                route: tab?.url ? (() => { try { return new URL(tab.url).pathname.replace(/\d+/g, ':id'); } catch { return 'unknown'; } })() : 'no-tab',
                selectors: null
            };
            if (tab?.id && isSpoMeshUrl(tab.url)) {
                try {
                    const res = await chrome.tabs.sendMessage(tab.id, { action: 'collectDiagnostics' });
                    if (res && typeof res === 'object') diag = { ...diag, ...res };
                } catch {}
            }
            const body = [
                '### Описание проблемы',
                'Опишите, что именно перестало работать в МЭШ.',
                '',
                '### Обезличенная диагностика (без ФИО и оценок)',
                '```json',
                JSON.stringify(diag, null, 2),
                '```'
            ].join('\n');
            try { await navigator.clipboard?.writeText?.(body); } catch {}
            const issueUrl = `https://github.com/dan9zpam/speedmesh-pro/issues/new?title=${encodeURIComponent('[МЭШ] Сбой вёрстки/API')}&body=${encodeURIComponent(body)}`;
            chrome.tabs.create({ url: issueUrl });
            showToast('📋 Диагностика скопирована');
        });
    });
});
