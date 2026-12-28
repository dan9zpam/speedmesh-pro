console.log("⚡ MESH Core Pro: Модуль Оценок (v15.1 - Strict URL Lock & Sniper)");

const SELECTORS = { tableRows: 'tr, [role="row"], .Dnevnik-grid-row' };

try {
    const s = document.createElement('script');
    s.src = chrome.runtime.getURL('interceptor.js');
    s.onload = function() { this.remove(); };
    (document.head || document.documentElement).appendChild(s);
} catch (e) {}

let extSettings = { autoGrader: true, highlightGrades: true };
let isRobotActive = false;
let globalGradeMode = "AUTO";
let isColumnPickerActive = false;
let isBatchDeleteMode = false;
const batchDeleteSelected = new Set();
let meshAbortProcess = false; 
const cellStylesCache = new WeakMap(); 
let undoHistoryStack = []; 
const MARK_CELL_SEL = '[data-test-component*="markCell"], [data-test-id*="markCell"]';
function findMarkCellNode(el) {
    if (!el) return null;
    if (el.hasAttribute?.('data-test-component') && String(el.getAttribute('data-test-component')).includes('markCell')) return el;
    if (el.hasAttribute?.('data-test-id') && String(el.getAttribute('data-test-id')).includes('markCell')) return el;
    return el.querySelector?.(MARK_CELL_SEL) || null;
}
function getMarkCellAttr(el) {
    const node = findMarkCellNode(el);
    if (!node) return null;
    return node.getAttribute('data-test-component') || node.getAttribute('data-test-id') || null;
}
function isInternalMarkAttr(attr) {
    return Boolean(attr && /_internalMark\b/i.test(attr));
}
function isItogCell(cell) {
    if (!cell) return false;
    const attr = getMarkCellAttr(cell);
    if (isInternalMarkAttr(attr)) return true;
    const td = cell.closest?.('td, [role="gridcell"]') || cell;
    const rect = td.getBoundingClientRect?.();
    if (!rect || rect.width === 0) return false;
    const cx = rect.left + rect.width / 2;
    const cache = window.currentHeaderCache || [];
    const cached = cache.find(h => cx >= h.left && cx <= h.right);
    if (cached && /итог/i.test(cached.text) && !/ср\.?\s*балл/i.test(cached.text)) return true;
    const ths = Array.from(document.querySelectorAll('thead th, thead [role="columnheader"]'));
    return ths.some(th => {
        const r = th.getBoundingClientRect?.();
        if (!r || r.width === 0 || cx < r.left || cx > r.right) return false;
        const t = (th.textContent || '').trim();
        return /итог/i.test(t) && !/ср\.?\s*балл/i.test(t);
    });
}
function getCurrentJournalGroupId() {
    const m = String(location?.pathname || '').match(/\/journal\/[^/]+\/(\d+)/);
    return m ? m[1] : null;
}
async function getCurrentJournalGroupInfo() {
    const groupId = getCurrentJournalGroupId();
    if (!groupId) return null;
    try {
        const cached = window.sessionStorage.getItem(`MESH_JOURNAL_GROUP_INFO_${groupId}`);
        if (cached) return JSON.parse(cached);
    } catch {}
    try {
        const groups = JSON.parse(window.sessionStorage.getItem('MESH_MENTOR_GROUPS') || '[]');
        const found = Array.isArray(groups) ? groups.find(g => String(g.id) === String(groupId)) : null;
        if (found) {
            const info = {
                id: found.id,
                subject_id: found.subject_id ?? null,
                parent_subject_id: found.parent_subject_id ?? null,
                knowledge_field_id: found.knowledge_field_id ?? null,
                academic_year_id: found.academic_year_id ?? null
            };
            try { window.sessionStorage.setItem(`MESH_JOURNAL_GROUP_INFO_${groupId}`, JSON.stringify(info)); } catch {}
            return info;
        }
    } catch {}
    const { aupd_token, profile_id } = getMeshAuthHeaders();
    if (!aupd_token || !profile_id) return null;
    try {
        const res = await fetch(`https://school.mos.ru/api/profeducation/plan/teacher/v1/groups?group_ids=${encodeURIComponent(groupId)}&with_periods_schedule_id=true`, {
            headers: buildMeshRequestHeaders(),
            credentials: 'include'
        });
        if (!res.ok) return null;
        const data = await res.json();
        const g = Array.isArray(data) ? data[0] : (data?.payload?.[0] || data?.items?.[0] || data);
        if (g && g.id) {
            const info = {
                id: g.id,
                subject_id: g.subject_id ?? null,
                parent_subject_id: g.parent_subject_id ?? null,
                knowledge_field_id: g.knowledge_field_id ?? null,
                academic_year_id: g.academic_year_id ?? null
            };
            try { window.sessionStorage.setItem(`MESH_JOURNAL_GROUP_INFO_${groupId}`, JSON.stringify(info)); } catch {}
            return info;
        }
    } catch {}
    return null;
}

let initInterval = setInterval(() => {
    if (document.body) {
        clearInterval(initInterval);
        injectMainCSS();
        chrome.storage.sync.get(null, (data) => {
            if (data) {
                if (data.autoGrader !== undefined) extSettings.autoGrader = data.autoGrader;
                if (data.highlightGrades !== undefined) extSettings.highlightGrades = data.highlightGrades;
            }
            if (extSettings.highlightGrades) colorizeAverageGrades();
            else clearColoredAverageGrades();
        });
        
        let speedmeshDebounceTimer = null;
        let globalObserver;
        const observePage = () => globalObserver.observe(document.body, { childList: true, subtree: true, characterData: true });
        const safeRun = (fn) => {
            try { fn(); } catch (err) { console.error('Speedmesh:', err); }
        };
        const triggerSpeedmeshUpdate = () => {
            globalObserver.disconnect();
            try {
                if (!isRobotActive) {
                    if (window.location.href.includes('/journal') && isAbsenceModeActive()) {
                        safeRun(removePhantomsAndPanel);
                        safeRun(colorizeAverageGrades);
                        safeRun(renameJournalTab);
                        return;
                    }
                    safeRun(runCoreLogic);
                    safeRun(colorizeAverageGrades);
                    safeRun(highlightLowGradeCountStudents);
                    safeRun(renameJournalTab);
                    safeRun(scanMissingGradesOnJournal);
                    safeRun(() => document.dispatchEvent(new CustomEvent('SpeedmeshDOMReady')));
                }
            } finally { observePage(); }
        };

        globalObserver = new MutationObserver((records) => {
            // Widget clocks, progress indicators, and pure sidebar/header chrome mutations must not rescan the journal.
            const onJournal = Boolean(window.location?.pathname?.includes('/journal'));
            const isIgnored = node => {
                const element = node.nodeType === 1 ? node : node.parentElement;
                if (!element) return false;
                if (element.closest('[id^="mesh-"], [id^="speedmesh-"], .mesh-phantom-grade, .mesh-low-marks-badge, .api-success-badge, .api-error-badge')) return true;
                if (onJournal && element.closest('nav, aside, header') && !element.closest('table, [role="grid"]') && !element.querySelector?.('table, [data-test-component*="markCell"], [data-test-id*="markCell"]')) {
                    return true;
                }
                return false;
            };
            if (records.every(record => isIgnored(record.target) ||
                (record.type === 'childList' && [...record.addedNodes, ...record.removedNodes].length > 0 &&
                [...record.addedNodes, ...record.removedNodes].every(isIgnored)))) return;
            // Throttle: continuous page mutations must not postpone updates forever.
            if (speedmeshDebounceTimer) return;
            speedmeshDebounceTimer = setTimeout(() => {
                speedmeshDebounceTimer = null;
                triggerSpeedmeshUpdate();
            }, 350);
        });
        observePage();
        // Old versions persisted automatic POST retries across reloads. Never replay them.
        sessionStorage.removeItem('SPEEDMESH_PENDING_GRADES');
        let currentRoute = location.href;
        setInterval(() => {
            if (document.hidden || location.href === currentRoute) return;
            currentRoute = location.href;
            if (isRobotActive) meshAbortProcess = true;
            removePhantomsAndPanel();
            triggerSpeedmeshUpdate();
        }, 300);
        triggerSpeedmeshUpdate();
        chrome.storage.onChanged?.addListener((changes, area) => {
            if (area !== 'sync') return;
            if (changes.autoGrader) {
                extSettings.autoGrader = changes.autoGrader.newValue !== false;
                if (!extSettings.autoGrader) { meshAbortProcess = true; removePhantomsAndPanel(); }
            }
            if (changes.highlightGrades) {
                extSettings.highlightGrades = changes.highlightGrades.newValue !== false;
                if (extSettings.highlightGrades) colorizeAverageGrades();
                else clearColoredAverageGrades();
            }
        });
    }
}, 50);

chrome.runtime.onMessage.addListener((req, sender, sendResponse) => {
    if (req.action === "updateSettings") {
        extSettings = { ...extSettings, ...req.settings };
        if (extSettings.autoGrader === false) { meshAbortProcess = true; removePhantomsAndPanel(); }
        if (req.settings && req.settings.highlightGrades !== undefined) {
            if (req.settings.highlightGrades) colorizeAverageGrades();
            else clearColoredAverageGrades();
        }
    }
    if (req.action === "rollbackData") {
        localStorage.removeItem('MESH_ACHIEVEMENTS_PRO');
        localStorage.removeItem('MESH_ARCHITECT_RULES');
    }
    if (req.action === "buildChart") {
        showPerformanceChartModal();
    }
    if (req.action === "collectDiagnostics") {
        sendResponse?.({
            version: chrome.runtime.getManifest?.().version || '3.9.0',
            route: location.pathname.replace(/\d+/g, ':id'),
            selectors: {
                table: document.querySelectorAll('table').length,
                markCellById: document.querySelectorAll('[data-test-id*="markCell"]').length,
                markCellByComp: document.querySelectorAll('[data-test-component*="markCell"]').length,
                bottomDock: Boolean(document.getElementById('mesh-bottom-dock')),
                taskCenter: Boolean(document.getElementById('mesh-task-center')),
                controlPanelMode: Boolean(document.querySelector('[data-test-id="JournalControlPanelMode"]'))
            }
        });
    }
});

document.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        if (undoHistoryStack.length > 0 && !isRobotActive) {
            e.preventDefault();
            let lastAction = undoHistoryStack[undoHistoryStack.length - 1]; 
            executeUndoDelete(lastAction.id, lastAction.badge, lastAction.cell);
        }
    }
});

document.addEventListener('click', (e) => {
    if (isRobotActive || e.target?.closest?.('.mesh-low-marks-badge, #mesh-low-marks-popover')) return;

    const cell = e.target.closest('td, th, [role="gridcell"], [role="rowheader"]');
    
    // --- ВЫДЕЛЕНИЕ ПО ФИО (ЛАЗЕР) ---
    if (cell && !e.altKey) {
        const text = cell.innerText.trim();
        if (/^(?:\d+\s+)?[А-ЯЁ][а-яё\-]+\s+[А-ЯЁ][а-яё\-]+/.test(text) && !text.includes('Тема') && !text.includes('Итог')) {
            e.preventDefault(); 
            e.stopPropagation();

            let rect = cell.getBoundingClientRect();
            let centerY = rect.top + rect.height / 2;

            let allPhantoms = Array.from(document.querySelectorAll('.mesh-phantom-grade'));
            
            let rowPhantoms = allPhantoms.filter(ph => {
                let pr = ph.getBoundingClientRect();
                return Math.abs((pr.top + pr.height / 2) - centerY) < 5; 
            });

            if (rowPhantoms.length === 0) return;

            let leftBound = rect.right;
            let rightBound = window.innerWidth;
            
            let visiblePhantoms = rowPhantoms.filter(ph => {
                let pr = ph.getBoundingClientRect();
                return pr.left >= leftBound && pr.right <= rightBound;
            });

            visiblePhantoms.sort((a, b) => a.getBoundingClientRect().left - b.getBoundingClientRect().left);

            if (visiblePhantoms.length === 0) return;

            let allCells = Array.from(document.querySelectorAll('td, [role="gridcell"]')).filter(c => {
                let r = c.getBoundingClientRect();
                return r.width > 0 && Math.abs((r.top + r.height / 2) - centerY) < 5 && r.left >= leftBound && r.right <= rightBound;
            });
            allCells.sort((a, b) => a.getBoundingClientRect().left - b.getBoundingClientRect().left);

            let rightLimitX = rightBound; 
            
            for (let c of allCells) {
                let bgNode = c.querySelector('div') || c;
                let bg = window.getComputedStyle(bgNode).backgroundColor;
                if (bg === 'rgba(0, 0, 0, 0)' || bg === 'transparent') {
                    bg = window.getComputedStyle(c).backgroundColor;
                }
                let m = bg.match(/^rgba?\((\d+),\s*(\d+),\s*(\d+)/);
                if (m) {
                    let r = parseInt(m[1]), g = parseInt(m[2]), b = parseInt(m[3]);
                    if (r > 220 && g > 220 && b < 200) {
                        rightLimitX = c.getBoundingClientRect().right; 
                        break;
                    }
                }
            }

            let validPhantoms = visiblePhantoms.filter(ph => ph.getBoundingClientRect().left <= rightLimitX);

            let targetPhantoms = validPhantoms.slice(-5);
            if (targetPhantoms.length === 0) return;

            const allActive = targetPhantoms.every(ph => ph.dataset.active === 'true');
            
            let gradeRow = targetPhantoms[0].closest('tr, [role="row"]');
            let suggested = gradeRow ? Math.round(getSuggestedFromRow(gradeRow)) : 5;
            if (suggested < 2) suggested = 2; if (suggested > 5) suggested = 5;

            targetPhantoms.forEach(ph => {
                ph.dataset.active = allActive ? 'false' : 'true';
                if (ph.dataset.active === 'true') {
                    ph.dataset.grade = globalGradeMode === "AUTO" ? suggested.toString() : globalGradeMode;
                }
                updatePhantomVisuals(ph, ph.parentElement);
            });
            
            let activeCount = document.querySelectorAll('.mesh-phantom-grade[data-active="true"]').length;
            drawRobotPanel(activeCount);
            return;
        }
    }

    // --- УДАЛЕНИЕ ОЦЕНКИ (ALT+CLICK) ---
    if (e.altKey) {
        let cellAlt = e.target.closest(MARK_CELL_SEL);
        if (cellAlt) {
            e.preventDefault(); e.stopPropagation();
            let attr = getMarkCellAttr(cellAlt);
            let parts = attr.replace('markCell-', '').split('_');
            const studentId = parts[0]; const lessonId = parts[1];
            let map = JSON.parse(window.sessionStorage.getItem('MESH_MARKS_MAP') || '{}');
            let markId = map[`${studentId}_${lessonId}`];
            
            if (markId) {
                let visualTarget = cellAlt.querySelector('div, span, p') || cellAlt;
                executeUndoDelete(markId, visualTarget, cellAlt);
            } else {
                alert("🕵️‍♂️ ID этой оценки не найден в кэше браузера.\nПожалуйста, удалите её штатным способом МЭШ.");
            }
        }
    }
}, true);

let skipDeleteConfirm = false;
try {
    chrome.storage.local.get(['meshSkipDeleteConfirm'], (res) => {
        if (res && res.meshSkipDeleteConfirm === true) skipDeleteConfirm = true;
    });
    chrome.storage.onChanged?.addListener((changes, area) => {
        if (area === 'local' && changes.meshSkipDeleteConfirm) {
            skipDeleteConfirm = changes.meshSkipDeleteConfirm.newValue === true;
        }
    });
} catch {}

function showToast(message) {
    if (!document.body) return;
    const prev = document.getElementById('mesh-speed-toast');
    if (prev) prev.remove();
    const toast = document.createElement('div');
    toast.id = 'mesh-speed-toast';
    toast.textContent = String(message || '');
    toast.style.cssText = 'position:fixed;bottom:24px;right:24px;z-index:2147483647;padding:10px 14px;border-radius:12px;background:var(--mesh-tc-glass-bg,rgba(24,24,30,0.94));color:var(--mesh-tc-text,#f8fafc);border:1px solid var(--mesh-tc-glass-border,rgba(148,163,184,0.3));box-shadow:0 12px 30px rgba(0,0,0,0.4);font:13px/1.35 -apple-system,BlinkMacSystemFont,"SF Pro Text",sans-serif;pointer-events:none;';
    document.body.appendChild(toast);
    setTimeout(() => { if (toast.parentNode) toast.remove(); }, 3000);
}

function getMeshAuthHeaders() {
    const tk = document.cookie.match(/(?:^|; )aupd_token=([^;]*)/);
    const pr = document.cookie.match(/(?:^|; )profile_id=([^;]*)/);
    let aupd_token = tk ? decodeURIComponent(tk[1]) : null;
    let profile_id = pr ? decodeURIComponent(pr[1]) : null;
    if (!aupd_token || !profile_id) {
        try {
            const stolen = JSON.parse(window.sessionStorage.getItem('MESH_AUTH_HEADERS') || '{}');
            const auth = stolen['Authorization'] || stolen['authorization'] || '';
            if (!aupd_token && auth) aupd_token = auth.replace(/^Bearer\s+/i, '').trim();
            if (!profile_id) profile_id = stolen['Profile-Id'] || stolen['profile-id'] || stolen['Profile-id'] || null;
        } catch {}
    }
    return { aupd_token, profile_id };
}

function buildMeshRequestHeaders() {
    let stolen = {};
    try {
        const parsed = JSON.parse(window.sessionStorage.getItem('MESH_AUTH_HEADERS') || '{}');
        if (parsed && typeof parsed === 'object') stolen = parsed;
    } catch {}
    const { aupd_token, profile_id } = getMeshAuthHeaders();
    const headers = { ...stolen };
    delete headers.authorization;
    delete headers['profile-id'];
    delete headers['Profile-id'];
    headers["Accept"] = "application/json";
    headers["x-mes-subsystem"] = headers["x-mes-subsystem"] || "journalw";
    if (aupd_token) headers["Authorization"] = `Bearer ${aupd_token}`;
    if (profile_id) headers["Profile-Id"] = String(profile_id);
    return headers;
}

function confirmDeleteGrade({ studentName = '', gradeText = '' } = {}) {
    if (skipDeleteConfirm) return Promise.resolve(true);
    const existing = document.getElementById('mesh-delete-confirm-modal');
    if (existing) existing.remove();

    return new Promise((resolve) => {
        const overlay = document.createElement('div');
        overlay.id = 'mesh-delete-confirm-modal';
        overlay.style.cssText = 'position:fixed;inset:0;z-index:2147483647;background:rgba(0,0,0,0.45);display:flex;align-items:center;justify-content:center;backdrop-filter:blur(4px);font:13px/1.4 -apple-system,BlinkMacSystemFont,"SF Pro Text",sans-serif;';

        const card = document.createElement('div');
        card.style.cssText = 'width:310px;max-width:92vw;padding:16px 18px;border-radius:16px;background:var(--mesh-tc-glass-bg,rgba(24,24,30,0.94));color:var(--mesh-tc-text,#f8fafc);border:1px solid var(--mesh-tc-glass-border,rgba(148,163,184,0.25));box-shadow:0 20px 50px rgba(0,0,0,0.45);display:flex;flex-direction:column;gap:10px;';

        const title = document.createElement('div');
        title.style.cssText = 'font-weight:700;font-size:14px;';
        title.textContent = 'Удалить оценку?';

        const info = document.createElement('div');
        info.style.cssText = 'font-size:12px;color:var(--mesh-tc-muted,#cbd5e1);';
        const parts = [studentName, gradeText ? `оценка «${gradeText}»` : ''].filter(Boolean);
        info.textContent = parts.length ? parts.join(' · ') : 'Выбранная оценка будет удалена из журнала МЭШ.';

        const label = document.createElement('label');
        label.style.cssText = 'display:flex;align-items:center;gap:7px;font-size:12px;cursor:pointer;user-select:none;color:var(--mesh-tc-muted,#cbd5e1);';
        const cb = document.createElement('input');
        cb.type = 'checkbox';
        cb.id = 'mesh-del-skip-confirm';
        const cbText = document.createElement('span');
        cbText.textContent = 'Больше не спрашивать';
        label.append(cb, cbText);

        const actions = document.createElement('div');
        actions.style.cssText = 'display:flex;gap:8px;justify-content:flex-end;margin-top:4px;';
        const cancelBtn = document.createElement('button');
        cancelBtn.type = 'button';
        cancelBtn.id = 'mesh-del-confirm-cancel';
        cancelBtn.textContent = 'Отмена';
        cancelBtn.style.cssText = 'padding:6px 12px;border-radius:10px;border:1px solid var(--mesh-tc-glass-border,rgba(148,163,184,0.3));background:transparent;color:var(--mesh-tc-text,#f8fafc);cursor:pointer;font:inherit;font-weight:600;';
        const okBtn = document.createElement('button');
        okBtn.type = 'button';
        okBtn.id = 'mesh-del-confirm-ok';
        okBtn.textContent = 'Удалить';
        okBtn.style.cssText = 'padding:6px 13px;border-radius:10px;border:none;background:#dc2626;color:#fff;cursor:pointer;font:inherit;font-weight:600;';
        actions.append(cancelBtn, okBtn);

        card.append(title, info, label, actions);
        overlay.append(card);
        document.body.append(overlay);

        const finish = (confirmed) => {
            document.removeEventListener('keydown', onKey);
            overlay.remove();
            if (confirmed && cb.checked) {
                skipDeleteConfirm = true;
                try { chrome.storage.local.set({ meshSkipDeleteConfirm: true }); } catch {}
            }
            resolve(confirmed);
        };
        const onKey = (ev) => {
            if (ev.key === 'Escape') { ev.preventDefault(); finish(false); }
            if (ev.key === 'Enter') { ev.preventDefault(); finish(true); }
        };
        document.addEventListener('keydown', onKey);
        cancelBtn.onclick = () => finish(false);
        okBtn.onclick = () => finish(true);
        overlay.addEventListener('mousedown', (ev) => { if (ev.target === overlay) finish(false); });
        okBtn.focus();
    });
}

async function resolveMarkIdForCell(studentId, lessonId, cell) {
    const attr = getMarkCellAttr(cell);
    const isInternal = isInternalMarkAttr(attr);
    const key = `${studentId}_${lessonId}`;
    const storageKey = isInternal ? 'MESH_INTERNAL_MARKS_MAP' : 'MESH_MARKS_MAP';
    try {
        const map = JSON.parse(window.sessionStorage.getItem(storageKey) || '{}');
        if (map[key]) return { markId: map[key], mapKey: key, isInternalMark: isInternal };
    } catch {}
    const fromStack = undoHistoryStack.slice().reverse().find(item => item.cell === cell);
    if (fromStack?.id) return { markId: fromStack.id, mapKey: key, isInternalMark: isInternal };

    const { aupd_token, profile_id } = getMeshAuthHeaders();
    if (!aupd_token || !profile_id) return { markId: null, mapKey: key, isInternalMark: isInternal };
    try {
        let url = '';
        if (isInternal) {
            const groupId = getCurrentJournalGroupId();
            if (!groupId) return { markId: null, mapKey: key, isInternalMark: true };
            url = `https://school.mos.ru/api/profeducation/core/teacher/v1/internal_marks?group_ids=${encodeURIComponent(groupId)}&per_page=300&page=1&attestation_period_ids=${encodeURIComponent(lessonId)}`;
        } else {
            url = `https://school.mos.ru/api/profeducation/core/teacher/v1/marks?student_profile_id=${encodeURIComponent(studentId)}&schedule_lesson_id=${encodeURIComponent(lessonId)}`;
        }
        const res = await fetch(url, {
            headers: buildMeshRequestHeaders(),
            credentials: 'include'
        });
        if (!res.ok) return { markId: null, mapKey: key, isInternalMark: isInternal };
        const data = await res.json();
        const items = Array.isArray(data) ? data : (data?.items || data?.marks || data?.payload || (data?.id ? [data] : []));
        const matched = isInternal
            ? items.filter(m => String(m?.student_profile_id) === String(studentId))
            : items;
        const last = matched[matched.length - 1];
        if (last?.id) {
            try {
                const map = JSON.parse(window.sessionStorage.getItem(storageKey) || '{}');
                map[key] = last.id;
                window.sessionStorage.setItem(storageKey, JSON.stringify(map));
            } catch {}
            return { markId: last.id, mapKey: key, isInternalMark: isInternal };
        }
    } catch {}
    return { markId: null, mapKey: key, isInternalMark: isInternal };
}

function extractCellGradeMeta(cell, td) {
    const attr = getMarkCellAttr(cell) || '';
    const isInternalMark = isInternalMarkAttr(attr);
    const itog = isInternalMark || isItogCell(cell);
    const parts = attr.replace('markCell-', '').split('_');
    const studentId = parseInt(parts[0], 10) || 0;
    const lessonId = parseInt(parts[1], 10) || 0;
    const controlFormId = !isInternalMark && parts[2] && parts[2] !== 'null' && parts[2] !== 'undefined' ? parseInt(parts[2], 10) : null;
    const row = (td || cell)?.closest?.('tr, [role="row"]');
    const studentName = (row?.children?.[0]?.textContent || '').trim().replace(/^\d+\s*\.?\s*/, '');
    const spans = Array.from(cell?.querySelectorAll?.('span:not(.mesh-phantom-grade)') || []).filter(s => s.style?.display !== 'none');
    let grade = '';
    let weight = 1;
    if (spans.length > 0) {
        const gMatch = (spans[0].textContent || '').trim().match(/[2-5]/);
        if (gMatch) grade = gMatch[0];
        if (!itog && spans.length >= 2) {
            const wMatch = (spans[1].textContent || '').trim().match(/^[1-5]$/);
            if (wMatch) weight = parseInt(wMatch[0], 10);
        }
    } else if (cell) {
        const clone = cell.cloneNode(true);
        clone.querySelectorAll('.mesh-phantom-grade').forEach(n => n.remove());
        const txt = (clone.textContent || '').trim().replace(/\s+/g, '');
        const m = txt.match(/([2-5])([1-5])?/);
        if (m) {
            grade = m[1];
            if (!itog && m[2]) weight = parseInt(m[2], 10);
        }
    }
    if (itog) weight = 1;
    return { studentId, lessonId, controlFormId, studentName, grade, weight, isInternalMark };
}

async function restoreDeletedGrade(meta, cellHint = null) {
    if (!meta || !meta.studentId || !meta.lessonId || !meta.grade) return false;
    const { aupd_token, profile_id } = getMeshAuthHeaders();
    if (!aupd_token || !profile_id) {
        showToast('Ошибка авторизации. Обновите страницу.');
        return false;
    }

    const headers = buildMeshRequestHeaders();
    headers['Content-Type'] = 'application/json';

    if (meta.isInternalMark) {
        try {
            const groupInfo = await getCurrentJournalGroupInfo();
            const payload = {
                student_profile_id: Number(meta.studentId),
                attestation_period_id: Number(meta.lessonId),
                subject_id: groupInfo?.subject_id ?? null,
                parent_subject_id: groupInfo?.parent_subject_id ?? null,
                knowledge_field_id: groupInfo?.knowledge_field_id ?? null,
                value: Number(meta.grade),
                attested: true,
                grade_system_type: 'five',
                academic_year_id: Number(groupInfo?.academic_year_id || headers.aid || 14),
                academic_debt: false,
                is_good_reason: false
            };
            const res = await fetch('https://school.mos.ru/api/profeducation/core/teacher/v1/internal_marks', {
                method: 'POST',
                headers,
                credentials: 'include',
                body: JSON.stringify(payload)
            });
            if (res.ok) {
                let newId = null;
                try {
                    const data = await res.json();
                    newId = data?.id || (Array.isArray(data) && data[0]?.id) || null;
                } catch {}
                if (newId) {
                    try {
                        const map = JSON.parse(window.sessionStorage.getItem('MESH_INTERNAL_MARKS_MAP') || '{}');
                        map[`${meta.studentId}_${meta.lessonId}`] = newId;
                        window.sessionStorage.setItem('MESH_INTERNAL_MARKS_MAP', JSON.stringify(map));
                    } catch {}
                }
                const targetCell = (cellHint && cellHint.isConnected ? cellHint : null) ||
                    document.querySelector(`[data-test-id^="markCell-${meta.studentId}_${meta.lessonId}"], [data-test-component^="markCell-${meta.studentId}_${meta.lessonId}"]`);
                if (targetCell) {
                    const hiddenChildren = Array.from(targetCell.children).filter(c => !c.classList.contains('mesh-phantom-grade') && c.style.display === 'none');
                    if (hiddenChildren.length > 0) {
                        hiddenChildren.forEach(c => { c.style.display = ''; });
                    } else {
                        if (window.getComputedStyle(targetCell).position === 'static') targetCell.style.position = 'relative';
                        const badge = document.createElement('div');
                        badge.className = 'api-success-badge';
                        badge.textContent = String(meta.grade);
                        targetCell.appendChild(badge);
                    }
                }
                runCoreLogic();
                highlightLowGradeCountStudents();
                showToast('Итоговая оценка восстановлена');
                return true;
            }
        } catch {}
        showToast('Не удалось восстановить итоговую оценку');
        return false;
    }

    let localDb = { grade_system_ids: [], control_forms: [] };
    try { const stored = window.sessionStorage.getItem('MESH_GLOBAL_DB'); if (stored) localDb = JSON.parse(stored); } catch {}
    const cfs = [];
    if (meta.controlFormId) cfs.push(meta.controlFormId);
    if (Array.isArray(localDb.control_forms)) localDb.control_forms.forEach(cf => { if (!cfs.includes(cf)) cfs.push(cf); });
    if (cfs.length === 0) cfs.push(null);
    const gsIds = [...new Set([meta.gradeSystemId, ...(localDb.grade_system_ids || []), 50365, 35133, 40166].filter(Boolean))];
    const weight = Number(meta.weight) > 0 ? Number(meta.weight) : 1;

    for (const cf of cfs) {
        for (const gs of gsIds) {
            try {
                const payload = {
                    comment: '', is_exam: false, is_criterion: false, is_point: false, point_date: '',
                    schedule_lesson_id: Number(meta.lessonId),
                    student_profile_id: Number(meta.studentId),
                    teacher_id: parseInt(profile_id, 10),
                    control_form_id: cf,
                    weight,
                    theme_frame_integration_id: null,
                    course_lesson_topic_id: null,
                    grade_origins: [{ grade_origin: String(meta.grade), grade_system_id: gs }],
                    grade_system_type: false
                };
                const res = await fetch('https://school.mos.ru/api/profeducation/core/teacher/v1/marks', {
                    method: 'POST',
                    headers,
                    credentials: 'include',
                    body: JSON.stringify(payload)
                });
                if (res.ok) {
                    let newId = null;
                    try {
                        const data = await res.json();
                        newId = data?.id || (Array.isArray(data) && data[0]?.id) || null;
                    } catch {}
                    if (newId) {
                        try {
                            const map = JSON.parse(window.sessionStorage.getItem('MESH_MARKS_MAP') || '{}');
                            map[`${meta.studentId}_${meta.lessonId}`] = newId;
                            window.sessionStorage.setItem('MESH_MARKS_MAP', JSON.stringify(map));
                        } catch {}
                    }
                    const targetCell = (cellHint && cellHint.isConnected ? cellHint : null) ||
                        document.querySelector(`[data-test-id^="markCell-${meta.studentId}_${meta.lessonId}"], [data-test-component^="markCell-${meta.studentId}_${meta.lessonId}"]`);
                    if (targetCell) {
                        const hiddenChildren = Array.from(targetCell.children).filter(c => !c.classList.contains('mesh-phantom-grade') && c.style.display === 'none');
                        if (hiddenChildren.length > 0) {
                            hiddenChildren.forEach(c => { c.style.display = ''; });
                        } else {
                            if (window.getComputedStyle(targetCell).position === 'static') targetCell.style.position = 'relative';
                            const badge = document.createElement('div');
                            badge.className = 'api-success-badge';
                            badge.innerHTML = weight > 1 ? `${meta.grade}<sub>${weight}</sub>` : `${meta.grade}`;
                            targetCell.appendChild(badge);
                        }
                    }
                    runCoreLogic();
                    highlightLowGradeCountStudents();
                    showToast('Оценка восстановлена');
                    return true;
                }
            } catch {}
        }
    }
    showToast('Не удалось восстановить оценку');
    return false;
}

async function executeUndoDelete(markId, visualElement, cell, { skipConfirm = false, studentName = '', gradeText = '', mapKey = '', recordHistory = true, silent = false, meta = null, isInternalMark = null } = {}) {
    if (!skipConfirm) {
        const ok = await confirmDeleteGrade({ studentName, gradeText });
        if (!ok) return false;
    }
    const capturedMeta = meta || (cell ? extractCellGradeMeta(cell) : null);
    const internalMark = typeof isInternalMark === 'boolean'
        ? isInternalMark
        : !!(capturedMeta?.isInternalMark || isInternalMarkAttr(getMarkCellAttr(cell)));
    let originalHTML = visualElement.innerHTML; let originalBg = visualElement.style.background;
    visualElement.innerHTML = "⏳"; visualElement.style.background = "#f39c12"; visualElement.style.color = "white";

    const { aupd_token, profile_id } = getMeshAuthHeaders();
    if (!aupd_token || !profile_id) {
        visualElement.innerHTML = originalHTML; visualElement.style.background = originalBg;
        if (!silent) showToast("Ошибка авторизации. Обновите страницу.");
        return false;
    }

    const endpoint = internalMark
        ? `https://school.mos.ru/api/profeducation/core/teacher/v1/internal_marks/${markId}`
        : `https://school.mos.ru/api/profeducation/core/teacher/v1/marks/${markId}`;
    const mapStorageKey = internalMark ? 'MESH_INTERNAL_MARKS_MAP' : 'MESH_MARKS_MAP';

    try {
        const res = await fetch(endpoint, {
            method: "DELETE",
            headers: buildMeshRequestHeaders(),
            credentials: 'include'
        });
        if (res.ok) {
            visualElement.innerHTML = "🗑️"; visualElement.style.background = "#7f8c8d";
            undoHistoryStack = undoHistoryStack.filter(item => item.id !== markId);
            if (mapKey) {
                try {
                    const map = JSON.parse(window.sessionStorage.getItem(mapStorageKey) || '{}');
                    delete map[mapKey];
                    window.sessionStorage.setItem(mapStorageKey, JSON.stringify(map));
                } catch {}
            }
            if (recordHistory) {
                const actionMeta = { ...(capturedMeta || {}), markId, isInternalMark: internalMark };
                const canRestore = !!(actionMeta.studentId && actionMeta.lessonId && actionMeta.grade);
                window.MeshTasks?.recordAction?.({
                    type: 'grade_delete',
                    label: `Удалена ${gradeText || actionMeta.grade || '?'}${internalMark ? ' (итог)' : ''}`,
                    detail: studentName || actionMeta.studentName || '',
                    meta: actionMeta,
                    undo: canRestore ? async () => restoreDeletedGrade(actionMeta, cell) : null
                });
            }
            setTimeout(() => {
                if (visualElement) {
                    visualElement.innerHTML = originalHTML;
                    visualElement.style.background = originalBg;
                    visualElement.style.color = '';
                }
                if (cell) {
                    cell.querySelectorAll('.api-success-badge').forEach(el => el.remove());
                    const nonPhantomChildren = Array.from(cell.children).filter(c => !c.classList.contains('mesh-phantom-grade'));
                    if (nonPhantomChildren.length > 0) {
                        nonPhantomChildren.forEach(child => { child.style.display = 'none'; });
                    } else if (visualElement === cell) {
                        Array.from(cell.childNodes).forEach(n => { if (n.nodeType === 3) n.textContent = ''; });
                    }
                } else if (visualElement) {
                    visualElement.style.display = 'none';
                }
                runCoreLogic();
                highlightLowGradeCountStudents();
                if (!silent) showToast('Оценка удалена');
            }, 600);
            return true;
        } else {
            visualElement.innerHTML = "❌"; visualElement.style.background = "#e74c3c";
            if (!silent) showToast(`Не удалось удалить оценку (HTTP ${res.status})`);
            setTimeout(() => { visualElement.innerHTML = originalHTML; visualElement.style.background = originalBg; visualElement.style.color = ''; }, 2000);
            return false;
        }
    } catch(e) {
        visualElement.innerHTML = "❌";
        if (!silent) showToast('Ошибка сети при удалении оценки');
        setTimeout(() => { visualElement.innerHTML = originalHTML; visualElement.style.background = originalBg; visualElement.style.color = ''; }, 2000);
        return false;
    }
}

function exitBatchDeleteMode() {
    isBatchDeleteMode = false;
    batchDeleteSelected.forEach(c => c.classList?.remove('mesh-batch-del-selected'));
    batchDeleteSelected.clear();
}

function removePhantomsAndPanel() {
    document.querySelectorAll('.mesh-phantom-grade').forEach(el => el.remove());
    detachColumnPickerHeaders();
    document.querySelectorAll('[data-robot-target-grade]').forEach(el => el.removeAttribute('data-robot-target-grade'));
    exitBatchDeleteMode();
    let p = document.getElementById('mesh-robot-panel'); if (p) p.remove();
    clearDockGradeBar();
    isColumnPickerActive = false;
}

window.MeshTasks?.setHistoryUndoHandler?.(async (entry) => {
    if (!entry?.meta) return false;
    if (entry.type === 'grade_add' && entry.meta.markId) {
        const targetCell = document.querySelector(`[data-test-id^="markCell-${entry.meta.studentId}_${entry.meta.lessonId}"], [data-test-component^="markCell-${entry.meta.studentId}_${entry.meta.lessonId}"]`);
        const visual = (targetCell && Array.from(targetCell.querySelectorAll('.api-success-badge, div, span')).find(el => !el.classList.contains('mesh-phantom-grade'))) || targetCell || document.createElement('div');
        return executeUndoDelete(entry.meta.markId, visual, targetCell, {
            skipConfirm: true,
            mapKey: entry.meta.studentId && entry.meta.lessonId ? `${entry.meta.studentId}_${entry.meta.lessonId}` : '',
            recordHistory: false,
            isInternalMark: !!entry.meta.isInternalMark
        });
    }
    if (entry.type === 'grade_delete') {
        return restoreDeletedGrade(entry.meta);
    }
    return false;
});

function clearColoredAverageGrades() {
    document.querySelectorAll('[data-mesh-colored]').forEach(cell => {
        delete cell.dataset.meshColored;
        cell.style.removeProperty('--mesh-avg-color');
        const target = cell.querySelector('div, span') || cell;
        target.style.removeProperty('color');
        target.style.removeProperty('font-weight');
        cell.querySelectorAll('div, span').forEach(el => {
            el.style.removeProperty('color');
            el.style.removeProperty('font-weight');
        });
    });
}

function colorizeAverageGrades() {
    if (!extSettings.highlightGrades || !location.pathname.includes('/journal')) return;
    document.querySelectorAll('td, [role="cell"], [role="gridcell"]').forEach(cell => {
        if (cell.closest('thead, .ant-table-thead')) return;
        const text = (cell.textContent || '').trim();
        if (!cell.dataset.meshColored && (text.length < 3 || text.length > 5)) return;
        const target = cell.querySelector('div, span') || cell;
        if (/^[2-5][.,]\d{1,2}$/.test(text)) {
            let fAvg = parseFloat(text.replace(',', '.'));
            let color = '#c0392b'; 
            if (fAvg >= 4.5) color = '#27ae60'; else if (fAvg >= 3.5) color = '#3498db'; else if (fAvg >= 2.5) color = '#f39c12'; 
            const hasDarkText = cell.hasAttribute('data-mesh-dark-text') || Boolean(cell.querySelector('[data-mesh-dark-text]'));
            if (
                cell.dataset.meshColored === text &&
                cell.style.getPropertyValue('--mesh-avg-color') === color &&
                Boolean(target.style.color) &&
                !hasDarkText
            ) {
                return;
            }
            cell.style.setProperty('--mesh-avg-color', color);
            if (cell.hasAttribute('data-mesh-dark-text')) cell.removeAttribute('data-mesh-dark-text');
            cell.querySelectorAll('[data-mesh-dark-text]').forEach(el => el.removeAttribute('data-mesh-dark-text'));
            target.style.setProperty('color', color, 'important');
            target.style.setProperty('font-weight', 'bold', 'important');
            cell.dataset.meshColored = text;
        } else if (cell.dataset.meshColored) {
            delete cell.dataset.meshColored;
            cell.style.removeProperty('--mesh-avg-color');
            target.style.removeProperty('color');
            target.style.removeProperty('font-weight');
        }
    });
}

function buildJournalColumnDateMap() {
    const map = [];
    const headerRows = Array.from(document.querySelectorAll('thead tr'));
    if (headerRows.length === 0) return map;

    const monthRe = /^(январ|феврал|март|апрел|ма[йя]|июн|июл|август|сентябр|октябр|ноябр|декабр)/i;
    const grid = [];
    for (let r = 0; r < headerRows.length; r++) {
        grid[r] = grid[r] || [];
        let col = 0;
        const cells = Array.from(headerRows[r].children).filter(el => el.tagName === 'TH' || el.tagName === 'TD');
        for (const cell of cells) {
            while (grid[r][col]) col++;
            const rs = Math.max(1, parseInt(cell.getAttribute('rowspan') || '1', 10) || 1);
            const cs = Math.max(1, parseInt(cell.getAttribute('colspan') || '1', 10) || 1);
            const txt = (cell.textContent || '').replace(/\s+/g, ' ').trim();
            for (let dr = 0; dr < rs; dr++) {
                grid[r + dr] = grid[r + dr] || [];
                for (let dc = 0; dc < cs; dc++) {
                    grid[r + dr][col + dc] = txt;
                }
            }
            col += cs;
        }
    }
    const maxCols = grid.reduce((m, row) => Math.max(m, row ? row.length : 0), 0);
    for (let c = 0; c < maxCols; c++) {
        let month = '';
        let label = '';
        for (let r = 0; r < grid.length; r++) {
            const val = (grid[r] && grid[r][c]) || '';
            if (!val) continue;
            if (monthRe.test(val)) month = val;
            else label = val;
        }
        map[c] = month && label && !label.toLowerCase().includes(month.toLowerCase().slice(0, 3))
            ? `${label} (${month})`
            : (label || month || `Урок ${c}`);
    }
    return map;
}

function countMarksInCell(cell) {
    if (!cell || cell.classList?.contains('mesh-avg-cell') || cell.classList?.contains('mesh-sticky-avg')) return 0;
    // Быстрый путь: 85%+ ячеек пустые или содержат только н/б — пропускаем без cloneNode
    const quickText = cell.textContent || '';
    if (!/[2-5]/.test(quickText)) return 0;
    const quickTrim = quickText.trim();
    if (/^\d[.,]\d{1,2}$/.test(quickTrim)) return 0;

    let fullText = '';
    let innerHost = cell;
    if (cell.querySelector('.mesh-phantom-grade, .api-error-badge, .visually-hidden, [aria-hidden="true"], [style*="display: none"]')) {
        const clone = cell.cloneNode(true);
        clone.querySelectorAll('.mesh-phantom-grade, .api-error-badge, .visually-hidden, [aria-hidden="true"], [style*="display: none"]').forEach(n => n.remove());
        fullText = (clone.textContent || '').replace(/\s+/g, ' ').trim();
        innerHost = clone.querySelector(MARK_CELL_SEL) || clone;
    } else {
        fullText = quickTrim.replace(/\s+/g, ' ');
        innerHost = cell.querySelector(MARK_CELL_SEL) || cell;
    }
    if (!fullText || fullText === '+' || fullText === '-' || fullText === '—' || /^\d[.,]\d{1,2}$/.test(fullText)) return 0;

    // Если внутри ячейки (или markCell) несколько отдельных обёрток-оценок (например <div>5</div><div>4</div>)
    const directBlocks = Array.from(innerHost.children).filter(el => {
        const t = (el.textContent || '').trim();
        return t && !/^[нбНоу]+$/i.test(t) && /[2-5]/.test(t);
    });
    if (directBlocks.length >= 2) {
        const isSingleWeighted = directBlocks.length === 2 &&
            /^[2-5]$/.test((directBlocks[0].textContent || '').trim()) &&
            (directBlocks[1].tagName === 'SUB' || /weight|coef|index/i.test(String(directBlocks[1].className || '')));
        if (isSingleWeighted) return 1;
        return directBlocks.length;
    }

    const subscriptMap = { '₁': '1', '₂': '2', '₃': '3', '₄': '4', '₅': '5', '₆': '6', '₇': '7', '₈': '8', '₉': '9' };
    const normalized = fullText
        .replace(/[₁₂₃₄₅₆₇₈₉]/g, ch => subscriptMap[ch] || '')
        .replace(/н[буп]|(?<![а-яё])[нбоук](?![а-яё])/gi, ' ')
        .replace(/[кК]/g, ' ')
        .trim();
    if (!normalized) return 0;

    let count = 0;
    const tokens = normalized.split(/[\s,;\/]+/).filter(Boolean);
    for (const tok of tokens) {
        if (/^\d[.,]\d{1,2}$/.test(tok)) continue;
        if (/^[2-5][1-5]?$/.test(tok)) {
            count++;
        } else {
            const pairs = tok.match(/[2-5][1-3]?/g);
            if (pairs) count += pairs.length;
        }
    }
    return count;
}

let lowMarksCachePath = '';
const lowMarksRowCache = new Map();

function analyzeRowGrades(row, colDateMap, studentKey = '') {
    if (location.pathname !== lowMarksCachePath) {
        lowMarksCachePath = location.pathname;
        lowMarksRowCache.clear();
    }
    const tds = Array.from(row.children).filter(el => el.tagName === 'TD');
    let summaryAvg = null;
    let cellMap = studentKey ? lowMarksRowCache.get(studentKey) : null;
    if (studentKey && !cellMap) {
        cellMap = new Map();
        lowMarksRowCache.set(studentKey, cellMap);
    }

    let directTotal = 0;
    let directUnexcused = 0;
    let directLastDate = '';

    for (let i = 1; i < tds.length; i++) {
        const td = tds[i];
        const rawTxt = (td.textContent || '').trim();
        const isRightmostSummary = (i === tds.length - 1) && (/^\d[.,]\d{1,2}$/.test(rawTxt) || rawTxt === '—' || rawTxt === '-');
        if (isRightmostSummary) {
            if (/^\d[.,]\d{1,2}$/.test(rawTxt)) {
                summaryAvg = parseFloat(rawTxt.replace(',', '.'));
            }
            continue;
        }
        const unexcused = (rawTxt && /(?:^|\s)н(?=\s|$)/i.test(rawTxt) && !/н[буп]/i.test(rawTxt)) ? 1 : 0;
        const c = countMarksInCell(td);
        const dateLabel = (colDateMap && colDateMap[i]) ? colDateMap[i] : `столбец ${i}`;

        if (cellMap) {
            const inner = td.querySelector(MARK_CELL_SEL) || td;
            const cellKey = inner.getAttribute('data-test-id') || inner.getAttribute('data-test-component') || `${dateLabel}#${i}`;
            cellMap.set(cellKey, { count: c, unexcused, lastDate: c > 0 ? dateLabel : '' });
        } else {
            directUnexcused += unexcused;
            if (c > 0) {
                directTotal += c;
                directLastDate = dateLabel;
            }
        }
    }

    if (cellMap) {
        let total = 0;
        let unexcused = 0;
        let lastDate = '';
        for (const entry of cellMap.values()) {
            total += entry.count;
            unexcused += entry.unexcused;
            if (entry.lastDate) lastDate = entry.lastDate;
        }
        return { total, unexcused, lastDate, summaryAvg };
    }
    return { total: directTotal, unexcused: directUnexcused, lastDate: directLastDate, summaryAvg };
}

function countRowGrades(row) {
    return analyzeRowGrades(row, null).total;
}

function showLowMarksPopover(anchorEl, info) {
    let pop = document.getElementById('mesh-low-marks-popover');
    if (pop) pop.remove();

    pop = document.createElement('div');
    pop.id = 'mesh-low-marks-popover';
    pop.setAttribute('role', 'dialog');
    pop.setAttribute('aria-label', 'Информация об оценках студента');

    const head = document.createElement('div');
    head.className = 'mesh-lm-head';
    const title = document.createElement('strong');
    title.textContent = info.name;
    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'mesh-lm-close';
    closeBtn.textContent = '×';
    closeBtn.setAttribute('aria-label', 'Закрыть');
    closeBtn.onclick = () => pop.remove();
    head.append(title, closeBtn);

    const missing = Math.max(0, 4 - info.total);
    const reasonText = info.total === 0
        ? 'Оценок по журналу пока нет (нужно минимум 4).'
        : `Меньше 4 оценок — не хватает ещё ${missing}.`;
    const lastText = info.lastDate ? info.lastDate : 'ещё не выставлялась';

    const body = document.createElement('div');
    body.className = 'mesh-lm-body';
    const rows = [
        ['Причина', reasonText],
        ['Всего оценок', `${info.total} из 4` + (info.unexcused > 0 ? ` (прогулов «н»: ${info.unexcused})` : '')],
        ['Последняя оценка', lastText]
    ];
    for (const [k, v] of rows) {
        const line = document.createElement('div');
        line.className = 'mesh-lm-row';
        const lbl = document.createElement('span');
        lbl.className = 'mesh-lm-lbl';
        lbl.textContent = k + ': ';
        const val = document.createElement('span');
        val.textContent = v;
        line.append(lbl, val);
        body.append(line);
    }

    pop.append(head, body);
    document.body.append(pop);

    const rect = anchorEl.getBoundingClientRect();
    const popW = 270;
    const left = Math.min(Math.max(12, rect.right + 8), Math.max(12, window.innerWidth - popW - 12));
    const top = Math.min(Math.max(12, rect.top - 10), Math.max(12, window.innerHeight - 150));
    pop.style.left = `${left}px`;
    pop.style.top = `${top}px`;
}

document.addEventListener('click', (e) => {
    const badge = e.target?.closest?.('.mesh-low-marks-badge');
    if (badge) {
        e.preventDefault();
        e.stopPropagation();
        showLowMarksPopover(badge, {
            name: badge.dataset.studentName || 'Студент',
            total: Number(badge.dataset.marksCount || 0),
            unexcused: Number(badge.dataset.unexcusedCount || 0),
            lastDate: badge.dataset.lastDate || ''
        });
        return;
    }
    const pop = document.getElementById('mesh-low-marks-popover');
    if (pop && !pop.contains(e.target)) pop.remove();
}, true);

document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') document.getElementById('mesh-low-marks-popover')?.remove();
});

function highlightLowGradeCountStudents() {
    if (!location.pathname.includes('/journal')) return;
    const rows = document.querySelectorAll('tbody tr');
    if (rows.length === 0) return;

    const colDateMap = buildJournalColumnDateMap();

    rows.forEach(row => {
        const nameCell = row.children[0];
        if (!nameCell || nameCell.tagName !== 'TD') return;
        const rawName = (nameCell.textContent || '').trim();
        if (!rawName || rawName.length < 3 || /^(?:список|обучающийся|фио|итого)/i.test(rawName)) return;

        const studentKey = rawName.replace(/^\d+\s*\.?\s*/, '');
        const info = analyzeRowGrades(row, colDateMap, studentKey);
        const sig = `${info.total}|${info.lastDate}|${info.unexcused}|${info.summaryAvg ?? ''}`;
        const existing = nameCell.querySelector('.mesh-low-marks-badge');

        // Если в правой колонке уже есть ненулевой ср. балл, но видимых оценок 0 (виртуализация колонок при скролле), не ставим ложный красный «!»
        const isVirtualizedHidden = info.total === 0 && info.summaryAvg !== null && info.summaryAvg > 0;

        if (info.total < 4 && !isVirtualizedHidden) {
            if (row.dataset.meshLowSig === sig && existing) return;
            row.dataset.meshLowSig = sig;
            const badge = existing || document.createElement('span');
            badge.className = 'mesh-low-marks-badge' + (info.total === 0 ? ' mesh-low-marks-zero' : '');
            badge.dataset.studentName = studentKey;
            badge.dataset.marksCount = String(info.total);
            badge.dataset.unexcusedCount = String(info.unexcused);
            badge.dataset.lastDate = info.lastDate;
            badge.setAttribute('role', 'button');
            badge.setAttribute('tabindex', '0');
            badge.setAttribute('aria-label', `Мало оценок: ${info.total} из 4`);
            badge.title = `Мало оценок: ${info.total} из 4 · нажмите для подробностей`;
            if (!existing) {
                const textHost = nameCell.querySelector('a, span, div') || nameCell;
                textHost.appendChild(badge);
            }
        } else {
            row.dataset.meshLowSig = sig;
            if (existing) existing.remove();
        }
    });
}

function injectMainCSS() {
    if (document.getElementById('mesh-injected-styles')) return;
    const style = document.createElement('style'); style.id = 'mesh-injected-styles';
    style.innerHTML = `
        [data-mesh-colored][style*="--mesh-avg-color"][data-mesh-colored][data-mesh-colored],
        [data-mesh-colored][style*="--mesh-avg-color"][data-mesh-colored][data-mesh-colored] * {
            color: var(--mesh-avg-color) !important;
            font-weight: bold !important;
        }
        .mesh-phantom-grade { background-color: #3498db !important; color: white !important; border-radius: 4px !important; padding: 3px 7px !important; font-weight: bold !important; font-size: 11px !important; box-shadow: 0 0 10px rgba(52, 152, 219, 0.6) !important; position: absolute !important; top: 50% !important; left: 50% !important; transform: translate(-50%, -50%) !important; z-index: 10 !important; cursor: pointer; user-select: none; }
        .mesh-phantom-grade:hover { transform: translate(-50%, -50%) scale(1.15) !important; }
        .mesh-phantom-extra { top: 2px !important; right: 2px !important; left: auto !important; transform: none !important; padding: 1px 5px !important; font-size: 10px !important; line-height: 1.2 !important; }
        .mesh-phantom-extra:hover { transform: scale(1.12) !important; }
        .mesh-phantom-dormant { background-color: transparent !important; color: transparent !important; box-shadow: none !important; border: 1px dashed rgba(52, 152, 219, 0.4) !important; opacity: 0; transition: 0.2s; }
        td:hover .mesh-phantom-dormant, [data-test-component]:hover .mesh-phantom-dormant, [data-test-id]:hover .mesh-phantom-dormant { opacity: 1; color: #3498db !important; background-color: rgba(52, 152, 219, 0.1) !important; }
        .mesh-col-selectable, .mesh-col-selectable * { cursor: cell !important; }
        .mesh-col-selectable { position: relative !important; transition: 0.2s; }
        .mesh-col-selectable::after { content: "" !important; position: absolute !important; inset: 0 !important; pointer-events: none !important; z-index: 5 !important; box-shadow: inset 0 0 0 3px #3498db !important; background-color: rgba(52, 152, 219, 0.14) !important; transition: 0.15s; }
        .mesh-col-selectable:hover::after { background-color: rgba(52, 152, 219, 0.28) !important; }
        .mesh-col-selected::after { box-shadow: inset 0 0 0 3px #2ecc71 !important; background-color: rgba(46, 204, 113, 0.28) !important; }
        .mesh-col-selected:hover::after { background-color: rgba(46, 204, 113, 0.36) !important; }
        #mesh-robot-panel { position: fixed !important; bottom: 30px !important; left: 50% !important; transform: translateX(-50%) !important; background: #1e272e !important; color: white !important; padding: 15px 25px !important; border-radius: 12px !important; box-shadow: 0 10px 30px rgba(0,0,0,0.6) !important; z-index: 2147483647 !important; display: flex !important; align-items: center !important; gap: 20px !important; font-family: "Segoe UI", sans-serif !important; border: 1px solid #34495e !important; transition: 0.3s !important; }
        .api-success-badge { position: absolute !important; inset: 2px !important; top: 2px !important; right: 2px !important; bottom: 2px !important; left: 2px !important; transform: none !important; margin: 0 !important; padding: 0 !important; box-sizing: border-box !important; display: flex !important; align-items: center !important; justify-content: center !important; gap: 1px !important; background: rgba(34, 197, 94, 0.22) !important; color: #22c55e !important; border: 1px solid rgba(34, 197, 94, 0.65) !important; border-radius: 5px !important; font-weight: 700 !important; font-size: 13px !important; line-height: 1 !important; box-shadow: inset 0 0 0 1px rgba(34, 197, 94, 0.18) !important; z-index: 99 !important; overflow: hidden !important; pointer-events: auto !important; }
        .api-success-badge sub { font-size: 9px !important; line-height: 1 !important; vertical-align: sub !important; opacity: 0.9 !important; }
        .mesh-low-marks-badge { display:inline-flex !important; align-items:center !important; justify-content:center !important; width:16px !important; height:16px !important; margin-left:6px !important; border-radius:999px !important; background:#f59e0b !important; color:#111827 !important; font-size:11px !important; font-weight:800 !important; line-height:1 !important; vertical-align:middle !important; box-shadow:0 0 6px rgba(245, 158, 11, 0.55) !important; cursor:pointer !important; flex-shrink:0 !important; }
        .mesh-low-marks-badge::before { content:"!" !important; }
        .mesh-low-marks-badge.mesh-low-marks-zero { background:#ef4444 !important; color:#ffffff !important; box-shadow:0 0 6px rgba(239, 68, 68, 0.6) !important; }
        #mesh-low-marks-popover { position:fixed !important; z-index:2147483647 !important; width:270px !important; padding:11px 13px !important; border-radius:14px !important; background:var(--mesh-tc-glass-bg, rgba(255, 255, 255, 0.82)) !important; backdrop-filter:blur(22px) saturate(185%) !important; -webkit-backdrop-filter:blur(22px) saturate(185%) !important; border:1px solid var(--mesh-tc-glass-border, rgba(15, 23, 42, 0.14)) !important; box-shadow:0 14px 36px var(--mesh-tc-shadow, rgba(15, 23, 42, 0.18)), inset 0 1px 0 var(--mesh-tc-glass-highlight, rgba(255, 255, 255, 0.9)) !important; color:var(--mesh-tc-text, #0f172a) !important; font:12px/1.45 -apple-system,BlinkMacSystemFont,'SF Pro Text',system-ui,sans-serif !important; }
        #mesh-low-marks-popover .mesh-lm-head { display:flex !important; align-items:center !important; justify-content:space-between !important; gap:8px !important; padding-bottom:6px !important; margin-bottom:6px !important; border-bottom:1px solid var(--mesh-tc-glass-border, rgba(15, 23, 42, 0.1)) !important; }
        #mesh-low-marks-popover .mesh-lm-close { background:transparent !important; border:none !important; color:var(--mesh-tc-muted, #64748b) !important; font-size:15px !important; cursor:pointer !important; padding:0 4px !important; line-height:1 !important; }
        #mesh-low-marks-popover .mesh-lm-body { display:flex !important; flex-direction:column !important; gap:4px !important; }
        #mesh-low-marks-popover .mesh-lm-lbl { color:var(--mesh-tc-muted, #64748b) !important; font-weight:600 !important; }
        .api-error-badge { position: absolute !important; inset: 2px !important; top: 2px !important; right: 2px !important; bottom: 2px !important; left: 2px !important; transform: none !important; margin: 0 !important; padding: 0 !important; box-sizing: border-box !important; display: flex !important; align-items: center !important; justify-content: center !important; background: rgba(239, 68, 68, 0.24) !important; color: #ef4444 !important; border: 1px solid rgba(239, 68, 68, 0.7) !important; border-radius: 5px !important; font-weight: 700 !important; font-size: 11px !important; line-height: 1 !important; z-index: 99 !important; overflow: hidden !important; cursor:help; }
        .mesh-batch-del-selected { box-shadow: inset 0 0 0 2px #ef4444 !important; background: rgba(239, 68, 68, 0.22) !important; border-radius: 4px !important; }
    `;
    document.head.appendChild(style);
}

function findDateColumnHeaders() {
    const results = [];
    document.querySelectorAll('th, [role="columnheader"], [class*="HeaderCell"], [data-test-component*="header"]').forEach(cell => {
        const rect = cell.getBoundingClientRect();
        if (rect.width === 0) return;
        const txt = (cell.textContent || '').trim();
        if ((/\d{1,2}/.test(txt) || /итог/i.test(txt)) && !/ср\.?\s*балл|по\s+теме|^ср\.?$/i.test(txt)) results.push(cell);
    });
    return results;
}

function detachColumnPickerHeaders() {
    document.querySelectorAll('.mesh-col-selectable').forEach(h => {
        if (h._meshColPickerClick) {
            h.removeEventListener('click', h._meshColPickerClick, true);
            delete h._meshColPickerClick;
        }
        h.onclick = null;
        h.classList.remove('mesh-col-selectable', 'mesh-col-selected');
    });
}

function startColumnPicker() {
    let headers = findDateColumnHeaders();
    if (headers.length === 0) return alert("Не удалось найти столбцы с датами.");
    detachColumnPickerHeaders();
    isColumnPickerActive = true;
    headers.forEach(h => {
        h.classList.add('mesh-col-selectable');
        const onPick = (e) => {
            e.preventDefault();
            e.stopPropagation();
            if (typeof e.stopImmediatePropagation === 'function') e.stopImmediatePropagation();
            h.classList.toggle('mesh-col-selected');
        };
        h._meshColPickerClick = onPick;
        h.addEventListener('click', onPick, true);
    });
    runCoreLogic(); 
}

function cancelColumnPicker() {
    detachColumnPickerHeaders();
    isColumnPickerActive = false; runCoreLogic();
}

function applyColumnPicker() {
    let selectedHeaders = Array.from(document.querySelectorAll('.mesh-col-selected'));
    let activeColumnsX = selectedHeaders.map(th => { let r = th.getBoundingClientRect(); return { x: r.left + r.width / 2, width: r.width }; });
    cancelColumnPicker();

    if (activeColumnsX.length > 0) {
        document.querySelectorAll('.mesh-phantom-grade').forEach(ph => {
            let targetForPhantom = ph.parentElement;
            let c = targetForPhantom.closest('td, [role="gridcell"]') || targetForPhantom;
            
            let r = targetForPhantom.getBoundingClientRect();
            if (r.width > 0) {
                let cx = r.left + r.width / 2;
                let match = activeColumnsX.some(col => Math.abs(cx - col.x) < col.width * 0.45);
                if (match) {
                    let row = c.closest('tr, [role="row"], .Dnevnik-grid-row') || c.closest('div.TableRow') || c.parentElement.closest('tr');
                    let fAvg = row ? getSuggestedFromRow(row) : 0;
                    let suggested = Math.round(fAvg); if (suggested < 2) suggested = 2; if (suggested > 5) suggested = 5;
                    
                    ph.dataset.active = 'true';
                    ph.dataset.grade = globalGradeMode === "AUTO" ? suggested.toString() : globalGradeMode;
                    updatePhantomVisuals(ph, c);
                }
            }
        });
        runCoreLogic();
    }
}

function isTotalColumn(td) {
    let inner = findMarkCellNode(td);
    if (isInternalMarkAttr(getMarkCellAttr(inner || td))) return false;
    if (inner && inner.getAttribute('data-disabled-by') === 'NOT_DISABLED') return false;
    let cache = window.currentHeaderCache || [];
    let tdRect = td.getBoundingClientRect();
    if (tdRect.width === 0) return false;
    let tdCenter = tdRect.left + tdRect.width / 2;
    let matchedHeader = cache.find(h => tdCenter >= h.left && tdCenter <= h.right);
    if (matchedHeader) {
        let txt = matchedHeader.text;
        if (txt.includes('ср. балл') || txt.includes('по теме') || txt.includes('ср.') || txt === 'ср') {
            return true;
        }
    }
    return false;
}

function isCellUnlocked(el) {
    let innerDiv = findMarkCellNode(el);
    if (el.getAttribute('data-mesh-dark-locked') === '1' || (innerDiv && innerDiv.getAttribute('data-mesh-dark-locked') === '1')) return false;
    if (innerDiv) {
        let disabledAttr = innerDiv.getAttribute('data-disabled-by');
        if (disabledAttr === 'NOT_DISABLED') return true;
        if (disabledAttr) return false;
    }

    if (el.className && typeof el.className === 'string' && el.className.match(/(disabled|locked|readonly|grey|not-participate)/i)) return false;
    if (isTotalColumn(el)) return false;

    if (!cellStylesCache.has(el)) {
        let locked = false;
        let targetBg = innerDiv ? window.getComputedStyle(innerDiv).backgroundColor : window.getComputedStyle(el).backgroundColor;
        if (targetBg) {
            const rgbMatch = targetBg.match(/^rgba?\((\d+),\s*(\d+),\s*(\d+)/);
            if (rgbMatch) {
                const r = parseInt(rgbMatch[1]), g = parseInt(rgbMatch[2]), b = parseInt(rgbMatch[3]);
                if (r >= 230 && r <= 250 && Math.abs(r-g) <= 10 && Math.abs(g-b) <= 10) locked = true;
                if (r === 242 && g === 242 && b === 242) locked = true;
            }
        }
        cellStylesCache.set(el, locked);
    }
    return !cellStylesCache.get(el); 
}

function getSuggestedFromRow(row) {
    let fAvg = 0;
    row.querySelectorAll('span, div, p, td').forEach(cell => { const text = cell.textContent.trim(); if (/^[2-5][.,]\d{1,2}$/.test(text)) fAvg = parseFloat(text.replace(',', '.')); });
    return fAvg;
}

function getToggleContextText(el) {
    if (!el) return '';
    const own = [el.textContent, el.getAttribute?.('aria-label'), el.getAttribute?.('title')].filter(Boolean).join(' ').trim();
    if (/отсутств|посещаем|пропуск/i.test(own)) return own;
    const label = el.closest?.('label');
    if (label && (label.textContent || '').length <= 140) return label.textContent;
    let cur = el.parentElement;
    for (let depth = 0; depth < 2 && cur; depth++) {
        const txt = (cur.textContent || '').trim();
        if (txt && txt.length <= 120) {
            if (/отсутств|посещаем|пропуск/i.test(txt)) return txt;
        }
        cur = cur.parentElement;
    }
    return own;
}

function isAbsenceModeActive() {
    // Основной индикатор режима журнала в МЭШ СПО
    const modeBtn = document.querySelector('[data-test-id="JournalControlPanelMode"]');
    if (modeBtn) {
        return /отсутств/i.test(modeBtn.textContent || '');
    }
    const activeSelector = [
        '.ant-radio-button-wrapper-checked',
        '.ant-segmented-item-selected',
        '.ant-switch-checked',
        '[role="switch"][aria-checked="true"]',
        '[role="checkbox"][aria-checked="true"]',
        '[role="radio"][aria-checked="true"]',
        '[aria-pressed="true"]',
        '[aria-checked="true"]',
        '[aria-selected="true"]',
        '[data-active="true"]',
        '[data-state="checked"]',
        '[data-state="on"]',
        'button[class*="active"]',
        'button[class*="Active"]',
        'button[class*="selected"]',
        'button[class*="Selected"]',
        'label[class*="active"]',
        'label[class*="checked"]',
        '.ant-select-selection-item'
    ].join(', ');
    const activeToggles = document.querySelectorAll(activeSelector);
    for (let toggle of activeToggles) {
        if (toggle.closest('#mesh-task-center, #mesh-bottom-dock')) continue;
        const text = getToggleContextText(toggle);
        if (/отсутств/i.test(text)) return true;
    }
    const checkedInputs = document.querySelectorAll('input[type="checkbox"]:checked, input[type="radio"]:checked');
    for (let input of checkedInputs) {
        if (input.closest('#mesh-task-center, #mesh-bottom-dock')) continue;
        const text = getToggleContextText(input);
        if (/отсутств/i.test(text)) return true;
    }
    return false;
}

let absenceClickSyncTimer = null;
let absenceClickSyncTimerLate = null;
function scheduleAbsenceModeSync(e) {
    if (!window.location.href.includes('/journal')) return;
    if (e?.target?.closest?.('table, td, [role="gridcell"], [data-test-component*="markCell"], [data-test-id*="markCell"], .mesh-phantom-grade, #mesh-task-center, #mesh-bottom-dock')) return;
    if (absenceClickSyncTimer) clearTimeout(absenceClickSyncTimer);
    if (absenceClickSyncTimerLate) clearTimeout(absenceClickSyncTimerLate);
    absenceClickSyncTimer = setTimeout(() => {
        absenceClickSyncTimer = null;
        if (!isRobotActive) runCoreLogic();
    }, 60);
    absenceClickSyncTimerLate = setTimeout(() => {
        absenceClickSyncTimerLate = null;
        if (!isRobotActive) runCoreLogic();
    }, 260);
}
document.addEventListener('click', scheduleAbsenceModeSync, { passive: true });
document.addEventListener('change', scheduleAbsenceModeSync, { passive: true });

function runCoreLogic() {
    // ⚡ МЯГКАЯ ПРИВЯЗКА (учитываем изменения URL в МЭШ)
    if (!extSettings.autoGrader || !window.location.href.includes('/journal') || isAbsenceModeActive()) { 
        removePhantomsAndPanel(); 
        return; 
    }

    let headers = Array.from(document.querySelectorAll('th, [role="columnheader"]'));
    window.currentHeaderCache = headers.map(h => ({ left: h.getBoundingClientRect().left, right: h.getBoundingClientRect().right, text: (h.textContent || '').toLowerCase() }));

    const markCells = Array.from(document.querySelectorAll(MARK_CELL_SEL));
    if (markCells.length === 0) {
        // Фоллбек на старый селектор, если нет маркселлов
        const rowsOld = document.querySelectorAll(SELECTORS.tableRows);
        if (rowsOld.length === 0) { removePhantomsAndPanel(); return; }
    }

    // Собираем уникальные строки по родителям ячеек
    let rowSet = new Set();
    markCells.forEach(c => {
        let row = c.closest('tr, [role="row"], .Dnevnik-grid-row') || c.closest('div.TableRow') || c.parentElement.closest('tr');
        if (row) rowSet.add(row);
    });
    
    // Если строки через маркселлы не нашлись, пробуем старый метод
    let rowsToProcess = Array.from(rowSet);
    if (rowsToProcess.length === 0) {
        rowsToProcess = Array.from(document.querySelectorAll(SELECTORS.tableRows));
    }

    let activePhantomsCount = 0;

    rowsToProcess.forEach(row => {
        // Убрана проверка row.offsetHeight, так как React может давать 0
        let fAvg = getSuggestedFromRow(row);
        let suggested = Math.round(fAvg); if (suggested < 2) suggested = 2; if (suggested > 5) suggested = 5;

        // Ищем ячейки внутри строки
        let cells = Array.from(row.querySelectorAll('td, [role="gridcell"]'));
        if (cells.length === 0) cells = Array.from(row.querySelectorAll(MARK_CELL_SEL)).map(mc => mc.parentElement);
        
        cells.forEach(c => {
            const hasJustSubmitted = !!c.querySelector('.api-success-badge');
            let markCell = findMarkCellNode(c);
            let hasBlockingContent = hasJustSubmitted;
            let hasExistingGrade = false;

            if (markCell) {
                let gradeContent = markCell;
                if (markCell.querySelector('.mesh-phantom-grade')) {
                    gradeContent = markCell.cloneNode(true);
                    gradeContent.querySelectorAll('.mesh-phantom-grade').forEach(node => node.remove());
                }
                const cellText = (gradeContent.textContent || '').trim();
                // Пропуски (н/б/о) не перекрываем быстрой оценкой
                if (/[НнБбОо]/.test(cellText)) {
                    hasBlockingContent = true;
                } else if (/[2-5]/.test(cellText)) {
                    const gradeTokens = cellText.match(/[2-5]/g) || [];
                    if (gradeTokens.length >= 3) hasBlockingContent = true;
                    else hasExistingGrade = true;
                }
            } else {
                for (let node of c.childNodes) {
                    if (node.nodeType === 3 && node.nodeValue.trim() !== '') { hasBlockingContent = true; break; }
                    if (node.nodeType === 1 && !node.classList.contains('mesh-phantom-grade') && node.textContent.trim() !== '') { hasBlockingContent = true; break; }
                }
            }

            if (hasBlockingContent) {
                let existing = c.querySelector('.mesh-phantom-grade');
                if (existing) existing.remove(); c.removeAttribute('data-robot-target-grade'); return;
            }

            if (!isCellUnlocked(c)) return;

            let targetForPhantom = c; // КРЕПИМ К TD, Т.К. markCell МОЖЕТ БЫТЬ 0x0
            let ph = targetForPhantom.querySelector('.mesh-phantom-grade');
            if (!ph) {
                ph = document.createElement('div');
                ph.dataset.active = 'false';
                ph.dataset.extra = hasExistingGrade ? 'true' : 'false';
                ph.className = 'mesh-phantom-grade mesh-phantom-dormant' + (hasExistingGrade ? ' mesh-phantom-extra' : '');
                ph.textContent = '+';
                ph.title = hasExistingGrade ? 'Добавить ещё оценку в эту клетку' : 'Поставить оценку';
                ph.style.pointerEvents = 'auto'; // Гарантируем кликабельность
                ph.style.zIndex = '2147483647'; // Поверх любых прозрачных щитов МЭШ
                if (!targetForPhantom.style.position) targetForPhantom.style.position = 'relative';
                targetForPhantom.appendChild(ph);
            } else {
                if (!targetForPhantom.style.position) targetForPhantom.style.position = 'relative';
                ph.dataset.extra = hasExistingGrade ? 'true' : 'false';
                ph.classList.toggle('mesh-phantom-extra', hasExistingGrade);
            }
            if (ph.dataset.active === 'true') activePhantomsCount++;
        });
    });

    drawRobotPanel(activePhantomsCount);
}

function updatePhantomVisuals(ph, cell) {
    let isActive = ph.dataset.active === 'true';
    let isExtra = ph.dataset.extra === 'true';
    ph.className = 'mesh-phantom-grade' + (isActive ? '' : ' mesh-phantom-dormant') + (isExtra ? ' mesh-phantom-extra' : '');
    ph.textContent = isActive ? ph.dataset.grade : '+';
    if (isActive) cell.dataset.robotTargetGrade = ph.dataset.grade; else cell.removeAttribute('data-robot-target-grade');
}

function updateGlobalGrades() {
    document.querySelectorAll('.mesh-phantom-grade').forEach(ph => {
        if (ph.dataset.active === 'true') {
            if (globalGradeMode !== "AUTO") ph.dataset.grade = globalGradeMode;
            else { let row = ph.closest('tr, [role="row"]'); let fAvg = getSuggestedFromRow(row); let suggested = Math.round(fAvg); if (suggested < 2) suggested = 2; if (suggested > 5) suggested = 5; ph.dataset.grade = suggested.toString(); }
            updatePhantomVisuals(ph, ph.parentElement);
        }
    });
}

function bindReloadButtons(panel) {
    panel.querySelectorAll('.mesh-panel-reload-btn').forEach(btn => {
        btn.onclick = (e) => {
            e.preventDefault();
            window.location.reload();
        };
    });
}

function clearDockGradeBar() {
    if (window.MeshTasks?.setDockQuickPanel) {
        window.MeshTasks.setDockQuickPanel(null);
    } else {
        document.getElementById('mesh-dock-grade-bar')?.remove();
    }
}

function syncDockGradeBar(count) {
    if (isRobotActive || (count === 0 && !isColumnPickerActive && !isBatchDeleteMode)) {
        clearDockGradeBar();
        return;
    }

    let bar = document.getElementById('mesh-dock-grade-bar');
    if (!bar) {
        bar = document.createElement('div');
        bar.id = 'mesh-dock-grade-bar';
    }
    window.MeshTasks?.setDockQuickPanel?.(bar);

    if (isColumnPickerActive) {
        bar.dataset.mode = 'column-picker';
        bar.innerHTML = `
            <span class="mesh-dock-grade-label">Выбор столбцов</span>
            <button type="button" id="mesh-dock-cp-apply" class="mesh-dock-primary">Применить</button>
            <button type="button" id="mesh-dock-cp-cancel" class="mesh-dock-danger">Отмена</button>
        `;
        bar.querySelector('#mesh-dock-cp-apply').onclick = applyColumnPicker;
        bar.querySelector('#mesh-dock-cp-cancel').onclick = cancelColumnPicker;
        return;
    }

    if (isBatchDeleteMode) {
        bar.dataset.mode = 'batch-delete';
        bar.innerHTML = `
            <button type="button" id="mesh-dock-del-run" class="mesh-dock-danger" ${batchDeleteSelected.size === 0 ? 'disabled' : ''}>Удалить (${batchDeleteSelected.size})</button>
            <button type="button" id="mesh-dock-del-clear">Сбросить</button>
            <button type="button" id="mesh-dock-del-exit">Готово</button>
        `;
        bar.querySelector('#mesh-dock-del-run').onclick = runBatchDelete;
        bar.querySelector('#mesh-dock-del-clear').onclick = () => {
            batchDeleteSelected.forEach(c => c.classList?.remove('mesh-batch-del-selected'));
            batchDeleteSelected.clear();
            drawRobotPanel(0);
        };
        bar.querySelector('#mesh-dock-del-exit').onclick = () => {
            exitBatchDeleteMode();
            drawRobotPanel(0);
        };
        return;
    }

    const panelWeight = document.getElementById('mesh-global-weight');
    if (bar.dataset.mode === 'grades' && bar.querySelector('#mesh-dock-grade-count')) {
        bar.querySelector('#mesh-dock-grade-count').textContent = String(count);
        const dockGradeSel = bar.querySelector('#mesh-dock-grade-select');
        if (dockGradeSel) dockGradeSel.value = globalGradeMode;
        const dockWeightSel = bar.querySelector('#mesh-dock-weight-select');
        if (dockWeightSel && panelWeight) dockWeightSel.value = panelWeight.value;
        return;
    }

    const initialWeight = panelWeight ? panelWeight.value : '2';
    bar.dataset.mode = 'grades';
    bar.innerHTML = `
        <span id="mesh-dock-grade-count" class="mesh-dock-grade-badge" title="Выбрано оценок">${count}</span>
        <button type="button" id="mesh-dock-send-btn" class="mesh-dock-primary">Отправить в МЭШ</button>
        <select id="mesh-dock-grade-select" title="Оценка для всех выделенных">
            <option value="AUTO">Средний</option>
            <option value="5">Всем 5</option>
            <option value="4">Всем 4</option>
            <option value="3">Всем 3</option>
            <option value="2">Всем 2</option>
        </select>
        <select id="mesh-dock-weight-select" title="Вес оценки">
            <option value="2">Вес 2</option>
            <option value="1">Вес 1</option>
        </select>
        <span class="mesh-dock-sep" aria-hidden="true"></span>
        <button type="button" id="mesh-dock-cp-btn" title="Выбрать столбцы">Столбцы</button>
        <button type="button" id="mesh-dock-del-btn" title="Удалить оценки">Удалить</button>
        <button type="button" id="mesh-dock-reset-btn" class="mesh-dock-danger" title="Сбросить выделенные оценки">Сброс</button>
    `;

    const dockGradeSel = bar.querySelector('#mesh-dock-grade-select');
    const dockWeightSel = bar.querySelector('#mesh-dock-weight-select');
    dockGradeSel.value = globalGradeMode;
    dockWeightSel.value = initialWeight;

    bar.querySelector('#mesh-dock-send-btn').onclick = startSmartMatrixAPI;
    dockGradeSel.onchange = (e) => {
        globalGradeMode = e.target.value;
        const panelGrade = document.getElementById('mesh-global-grade');
        if (panelGrade) panelGrade.value = globalGradeMode;
        updateGlobalGrades();
    };
    dockWeightSel.onchange = (e) => {
        const wEl = document.getElementById('mesh-global-weight');
        if (wEl) wEl.value = e.target.value;
    };
    bar.querySelector('#mesh-dock-cp-btn').onclick = startColumnPicker;
    bar.querySelector('#mesh-dock-del-btn').onclick = () => {
        isBatchDeleteMode = true;
        batchDeleteSelected.clear();
        drawRobotPanel(0);
    };
    bar.querySelector('#mesh-dock-reset-btn').onclick = () => {
        document.querySelectorAll('.mesh-phantom-grade').forEach(ph => {
            ph.dataset.active = 'false';
            updatePhantomVisuals(ph, ph.parentElement);
        });
        runCoreLogic();
    };
}

function drawRobotPanel(count) {
    let p = document.getElementById('mesh-robot-panel');
    if (!p) { p = document.createElement('div'); p.id = 'mesh-robot-panel'; document.body.appendChild(p); window.MeshTasks?.attachPanel(p); }
    p.dataset.selectionCount = count;
    p.style.display = 'flex';

    const reloadBtnHtml = `
        <div style="width:1px; height:30px; background:rgba(255,255,255,0.1); margin: 0 5px;"></div>
        <button class="mesh-panel-reload-btn" title="Обновить страницу" style="background:#27ae60; color:white; border:none; border-radius:8px; padding:10px 15px; cursor:pointer; font-weight:bold; transition:0.2s; box-shadow:0 4px 15px rgba(39, 174, 96, 0.4);" onmouseover="this.style.transform='scale(1.05)'" onmouseout="this.style.transform='scale(1)'">Обновить</button>
    `;

    if (isColumnPickerActive) {
        p.innerHTML = `
            <div style="font-size:15px; font-weight:bold; color:#f1c40f;">🎯 Кликайте по датам (заголовкам) в таблице</div>
            <div style="display:flex; gap:10px; margin-left:15px;">
                <button id="mesh-cp-apply" style="background:#27ae60; color:white; border:none; padding:8px 15px; border-radius:6px; cursor:pointer; font-weight:bold;">✅ Применить авто-оценки</button>
                <button id="mesh-cp-cancel" style="background:#e74c3c; color:white; border:none; padding:8px 15px; border-radius:6px; cursor:pointer; font-weight:bold;">❌ Отмена</button>
                ${reloadBtnHtml}
            </div>
        `;
        document.getElementById('mesh-cp-apply').onclick = applyColumnPicker; 
        document.getElementById('mesh-cp-cancel').onclick = cancelColumnPicker; 
        bindReloadButtons(p);
        syncDockGradeBar(count);
        return;
    }

    if (isBatchDeleteMode) {
        p.innerHTML = `
            <div style="font-size:13px; display:flex; flex-direction:column; gap:2px; padding-right:10px;">
                <div>Выбрано для удаления: <b id="mesh-batch-del-count" style="color:#ef4444; font-size:16px;">${batchDeleteSelected.size}</b></div>
            </div>
            <div style="display:flex; gap:8px; align-items:center; flex-wrap:wrap;">
                <button id="mesh-batch-del-run" style="background:#dc2626; color:white; border:none; padding:8px 12px; border-radius:6px; cursor:pointer; font-weight:bold;" ${batchDeleteSelected.size === 0 ? 'disabled' : ''}>Удалить выбранные (${batchDeleteSelected.size})</button>
                <button id="mesh-batch-del-clear" style="background:#34495e; color:white; border:none; padding:8px 10px; border-radius:6px; cursor:pointer;">Сбросить</button>
                <button id="mesh-batch-del-exit" style="background:#475569; color:white; border:none; padding:8px 10px; border-radius:6px; cursor:pointer;">Готово</button>
            </div>
        `;
        document.getElementById('mesh-batch-del-run').onclick = runBatchDelete;
        document.getElementById('mesh-batch-del-clear').onclick = () => {
            batchDeleteSelected.forEach(c => c.classList?.remove('mesh-batch-del-selected'));
            batchDeleteSelected.clear();
            drawRobotPanel(0);
        };
        document.getElementById('mesh-batch-del-exit').onclick = () => {
            exitBatchDeleteMode();
            drawRobotPanel(0);
        };
        syncDockGradeBar(count);
        return;
    }

    if (count === 0) {
        p.innerHTML = `
            <div style="font-size:13px; display:flex; flex-direction:column; gap:4px; padding-right:15px; border-right: 1px solid rgba(255,255,255,0.1);">
                <div style="color:#bdc3c7;">Кликните по <b>ФИО</b> или нажмите +</div>
            </div>
            <div style="display:flex; gap:10px; align-items:center; flex-wrap:wrap;">
                <button id="mesh-cp-start" style="background:#34495e; color:white; border:none; padding:8px 15px; border-radius:6px; cursor:pointer; font-weight:bold; margin-left:10px;">📅 Выбрать столбцы</button>
                <button id="mesh-batch-del-start" style="background:#7f1d1d; color:white; border:none; padding:8px 12px; border-radius:6px; cursor:pointer; font-weight:bold;" title="Выбрать несколько оценок для удаления">🗑️ Удалить несколько</button>
                <button id="mesh-panel-chart-btn" style="background:#10b981; color:white; border:none; padding:8px 12px; border-radius:6px; cursor:pointer; font-weight:bold;" title="Показать аналитику и график успеваемости">📊 График</button>
                ${reloadBtnHtml}
            </div>
        `;
        document.getElementById('mesh-cp-start').onclick = startColumnPicker;
        document.getElementById('mesh-batch-del-start').onclick = () => {
            isBatchDeleteMode = true;
            batchDeleteSelected.clear();
            drawRobotPanel(0);
        };
        const chartBtn = document.getElementById('mesh-panel-chart-btn');
        if (chartBtn) chartBtn.onclick = showPerformanceChartModal;
        bindReloadButtons(p);
        syncDockGradeBar(count);
    } else {
        // Если панель УЖЕ отрисована для count > 0, просто обновляем цифру!
        let countEl = document.getElementById('mesh-robot-count');
        if (countEl && document.getElementById('mesh-global-grade')) {
            countEl.innerText = count;
            syncDockGradeBar(count);
            return; // НЕ ПЕРЕРИСОВЫВАЕМ ИНТЕРФЕЙС, ИНАЧЕ ЗАКРОЕТСЯ ВЫПАДАЮЩЕЕ МЕНЮ
        }

        p.innerHTML = `
            <div style="font-size:13px; display:flex; flex-direction:column; gap:4px; padding-right:15px; border-right: 1px solid rgba(255,255,255,0.1);">
                <div>К отправке: <b id="mesh-robot-count" style="color:#3498db; font-size:16px;">${count}</b></div>
            </div>
            <div style="display:flex; gap:10px; align-items:center; margin-left:10px;">
                <button id="mesh-cp-start" title="Добавить столбцы" style="background:#34495e; color:white; border:none; border-radius:6px; padding:8px 10px; cursor:pointer;">Столбцы</button>
                <select id="mesh-global-grade" title="Применить ко всем выделенным" style="background:#2c2c2e; color:white; border:1px solid #3498db; border-radius:8px; padding:8px; outline:none; cursor:pointer; font-weight:bold;">
                    <option value="AUTO" ${globalGradeMode==="AUTO"?"selected":""}>Средний балл</option> <option value="5" ${globalGradeMode==="5"?"selected":""}>Всем 5</option> <option value="4" ${globalGradeMode==="4"?"selected":""}>Всем 4</option> <option value="3" ${globalGradeMode==="3"?"selected":""}>Всем 3</option> <option value="2" ${globalGradeMode==="2"?"selected":""}>Всем 2</option>
                </select>
                <select id="mesh-global-weight" title="Вес оценки" style="background:#2c2c2e; color:white; border:1px solid #9b59b6; border-radius:8px; padding:8px; outline:none; cursor:pointer; font-weight:bold;">
                    <option value="2" selected>Вес 2 (Практ. работа)</option>
                    <option value="1">Вес 1 (Ответ на уроке)</option>
                </select>
                <button id="mesh-robot-btn" style="background:#3498db; color:white; border:none; border-radius:6px; padding:10px 15px; cursor:pointer; font-weight:bold;">Отправить в МЭШ</button>
                <button id="mesh-reset-btn" title="Сбросить выделение" style="background:#e74c3c; color:white; border:none; border-radius:6px; padding:8px 10px; cursor:pointer;">Сброс</button>
                ${reloadBtnHtml}
            </div>
        `;
        document.getElementById('mesh-cp-start').onclick = startColumnPicker;
        document.getElementById('mesh-reset-btn').onclick = () => { document.querySelectorAll('.mesh-phantom-grade').forEach(ph => { ph.dataset.active = 'false'; updatePhantomVisuals(ph, ph.parentElement); }); runCoreLogic(); };
        document.getElementById('mesh-global-grade').onchange = (e) => {
            globalGradeMode = e.target.value;
            const dockGrade = document.getElementById('mesh-dock-grade-select');
            if (dockGrade) dockGrade.value = globalGradeMode;
            updateGlobalGrades();
        };
        document.getElementById('mesh-global-weight').onchange = (e) => {
            const dockWeight = document.getElementById('mesh-dock-weight-select');
            if (dockWeight) dockWeight.value = e.target.value;
        };
        document.getElementById('mesh-robot-btn').onclick = startSmartMatrixAPI;
        bindReloadButtons(p);
        syncDockGradeBar(count);
    }
}

const sleep = (ms) => new Promise(r => setTimeout(r, ms));

async function startSmartMatrixAPI(isAutoResume = false) {
    if (isRobotActive || !extSettings.autoGrader || !location.pathname.includes('/journal')) return;
    const operationRoute = location.href;
    if (isAutoResume instanceof Event) isAutoResume = false;

    let cells = Array.from(document.querySelectorAll('[data-robot-target-grade]'));
    if (cells.length === 0) {
        sessionStorage.removeItem('SPEEDMESH_PENDING_GRADES');
        if (!isAutoResume) alert("Нет выбранных оценок!");
        return;
    }

    const wDropdown = document.getElementById('mesh-global-weight');
    const selectedWeight = wDropdown ? parseInt(wDropdown.value, 10) : (window.meshAutoResumeWeight || 2);

    if (isAutoResume !== true) {
        if (!confirm(`🚀 Отправить оценки в МЭШ?\n\nВыбранный вес: ${selectedWeight}\n\nПродолжить?`)) return;
    }

    isRobotActive = true; 
    meshAbortProcess = false;
    const task = window.MeshTasks?.start({ title: 'Выставление оценок', total: cells.length, onCancel: () => { meshAbortProcess = true; } });
    if (task) document.getElementById('mesh-robot-panel')?.remove();
    clearDockGradeBar();
    try {

    let pendingToSave = cells.map(c => {
        return { attr: getMarkCellAttr(c), grade: c.dataset.robotTargetGrade, weight: selectedWeight };
    }).filter(x => x.attr);
    sessionStorage.setItem('SPEEDMESH_PENDING_GRADES', JSON.stringify(pendingToSave));
    
    const p = document.getElementById('mesh-robot-panel');
    if(p) { 
        p.innerHTML = `
            <div style="font-size:15px; text-align:center; width:100%; display:flex; align-items:center; justify-content:center; gap:15px;">
                <span>Отправка... <b id="mesh-robot-count" style="color:#2ecc71;">0 / ${cells.length}</b></span>
                <button id="mesh-robot-btn-stop" style="background:#e74c3c; color:white; border:none; border-radius:8px; padding:6px 15px; cursor:pointer; font-weight:bold; transition:0.2s;">Остановить</button>
                <div style="width:1px; height:30px; background:rgba(255,255,255,0.1); margin: 0 5px;"></div>
                <button class="mesh-panel-reload-btn" title="Обновить страницу" style="background:#27ae60; color:white; border:none; border-radius:8px; padding:6px 15px; cursor:pointer; font-weight:bold; transition:0.2s;">Обновить</button>
            </div>`;
        document.getElementById('mesh-robot-btn-stop').addEventListener('click', function() {
            meshAbortProcess = true; this.innerText = "🛑 Остановка..."; this.style.background = "#c0392b"; this.style.pointerEvents = "none";
        });
        bindReloadButtons(p);
    }

    let ok = 0; let err = 0; let firstFatalErrorLog = null; let winningGsId = null; 
    let aupd_token = null; let profile_id = null;
    const meshStolenHeaders = new Headers();
    // Headers from monitoring and native requests may use different casing. set() replaces
    // equivalent keys; passing a spread object to fetch() would concatenate their values.
    for (const key of ['MESH_AUTH_HEADERS', 'MESH_KTP_HEADERS']) {
        try {
            const captured = JSON.parse(sessionStorage.getItem(key) || '{}');
            for (const [name, value] of Object.entries(captured)) {
                if (typeof value === 'string') meshStolenHeaders.set(name, value);
            }
        } catch (error) { console.warn('MESH: не удалось прочитать заголовки запроса'); }
    }
    const singleHeaderValue = name => {
        const values = (meshStolenHeaders.get(name) || '').split(',').map(value => value.trim());
        return new Set(values).size === 1 ? values[0] : '';
    };
    const tk = document.cookie.match(/(?:^|; )aupd_token=([^;]*)/);
    const pr = document.cookie.match(/(?:^|; )profile_id=([^;]*)/);
    if (tk) aupd_token = decodeURIComponent(tk[1]);
    if (pr) profile_id = decodeURIComponent(pr[1]);
    const capturedAuth = singleHeaderValue('authorization');
    const capturedProfile = singleHeaderValue('profile-id');
    if (/^Bearer\s+[^\s,]+$/i.test(capturedAuth) && /^\d+$/.test(capturedProfile)) {
        aupd_token = capturedAuth.replace(/^Bearer\s+/i, '');
        profile_id = capturedProfile;
    }

    if (!aupd_token || !profile_id) { task?.finish('error', 'Нет авторизации. Обновите страницу и войдите в МЭШ.'); sessionStorage.removeItem('SPEEDMESH_PENDING_GRADES'); alert("❌ Ошибка авторизации. Перехват токена не удался. Обновите страницу (F5)."); isRobotActive = false; return; }

    let stolenWeight2CfId = null; let stolenWeight1CfId = null; let allPageCfIds = new Set();
    document.querySelectorAll(MARK_CELL_SEL).forEach(cell => {
        let attr = getMarkCellAttr(cell);
        let match = attr ? attr.match(/markCell[-_]\d+_\d+_(\d+)/) : null;
        if (match) {
            let cfId = parseInt(match[1], 10);
            allPageCfIds.add(cfId);
            let text = cell.innerText.replace(/\s+/g, '');
            if (/[2-5НнБб]2$/.test(text) || cell.querySelector('sub, [class*="weight"]')?.innerText.includes('2')) stolenWeight2CfId = cfId;
            else stolenWeight1CfId = cfId;
        }
    });

    let localDb = { grade_system_ids: [], control_forms: [] };
    try { const stored = window.sessionStorage.getItem('MESH_GLOBAL_DB'); if (stored) localDb = JSON.parse(stored); } catch(e) {}

    for (let i = 0; i < cells.length; i++) {
        if (meshAbortProcess || location.href !== operationRoute) break;

        task?.update({ current: i, message: `Отправка оценки ${i + 1} из ${cells.length}` });
        const cell = cells[i]; const gradeStr = cell.dataset.robotTargetGrade;
        if(p) { let counter = document.getElementById('mesh-robot-count'); if (counter) counter.innerText = `${i+1} / ${cells.length}`; }
        
        cell.scrollIntoView({ behavior: "smooth", block: "center" });
        const ph = cell.querySelector('.mesh-phantom-grade'); if (ph) ph.style.display = 'none';
        
        let attr = getMarkCellAttr(cell);
        let cellSuccess = false;

        if (attr) {
            let parts = attr.replace('markCell-', '').split('_');
            const studentId = parseInt(parts[0], 10); const lessonId = parseInt(parts[1], 10);
            const isInternal = isInternalMarkAttr(attr);
            const isItog = isInternal || isItogCell(cell);
            let domCfId = !isInternal && parts[2] !== "null" && parts[2] !== "undefined" ? parseInt(parts[2], 10) : null;

            let currentWeightToUse = isItog ? 1 : selectedWeight;
            if (!isItog && isAutoResume === true && typeof pendingToSave !== 'undefined') {
                let savedEntry = pendingToSave.find(p => p.attr === attr);
                if (savedEntry && savedEntry.weight) currentWeightToUse = savedEntry.weight;
            }

            let success = false; let lastErrTxt = ""; let returnedMarkId = null; let winningCfId = null;

            if (isInternal) {
                try {
                    const groupInfo = await getCurrentJournalGroupInfo();
                    const reqHeaders = new Headers(meshStolenHeaders);
                    reqHeaders.set('Accept', 'application/json');
                    reqHeaders.set('Content-Type', 'application/json');
                    reqHeaders.set('Authorization', `Bearer ${aupd_token}`);
                    reqHeaders.set('Profile-Id', profile_id);
                    reqHeaders.set('x-mes-subsystem', 'journalw');
                    const payload = {
                        student_profile_id: studentId,
                        attestation_period_id: lessonId,
                        subject_id: groupInfo?.subject_id ?? null,
                        parent_subject_id: groupInfo?.parent_subject_id ?? null,
                        knowledge_field_id: groupInfo?.knowledge_field_id ?? null,
                        value: Number(gradeStr),
                        attested: true,
                        grade_system_type: 'five',
                        academic_year_id: Number(groupInfo?.academic_year_id || meshStolenHeaders?.aid || 14),
                        academic_debt: false,
                        is_good_reason: false
                    };
                    const res = await fetch("https://school.mos.ru/api/profeducation/core/teacher/v1/internal_marks", {
                        method: "POST",
                        headers: reqHeaders,
                        credentials: 'include',
                        body: JSON.stringify(payload),
                        signal: AbortSignal.timeout(30000)
                    });
                    if (res.ok) {
                        success = true;
                        try { const resData = await res.json(); returnedMarkId = resData.id || (Array.isArray(resData) && resData[0] ? resData[0].id : null); } catch(e) {}
                    } else {
                        lastErrTxt = await res.text();
                        if (res.status === 401 || res.status === 403 || res.status === 429 || res.status >= 500) {
                            meshAbortProcess = true;
                        }
                    }
                } catch (e) {
                    lastErrTxt = e.message;
                    meshAbortProcess = true;
                }
            } else {
                let cfs = [];
                // ПРИОРИТЕТ 1: Точно известная форма контроля для выбранного веса
                if (currentWeightToUse === 2 && stolenWeight2CfId) cfs.push(stolenWeight2CfId);
                if (currentWeightToUse === 1 && stolenWeight1CfId) cfs.push(stolenWeight1CfId);
                
                // ПРИОРИТЕТ 2: Дефолтная форма, привязанная к ячейке (если не добавлена ранее)
                if (domCfId && !cfs.includes(domCfId)) cfs.push(domCfId);
                
                // ПРИОРИТЕТ 3: Все остальные формы на странице
                Array.from(allPageCfIds).forEach(id => { if (!cfs.includes(id)) cfs.push(id); });
                if (localDb.control_forms) { [...localDb.control_forms].reverse().forEach(cf => { if (!cfs.includes(cf)) cfs.push(cf); }); }
                
                // ПРИОРИТЕТ 4: null (иногда МЭШ сам назначает)
                if (currentWeightToUse === 1 && !cfs.includes(null)) cfs.push(null); 

                let gsIds = [...new Set([...localDb.grade_system_ids, 50365, 35133, 40166])]; 
                if (winningGsId !== null) gsIds = [winningGsId, ...gsIds.filter(id => id !== winningGsId)];

                let combosToTry = [];
                for (let cf of cfs) { for (let gs of gsIds) combosToTry.push({ w: currentWeightToUse, gs: gs, c: cf }); } 

                for (let combo of combosToTry) {
                    if (meshAbortProcess || location.href !== operationRoute) break;
                    try {
                        const reqHeaders = new Headers(meshStolenHeaders);
                        reqHeaders.set('Accept', 'application/json');
                        reqHeaders.set('Content-Type', 'application/json');
                        reqHeaders.set('Authorization', `Bearer ${aupd_token}`);
                        reqHeaders.set('Profile-Id', profile_id);
                        reqHeaders.set('x-mes-subsystem', 'journalw');
                        const payload = { "comment": "", "is_exam": false, "is_criterion": false, "is_point": false, "point_date": "", "schedule_lesson_id": lessonId, "student_profile_id": studentId, "teacher_id": parseInt(profile_id, 10), "control_form_id": combo.c, "weight": combo.w, "theme_frame_integration_id": null, "course_lesson_topic_id": null, "grade_origins": [{"grade_origin": gradeStr, "grade_system_id": combo.gs}], "grade_system_type": false };
                        const res = await fetch("https://school.mos.ru/api/profeducation/core/teacher/v1/marks", { method: "POST", headers: reqHeaders, body: JSON.stringify(payload), signal: AbortSignal.timeout(30000) });
                        if (res.ok) { 
                            success = true; winningGsId = combo.gs; winningCfId = combo.c;
                            try { const resData = await res.json(); returnedMarkId = resData.id || (Array.isArray(resData) && resData[0] ? resData[0].id : null); } catch(e) {}
                            break;
                        } else { 
                            lastErrTxt = await res.text(); 
                            if (res.status === 401 || res.status === 403 || res.status === 429 || res.status >= 500) {
                                // Retrying a POST after reload can duplicate marks and loop forever.
                                meshAbortProcess = true;
                                break;
                            }
                        }
                    } catch (e) { 
                        lastErrTxt = e.message; 
                        // The server may have accepted the mark before the connection failed.
                        meshAbortProcess = true;
                        break;
                    }
                }
            }

            if (success) { 
                ok++; 
                try {
                    pendingToSave = pendingToSave.filter(p => p.attr !== attr);
                    sessionStorage.setItem('SPEEDMESH_PENDING_GRADES', JSON.stringify(pendingToSave));
                } catch(e) {}
                let badge = document.createElement('div'); 
                badge.className = 'api-success-badge'; 
                badge.innerHTML = (!isItog && currentWeightToUse > 1) ? `${gradeStr}<sub>${currentWeightToUse}</sub>` : `${gradeStr}`;
                
                if (window.getComputedStyle(cell).position === 'static') cell.style.position = 'relative';
                
                Array.from(cell.children).forEach(child => { if (child.style) child.style.opacity = '0'; });
                
                const row = cell.closest('tr, [role="row"]');
                const studentName = (row?.children?.[0]?.textContent || '').trim().replace(/^\d+\s*\.?\s*/, '');
                const mapStorageKey = isInternal ? 'MESH_INTERNAL_MARKS_MAP' : 'MESH_MARKS_MAP';
                if (returnedMarkId) {
                    try {
                        const map = JSON.parse(window.sessionStorage.getItem(mapStorageKey) || '{}');
                        map[`${studentId}_${lessonId}`] = returnedMarkId;
                        window.sessionStorage.setItem(mapStorageKey, JSON.stringify(map));
                    } catch {}
                    badge.title = "Выставлено в МЭШ. Кликните для отмены"; 
                    badge.style.cursor = "pointer";
                    badge.onclick = (e) => { e.preventDefault(); e.stopPropagation(); executeUndoDelete(returnedMarkId, badge, cell, { studentName, gradeText: gradeStr, mapKey: `${studentId}_${lessonId}`, isInternalMark: isInternal }); };
                    undoHistoryStack.push({ id: returnedMarkId, badge: badge, cell: cell });
                }
                window.MeshTasks?.recordAction?.({
                    type: 'grade_add',
                    label: `Выставлена ${gradeStr}${isItog ? ' (итог)' : currentWeightToUse > 1 ? ' (вес ' + currentWeightToUse + ')' : ''}`,
                    detail: studentName,
                    meta: { markId: returnedMarkId, studentId, lessonId, grade: gradeStr, weight: currentWeightToUse, controlFormId: winningCfId, gradeSystemId: winningGsId, studentName, isInternalMark: isInternal },
                    undo: returnedMarkId ? async () => executeUndoDelete(returnedMarkId, badge, cell, { skipConfirm: true, mapKey: `${studentId}_${lessonId}`, recordHistory: false, isInternalMark: isInternal }) : null
                });
                
                cell.appendChild(badge);
            } 
            else { 
                err++; 
                let errBadge = document.createElement('div');
                errBadge.className = 'api-error-badge';
                errBadge.title = lastErrTxt;
                errBadge.innerHTML = `×${gradeStr}`;
                if (window.getComputedStyle(cell).position === 'static') cell.style.position = 'relative';
                cell.appendChild(errBadge);
                if (err === 1) firstFatalErrorLog = { server_response: lastErrTxt }; 
            }
            cellSuccess = success;
        } else { err++; (cell.querySelector('div') || cell).innerHTML = `<div class="api-error-badge">❌ Сбой (${gradeStr})</div>`; }
        if (cellSuccess) { cell.removeAttribute('data-robot-target-grade'); if (ph) ph.remove(); }
        else if (ph) { ph.style.display = ''; }
        task?.update({ current: i + 1, message: `Выставлено: ${ok}. Ошибок: ${err}.` });
        await sleep(10); // Сверхбыстрая отправка
    }
    
    isRobotActive = false;
    sessionStorage.removeItem('SPEEDMESH_PENDING_GRADES');

    task?.finish(err > 0 ? 'error' : meshAbortProcess || location.href !== operationRoute ? 'cancelled' : 'done',
        `Выставлено: ${ok}. Ошибок: ${err}.` + (meshAbortProcess ? ' Перед повтором проверьте журнал.' : '') +
        (firstFatalErrorLog ? ' Ответ: ' + String(firstFatalErrorLog.server_response).slice(0, 400) : ''));
    if (err > 0 && firstFatalErrorLog && ok === 0 && !task) {
        let logText = JSON.stringify(firstFatalErrorLog, null, 2); console.error("🔥 Ошибка сервера:\n", logText); prompt(`Отправка остановлена. Перед повтором проверьте фактические оценки в журнале. Лог ошибки:\n\n`, logText);
    }
    if (p) {
        p.innerHTML = `
            <div style="font-size:12px;">${meshAbortProcess ? "Остановлено. Перед повтором проверьте журнал." : "Обработка завершена."}</div>
            <div style="font-size:16px; font-weight:bold; color:#2ecc71; margin-right: 10px;">Выставлено: ${ok} | Ошибок: ${err}</div>
            <button class="mesh-panel-reload-btn" style="background:#2ecc71; color:white; border:none; border-radius:8px; padding:10px 20px; cursor:pointer; font-weight:bold; font-size:14px; box-shadow: 0 4px 15px rgba(46, 204, 113, 0.4); transition: 0.2s;" onmouseover="this.style.transform='scale(1.05)'" onmouseout="this.style.transform='scale(1)'">Обновить (Синхронизация с МЭШ)</button>
        `;
        bindReloadButtons(p);
    }
    } catch (error) {
        task?.finish('error', 'Отправка прервана. Перед повтором проверьте журнал. ' + error.message);
        console.error('MESH grades:', error);
        const panel = document.getElementById('mesh-robot-panel');
        if (panel) panel.textContent = 'Отправка прервана. Проверьте оценки в журнале перед повтором. ' + error.message;
    } finally {
        isRobotActive = false;
        sessionStorage.removeItem('SPEEDMESH_PENDING_GRADES');
        task?.finish('error', 'Отправка прервана. Проверьте журнал.');
        if (task && location.href === operationRoute) runCoreLogic();
    }
}
async function runBatchDelete() {
    const targets = Array.from(batchDeleteSelected).filter(c => c && c.isConnected);
    if (targets.length === 0) return;

    const ok = await confirmDeleteGrade({ studentName: `Выбрано оценок: ${targets.length}`, gradeText: '' });
    if (!ok) return;

    meshAbortProcess = false;
    const task = window.MeshTasks?.start({
        title: 'Массовое удаление оценок',
        total: targets.length,
        cancellable: true,
        onCancel: () => { meshAbortProcess = true; }
    });

    let deletedCount = 0;
    let errCount = 0;
    for (let i = 0; i < targets.length; i++) {
        if (meshAbortProcess || task?.cancelled) break;
        const cell = targets[i];
        const td = cell.closest('td, [role="gridcell"]') || cell;
        const meta = extractCellGradeMeta(cell, td);
        task?.update({ current: i, message: `Удаление ${i + 1} из ${targets.length}: ${meta.studentName || ''}` });

        const { markId, mapKey } = await resolveMarkIdForCell(meta.studentId, meta.lessonId, cell);
        if (!markId) {
            errCount++;
            cell.classList.remove('mesh-batch-del-selected');
            continue;
        }
        const visualTarget = Array.from(cell.querySelectorAll('div, span, p')).find(el => !el.classList.contains('mesh-phantom-grade')) || cell;
        const resOk = await executeUndoDelete(markId, visualTarget, cell, {
            skipConfirm: true,
            studentName: meta.studentName,
            gradeText: meta.grade,
            mapKey,
            recordHistory: true,
            silent: true,
            meta
        });
        cell.classList.remove('mesh-batch-del-selected');
        if (resOk) deletedCount++; else errCount++;
        task?.update({ current: i + 1, message: `Удалено: ${deletedCount}. Ошибок: ${errCount}.` });
        await sleep(10);
    }

    task?.finish(errCount > 0 ? 'error' : meshAbortProcess ? 'cancelled' : 'done', `Удалено: ${deletedCount}. Ошибок: ${errCount}.`);
    exitBatchDeleteMode();
    drawRobotPanel(0);
    runCoreLogic();
    highlightLowGradeCountStudents();
    showToast(`Удалено оценок: ${deletedCount}${errCount ? `, ошибок: ${errCount}` : ''}`);
}

// === ГЛОБАЛЬНЫЙ ПЕРЕХВАТЧИК КЛИКОВ (EVENT DELEGATION) ===
// Позволяет обойти любые блокировки React и z-index
document.addEventListener('mousedown', (e) => {
    if (e.button !== 0) return;
    if (isBatchDeleteMode && !isRobotActive && location.pathname.includes('/journal')) {
        if (e.target.closest('#mesh-task-center, #mesh-robot-panel, #mesh-delete-confirm-modal, #mesh-dock-grade-bar')) return;
        const td = e.target.closest('td, [role="gridcell"]');
        if (td && !td.closest('thead') && !td.closest('.ant-table-thead')) {
            const cell = e.target.closest(MARK_CELL_SEL) || td.querySelector(MARK_CELL_SEL);
            if (cell) {
                e.preventDefault();
                e.stopPropagation();
                if (countMarksInCell(td) === 0) return;
                const disabledBy = cell.getAttribute('data-disabled-by');
                if (disabledBy && disabledBy !== 'NOT_DISABLED') {
                    showToast('Ячейка заблокирована МЭШ — удалить оценку нельзя.');
                    return;
                }
                if (batchDeleteSelected.has(cell)) {
                    batchDeleteSelected.delete(cell);
                    cell.classList.remove('mesh-batch-del-selected');
                } else {
                    batchDeleteSelected.add(cell);
                    cell.classList.add('mesh-batch-del-selected');
                }
                drawRobotPanel(0);
                return;
            }
        }
    }
    let ph = e.target.closest('.mesh-phantom-grade');
    if (!ph) return;
    if (isAbsenceModeActive()) {
        removePhantomsAndPanel();
        return;
    }

    e.preventDefault(); 
    e.stopPropagation(); 
    
    let c = ph.closest('td, [role="gridcell"]') || ph.parentElement;
    let row = c.closest('tr, [role="row"], .Dnevnik-grid-row') || c.closest('div.TableRow') || c.parentElement.closest('tr');
    let fAvg = row ? getSuggestedFromRow(row) : 0;
    let suggested = Math.round(fAvg); if (suggested < 2) suggested = 2; if (suggested > 5) suggested = 5;

    if (ph.dataset.active === 'false') { 
        ph.dataset.active = 'true'; 
        ph.dataset.grade = globalGradeMode === "AUTO" ? suggested.toString() : globalGradeMode; 
    } else { 
        let g = parseInt(ph.dataset.grade); 
        g--; 
        if (g < 2) g = 5; 
        ph.dataset.grade = g.toString(); 
    }
    updatePhantomVisuals(ph, c); 
    runCoreLogic(); 
}, { capture: true });

document.addEventListener('click', (e) => {
    if (!isBatchDeleteMode || isRobotActive || !location.pathname.includes('/journal')) return;
    if (e.target.closest('#mesh-task-center, #mesh-robot-panel, #mesh-delete-confirm-modal')) return;
    const td = e.target.closest('td, [role="gridcell"]');
    if (td && !td.closest('thead') && !td.closest('.ant-table-thead')) {
        const cell = e.target.closest(MARK_CELL_SEL) || td.querySelector(MARK_CELL_SEL);
        if (cell) {
            e.preventDefault();
            e.stopPropagation();
        }
    }
}, { capture: true });

document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && isBatchDeleteMode) {
        exitBatchDeleteMode();
        drawRobotPanel(0);
    }
});

document.addEventListener('contextmenu', async (e) => {
    const targetEl = e.target?.nodeType === 1 ? e.target : e.target?.parentElement;
    if (!targetEl) return;

    const directPh = targetEl.closest('.mesh-phantom-grade');
    const td = targetEl.closest('td, [role="gridcell"]');
    const isJournalBodyCell = Boolean(location.pathname.includes('/journal') && td && !td.closest('thead') && !td.closest('.ant-table-thead'));
    const cell = isJournalBodyCell ? ((directPh ? null : targetEl.closest(MARK_CELL_SEL)) || td.querySelector(MARK_CELL_SEL)) : null;
    const isGradeCellArea = Boolean(directPh || cell || (isJournalBodyCell && td.querySelector('.mesh-phantom-grade')));

    if (isGradeCellArea) {
        e.preventDefault();
        e.stopPropagation();
    }

    if (isBatchDeleteMode) {
        if (cell && batchDeleteSelected.has(cell)) {
            batchDeleteSelected.delete(cell);
            cell.classList.remove('mesh-batch-del-selected');
            drawRobotPanel(0);
        }
        return;
    }

    const activePh = directPh?.dataset?.active === 'true'
        ? directPh
        : td?.querySelector?.('.mesh-phantom-grade[data-active="true"]');

    // 1. В режиме быстрого выставления: ПКМ по ещё не отправленной оценке сразу удаляет её
    if (activePh) {
        e.preventDefault();
        e.stopPropagation();
        activePh.dataset.active = 'false';
        const c = activePh.closest('td, [role="gridcell"]') || activePh.parentElement;
        updatePhantomVisuals(activePh, c);
        runCoreLogic();
        return;
    }

    // 2. Удаление уже выставленной оценки в клетке по ПКМ (даже если поверх неё есть неактивный «+» доп. оценки)
    if (!isJournalBodyCell || isRobotActive || isAbsenceModeActive()) return;
    if (!cell || countMarksInCell(td) === 0) return;

    e.preventDefault();
    e.stopPropagation();

    const disabledBy = cell.getAttribute('data-disabled-by');
    if (disabledBy && disabledBy !== 'NOT_DISABLED') {
        showToast('Ячейка заблокирована МЭШ — удалить оценку нельзя.');
        return;
    }

    const attr = getMarkCellAttr(cell);
    const parts = attr.replace('markCell-', '').split('_');
    const studentId = parts[0];
    const lessonId = parts[1];
    if (!studentId || !lessonId) return;

    const row = td.closest('tr, [role="row"]');
    const rawName = (row?.children?.[0]?.textContent || '').trim().replace(/^\d+\s*\.?\s*/, '');
    const cellClone = cell.cloneNode(true);
    cellClone.querySelectorAll('.mesh-phantom-grade').forEach(n => n.remove());
    const gradeText = (cellClone.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 12);

    const { markId, mapKey } = await resolveMarkIdForCell(studentId, lessonId, cell);
    if (!markId) {
        showToast('Не удалось определить ID оценки. Удалите её штатным способом МЭШ.');
        return;
    }
    const visualTarget = Array.from(cell.querySelectorAll('div, span, p')).find(el => !el.classList.contains('mesh-phantom-grade')) || cell;
    executeUndoDelete(markId, visualTarget, cell, {
        studentName: rawName,
        gradeText,
        mapKey
    });
}, { capture: true });


// --- АВТО-ПЕРЕИМЕНОВАНИЕ ВКЛАДКИ ---
let lastRenamedJournalHref = '';
function renameJournalTab() {
    if (document.hidden || !window.location.href.includes('/journal')) return;
    if (lastRenamedJournalHref === window.location.href) return;

    const headers = document.querySelectorAll('h1, h2, h3, [class*="header"], [class*="title"], [class*="breadcrumb"]');
    let sampleText = '';
    for (let i = 0; i < headers.length && i < 6; i++) {
        sampleText += ' ' + (headers[i].textContent || '');
    }
    // Захватываем основную часть в match[1], а хвост вроде "-25" игнорируем
    const match = sampleText.match(/([А-ЯЁA-Z]{2,5}-?\d{2,4})(?:-\d{1,2})?|\b(\d{1,2}\s*["']?[А-ЯЁA-Z]["']?)\b/);
    
    if (match) {
        const newTitle = match[1] || match[2];
        if (document.title !== newTitle) {
            document.title = newTitle;
        }
        lastRenamedJournalHref = window.location.href;
    }
}

let lastMissingGradesSig = null;
function scanMissingGradesOnJournal(now = new Date()) {
    if (!location.pathname.includes('/journal')) return;
    if (typeof chrome === 'undefined' || !chrome.storage?.local) return;

    const headerRows = Array.from(document.querySelectorAll('thead tr'));
    if (headerRows.length === 0) return;
    const leafHeaders = Array.from(headerRows[headerRows.length - 1].querySelectorAll('th, td'));
    if (leafHeaders.length === 0) return;

    const bodyRows = Array.from(document.querySelectorAll('tbody tr, [role="row"]')).filter(
        r => !r.closest('thead, .ant-table-thead') && r.querySelector('[data-test-component*="markCell"], [data-test-id*="markCell"]')
    );
    if (bodyRows.length === 0) return;

    const msk = new Date(now.getTime() + 3 * 3600 * 1000);
    const curYear = msk.getUTCFullYear();
    const curMonth = msk.getUTCMonth() + 1;
    const curDay = msk.getUTCDate();

    const missingDates = [];
    for (let colIdx = 0; colIdx < leafHeaders.length; colIdx++) {
        const hdrText = (leafHeaders[colIdx].textContent || '').replace(/\s+/g, ' ').trim();
        if (/итог|ср\.?|средн|аттест|теме/i.test(hdrText)) continue;
        const m = hdrText.match(/\b(\d{1,2})\.(\d{2})\b/);
        if (!m) continue;
        const dd = parseInt(m[1], 10);
        const mm = parseInt(m[2], 10);
        if (dd < 1 || dd > 31 || mm < 1 || mm > 12) continue;

        // Учитываем только прошедшие и сегодняшние занятия (учебный год: сен-дек vs янв-июн)
        const academicCurrent = (curMonth >= 9 ? 0 : 12) + curMonth;
        const academicCol = (mm >= 9 ? 0 : 12) + mm;
        if (academicCol > academicCurrent || (academicCol === academicCurrent && dd > curDay)) continue;

        let hasAnyMarkCell = false;
        let hasNumericGrade = false;
        for (const row of bodyRows) {
            const cell = row.children[colIdx];
            if (!cell) continue;
            const mc = cell.hasAttribute('data-test-component') || cell.hasAttribute('data-test-id')
                ? cell
                : cell.querySelector('[data-test-component*="markCell"], [data-test-id*="markCell"]');
            if (!mc) continue;
            hasAnyMarkCell = true;
            const txt = (mc.textContent || '').trim();
            if (/[2-5]/.test(txt)) {
                hasNumericGrade = true;
                break;
            }
        }
        if (hasAnyMarkCell && !hasNumericGrade) {
            const dateStr = `${String(dd).padStart(2, '0')}.${String(mm).padStart(2, '0')}`;
            if (!missingDates.includes(dateStr)) missingDates.push(dateStr);
        }
    }

    const journalKey = location.pathname;
    const sig = `${journalKey}:${missingDates.join(',')}`;
    if (sig === lastMissingGradesSig) return;
    lastMissingGradesSig = sig;

    const groupMatch = (document.title || '').match(/([А-ЯЁA-Z]{2,5}-?\d{2,4})/) || (document.body?.innerText || '').slice(0, 400).match(/([А-ЯЁA-Z]{2,5}-?\d{2,4})/);
    const groupName = groupMatch ? groupMatch[1] : (document.title || 'Журнал');
    const h1 = document.querySelector('h1, h2')?.textContent?.trim() || '';

    chrome.storage.local.get(['meshMissingGradesByJournal'], (store) => {
        const nextMap = { ...(store?.meshMissingGradesByJournal || {}) };
        if (missingDates.length > 0) {
            nextMap[journalKey] = {
                groupName,
                subjectName: h1.slice(0, 80),
                url: location.href,
                dates: missingDates,
                updatedAt: Date.now()
            };
        } else {
            delete nextMap[journalKey];
        }
        chrome.storage.local.set({ meshMissingGradesByJournal: nextMap });
    });
}

window.MeshMissingGradesScanner = { scanMissingGradesOnJournal };

// --- ГРАФИК И АНАЛИТИКА УСПЕВАЕМОСТИ ---
function showPerformanceChartModal() {
    if (!window.location.href.includes('/journal')) {
        let toast = document.createElement('div');
        toast.innerHTML = '⚠️ <b>График успеваемости:</b> перейдите на страницу журнала!';
        toast.style.cssText = 'position:fixed; top:20px; right:20px; background:#1e293b; color:#f8fafc; border:1px solid #f59e0b; padding:12px 18px; border-radius:10px; z-index:99999999; box-shadow:0 10px 25px rgba(0,0,0,0.5); font-family:sans-serif; font-size:13px;';
        document.body.appendChild(toast);
        setTimeout(() => toast.remove(), 4000);
        return;
    }

    let existing = document.getElementById('speedmesh-chart-modal');
    if (existing) existing.remove();

    let counts = { 5: 0, 4: 0, 3: 0, 2: 0 };
    let totalMarks = 0;
    let sumMarks = 0;

    let rows = Array.from(document.querySelectorAll('tr, [role="row"], .Dnevnik-grid-row'));
    let studentStats = [];

    rows.forEach(r => {
        let nameEl = r.querySelector('span[title]') || r.querySelector('td:first-child') || r.querySelector('[role="rowheader"]');
        let name = nameEl ? (nameEl.getAttribute('title') || nameEl.innerText.trim()) : '';
        if (!name || name.length < 3 || /^\d+$/.test(name) || name.includes('Тема') || name.includes('Итог')) return;

        let cells = r.querySelectorAll('[data-test-component*="markCell"]');
        if (cells.length === 0) return;

        let sGrades = [];
        cells.forEach(c => {
            let attr = c.getAttribute('data-test-component') || '';
            if (attr.includes('_average') || attr.includes('internalMark')) return;
            let clone = c.cloneNode(true);
            clone.querySelectorAll('.visually-hidden, [aria-hidden="true"], [style*="display: none"]').forEach(el => el.remove());
            let spans = clone.querySelectorAll('span');
            let rawText = spans.length >= 1 ? spans[0].textContent.trim() : clone.textContent.trim();
            let g = parseInt(rawText);
            if (!isNaN(g) && g >= 2 && g <= 5) {
                sGrades.push(g);
                counts[g]++;
                totalMarks++;
                sumMarks += g;
            }
        });

        if (sGrades.length > 0) {
            let avg = (sGrades.reduce((a, b) => a + b, 0) / sGrades.length).toFixed(2);
            studentStats.push({ name, avg: parseFloat(avg), gradesCount: sGrades.length });
        }
    });

    studentStats.sort((a, b) => b.avg - a.avg);

    let groupAvg = totalMarks > 0 ? (sumMarks / totalMarks).toFixed(2) : "0.00";
    let quality = totalMarks > 0 ? (((counts[5] + counts[4]) / totalMarks) * 100).toFixed(1) : "0";
    let success = totalMarks > 0 ? (((counts[5] + counts[4] + counts[3]) / totalMarks) * 100).toFixed(1) : "0";
    let sou = totalMarks > 0 ? (((counts[5] * 100 + counts[4] * 64 + counts[3] * 36 + counts[2] * 16) / totalMarks)).toFixed(1) : "0.0";

    let maxVal = Math.max(counts[5], counts[4], counts[3], counts[2], 1);
    let barH = g => Math.round((counts[g] / maxVal) * 130);

    const escapeHtml = (str) => String(str ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');

    document.getElementById('speedmesh-chart-modal')?.remove();
    const modal = document.createElement('div');
    modal.id = 'speedmesh-chart-modal';
    modal.style.cssText = 'position:fixed; top:0; left:0; width:100vw; height:100vh; background:rgba(15,23,42,0.8); backdrop-filter:blur(8px); z-index:99999999; display:flex; align-items:center; justify-content:center; font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif; color:#f8fafc;';
    modal.innerHTML = `
        <div style="background:#1e293b; border:1px solid #334155; border-radius:16px; width:640px; max-width:92vw; max-height:90vh; overflow-y:auto; box-shadow:0 25px 50px -12px rgba(0,0,0,0.7); padding:24px; display:flex; flex-direction:column; gap:20px;">
            <div style="display:flex; justify-content:space-between; align-items:center; border-bottom:1px solid #334155; padding-bottom:12px;">
                <div style="display:flex; align-items:center; gap:10px;">
                    <span style="font-size:24px;">📊</span>
                    <div>
                        <div style="font-size:18px; font-weight:700; color:#fff;">Аналитика успеваемости</div>
                        <div style="font-size:12px; color:#94a3b8;">Статистика оценок текущей группы</div>
                    </div>
                </div>
                <button id="mesh-close-chart" style="background:transparent; border:none; color:#94a3b8; font-size:24px; cursor:pointer; padding:0 6px; line-height:1;">&times;</button>
            </div>

            <div style="display:grid; grid-template-columns:repeat(5, 1fr); gap:10px;">
                <div style="background:#0f172a; padding:12px; border-radius:10px; border:1px solid #334155; text-align:center;">
                    <div style="font-size:11px; color:#94a3b8; text-transform:uppercase;">Всего оценок</div>
                    <div style="font-size:22px; font-weight:700; color:#60a5fa; margin-top:4px;">${totalMarks}</div>
                </div>
                <div style="background:#0f172a; padding:12px; border-radius:10px; border:1px solid #334155; text-align:center;">
                    <div style="font-size:11px; color:#94a3b8; text-transform:uppercase;">Средний балл</div>
                    <div style="font-size:22px; font-weight:700; color:#10b981; margin-top:4px;">${groupAvg}</div>
                </div>
                <div style="background:#0f172a; padding:12px; border-radius:10px; border:1px solid #334155; text-align:center;">
                    <div style="font-size:11px; color:#94a3b8; text-transform:uppercase;">Качество</div>
                    <div style="font-size:22px; font-weight:700; color:#a855f7; margin-top:4px;">${quality}%</div>
                </div>
                <div style="background:#0f172a; padding:12px; border-radius:10px; border:1px solid #334155; text-align:center;">
                    <div style="font-size:11px; color:#94a3b8; text-transform:uppercase;">Успеваемость</div>
                    <div style="font-size:22px; font-weight:700; color:#f59e0b; margin-top:4px;">${success}%</div>
                </div>
                <div style="background:#0f172a; padding:12px; border-radius:10px; border:1px solid #334155; text-align:center;" title="Степень обученности учащихся (по Симонову)">
                    <div style="font-size:11px; color:#94a3b8; text-transform:uppercase;">СОУ</div>
                    <div style="font-size:22px; font-weight:700; color:#38bdf8; margin-top:4px;">${sou}%</div>
                </div>
            </div>

            <div style="background:#0f172a; padding:16px; border-radius:12px; border:1px solid #334155;">
                <div style="font-size:12px; font-weight:600; color:#cbd5e1; margin-bottom:14px; text-transform:uppercase; letter-spacing:0.5px;">Распределение оценок</div>
                <div style="display:flex; justify-content:space-around; align-items:flex-end; height:150px; padding-top:10px; border-bottom:2px solid #334155;">
                    <div style="display:flex; flex-direction:column; align-items:center; gap:6px; flex:1;">
                        <span style="font-size:12px; font-weight:700; color:#10b981;">${counts[5]}</span>
                        <div style="width:48px; max-width:80%; height:${barH(5)}px; background:linear-gradient(180deg, #10b981 0%, #059669 100%); border-radius:6px 6px 0 0; min-height:4px;"></div>
                    </div>
                    <div style="display:flex; flex-direction:column; align-items:center; gap:6px; flex:1;">
                        <span style="font-size:12px; font-weight:700; color:#3b82f6;">${counts[4]}</span>
                        <div style="width:48px; max-width:80%; height:${barH(4)}px; background:linear-gradient(180deg, #3b82f6 0%, #2563eb 100%); border-radius:6px 6px 0 0; min-height:4px;"></div>
                    </div>
                    <div style="display:flex; flex-direction:column; align-items:center; gap:6px; flex:1;">
                        <span style="font-size:12px; font-weight:700; color:#f59e0b;">${counts[3]}</span>
                        <div style="width:48px; max-width:80%; height:${barH(3)}px; background:linear-gradient(180deg, #f59e0b 0%, #d97706 100%); border-radius:6px 6px 0 0; min-height:4px;"></div>
                    </div>
                    <div style="display:flex; flex-direction:column; align-items:center; gap:6px; flex:1;">
                        <span style="font-size:12px; font-weight:700; color:#ef4444;">${counts[2]}</span>
                        <div style="width:48px; max-width:80%; height:${barH(2)}px; background:linear-gradient(180deg, #ef4444 0%, #dc2626 100%); border-radius:6px 6px 0 0; min-height:4px;"></div>
                    </div>
                </div>
                <div style="display:flex; justify-content:space-around; margin-top:8px; font-weight:700; font-size:12px;">
                    <span style="color:#10b981; flex:1; text-align:center;">5 (Отлично)</span>
                    <span style="color:#3b82f6; flex:1; text-align:center;">4 (Хорошо)</span>
                    <span style="color:#f59e0b; flex:1; text-align:center;">3 (Удовл.)</span>
                    <span style="color:#ef4444; flex:1; text-align:center;">2 (Неуд.)</span>
                </div>
            </div>

            <div style="display:grid; grid-template-columns:1fr 1fr; gap:12px;">
                <div style="background:#0f172a; padding:12px; border-radius:10px; border:1px solid #334155;">
                    <div style="font-size:12px; font-weight:600; color:#10b981; margin-bottom:8px;">Лидеры успеваемости</div>
                    ${studentStats.slice(0, 4).map((s, i) => `
                        <div style="display:flex; justify-content:space-between; font-size:12px; padding:3px 0; border-bottom:1px solid #1e293b;">
                            <span style="color:#cbd5e1; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; max-width:180px;">${i+1}. ${escapeHtml(s.name)}</span>
                            <b style="color:#10b981;">${s.avg}</b>
                        </div>
                    `).join('') || '<div style="font-size:11px; color:#64748b;">Нет данных</div>'}
                </div>
                <div style="background:#0f172a; padding:12px; border-radius:10px; border:1px solid #334155;">
                    <div style="font-size:12px; font-weight:600; color:#f59e0b; margin-bottom:8px;">Требуют внимания (&lt; 3.5)</div>
                    ${studentStats.filter(s => s.avg < 3.5).slice(0, 4).map(s => `
                        <div style="display:flex; justify-content:space-between; font-size:12px; padding:3px 0; border-bottom:1px solid #1e293b;">
                            <span style="color:#cbd5e1; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; max-width:180px;">${escapeHtml(s.name)}</span>
                            <b style="color:#f87171;">${s.avg}</b>
                        </div>
                    `).join('') || '<div style="font-size:11px; color:#10b981;">Все студенты аттестованы 👍</div>'}
                </div>
            </div>

            <div style="display:flex; justify-content:flex-end; flex-wrap:wrap; gap:10px; margin-top:4px;">
                <button id="mesh-copy-report-table" style="background:#0f766e; color:#fff; border:none; padding:8px 16px; border-radius:8px; font-size:12px; font-weight:600; cursor:pointer;">📊 Таблица для отчёта</button>
                <button id="mesh-copy-chart-summary" style="background:#334155; color:#fff; border:none; padding:8px 16px; border-radius:8px; font-size:12px; font-weight:600; cursor:pointer;">📋 Скопировать отчет</button>
                <button id="mesh-close-chart-btn" style="background:#2563eb; color:#fff; border:none; padding:8px 20px; border-radius:8px; font-size:12px; font-weight:600; cursor:pointer;">Закрыть</button>
            </div>
        </div>
    `;

    document.body.appendChild(modal);

    const onEscKey = (e) => { if (e.key === 'Escape') closeModal(); };
    const closeModal = () => {
        document.removeEventListener('keydown', onEscKey);
        modal.remove();
    };
    document.addEventListener('keydown', onEscKey);
    modal.querySelector('#mesh-close-chart').onclick = closeModal;
    modal.querySelector('#mesh-close-chart-btn').onclick = closeModal;
    modal.onclick = (e) => { if (e.target === modal) closeModal(); };

    modal.querySelector('#mesh-copy-report-table').onclick = () => {
        const title = (document.title || 'МЭШ').replace(/[\t\r\n]+/g, ' ').trim();
        const tsv = [
            'Дисциплина\tВсего оценок\t5\t4\t3\t2\tСредний балл\tУспеваемость %\tКачество %\tСОУ %',
            `${title}\t${totalMarks}\t${counts[5]}\t${counts[4]}\t${counts[3]}\t${counts[2]}\t${groupAvg}\t${success}\t${quality}\t${sou}`
        ].join('\n');
        navigator.clipboard.writeText(tsv).then(() => {
            const btn = modal.querySelector('#mesh-copy-report-table');
            if (btn) {
                btn.innerText = '✅ Таблица скопирована!';
                setTimeout(() => { if (btn) btn.innerText = '📊 Таблица для отчёта'; }, 2000);
            }
        }).catch(() => {
            const btn = modal.querySelector('#mesh-copy-report-table');
            if (btn) {
                btn.innerText = '❌ Нет доступа к буферу';
                setTimeout(() => { if (btn) btn.innerText = '📊 Таблица для отчёта'; }, 2000);
            }
        });
    };

    modal.querySelector('#mesh-copy-chart-summary').onclick = () => {
        const text = `Сводка успеваемости (${document.title || 'МЭШ'}):\nВсего оценок: ${totalMarks}\nСредний балл группы: ${groupAvg}\nКачество знаний: ${quality}%\nУспеваемость: ${success}%\nСОУ: ${sou}%\nПятерки: ${counts[5]}, Четверки: ${counts[4]}, Тройки: ${counts[3]}, Двойки: ${counts[2]}`;
        navigator.clipboard.writeText(text).then(() => {
            const btn = modal.querySelector('#mesh-copy-chart-summary');
            if (btn) {
                btn.innerText = '✅ Скопировано!';
                setTimeout(() => { if (btn) btn.innerText = '📋 Скопировать отчет'; }, 2000);
            }
        }).catch(() => {
            const btn = modal.querySelector('#mesh-copy-chart-summary');
            if (btn) {
                btn.innerText = '❌ Нет доступа к буферу';
                setTimeout(() => { if (btn) btn.innerText = '📋 Скопировать отчет'; }, 2000);
            }
        });
    };
}

// Автоматическое восстановление на экране «Ошибка получения данных» в МЭШ
(function initMeshErrorRecovery() {
    const BTN_ID = 'mesh-error-recovery-btn';
    let lastCheckAt = 0;
    let autoTriggered = false;

    function triggerRecovery(auto, btn) {
        if (btn) {
            btn.disabled = true;
            btn.textContent = 'Очистка кэша и кук МЭШ...';
        }
        try { sessionStorage.clear(); } catch {}
        chrome.runtime.sendMessage({ action: 'clearMeshSiteData', auto }, (res) => {
            if (auto && res?.throttled) {
                if (btn) {
                    btn.disabled = false;
                    btn.textContent = 'Повторить сброс кэша и кук МЭШ';
                }
                return;
            }
            window.location.reload();
        });
    }

    function checkErrorScreen() {
        if (!document.body || document.getElementById(BTN_ID)) return;
        const now = Date.now();
        if (now - lastCheckAt < 2000) return;
        lastCheckAt = now;
        // На страницах с таблицей журнала экран ошибки не показывается — не сканируем большой DOM
        if (document.querySelector('table')) return;
        const ERROR_PHRASES = [
            'Ошибка получения данных',
            'Произошла ошибка, но мы уже исправляем',
            'Что-то пошло не так',
            'Ошибка загрузки данных',
            'Не удалось загрузить'
        ];
        const bodyText = document.body.textContent || '';
        const matchedPhrase = ERROR_PHRASES.find(phrase => bodyText.includes(phrase));
        if (!matchedPhrase) {
            return;
        }
        const anchor = Array.from(document.querySelectorAll('p, div, span, h1, h2, h3'))
            .find(el => el.children.length === 0 && (el.textContent || '').includes(matchedPhrase));
        const host = anchor?.parentElement || document.body;

        const btn = document.createElement('button');
        btn.id = BTN_ID;
        btn.type = 'button';
        btn.textContent = 'Сбросить кэш и куки МЭШ и обновить';
        btn.style.cssText = 'margin-top:16px;padding:10px 18px;border-radius:10px;border:none;background:#2563eb;color:#fff;font-size:13px;font-weight:600;cursor:pointer;box-shadow:0 4px 12px rgba(37,99,235,0.3);display:inline-flex;align-items:center;gap:8px;';
        btn.addEventListener('click', () => triggerRecovery(false, btn));
        host.appendChild(btn);

        // Автоматическая очистка кэша и перезагрузка (с защитой от цикла на 90 сек в background)
        if (!autoTriggered) {
            autoTriggered = true;
            triggerRecovery(true, btn);
        }
    }

    function isMeshPageBlank() {
        if (!document.body || document.hidden || !location.pathname.startsWith('/spo')) return false;
        if (document.querySelector('table, nav, aside, header, [data-qa-id="Logo"], [class*="Spinner"], [class*="spinner"], [class*="Loader"], [class*="loader"], .ant-spin')) {
            return false;
        }
        const rootEl = document.getElementById('root') || document.getElementById('app') || document.body;
        const IGNORE_TAGS = new Set(['SCRIPT', 'STYLE', 'LINK', 'META', 'NOSCRIPT']);
        let textLen = 0;
        for (const child of Array.from(rootEl.children || [])) {
            if (IGNORE_TAGS.has(child.tagName)) continue;
            if (child.id && (child.id.startsWith('mesh-') || child.id.startsWith('speedmesh-'))) continue;
            textLen += (child.textContent || '').trim().length;
            if (textLen >= 20) return false;
        }
        if (rootEl !== document.body && (rootEl.children?.length || 0) === 0) {
            textLen += (rootEl.textContent || '').trim().length;
        }
        return textLen < 20;
    }

    function showBlankRecoveryBanner() {
        if (document.getElementById('mesh-blank-recovery') || !document.body) return;
        const box = document.createElement('div');
        box.id = 'mesh-blank-recovery';
        box.style.cssText = 'position:fixed;top:50%;left:50%;transform:translate(-50%,-50%);z-index:2147483646;padding:18px 22px;border-radius:16px;background:var(--mesh-tc-glass-bg,rgba(17,24,39,0.92));color:var(--mesh-tc-text,#f8fafc);border:1px solid var(--mesh-tc-glass-border,rgba(148,163,184,0.25));box-shadow:0 18px 45px rgba(0,0,0,0.45);font:13px/1.45 -apple-system,BlinkMacSystemFont,sans-serif;text-align:center;max-width:340px;';
        box.innerHTML = `
            <div style="font-weight:700;font-size:14px;margin-bottom:6px;">Страница МЭШ не загрузилась</div>
            <div style="font-size:12px;opacity:0.8;margin-bottom:12px;">Если экран остался пустым, обновите вкладку или сбросьте кэш МЭШ.</div>
            <div style="display:flex;gap:8px;justify-content:center;">
                <button type="button" id="mesh-blank-reload" style="padding:7px 12px;border-radius:10px;border:none;background:var(--mesh-tc-accent,#2563eb);color:#fff;font-weight:600;cursor:pointer;">Обновить</button>
                <button type="button" id="mesh-blank-clear" style="padding:7px 12px;border-radius:10px;border:1px solid var(--mesh-tc-glass-border,rgba(148,163,184,0.3));background:transparent;color:var(--mesh-tc-text,#f8fafc);font-weight:600;cursor:pointer;">Сбросить кэш</button>
            </div>
        `;
        document.body.appendChild(box);
        box.querySelector('#mesh-blank-reload')?.addEventListener('click', () => window.location.reload());
        const clearBtn = box.querySelector('#mesh-blank-clear');
        clearBtn?.addEventListener('click', () => triggerRecovery(false, clearBtn));
    }

    function checkBlankScreen() {
        if (!isMeshPageBlank()) return;
        let lastReloadAt = 0;
        try { lastReloadAt = Number(sessionStorage.getItem('SPEEDMESH_BLANK_RELOAD_AT') || 0); } catch {}
        if (!lastReloadAt || (Date.now() - lastReloadAt) > 60000) {
            try { sessionStorage.setItem('SPEEDMESH_BLANK_RELOAD_AT', String(Date.now())); } catch {}
            if (typeof window.meshTestReload === 'function') window.meshTestReload();
            else window.location.reload();
        } else {
            showBlankRecoveryBanner();
        }
    }

    window.meshTestBlankRecovery = checkBlankScreen;
    document.addEventListener('SpeedmeshDOMReady', checkErrorScreen);
    setTimeout(checkErrorScreen, 1500);
    setTimeout(checkBlankScreen, 6500);
})();
