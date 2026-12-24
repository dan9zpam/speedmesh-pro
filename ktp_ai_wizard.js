(function() {
    if (window.MeshKtpAiWizard) return;

    function escapeHtml(value) {
        return String(value ?? '').replace(/[&<>"']/g, char => ({
            '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
        }[char]));
    }

    function readCookie(name) {
        const prefix = `${name}=`;
        const parts = String(document.cookie || '').split('; ');
        for (const p of parts) {
            if (p.startsWith(prefix)) return decodeURIComponent(p.slice(prefix.length));
        }
        return '';
    }

    function getAuthHeaders(subsystem = 'ppktpw') {
        let stolen = {};
        try {
            const raw = window.sessionStorage.getItem('MESH_KTP_HEADERS') || window.sessionStorage.getItem('MESH_AUTH_HEADERS');
            if (raw) stolen = JSON.parse(raw);
        } catch {}

        const headers = {
            'Accept': 'application/json',
            'Content-Type': 'application/json;charset=UTF-8',
            ...stolen
        };

        if (!headers.Authorization && !headers.authorization) {
            const token = readCookie('aupd_token');
            if (token) headers.Authorization = `Bearer ${token}`;
        }
        if (!headers['Profile-Id'] && !headers['profile-id']) {
            const pid = (typeof localStorage !== 'undefined' && localStorage.getItem('MES_API_PROFILE_ID')) || readCookie('profile_id');
            if (pid) headers['Profile-Id'] = String(pid);
        }
        if (subsystem) {
            headers['x-mes-subsystem'] = subsystem;
        }
        return headers;
    }

    function flattenPlanLessons(plan) {
        const rows = [];
        const modules = Array.isArray(plan?.modules) ? plan.modules : [];
        modules.forEach((mod, mIdx) => {
            const topics = Array.isArray(mod?.topics) ? mod.topics : [];
            topics.forEach((topic, tIdx) => {
                const lessons = Array.isArray(topic?.lessons) ? topic.lessons : [];
                lessons.forEach((lesson, lIdx) => {
                    let scripts = [];
                    if (typeof lesson?.scripts === 'string' && lesson.scripts.trim()) {
                        try {
                            const parsed = JSON.parse(lesson.scripts);
                            if (Array.isArray(parsed)) scripts = parsed;
                        } catch {}
                    } else if (Array.isArray(lesson?.scripts)) {
                        scripts = lesson.scripts;
                    }
                    rows.push({
                        moduleIdx: mIdx,
                        topicIdx: tIdx,
                        lessonIdx: lIdx,
                        moduleName: mod?.name || '',
                        topicName: topic?.name || '',
                        lessonId: lesson?.id ?? null,
                        lessonName: lesson?.name || '',
                        scriptsCount: scripts.length,
                        scripts
                    });
                });
            });
        });
        return rows;
    }

    async function loadLessonPlan(planId) {
        const idStr = String(planId || '').trim();
        if (!idStr) throw new Error('Не указан ID плана КТП');
        const headers = getAuthHeaders('ppktpw');

        const lpUrl = `https://school.mos.ru/api/profeducation/plan/teacher/v1/lesson_plans/${encodeURIComponent(idStr)}`;
        const res = await fetch(lpUrl, { method: 'GET', headers, credentials: 'include' });
        if (res.ok) {
            const data = await res.json();
            if (data && Array.isArray(data.modules)) return data;
            if (data && data.course_lesson_plan_id) {
                return await loadLessonPlan(data.course_lesson_plan_id);
            }
        }

        // Если передали ID календарного плана (calendar_plans), получаем course_lesson_plan_id
        const cpUrl = `https://school.mos.ru/api/profeducation/plan/teacher/v1/calendar_plans/${encodeURIComponent(idStr)}`;
        const cpRes = await fetch(cpUrl, { method: 'GET', headers, credentials: 'include' });
        if (!cpRes.ok) {
            throw new Error(`Не удалось загрузить план ${idStr} (HTTP ${cpRes.status})`);
        }
        const cpData = await cpRes.json();
        const linkedId = cpData?.course_lesson_plan_id || cpData?.lesson_plan_id || cpData?.course_lesson_plan?.id;
        if (!linkedId) {
            throw new Error(`У календарного плана ${idStr} не найден связанный поурочный план`);
        }
        const lpRes2 = await fetch(
            `https://school.mos.ru/api/profeducation/plan/teacher/v1/lesson_plans/${encodeURIComponent(linkedId)}`,
            { method: 'GET', headers, credentials: 'include' }
        );
        if (!lpRes2.ok) {
            throw new Error(`Не удалось загрузить поурочный план ${linkedId} (HTTP ${lpRes2.status})`);
        }
        return await lpRes2.json();
    }

    async function saveLessonPlan(plan) {
        if (!plan || !plan.id) throw new Error('Отсутствует ID поурочного плана для сохранения');
        const headers = getAuthHeaders('ppktpw');
        const res = await fetch(
            `https://school.mos.ru/api/profeducation/plan/teacher/v1/lesson_plans/${encodeURIComponent(plan.id)}`,
            {
                method: 'PUT',
                headers,
                credentials: 'include',
                body: JSON.stringify(plan)
            }
        );
        if (!res.ok) {
            const errTxt = await res.text().catch(() => '');
            throw new Error(`Ошибка сохранения КТП (HTTP ${res.status}): ${errTxt.slice(0, 200)}`);
        }
        return await res.json().catch(() => ({ ok: true }));
    }

    async function searchLibraryMaterials(query, cache = new Map()) {
        const clean = String(query || '').replace(/\s+/g, ' ').trim();
        if (!clean) return [];
        const cacheKey = clean.toLowerCase();
        if (cache.has(cacheKey)) return cache.get(cacheKey);

        const headers = {
            ...getAuthHeaders(),
            'X-Mes-GlobalRoleId': '30'
        };
        const payload = {
            query: { search: clean },
            sort: { field: 'score', order: 'desc' },
            per_page: 5,
            page: 1,
            scope: 'vvm'
        };

        try {
            const res = await fetch('https://school.mos.ru/api/lib/search/v3/materials', {
                method: 'POST',
                headers,
                credentials: 'include',
                body: JSON.stringify(payload)
            });
            if (!res.ok) {
                cache.set(cacheKey, []);
                return [];
            }
            const data = await res.json();
            const rawItems = Array.isArray(data?.data) ? data.data : (Array.isArray(data?.items) ? data.items : []);
            const normalized = rawItems
                .filter(m => m && m.uuid)
                .map(m => ({
                    uuid: m.uuid,
                    original_uuid: m.original_uuid || m.uuid,
                    name: m.name || m.title || clean,
                    type: m.type || m.material_type || 'Материал'
                }));
            cache.set(cacheKey, normalized);
            return normalized;
        } catch {
            cache.set(cacheKey, []);
            return [];
        }
    }

    async function validateMaterialUuids(uuids) {
        const list = Array.from(new Set((Array.isArray(uuids) ? uuids : []).filter(Boolean)));
        if (list.length === 0) return new Set();
        const headers = getAuthHeaders();
        const validSet = new Set();

        for (let i = 0; i < list.length; i += 50) {
            const chunk = list.slice(i, i + 50);
            try {
                const res = await fetch('https://school.mos.ru/api/materials/v3/materials/bulk/uuids', {
                    method: 'POST',
                    headers,
                    credentials: 'include',
                    body: JSON.stringify(chunk)
                });
                if (!res.ok) {
                    chunk.forEach(u => validSet.add(u));
                    continue;
                }
                const data = await res.json();
                const items = Array.isArray(data) ? data : (Array.isArray(data?.data) ? data.data : []);
                if (items.length === 0) {
                    chunk.forEach(u => validSet.add(u));
                } else {
                    items.forEach(item => {
                        if (item?.uuid) validSet.add(item.uuid);
                    });
                }
            } catch {
                chunk.forEach(u => validSet.add(u));
            }
        }
        return validSet;
    }

    function cleanTopicForSearch(topic) {
        const orig = String(topic || '').replace(/\s+/g, ' ').trim();
        if (!orig) return [];
        // Удаляем номера, префиксы вида "Тема 1.2.", "ЛР №3:", "ПЗ №2.", "Практическая работа №1:"
        const s = orig
            .replace(/^\s*(?:тема|раздел|модуль|урок|занятие|лр|пз|лабораторная\s+работа|практическая\s+работа|практическое\s+занятие)\s*(?:№|n)?\s*[\d.]*\s*[:.\-–)]*\s*/i, '')
            .replace(/^\s*\d+(?:\.\d+)*[.)]\s*/, '')
            .trim();

        const candidates = [];
        if (s) candidates.push(s);
        else candidates.push(orig);
        if (s.includes(':')) {
            const part = s.split(':')[0].trim();
            if (part.length >= 3) candidates.push(part);
        }
        if (s.includes(',')) {
            const part = s.split(',')[0].trim();
            if (part.length >= 3) candidates.push(part);
        }
        if (s.includes('.')) {
            const part = s.split('.')[0].trim();
            if (part.length >= 3) candidates.push(part);
        }
        // Короткий 4-словный запрос как запасной вариант
        const words = s.split(/\s+/).filter(w => w.length > 2);
        if (words.length > 4) candidates.push(words.slice(0, 4).join(' '));

        return Array.from(new Set(candidates.filter(Boolean)));
    }

    function tokenizeWords(text) {
        return String(text || '')
            .toLowerCase()
            .replace(/[^a-zа-яё0-9\s]/gi, ' ')
            .split(/\s+/)
            .filter(w => w.length >= 3);
    }

    function scoreCandidate(lessonName, discipline, candidate) {
        if (!candidate) return -1;
        const lessonTokens = new Set(tokenizeWords(lessonName));
        const discTokens = new Set(tokenizeWords(discipline));
        const candTokens = tokenizeWords(candidate.name || '');
        let score = 0;
        for (const t of candTokens) {
            if (lessonTokens.has(t)) score += 3;
            else if (discTokens.has(t)) score += 1;
        }
        return score;
    }

    async function getAiEngineStatus() {
        const lm = window.LanguageModel || self.ai?.languageModel;
        if (lm && typeof lm.create === 'function') {
            try {
                if (typeof lm.availability === 'function') {
                    const st = await lm.availability();
                    if (st && st !== 'unavailable') return 'nano';
                } else {
                    return 'nano';
                }
            } catch {}
        }
        const ollamaOn = await new Promise(resolve => {
            if (typeof chrome === 'undefined' || !chrome.storage?.sync) return resolve(false);
            chrome.storage.sync.get(['ollamaEnabled'], data => resolve(Boolean(data?.ollamaEnabled)));
        });
        return ollamaOn ? 'ollama' : 'js';
    }

    async function askLocalAi(systemPrompt, userPrompt, signal) {
        const lm = window.LanguageModel || self.ai?.languageModel;
        if (lm && typeof lm.create === 'function') {
            let session = null;
            try {
                session = await lm.create({
                    systemPrompt,
                    temperature: 0.2,
                    topK: 3
                });
                const answer = await session.prompt(userPrompt, signal ? { signal } : undefined);
                if (typeof answer === 'string' && answer.trim()) return answer;
            } catch {
                // fallback to Ollama
            } finally {
                try { session?.destroy?.(); } catch {}
            }
        }

        if (typeof chrome !== 'undefined' && chrome.storage?.sync && chrome.runtime?.sendMessage) {
            const ollamaOn = await new Promise(resolve => {
                chrome.storage.sync.get(['ollamaEnabled'], data => resolve(Boolean(data?.ollamaEnabled)));
            });
            if (ollamaOn) {
                try {
                    const res = await new Promise((resolve) => {
                        chrome.runtime.sendMessage(
                            {
                                action: 'ollamaChat',
                                messages: [
                                    { role: 'system', content: systemPrompt },
                                    { role: 'user', content: userPrompt }
                                ]
                            },
                            reply => resolve(reply)
                        );
                    });
                    if (res && res.ok && typeof res.text === 'string' && res.text.trim()) {
                        return res.text;
                    }
                } catch {}
            }
        }
        return null;
    }

    function parseAiQueryJson(rawText) {
        if (!rawText || typeof rawText !== 'string') return [];
        const cleaned = rawText
            .replace(/```json\s*/gi, '')
            .replace(/```\s*/g, '')
            .trim();
        const match = cleaned.match(/\[[\s\S]*\]/);
        if (!match) return [];
        try {
            const arr = JSON.parse(match[0]);
            return Array.isArray(arr) ? arr : [];
        } catch {
            return [];
        }
    }

    async function generateSearchQueriesBatch(lessons, discipline, signal) {
        const list = Array.isArray(lessons) ? lessons : [];
        const results = list.map(l => cleanTopicForSearch(l.lessonName || l));
        if (list.length === 0) return results;

        const systemPrompt = 'Ты помощник преподавателя СПО. Для каждой темы урока подбери 2 коротких поисковых запроса (2–4 слова) для поиска учебного материала в Библиотеке МЭШ. Верни ТОЛЬКО JSON-массив вида [{"i":0,"q":["запрос 1","запрос 2"]}].';
        const batchSize = 5;

        for (let offset = 0; offset < list.length; offset += batchSize) {
            if (signal?.aborted) break;
            const slice = list.slice(offset, offset + batchSize);
            const promptLines = slice.map((item, idx) => `${idx}. ${item.lessonName || item}`);
            const userPrompt = `Дисциплина: ${discipline || 'Общая'}\nТемы:\n${promptLines.join('\n')}`;
            const raw = await askLocalAi(systemPrompt, userPrompt, signal);
            const parsed = parseAiQueryJson(raw);
            for (const entry of parsed) {
                const idx = Number(entry?.i);
                if (!Number.isInteger(idx) || idx < 0 || idx >= slice.length) continue;
                const aiQueries = Array.isArray(entry.q)
                    ? entry.q.map(q => String(q || '').trim()).filter(q => q.length >= 2)
                    : [];
                if (aiQueries.length > 0) {
                    results[offset + idx] = Array.from(new Set([...aiQueries, ...results[offset + idx]]));
                }
            }
        }
        return results;
    }

    function mergeMaterialsIntoPlan(plan, selections) {
        const cloned = JSON.parse(JSON.stringify(plan || {}));
        const items = Array.isArray(selections) ? selections : [];
        let attachedCount = 0;

        for (const sel of items) {
            const lesson = cloned?.modules?.[sel.moduleIdx]?.topics?.[sel.topicIdx]?.lessons?.[sel.lessonIdx];
            if (!lesson) continue;
            if (sel.newName && String(sel.newName).trim()) {
                lesson.name = String(sel.newName).trim();
            }
            if (!sel.material || !sel.material.uuid) continue;

            let scripts = [];
            if (typeof lesson.scripts === 'string' && lesson.scripts.trim()) {
                try {
                    const parsed = JSON.parse(lesson.scripts);
                    if (Array.isArray(parsed)) scripts = parsed;
                } catch {}
            } else if (Array.isArray(lesson.scripts)) {
                scripts = [...lesson.scripts];
            }

            const alreadyExists = scripts.some(s => s && s.uuid === sel.material.uuid);
            if (!alreadyExists) {
                scripts.push({
                    uuid: sel.material.uuid,
                    original_uuid: sel.material.original_uuid || sel.material.uuid,
                    learningTargets: {
                        forLesson: Boolean(sel.forLesson),
                        forHome: Boolean(sel.forHome)
                    },
                    isHiddenFromStudents: false
                });
                attachedCount++;
            }
            lesson.scripts = JSON.stringify(scripts);
        }

        return { plan: cloned, attachedCount };
    }

    function detectPlanIdFromUrl() {
        const m = location.pathname.match(/\/(?:calendar-thematic-planning|lesson-plans|calendar_plans)\/(\d+)/);
        return m ? m[1] : '';
    }

    function openKtpAiWizard() {
        document.getElementById('mesh-ktp-ai-wizard-modal')?.remove();

        let savedIds = [];
        let savedDetails = {};
        try { savedIds = JSON.parse(window.sessionStorage.getItem('MESH_KTP_IDS') || '[]'); } catch {}
        try { savedDetails = JSON.parse(window.sessionStorage.getItem('MESH_KTP_DETAILS') || '{}'); } catch {}

        const urlPlanId = detectPlanIdFromUrl();
        const defaultPlanId = urlPlanId || (savedIds[0] ? String(savedIds[0]) : '');

        const modal = document.createElement('div');
        modal.id = 'mesh-ktp-ai-wizard-modal';
        modal.style.cssText = 'position:fixed;inset:0;z-index:10000003;background:rgba(15,23,42,0.78);backdrop-filter:blur(8px);display:flex;align-items:center;justify-content:center;padding:16px;font:13px/1.45 -apple-system,BlinkMacSystemFont,"SF Pro Text",system-ui,sans-serif;color:#f8fafc;';

        const optionsHtml = savedIds.map(id => {
            const d = savedDetails[id] || {};
            const labelParts = [`ID ${id}`, d.discipline || d.name, d.group].filter(Boolean);
            return `<option value="${escapeHtml(id)}" ${String(id) === defaultPlanId ? 'selected' : ''}>${escapeHtml(labelParts.join(' · '))}</option>`;
        }).join('');

        modal.innerHTML = `
            <div style="width:760px;max-width:96vw;max-height:90vh;background:#1e293b;border:1px solid #334155;border-radius:16px;padding:18px;display:flex;flex-direction:column;gap:12px;box-shadow:0 24px 60px rgba(0,0,0,0.6);overflow:hidden;">
                <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;">
                    <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
                        <strong style="font-size:15px;">🤖 ИИ-мастер КТП и ДЗ (Библиотека МЭШ)</strong>
                        <span style="font-size:10px;font-weight:700;padding:2px 7px;border-radius:999px;background:rgba(245,158,11,0.22);color:#fbbf24;border:1px solid rgba(245,158,11,0.45);">BETA</span>
                        <span id="mesh-wiz-engine" style="font-size:11px;padding:2px 8px;border-radius:999px;background:#334155;color:#cbd5e1;">Определение ИИ...</span>
                    </div>
                    <button type="button" id="mesh-wiz-close" style="background:transparent;border:none;color:#94a3b8;font-size:22px;cursor:pointer;line-height:1;">×</button>
                </div>

                <div style="display:grid;grid-template-columns:1fr 140px auto;gap:8px;align-items:center;">
                    <select id="mesh-wiz-plan-select" style="padding:7px 9px;border-radius:8px;border:1px solid #475569;background:#0f172a;color:#f8fafc;">
                        ${optionsHtml || '<option value="">Список КТП пуст — введите ID вручную</option>'}
                    </select>
                    <input id="mesh-wiz-plan-id" type="text" value="${escapeHtml(defaultPlanId)}" placeholder="ID КТП" style="padding:7px 9px;border-radius:8px;border:1px solid #475569;background:#0f172a;color:#f8fafc;">
                    <button type="button" id="mesh-wiz-load-btn" style="background:#3b82f6;color:#fff;border:none;border-radius:8px;padding:7px 12px;cursor:pointer;font-weight:600;">Загрузить план</button>
                </div>

                <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;">
                    <button type="button" class="mesh-wiz-tab" data-mode="plan" style="background:#4f46e5;color:#fff;border:none;border-radius:8px;padding:6px 12px;cursor:pointer;font-weight:600;">Из открытого КТП</button>
                    <button type="button" class="mesh-wiz-tab" data-mode="topics" style="background:#334155;color:#cbd5e1;border:none;border-radius:8px;padding:6px 12px;cursor:pointer;font-weight:600;">Из списка тем (РПД/Excel)</button>
                    <label style="display:flex;align-items:center;gap:5px;margin-left:auto;cursor:pointer;font-size:12px;">
                        <input id="mesh-wiz-skip-filled" type="checkbox" checked> Пропускать уроки с материалами
                    </label>
                </div>

                <div id="mesh-wiz-topics-box" style="display:none;flex-direction:column;gap:6px;">
                    <textarea id="mesh-wiz-topics-text" rows="4" placeholder="Вставьте темы из РПД/Excel (по одной на строку) — они привяжутся к урокам плана по порядку..." style="width:100%;padding:8px 10px;border-radius:10px;border:1px solid #475569;background:#0f172a;color:#f8fafc;resize:vertical;"></textarea>
                </div>

                <div style="display:flex;gap:14px;align-items:center;flex-wrap:wrap;font-size:12px;background:#0f172a;padding:8px 12px;border-radius:10px;border:1px solid #334155;">
                    <span>Прикреплять материалы в колонки:</span>
                    <label style="display:flex;align-items:center;gap:5px;cursor:pointer;"><input id="mesh-wiz-for-lesson" type="checkbox" checked> К занятию</label>
                    <label style="display:flex;align-items:center;gap:5px;cursor:pointer;"><input id="mesh-wiz-for-home" type="checkbox" checked> На дом (ДЗ)</label>
                    <button type="button" id="mesh-wiz-match-btn" style="margin-left:auto;background:linear-gradient(135deg,#10b981,#059669);color:#fff;border:none;border-radius:8px;padding:7px 14px;cursor:pointer;font-weight:600;">🤖 Подобрать материалы</button>
                    <button type="button" id="mesh-wiz-stop-btn" style="display:none;background:#ef4444;color:#fff;border:none;border-radius:8px;padding:7px 12px;cursor:pointer;font-weight:600;">Остановить</button>
                </div>

                <div id="mesh-wiz-status" style="font-size:12px;color:#94a3b8;">Выберите КТП и нажмите «Загрузить план».</div>

                <div id="mesh-wiz-preview" style="flex:1;min-height:160px;max-height:320px;overflow-y:auto;border:1px solid #334155;border-radius:10px;background:#0f172a;padding:8px;">
                    <div style="color:#64748b;text-align:center;padding:24px;">Список уроков появится после загрузки плана.</div>
                </div>

                <div style="display:flex;justify-content:flex-end;gap:8px;align-items:center;">
                    <button type="button" id="mesh-wiz-cancel" style="background:#334155;color:#fff;border:none;border-radius:8px;padding:8px 14px;cursor:pointer;">Закрыть</button>
                    <button type="button" id="mesh-wiz-save-btn" disabled style="background:#2563eb;color:#fff;border:none;border-radius:8px;padding:8px 16px;cursor:pointer;font-weight:600;opacity:0.5;">💾 Сохранить в КТП</button>
                </div>
            </div>
        `;

        let loadedPlan = null;
        let flatLessons = [];
        let matchedRows = [];
        let activeMode = 'plan';
        let abortController = null;
        const searchCache = new Map();

        const planSelect = modal.querySelector('#mesh-wiz-plan-select');
        const planIdInput = modal.querySelector('#mesh-wiz-plan-id');
        const loadBtn = modal.querySelector('#mesh-wiz-load-btn');
        const matchBtn = modal.querySelector('#mesh-wiz-match-btn');
        const stopBtn = modal.querySelector('#mesh-wiz-stop-btn');
        const saveBtn = modal.querySelector('#mesh-wiz-save-btn');
        const statusEl = modal.querySelector('#mesh-wiz-status');
        const previewEl = modal.querySelector('#mesh-wiz-preview');
        const topicsBox = modal.querySelector('#mesh-wiz-topics-box');
        const topicsText = modal.querySelector('#mesh-wiz-topics-text');
        const engineBadge = modal.querySelector('#mesh-wiz-engine');

        getAiEngineStatus().then(eng => {
            if (eng === 'nano') {
                engineBadge.textContent = 'Gemini Nano';
                engineBadge.style.background = 'rgba(16,185,129,0.22)';
                engineBadge.style.color = '#34d399';
            } else if (eng === 'ollama') {
                engineBadge.textContent = 'Ollama';
                engineBadge.style.background = 'rgba(16,185,129,0.22)';
                engineBadge.style.color = '#34d399';
            } else {
                engineBadge.textContent = 'Умный поиск JS';
            }
        });

        const close = () => {
            abortController?.abort();
            document.removeEventListener('keydown', onEsc);
            modal.remove();
        };
        const onEsc = e => { if (e.key === 'Escape') close(); };
        document.addEventListener('keydown', onEsc);
        modal.onclick = e => { if (e.target === modal) close(); };
        modal.querySelector('#mesh-wiz-close').onclick = close;
        modal.querySelector('#mesh-wiz-cancel').onclick = close;

        planSelect.onchange = () => {
            if (planSelect.value) planIdInput.value = planSelect.value;
        };

        modal.querySelectorAll('.mesh-wiz-tab').forEach(btn => {
            btn.onclick = () => {
                activeMode = btn.dataset.mode;
                modal.querySelectorAll('.mesh-wiz-tab').forEach(b => {
                    const isAct = b === btn;
                    b.style.background = isAct ? '#4f46e5' : '#334155';
                    b.style.color = isAct ? '#fff' : '#cbd5e1';
                });
                topicsBox.style.display = activeMode === 'topics' ? 'flex' : 'none';
            };
        });

        function renderPreview() {
            if (matchedRows.length === 0) {
                previewEl.innerHTML = '<div style="color:#64748b;text-align:center;padding:24px;">Нет уроков для отображения.</div>';
                saveBtn.disabled = true;
                saveBtn.style.opacity = '0.5';
                return;
            }
            const readyCount = matchedRows.filter(r => r.checked && r.material).length;
            saveBtn.disabled = readyCount === 0;
            saveBtn.style.opacity = readyCount > 0 ? '1' : '0.5';

            previewEl.innerHTML = matchedRows.map((row, idx) => {
                const matText = row.material
                    ? `<span style="color:#34d399;font-weight:600;">${escapeHtml(row.material.name)}</span> <span style="font-size:10px;color:#94a3b8;">[${escapeHtml(row.material.type)}]</span>`
                    : `<span style="color:#f59e0b;">Материал не найден</span>`;
                const existingNote = row.scriptsCount > 0 ? ` <span style="font-size:10px;color:#38bdf8;">(уже: ${row.scriptsCount})</span>` : '';
                return `
                    <div data-wiz-row="${idx}" style="display:grid;grid-template-columns:22px 1fr 1fr auto;gap:8px;align-items:center;padding:6px 4px;border-bottom:1px solid rgba(51,65,85,0.6);font-size:12px;">
                        <input type="checkbox" class="mesh-wiz-row-chk" data-idx="${idx}" ${row.checked && row.material ? 'checked' : ''} ${row.material ? '' : 'disabled'}>
                        <div style="overflow:hidden;text-overflow:ellipsis;"><b>${idx + 1}.</b> ${escapeHtml(row.displayName)}${existingNote}</div>
                        <div style="overflow:hidden;text-overflow:ellipsis;">${matText}</div>
                        <div style="display:flex;gap:4px;align-items:center;">
                            <input type="text" class="mesh-wiz-row-q" data-idx="${idx}" value="${escapeHtml(row.lastQuery || '')}" placeholder="Запрос..." style="width:110px;padding:3px 6px;border-radius:6px;border:1px solid #475569;background:#1e293b;color:#f8fafc;font-size:11px;">
                            <button type="button" class="mesh-wiz-row-retry" data-idx="${idx}" title="Переискать" style="background:#334155;color:#fff;border:none;border-radius:6px;padding:3px 7px;cursor:pointer;font-size:11px;">🔄</button>
                        </div>
                    </div>
                `;
            }).join('');

            previewEl.querySelectorAll('.mesh-wiz-row-chk').forEach(chk => {
                chk.onchange = () => {
                    const i = Number(chk.dataset.idx);
                    matchedRows[i].checked = chk.checked;
                    const cnt = matchedRows.filter(r => r.checked && r.material).length;
                    saveBtn.disabled = cnt === 0;
                    saveBtn.style.opacity = cnt > 0 ? '1' : '0.5';
                };
            });

            previewEl.querySelectorAll('.mesh-wiz-row-retry').forEach(btn => {
                btn.onclick = async () => {
                    if (abortController) return;
                    const i = Number(btn.dataset.idx);
                    const qInput = previewEl.querySelector(`.mesh-wiz-row-q[data-idx="${i}"]`);
                    const q = (qInput?.value || matchedRows[i].displayName).trim();
                    btn.disabled = true;
                    const hits = await searchLibraryMaterials(q, searchCache);
                    if (hits.length > 0) {
                        const valid = await validateMaterialUuids(hits.map(h => h.uuid));
                        const best = hits.find(h => valid.has(h.uuid)) || hits[0];
                        matchedRows[i].material = best;
                        matchedRows[i].checked = true;
                        matchedRows[i].lastQuery = q;
                    } else {
                        matchedRows[i].material = null;
                        matchedRows[i].checked = false;
                    }
                    renderPreview();
                };
            });
        }

        loadBtn.onclick = async () => {
            const pid = planIdInput.value.trim();
            if (!pid) {
                statusEl.textContent = 'Введите ID КТП.';
                return;
            }
            if (!/^\d+$/.test(pid)) {
                statusEl.textContent = 'ID КТП должен состоять только из цифр.';
                return;
            }
            loadBtn.disabled = true;
            statusEl.textContent = `Загрузка КТП ${pid}...`;
            try {
                loadedPlan = await loadLessonPlan(pid);
                flatLessons = flattenPlanLessons(loadedPlan);
                matchedRows = flatLessons.map(l => ({
                    ...l,
                    displayName: l.lessonName,
                    material: null,
                    checked: false,
                    lastQuery: cleanTopicForSearch(l.lessonName)[0] || ''
                }));
                statusEl.textContent = `Загружен план «${loadedPlan.name || pid}»: найдено уроков — ${flatLessons.length}.`;
                renderPreview();
            } catch (err) {
                statusEl.textContent = `Ошибка: ${err.message}`;
            } finally {
                loadBtn.disabled = false;
            }
        };

        matchBtn.onclick = async () => {
            if (!loadedPlan) {
                await loadBtn.onclick();
                if (!loadedPlan) return;
            }
            const skipFilled = modal.querySelector('#mesh-wiz-skip-filled').checked;
            const customTopics = activeMode === 'topics'
                ? topicsText.value.split(/\r?\n/).map(s => s.replace(/^\s*\d+[.)\t]\s*/, '').trim()).filter(Boolean)
                : [];

            matchedRows = flatLessons.map((l, idx) => {
                const newName = customTopics[idx] || '';
                return {
                    ...l,
                    newName,
                    displayName: newName || l.lessonName,
                    material: null,
                    checked: false,
                    lastQuery: ''
                };
            });

            const targets = matchedRows.filter(r => !(skipFilled && r.scriptsCount > 0));
            if (targets.length === 0) {
                statusEl.textContent = 'Все уроки уже содержат материалы (снимите галочку пропуска, чтобы обновить).';
                renderPreview();
                return;
            }

            abortController = new AbortController();
            loadBtn.disabled = true;
            matchBtn.style.display = 'none';
            stopBtn.style.display = 'inline-block';
            statusEl.textContent = `Генерация поисковых запросов для ${targets.length} уроков...`;

            try {
                const discipline = loadedPlan.name || savedDetails[loadedPlan.id]?.discipline || '';
                const queriesList = await generateSearchQueriesBatch(
                    targets.map(t => ({ lessonName: t.displayName })),
                    discipline,
                    abortController.signal
                );

                const candidateUuids = [];
                const perRowHits = [];
                for (let i = 0; i < targets.length; i++) {
                    if (abortController.signal.aborted) break;
                    const row = targets[i];
                    const queries = queriesList[i] && queriesList[i].length > 0 ? queriesList[i] : cleanTopicForSearch(row.displayName);
                    statusEl.textContent = `Поиск в Библиотеке МЭШ: ${i + 1} / ${targets.length} — «${row.displayName.slice(0, 40)}»`;
                    let hits = [];
                    let usedQ = queries[0] || row.displayName;
                    for (const q of queries) {
                        if (abortController.signal.aborted) break;
                        const found = await searchLibraryMaterials(q, searchCache);
                        if (found.length > 0) {
                            hits = found;
                            usedQ = q;
                            break;
                        }
                    }
                    row.lastQuery = usedQ;
                    perRowHits.push(hits);
                    hits.forEach(h => candidateUuids.push(h.uuid));
                }

                statusEl.textContent = 'Проверка валидности UUID материалов в МЭШ...';
                const validUuids = await validateMaterialUuids(candidateUuids);

                let matchedCount = 0;
                for (let i = 0; i < targets.length; i++) {
                    const row = targets[i];
                    const hits = (perRowHits[i] || []).filter(h => validUuids.has(h.uuid));
                    if (hits.length > 0) {
                        hits.sort((a, b) => scoreCandidate(row.displayName, discipline, b) - scoreCandidate(row.displayName, discipline, a));
                        row.material = hits[0];
                        row.checked = true;
                        matchedCount++;
                    }
                }
                const wasAborted = abortController.signal.aborted;
                if (!wasAborted) {
                    statusEl.textContent = `Подобрано материалов: ${matchedCount} из ${targets.length}. Проверьте список и нажмите «Сохранить в КТП».`;
                } else {
                    statusEl.textContent = `Подбор остановлен. Успели подобрать: ${matchedCount} из ${targets.length}.`;
                }
                renderPreview();
            } catch (err) {
                statusEl.textContent = `Ошибка подбора: ${err.message}`;
            } finally {
                loadBtn.disabled = false;
                matchBtn.style.display = 'inline-block';
                stopBtn.style.display = 'none';
                abortController = null;
            }
        };

        stopBtn.onclick = () => {
            abortController?.abort();
            statusEl.textContent = 'Подбор остановлен пользователем.';
        };

        saveBtn.onclick = async () => {
            if (!loadedPlan) return;
            const forLesson = modal.querySelector('#mesh-wiz-for-lesson').checked;
            const forHome = modal.querySelector('#mesh-wiz-for-home').checked;
            if (!forLesson && !forHome) {
                statusEl.textContent = 'Выберите хотя бы одну колонку: «К занятию» или «На дом (ДЗ)».';
                return;
            }
            const selected = matchedRows.filter(r => r.checked && r.material);
            if (selected.length === 0) return;

            saveBtn.disabled = true;
            statusEl.textContent = `Сохранение ${selected.length} прикреплений в КТП...`;
            try {
                const { plan: updatedPlan, attachedCount } = mergeMaterialsIntoPlan(
                    loadedPlan,
                    selected.map(r => ({
                        moduleIdx: r.moduleIdx,
                        topicIdx: r.topicIdx,
                        lessonIdx: r.lessonIdx,
                        newName: r.newName,
                        material: r.material,
                        forLesson,
                        forHome
                    }))
                );
                await saveLessonPlan(updatedPlan);
                loadedPlan = updatedPlan;
                flatLessons = flattenPlanLessons(loadedPlan);
                const countByPos = new Map(flatLessons.map(l => [`${l.moduleIdx}:${l.topicIdx}:${l.lessonIdx}`, l.scriptsCount]));
                matchedRows.forEach(r => {
                    const nextCnt = countByPos.get(`${r.moduleIdx}:${r.topicIdx}:${lKey(r)}`);
                    if (nextCnt !== undefined) r.scriptsCount = nextCnt;
                });
                renderPreview();
                statusEl.textContent = `✅ Готово! В КТП сохранено материалов: ${attachedCount}. Не забудьте нажать «Пересчитать» / «Опубликовать» в МЭШ.`;
            } catch (err) {
                statusEl.textContent = `Ошибка сохранения: ${err.message}`;
                saveBtn.disabled = false;
            }
        };

        function lKey(r) {
            return r.lessonIdx;
        }

        document.body.appendChild(modal);
    }

    window.MeshKtpAiWizard = {
        open: openKtpAiWizard,
        cleanTopicForSearch,
        scoreCandidate,
        mergeMaterialsIntoPlan,
        loadLessonPlan,
        saveLessonPlan,
        searchLibraryMaterials,
        validateMaterialUuids,
        generateSearchQueriesBatch,
        flattenPlanLessons
    };
})();
