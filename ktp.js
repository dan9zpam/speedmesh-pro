(function() {
    console.log("🔥 MESH KTP Module v145: Native Clone Mode + Full Logging");

    try {
        if (!document.querySelector('script[src*="ktp_interceptor.js"]')) {
            const s = document.createElement('script');
            s.src = chrome.runtime.getURL('ktp_interceptor.js');
            s.onload = function() { this.remove(); };
            (document.head || document.documentElement).appendChild(s);
        }
    } catch (e) {}

    let isKtpRunning = false;

    let ktpEnabled = true;
    let panelSignature = null;
    chrome.storage.sync.get(['ktpModule'], data => { ktpEnabled = data.ktpModule !== false; });
    chrome.storage.onChanged.addListener((changes, area) => {
        if (area === 'sync' && changes.ktpModule) ktpEnabled = changes.ktpModule.newValue !== false;
    });
    setInterval(() => {
        if (document.hidden || !document.body) return;
        const visible = ktpEnabled && location.pathname.includes('/planning');
        const panel = document.getElementById('mesh-ktp-panel');
        if (panel) panel.style.setProperty('display', visible && (!isKtpRunning || !window.MeshTasks) ? 'flex' : 'none', 'important');
        if (!visible || isKtpRunning) return;
        if (!panel) { panelSignature = null; drawKtpPanel(); }
        updatePanelUI();
    }, 500);

    function drawKtpPanel() {
        const panel = document.createElement('div');
        panel.id = 'mesh-ktp-panel';
        panel.style.cssText = 'position:fixed; bottom:30px; left:30px; background:#1e272e; color:white; padding:15px 25px; border-radius:12px; box-shadow:0 10px 30px rgba(0,0,0,0.8); z-index:9999999; display:flex; flex-direction:column; gap:10px; font-family:sans-serif; border:2px solid #3498db; width:300px;';
        document.body.appendChild(panel);
        window.MeshTasks?.attachPanel(panel);
    }

    function updatePanelUI() {
        const panel = document.getElementById('mesh-ktp-panel');
        if (!panel || isKtpRunning) return;

        let ids = [];
        let details = {};
        try {
            const stored = window.sessionStorage.getItem('MESH_KTP_IDS');
            if (stored) ids = JSON.parse(stored);
        } catch(e) {}
        try {
            details = JSON.parse(window.sessionStorage.getItem('MESH_KTP_DETAILS') || '{}');
        } catch(e) {}

        const signature = JSON.stringify(ids);
        if (signature === panelSignature) return;
        panelSignature = signature;
        if (ids.length === 0) {
            panel.innerHTML = `
                <div style="font-size:16px; font-weight:bold; color:#3498db;">🗓️ Ассистент КТП</div>
                <div style="font-size:12px; color:#f39c12; margin-top:5px;">⏳ Ожидание данных...</div>
                <div style="font-size:11px; color:#bdc3c7; line-height:1.4; margin-top:5px; padding:8px; background:rgba(255,255,255,0.05); border-radius:6px;">
                    Разверните пункт 3 <b>"Календарно-тематическое планирование"</b>.
                </div>
                <button id="ktp-btn-import" style="background:#334155; color:white; border:none; border-radius:6px; padding:8px; cursor:pointer; font-weight:bold; width:100%; margin-top:4px;">📋 Импорт тем (Excel/Word) <span style="font-size:9px;background:rgba(245,158,11,0.22);color:#fbbf24;padding:1px 5px;border-radius:999px;margin-left:4px;">BETA</span></button>
                <button id="ktp-btn-ai-wizard" style="background:linear-gradient(135deg,#6366f1,#8b5cf6); color:white; border:none; border-radius:6px; padding:8px; cursor:pointer; font-weight:bold; width:100%; margin-top:4px;">🤖 ИИ-мастер КТП и ДЗ <span style="font-size:9px;background:rgba(245,158,11,0.28);color:#fde68a;padding:1px 5px;border-radius:999px;margin-left:4px;">BETA</span></button>
            `;
            setTimeout(() => {
                const impBtn = document.getElementById('ktp-btn-import');
                if (impBtn) impBtn.onclick = openKtpImportModal;
                const wizBtn = document.getElementById('ktp-btn-ai-wizard');
                if (wizBtn) wizBtn.onclick = () => window.MeshKtpAiWizard?.open();
            }, 50);
        } else {
            panel.innerHTML = `
                <div style="font-size:16px; font-weight:bold; color:#3498db; display:flex; justify-content:space-between;">
                    <span>🗓️ Ассистент КТП</span>
                    <span style="color:#2ecc71;">${ids.length} шт.</span>
                </div>
                <button id="ktp-btn-run" style="background:#2ecc71; color:white; border:none; border-radius:6px; padding:10px; cursor:pointer; font-weight:bold; width:100%; transition:0.2s; margin-top:5px;">🚀 Запустить авто-обновление</button>
                <button id="ktp-btn-import" style="background:#334155; color:white; border:none; border-radius:6px; padding:8px; cursor:pointer; font-weight:bold; width:100%; margin-top:4px;">📋 Импорт тем (Excel/Word) <span style="font-size:9px;background:rgba(245,158,11,0.22);color:#fbbf24;padding:1px 5px;border-radius:999px;margin-left:4px;">BETA</span></button>
                <button id="ktp-btn-ai-wizard" style="background:linear-gradient(135deg,#6366f1,#8b5cf6); color:white; border:none; border-radius:6px; padding:8px; cursor:pointer; font-weight:bold; width:100%; margin-top:4px;">🤖 ИИ-мастер КТП и ДЗ <span style="font-size:9px;background:rgba(245,158,11,0.28);color:#fde68a;padding:1px 5px;border-radius:999px;margin-left:4px;">BETA</span></button>
            `;
            setTimeout(() => {
                const btn = document.getElementById('ktp-btn-run');
                if (btn) btn.onclick = () => runApiProcess(ids, details);
                const impBtn = document.getElementById('ktp-btn-import');
                if (impBtn) impBtn.onclick = openKtpImportModal;
                const wizBtn = document.getElementById('ktp-btn-ai-wizard');
                if (wizBtn) wizBtn.onclick = () => window.MeshKtpAiWizard?.open();
            }, 50);
        }
    }

    const sleep = ms => new Promise(r => setTimeout(r, ms));

    function escapeHtml(value) {
        return String(value).replace(/[&<>"']/g, char => ({
            '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
        }[char]));
    }

    function sanitizeServerResponse(rawText) {
        if (rawText === null || rawText === undefined) return 'Сервер не вернул описание ошибки';
        const str = String(rawText).trim();
        if (!str) return 'Сервер не вернул описание ошибки';
        try {
            const data = JSON.parse(str);
            if (data && typeof data === 'object') {
                const message = data.message || data.error_text || data.error;
                if (typeof message === 'string' && message.trim()) {
                    return message.replace(/\s+/g, ' ').trim().slice(0, 300);
                }
            }
        } catch(e) {}
        if (/<(!doctype|html|head|body)/i.test(str)) {
            const titleMatch = str.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
            if (titleMatch && titleMatch[1]) {
                const titleText = titleMatch[1].replace(/\s+/g, ' ').trim();
                if (titleText) return titleText.slice(0, 240);
            }
            const stripped = str
                .replace(/<style[\s\S]*?<\/style>/gi, ' ')
                .replace(/<script[\s\S]*?<\/script>/gi, ' ')
                .replace(/<[^>]+>/g, ' ')
                .replace(/\s+/g, ' ')
                .trim();
            return (stripped || 'HTML-страница ошибки сервера').slice(0, 240);
        }
        return str.replace(/\s+/g, ' ').trim().slice(0, 300);
    }

    function getApiErrorMessage(response) {
        if (!response) return 'Сервер не вернул описание ошибки';
        return sanitizeServerResponse(response.err || response.text);
    }

    function isRetryableKtpError(response) {
        if (!response || response.ok) return false;
        const s = response.status;
        if (s === 504 || s === 502 || s === 503 || s === 429 || s === 'Network Error') return true;
        if (s === 400 && /в данный момент происходит пересч[её]т/i.test(response.text || '')) return true;
        return false;
    }

    async function apiRequestWithRetry(planId, action, { maxRetries = 2, baseDelayMs = 4000, onRetry, isCancelled } = {}) {
        for (let attempt = 0; attempt <= maxRetries; attempt++) {
            const res = await apiRequest(planId, action);
            if (res.ok || !isRetryableKtpError(res) || attempt >= maxRetries || isCancelled?.()) {
                return { ...res, attempts: attempt + 1 };
            }
            onRetry?.(attempt + 1, maxRetries, res);
            await sleep(baseDelayMs * (attempt + 1));
        }
    }

    // Функция отправки с перехватом текста ответа сервера
    async function apiRequest(planId, action) {
        let stolenHeaders = {};
        try {
            stolenHeaders = JSON.parse(window.sessionStorage.getItem('MESH_KTP_HEADERS') || "{}");
        } catch(e) {}

        if (Object.keys(stolenHeaders).length === 0) {
            let cookies = document.cookie.split('; ').reduce((acc, v) => {
                let parts = v.split('='); 
                if(parts[0]) acc[parts[0].trim()] = parts.slice(1).join('='); 
                return acc;
            }, {});
            stolenHeaders = {
                "Authorization": `Bearer ${decodeURIComponent(cookies['aupd_token'] || "")}`,
                "Profile-Id": decodeURIComponent(cookies['profile_id'] || ""),
                "x-mes-subsystem": "profeducation",
                "x-mes-role": "teacher"
            };
        }

        const headersToUse = {
            "Accept": "application/json",
            "Content-Type": "application/json",
            ...stolenHeaders 
        };

        try {
            const res = await fetch(`https://school.mos.ru/api/profeducation/plan/teacher/v1/calendar_plans/${planId}/${action}?ignore_IA=true`, {
                method: 'POST',
                headers: headersToUse,
                body: JSON.stringify({}),
                signal: AbortSignal.timeout(30000)
            });
            // Сохраняем текстовый ответ сервера для логов
            return { ok: res.ok, status: res.status, text: await res.text().catch(()=>"") };
        } catch (e) {
            return { ok: false, status: "Network Error", err: e.message };
        }
    }

    async function runApiProcess(ids, details) {
        if (isKtpRunning) return;
        isKtpRunning = true;
        const task = window.MeshTasks?.start({ title: 'Достроение и пересчёт КТП', total: ids.length, cancellable: true });
        try {
        const panel = document.getElementById('mesh-ktp-panel');
        let success = 0; let fail = 0;
        let processLogs = []; // Хранилище ПОЛНОГО лога
        let failedPlans = [];
        const idsByKey = new Map(ids.map(id => [String(id), id]));
        const orderedIds = [];
        const orderedKeys = new Set();
        const rowsByKey = new Map();

        document.querySelectorAll('button[data-test-component^="editCTP-"]').forEach(button => {
            const match = button.getAttribute('data-test-component').match(/^editCTP-(\d+)/);
            const row = button.closest('tr');
            if (!match || !row) return;

            const key = match[1];
            rowsByKey.set(key, row);
            if (idsByKey.has(key) && !orderedKeys.has(key)) {
                orderedIds.push(idsByKey.get(key));
                orderedKeys.add(key);
            }
        });
        ids.forEach(id => {
            const key = String(id);
            if (!orderedKeys.has(key)) orderedIds.push(id);
        });
        const currentPage = Number(document.querySelector('[aria-current="page"]')?.textContent) || 1;
        const pageSizeText = document.querySelector('[data-test-component*="selectLimit-singleField"]')?.textContent || '';
        const pageSize = Number(pageSizeText.match(/\d+/)?.[0]) || rowsByKey.size || ids.length;

        for (let i = 0; i < orderedIds.length; i++) {
            if (task?.cancelled) break;
            const planId = orderedIds[i];
            task?.update({ current: i, message: `КТП ${i + 1} из ${ids.length}: достроение` });
            
            let row = rowsByKey.get(String(planId));
            let listNumber = null;
            if (row) {
                const siblingRows = Array.from(row.parentElement.children).filter(element => element.tagName === 'TR');
                const rowIndex = siblingRows.indexOf(row);
                if (rowIndex !== -1) listNumber = (currentPage - 1) * pageSize + rowIndex + 1;
                row.scrollIntoView({ behavior: 'smooth', block: 'center' });
                row.style.backgroundColor = "rgba(52, 152, 219, 0.2)";
            }
            const planNumber = listNumber === null
                ? `КТП № ${i + 1} из ${orderedIds.length} (ID: ${planId})`
                : `КТП № ${listNumber} из ${orderedIds.length} (ID: ${planId})`;
            const planDetails = { ...(details[planId] || {}) };
            if (row) {
                const cells = Array.from(row.cells);
                if (!planDetails.discipline && cells[0]?.innerText.trim()) planDetails.discipline = cells[0].innerText.trim();
                if (!planDetails.group && cells[4]?.innerText.trim()) planDetails.group = cells[4].innerText.trim();
                if (!planDetails.specialty && cells[1]?.innerText.trim()) planDetails.specialty = cells[1].innerText.trim();
                if (!planDetails.course && cells[3]?.innerText.trim()) planDetails.course = cells[3].innerText.trim();
            }
            const detailsText = Object.entries(planDetails)
                .map(([key, value]) => `${{ name: 'Название', group: 'Группа', discipline: 'Дисциплина', specialty: 'Специальность', course: 'Курс' }[key] || key}: ${value}`)
                .join('; ');

            const retryDelayMs = Number(window.__MESH_KTP_RETRY_DELAY_MS__) || 4000;
            panel.innerHTML = `<div style="text-align:center; font-size:14px;">КТП <b>${i+1} из ${ids.length}</b><br><span style="color:#f39c12;">⏳ Достроение...</span></div>`;
            let r1 = await apiRequestWithRetry(planId, 'finish', {
                maxRetries: 2,
                baseDelayMs: retryDelayMs,
                isCancelled: () => Boolean(task?.cancelled),
                onRetry: (attempt, max, res) => {
                    panel.innerHTML = `<div style="text-align:center; font-size:14px;">КТП <b>${i+1} из ${ids.length}</b><br><span style="color:#f39c12;">⏳ Повтор достроения (${attempt}/${max}, код ${res.status})...</span></div>`;
                    task?.update({ message: `КТП ${i + 1} из ${ids.length}: повтор достроения (${attempt}/${max})` });
                }
            });
            await sleep(r1.status === 504 ? Math.min(3000, retryDelayMs) : 600);

            panel.innerHTML = `<div style="text-align:center; font-size:14px;">КТП <b>${i+1} из ${ids.length}</b><br><span style="color:#3498db;">⏳ Пересчет...</span></div>`;
            task?.update({ message: `КТП ${i + 1} из ${ids.length}: пересчёт` });
            let r2 = await apiRequestWithRetry(planId, 'recalc', {
                maxRetries: 2,
                baseDelayMs: retryDelayMs,
                isCancelled: () => Boolean(task?.cancelled),
                onRetry: (attempt, max, res) => {
                    panel.innerHTML = `<div style="text-align:center; font-size:14px;">КТП <b>${i+1} из ${ids.length}</b><br><span style="color:#3498db;">⏳ Повтор пересчёта (${attempt}/${max}, код ${res.status})...</span></div>`;
                    task?.update({ message: `КТП ${i + 1} из ${ids.length}: повтор пересчёта (${attempt}/${max})` });
                }
            });

            let logMsg = `=======================================\n${planNumber}\n`;
            logMsg += detailsText ? `Данные КТП: ${detailsText}\n` : `Дополнительные сведения о КТП не найдены\n`;

            if (r1.ok && r2.ok) {
                success++;
                if (row) row.style.backgroundColor = "rgba(46, 204, 113, 0.4)";
                logMsg += `✅ Успешно (Достроение: ${r1.status}, Пересчет: ${r2.status})\n`;
            } else {
                fail++;
                if (row) row.style.backgroundColor = "rgba(231, 76, 60, 0.4)";
                logMsg += `❌ ОШИБКА\n`;
                const errorMessages = [];
                if (!r1.ok) {
                    const message = getApiErrorMessage(r1);
                    errorMessages.push(`Достроение (${r1.status}): ${message}`);
                    logMsg += `[Достроение] Статус: ${r1.status}. Ответ сервера: ${sanitizeServerResponse(r1.text || r1.err)}\n`;
                }
                if (!r2.ok) {
                    const message = getApiErrorMessage(r2);
                    errorMessages.push(`Пересчет (${r2.status}): ${message}`);
                    logMsg += `[Пересчет] Статус: ${r2.status}. Ответ сервера: ${sanitizeServerResponse(r2.text || r2.err)}\n`;
                }
                failedPlans.push({ planNumber, detailsText, errorMessages });
                
                console.error(`❌ Ошибка ${planNumber}: Достроение=${r1.status}, Пересчет=${r2.status}`);
            }
            
            processLogs.push(logMsg);
            task?.update({ current: i + 1, message: `Успешно: ${success}. Ошибок: ${fail}.` });
            await sleep(500); 
        }

        // Кнопка логов теперь появляется ВСЕГДА
        let logBtnColor = fail > 0 ? "#e74c3c" : "#f39c12"; // Красная, если есть ошибки, иначе оранжевая
        let logBtnHtml = `<button id="ktp-btn-log" style="background:${logBtnColor}; color:white; border:none; border-radius:6px; padding:8px; cursor:pointer; width:100%; font-weight:bold; margin-bottom:8px; transition:0.2s;">📄 Скачать лог процесса</button>`;
        const failedPlansHtml = failedPlans.length ? `
            <div style="font-size:12px; font-weight:bold; color:#ff7675;">КТП с ошибками:</div>
            <div style="max-height:200px; overflow-y:auto; font-size:11px; line-height:1.4;">
                ${failedPlans.map(plan => `
                    <div style="padding:7px 0; border-bottom:1px solid rgba(255,255,255,0.15); overflow-wrap:anywhere;">
                        <b>${escapeHtml(plan.planNumber)}</b><br>
                        ${escapeHtml(plan.detailsText || 'Данные группы и дисциплины не найдены')}<br>
                        ${plan.errorMessages.map(message => escapeHtml(message)).join('<br>')}
                    </div>
                `).join('')}
            </div>
        ` : '';

        panel.innerHTML = `
            <div style="font-size:16px; font-weight:bold; color:${fail > 0 ? '#e74c3c' : '#2ecc71'}; text-align:center;">${fail > 0 ? '⚠️ Завершено с ошибками' : '✅ Готово!'}</div>
            <div style="text-align:center; font-size:13px; margin: 5px 0 10px 0;">Успешно: ${success} | Ошибок: ${fail}</div>
            ${failedPlansHtml}
            ${logBtnHtml}
            <button id="ktp-btn-reload" style="background:#2ecc71; color:white; border:none; border-radius:6px; padding:10px; cursor:pointer; width:100%; font-weight:bold;">🔄 Обновить страницу</button>
        `;
        
        panel.querySelector('#ktp-btn-reload').onclick = () => window.location.reload();
        
        // Логика скачивания файла .txt
        const downloadLog = () => {
            const header = `Лог обработки КТП МЭШ (Сгенерировано: ${new Date().toLocaleString()})\nУспешно: ${success} | Ошибок: ${fail}\n\n`;
            const blob = new Blob([header + processLogs.join('\n')], { type: 'text/plain;charset=utf-8' });
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = `MESH_KTP_Log_${new Date().toISOString().slice(0,10)}.txt`;
            document.body.appendChild(a);
            a.click();
            document.body.removeChild(a);
            URL.revokeObjectURL(url);
        };
        panel.querySelector('#ktp-btn-log').onclick = downloadLog;
        task?.action('Скачать лог', downloadLog);
        task?.finish(fail > 0 ? 'error' : task?.cancelled ? 'cancelled' : 'done', `Успешно: ${success}. Ошибок: ${fail}.`);
        if (success > 0) {
            try { chrome.storage?.local?.set?.({ meshKtpRecalcPending: Date.now() }); } catch {}
            try { window.dispatchEvent(new CustomEvent('speedmesh:ktpUpdated', { detail: { success } })); } catch {}
        }
        } catch (error) {
            task?.finish('error', 'Обработка прервана: ' + error.message);
            const panel = document.getElementById('mesh-ktp-panel');
            if (panel) panel.textContent = 'Обработка КТП прервана: ' + error.message;
            console.error('MESH KTP:', error);
        } finally {
            isKtpRunning = false;
            if (task) panelSignature = null;
        }
    }

    function parseKtpTopicsText(rawText) {
        return String(rawText || '')
            .split(/\r?\n/)
            .map(line => line.replace(/^\s*\d+[.)\t]\s*/, '').replace(/\t+/g, ' ').trim())
            .filter(Boolean);
    }

    function setNativeInputValue(el, value) {
        const proto = el.tagName === 'TEXTAREA' ? window.HTMLTextAreaElement?.prototype : window.HTMLInputElement?.prototype;
        const setter = proto ? Object.getOwnPropertyDescriptor(proto, 'value')?.set : null;
        if (setter) setter.call(el, value);
        else el.value = value;
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
    }

    function applyKtpTopicsToInputs(topics, { startIndex = 0, skipFilled = false } = {}) {
        const list = Array.isArray(topics) ? topics : [];
        const inputs = Array.from(document.querySelectorAll('input[type="text"], input:not([type]), textarea'))
            .filter(el => !el.closest('#mesh-ktp-import-modal, #mesh-task-center, #mesh-ktp-panel') && !el.disabled && !el.readOnly);
        let filled = 0;
        let skipped = 0;
        let tIdx = 0;
        for (let i = Math.max(0, Number(startIndex) || 0); i < inputs.length && tIdx < list.length; i++) {
            const el = inputs[i];
            if (skipFilled && String(el.value || '').trim() !== '') {
                skipped++;
                continue;
            }
            setNativeInputValue(el, list[tIdx++]);
            filled++;
        }
        return { filled, skipped, total: inputs.length };
    }

    function openKtpImportModal() {
        document.getElementById('mesh-ktp-import-modal')?.remove();
        const modal = document.createElement('div');
        modal.id = 'mesh-ktp-import-modal';
        modal.style.cssText = 'position:fixed;inset:0;z-index:10000002;background:rgba(15,23,42,0.72);backdrop-filter:blur(8px);display:flex;align-items:center;justify-content:center;padding:16px;font:13px/1.45 -apple-system,BlinkMacSystemFont,"SF Pro Text",system-ui,sans-serif;color:#f8fafc;';
        modal.innerHTML = `
            <div style="width:480px;max-width:95vw;background:#1e293b;border:1px solid #334155;border-radius:16px;padding:18px;display:flex;flex-direction:column;gap:12px;box-shadow:0 24px 60px rgba(0,0,0,0.55);">
                <div style="display:flex;justify-content:space-between;align-items:center;">
                    <strong>📋 Импорт тем КТП (из Excel / Word) <span style="font-size:10px;font-weight:700;padding:2px 7px;border-radius:999px;background:rgba(245,158,11,0.22);color:#fbbf24;border:1px solid rgba(245,158,11,0.45);margin-left:4px;">BETA</span></strong>
                    <button type="button" id="mesh-ktp-imp-close" style="background:transparent;border:none;color:#94a3b8;font-size:20px;cursor:pointer;">×</button>
                </div>
                <textarea id="mesh-ktp-imp-text" rows="7" placeholder="Вставьте список тем (по одной теме на строку, нумерация удалится автоматически)..." style="width:100%;padding:8px 10px;border-radius:10px;border:1px solid #475569;background:#0f172a;color:#f8fafc;resize:vertical;"></textarea>
                <div style="display:flex;align-items:center;gap:12px;flex-wrap:wrap;font-size:12px;">
                    <label>Начать со строки № <input id="mesh-ktp-imp-start" type="number" min="1" value="1" style="width:60px;padding:4px 6px;border-radius:6px;border:1px solid #475569;background:#0f172a;color:#f8fafc;"></label>
                    <label style="display:flex;align-items:center;gap:6px;cursor:pointer;"><input id="mesh-ktp-imp-skip" type="checkbox"> Пропускать заполненные</label>
                </div>
                <div id="mesh-ktp-imp-status" style="font-size:12px;color:#94a3b8;"></div>
                <div style="display:flex;justify-content:flex-end;gap:8px;">
                    <button type="button" id="mesh-ktp-imp-cancel" style="background:#334155;color:#fff;border:none;border-radius:8px;padding:7px 14px;cursor:pointer;">Закрыть</button>
                    <button type="button" id="mesh-ktp-imp-apply" style="background:#2563eb;color:#fff;border:none;border-radius:8px;padding:7px 16px;cursor:pointer;font-weight:600;">Заполнить</button>
                </div>
            </div>
        `;
        const close = () => {
            document.removeEventListener('keydown', onEsc);
            modal.remove();
        };
        const onEsc = (e) => { if (e.key === 'Escape') close(); };
        document.addEventListener('keydown', onEsc);
        modal.onclick = (e) => { if (e.target === modal) close(); };
        modal.querySelector('#mesh-ktp-imp-close').onclick = close;
        modal.querySelector('#mesh-ktp-imp-cancel').onclick = close;
        modal.querySelector('#mesh-ktp-imp-apply').onclick = () => {
            const topics = parseKtpTopicsText(modal.querySelector('#mesh-ktp-imp-text').value);
            const startNum = Math.max(1, parseInt(modal.querySelector('#mesh-ktp-imp-start').value, 10) || 1);
            const skipFilled = modal.querySelector('#mesh-ktp-imp-skip').checked;
            const res = applyKtpTopicsToInputs(topics, { startIndex: startNum - 1, skipFilled });
            modal.querySelector('#mesh-ktp-imp-status').textContent = `Заполнено полей: ${res.filled} (пропущено: ${res.skipped}, найдено на странице: ${res.total})`;
        };
        document.body.appendChild(modal);
    }

    window.MeshKtpImport = { parseKtpTopicsText, applyKtpTopicsToInputs };
    window.MeshKtpHelpers = { sanitizeServerResponse, isRetryableKtpError };
})();