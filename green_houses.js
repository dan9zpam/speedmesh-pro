(function() {
    if (window.MeshGreenHouses) return;

    const AUTO_COOLDOWN_MS = 10 * 60 * 1000;
    let isRunning = false;

    function readCookie(name) {
        const prefix = `${name}=`;
        const parts = String(document.cookie || '').split('; ');
        for (const p of parts) {
            if (p.startsWith(prefix)) return decodeURIComponent(p.slice(prefix.length));
        }
        return '';
    }

    function getAuthHeaders() {
        let stolen = {};
        try {
            const raw = window.sessionStorage.getItem('MESH_AUTH_HEADERS') || window.sessionStorage.getItem('MESH_KTP_HEADERS');
            if (raw) stolen = JSON.parse(raw);
        } catch {}

        const headers = {
            'Accept': 'application/json',
            'Content-Type': 'application/json',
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
        return headers;
    }

    function getTeacherId() {
        const headers = getAuthHeaders();
        const raw = headers['Profile-Id'] || headers['profile-id'] || (typeof localStorage !== 'undefined' && localStorage.getItem('MES_API_PROFILE_ID')) || readCookie('profile_id');
        const num = Number(raw);
        return Number.isFinite(num) && num > 0 ? num : null;
    }

    function formatRuDate(isoDate) {
        const raw = String(isoDate || '').trim();
        if (/^\d{2}\.\d{2}\.\d{4}$/.test(raw)) return raw;
        const m = raw.match(/^(\d{4})-(\d{2})-(\d{2})/);
        if (m) return `${m[3]}.${m[2]}.${m[1]}`;
        const d = new Date();
        const dd = String(d.getDate()).padStart(2, '0');
        const mm = String(d.getMonth() + 1).padStart(2, '0');
        return `${dd}.${mm}.${d.getFullYear()}`;
    }

    function getIsoDateOffset(daysOffset = 0) {
        const d = new Date(Date.now() + daysOffset * 86400000);
        const y = d.getFullYear();
        const m = String(d.getMonth() + 1).padStart(2, '0');
        const day = String(d.getDate()).padStart(2, '0');
        return `${y}-${m}-${day}`;
    }

    function hasExistingHomework(lesson) {
        if (!lesson) return false;
        if (lesson.has_homework === true) return true;
        if (Array.isArray(lesson.homeworks_to_verify) && lesson.homeworks_to_verify.length > 0) return true;
        if (Array.isArray(lesson.homeworks) && lesson.homeworks.length > 0) return true;
        if (lesson.homework_status === 'SUCCESS-Home' || lesson.status === 'SUCCESS-Home') return true;
        return false;
    }

    function selectLessonsNeedingHomework(items) {
        const list = Array.isArray(items) ? items : [];
        const seenPairs = new Set();
        const selected = [];

        for (const item of list) {
            if (!item || hasExistingHomework(item)) continue;
            const dateStr = String(item.date || item.start_date || item.lesson_date || '').slice(0, 10);
            const groupId = item.group_id ?? item.group?.id ?? '';
            const subjectId = item.subject_id ?? item.subject?.id ?? '';
            const pairKey = `${dateStr}|${groupId}|${subjectId}`;
            if (dateStr && groupId !== '' && subjectId !== '') {
                if (seenPairs.has(pairKey)) continue;
                seenPairs.add(pairKey);
            }
            selected.push(item);
        }
        return selected;
    }

    function extractExistingLessonMaterial(lesson) {
        const mats = Array.isArray(lesson?.materials) ? lesson.materials : [];
        for (const m of mats) {
            if (m && m.uuid) {
                return {
                    uuid: m.uuid,
                    original_uuid: m.original_uuid || m.uuid,
                    name: m.name || m.title || 'Материал КТП',
                    type: m.type || 'LessonTemplate'
                };
            }
        }
        if (typeof lesson?.scripts === 'string' && lesson.scripts.trim()) {
            try {
                const parsed = JSON.parse(lesson.scripts);
                if (Array.isArray(parsed) && parsed[0]?.uuid) {
                    return {
                        uuid: parsed[0].uuid,
                        original_uuid: parsed[0].original_uuid || parsed[0].uuid,
                        name: parsed[0].name || 'Материал КТП',
                        type: parsed[0].type || 'LessonTemplate'
                    };
                }
            } catch {}
        }
        return null;
    }

    async function findMaterialForLesson(lesson, cache = new Map()) {
        const existing = extractExistingLessonMaterial(lesson);
        if (existing) return existing;

        const topic = String(lesson?.topic || lesson?.lesson_name || lesson?.subject_name || lesson?.name || '').trim();
        if (!topic) return null;
        const discipline = String(lesson?.subject_name || lesson?.subject?.name || '').trim();

        const wiz = window.MeshKtpAiWizard;
        if (!wiz) return null;

        const queriesList = await wiz.generateSearchQueriesBatch([{ lessonName: topic }], discipline);
        const queries = (queriesList && queriesList[0] && queriesList[0].length > 0)
            ? queriesList[0]
            : wiz.cleanTopicForSearch(topic);

        let hits = [];
        for (const q of queries) {
            const found = await wiz.searchLibraryMaterials(q, cache);
            if (found.length > 0) {
                hits = found;
                break;
            }
        }
        if (hits.length === 0) return null;

        const validSet = await wiz.validateMaterialUuids(hits.map(h => h.uuid));
        const validHits = hits.filter(h => validSet.has(h.uuid));
        if (validHits.length === 0) return null;

        validHits.sort((a, b) => wiz.scoreCandidate(topic, discipline, b) - wiz.scoreCandidate(topic, discipline, a));
        return validHits[0];
    }

    async function fetchGroupStudentIds(groupId, cache = new Map()) {
        if (!groupId) return [];
        if (cache.has(groupId)) return cache.get(groupId);
        try {
            const res = await fetch(`https://school.mos.ru/api/profeducation/core/teacher/v1/groups/${encodeURIComponent(groupId)}/students`, {
                method: 'GET',
                headers: getAuthHeaders(),
                credentials: 'include'
            });
            if (!res.ok) {
                cache.set(groupId, []);
                return [];
            }
            const data = await res.json();
            const arr = Array.isArray(data) ? data : (data?.items || data?.data || []);
            const ids = arr.map(s => s?.id).filter(Boolean);
            cache.set(groupId, ids);
            return ids;
        } catch {
            cache.set(groupId, []);
            return [];
        }
    }

    async function createHomeworkViaApi({ lesson, teacherId, material, prevDateRu, targetDateRu, studentIds }) {
        const headers = getAuthHeaders();
        const groupId = lesson.group_id ?? lesson.group?.id;
        const subjectId = lesson.subject_id ?? lesson.subject?.id;
        const resolvedTeacherId = teacherId || lesson.teacher_id || getTeacherId();

        const dataPayload = JSON.stringify({
            material_ids: material?.uuid ? [material.uuid] : [],
            materialObj: material ? [material] : []
        });

        const payload = {
            group_id: groupId,
            teacher_id: resolvedTeacherId,
            subject_id: subjectId,
            date_assigned_on: prevDateRu,
            date_prepared_for: targetDateRu,
            homework_entries: [{
                description: 'Материал к изучению',
                duration: 15,
                student_ids: Array.isArray(studentIds) ? studentIds : [],
                attachment_ids: [],
                attachments: [],
                scripts: null,
                data: dataPayload
            }]
        };

        const res = await fetch('https://school.mos.ru/api/profeducation/core/teacher/v1/homeworks', {
            method: 'POST',
            headers,
            credentials: 'include',
            body: JSON.stringify(payload)
        });
        if (!res.ok) {
            const errTxt = await res.text().catch(() => '');
            throw new Error(`HTTP ${res.status}: ${errTxt.slice(0, 160)}`);
        }
        return await res.json().catch(() => ({ ok: true }));
    }

    async function fetchWeekSchedule() {
        const from = getIsoDateOffset(0);
        const to = getIsoDateOffset(6);
        const url = `https://school.mos.ru/api/profeducation/core/teacher/v1/schedule_items?from=${from}&to=${to}`;
        const res = await fetch(url, {
            method: 'GET',
            headers: getAuthHeaders(),
            credentials: 'include'
        });
        if (!res.ok) return [];
        const data = await res.json();
        return Array.isArray(data) ? data : (data?.items || data?.data || data?.payload || []);
    }

    function readLocalStorageAsync(keys) {
        return new Promise(resolve => {
            if (typeof chrome === 'undefined' || !chrome.storage?.local) return resolve({});
            chrome.storage.local.get(keys, data => resolve(data || {}));
        });
    }

    function writeLocalStorageAsync(obj) {
        return new Promise(resolve => {
            if (typeof chrome === 'undefined' || !chrome.storage?.local) return resolve();
            chrome.storage.local.set(obj, () => resolve());
        });
    }

    async function runGreenHouses({ auto = false, scheduleItems = null } = {}) {
        if (isRunning) return { skipped: true, reason: 'already_running', created: 0, errors: 0 };
        isRunning = true;

        let task = null;
        try {
            if (auto) {
                const store = await readLocalStorageAsync(['meshGreenHousesLastAuto', 'meshKtpRecalcPending']);
                const lastAuto = Number(store.meshGreenHousesLastAuto || 0);
                const ktpPending = Number(store.meshKtpRecalcPending || 0);
                if (!ktpPending && lastAuto && (Date.now() - lastAuto < AUTO_COOLDOWN_MS)) {
                    return { skipped: true, reason: 'cooldown', created: 0, errors: 0 };
                }
            }

            const items = Array.isArray(scheduleItems) ? scheduleItems : await fetchWeekSchedule();
            const targets = selectLessonsNeedingHomework(items);

            if (targets.length === 0) {
                await writeLocalStorageAsync({ meshGreenHousesLastAuto: Date.now(), meshKtpRecalcPending: 0 });
                return { created: 0, skipped: items.length, errors: 0, details: [] };
            }

            task = window.MeshTasks?.start?.({
                title: 'Зелёные домики (ДЗ из Библиотеки)',
                total: targets.length,
                cancellable: true
            }) || null;

            const searchCache = new Map();
            const studentsCache = new Map();
            const teacherId = getTeacherId();
            let created = 0;
            let errors = 0;
            const details = [];

            for (let i = 0; i < targets.length; i++) {
                if (task?.cancelled) break;
                const lesson = targets[i];
                const label = lesson.subject_name || lesson.topic || `Урок ${i + 1}`;
                task?.update?.({ current: i, message: `Подбор ДЗ: ${label}` });

                try {
                    const material = await findMaterialForLesson(lesson, searchCache);
                    const groupId = lesson.group_id ?? lesson.group?.id;
                    const studentIds = Array.isArray(lesson.student_ids)
                        ? lesson.student_ids
                        : await fetchGroupStudentIds(groupId, studentsCache);
                    const targetDateRu = formatRuDate(lesson.date || lesson.start_date || getIsoDateOffset(0));
                    const prevDateRu = formatRuDate(lesson.prev_date || lesson.assigned_on || getIsoDateOffset(0));

                    await createHomeworkViaApi({
                        lesson,
                        teacherId,
                        material,
                        prevDateRu,
                        targetDateRu,
                        studentIds
                    });
                    created++;
                    details.push({
                        subject: label,
                        date: targetDateRu,
                        material: material ? material.name : 'без материала (текст)'
                    });
                } catch (err) {
                    errors++;
                    details.push({ subject: label, error: err.message });
                }
                task?.update?.({ current: i + 1, message: `Выдано: ${created}, ошибок: ${errors}` });
            }

            await writeLocalStorageAsync({ meshGreenHousesLastAuto: Date.now(), meshKtpRecalcPending: 0 });
            task?.finish?.(errors > 0 && created === 0 ? 'error' : 'done', `Выдано ДЗ: ${created}. Ошибок: ${errors}.`);
            return { created, errors, skipped: items.length - targets.length, details };
        } finally {
            isRunning = false;
        }
    }

    function initAutoTriggers() {
        if (typeof location === 'undefined' || !location.pathname.includes('/spo')) return;
        const triggerIfEnabled = () => {
            if (typeof chrome === 'undefined' || !chrome.storage?.sync) return;
            chrome.storage.sync.get(['autoGreenHouses'], (data) => {
                if (data?.autoGreenHouses === false) return;
                runGreenHouses({ auto: true }).catch(() => {});
            });
        };

        setTimeout(triggerIfEnabled, 2500);
        window.addEventListener('speedmesh:ktpUpdated', () => {
            runGreenHouses({ auto: false }).catch(() => {});
        });
    }

    initAutoTriggers();

    window.MeshGreenHouses = {
        run: runGreenHouses,
        selectLessonsNeedingHomework,
        findMaterialForLesson,
        createHomeworkViaApi,
        formatRuDate,
        getTeacherId
    };
})();
