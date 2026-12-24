// Shared Liquid Glass bottom hub for MESH tasks & local Gemini Nano quick actions.
// Tasks are never replayed after reload. No Chrome side panel is used.
(function () {
    if (window.MeshTasks) return;
    const tasks = new Map();
    let sequence = 0;
    let root, launcher, drawer, list, controls, empty;
    let historyListEl, historyEmptyEl, historyCountEl, historyPanelEl, tasksPanelEl, tabTasksBtn, tabHistoryBtn;
    let activeDrawerTab = 'tasks';
    const HISTORY_STORAGE_KEY = 'SPEEDMESH_ACTION_HISTORY';
    const HISTORY_LIMIT = 100;
    let historyEntries = [];
    const historyUndoCallbacks = new Map();
    let fallbackUndoHandler = null;
    let historySequence = 0;
    const labels = { running: 'В работе', stopping: 'Останавливается', done: 'Готово', error: 'Ошибка', cancelled: 'Остановлено' };
    const active = task => task.status === 'running' || task.status === 'stopping';

    const AI_ACTIONS_KEY = 'meshAiQuickActions';
    const CURATOR_KEY = 'meshChromeCuratorGroups';
    const MEMORY_KEY = 'meshAiMemory';

    const DEFAULT_AI_ACTIONS = [
        { id: 'ask_next', label: 'Кого спросить', kind: 'ask_next', enabled: true },
        { id: 'borderline', label: 'На грани', kind: 'borderline', enabled: true },
        { id: 'absences', label: 'Прогулы', kind: 'absences', enabled: true },
        { id: 'summary', label: 'Сводка', kind: 'preset', enabled: true },
        { id: 'risks', label: 'Риски', kind: 'preset', enabled: true },
        { id: 'parent', label: 'Родителям', kind: 'preset', enabled: true },
        { id: 'characteristic', label: 'Характеристика', kind: 'characteristic', enabled: true },
        { id: 'memo', label: 'Служебная', kind: 'memo', enabled: true },
        { id: 'homework', label: 'Идеи ДЗ', kind: 'preset', enabled: true },
        { id: 'debtors', label: 'Должники', kind: 'debtors', enabled: true },
        { id: 'schedule_today', label: 'Пары сегодня', kind: 'schedule_today', enabled: false },
        { id: 'feedback', label: 'Комментарий', kind: 'preset', enabled: false },
        { id: 'curator', label: 'Куратору', kind: 'preset', enabled: false },
        { id: 'table', label: 'Таблица', kind: 'preset', enabled: false },
        { id: 'audit', label: 'Аудит', kind: 'audit', enabled: false },
        { id: 'max', label: 'В MAX', kind: 'max', enabled: false },
        { id: 'dynamics', label: 'Динамика', kind: 'preset', enabled: false },
        { id: 'quiz', label: 'Тест к паре', kind: 'preset', enabled: false }
    ];

    const CHAR_TAGS = [
        'Активный',
        'Спокойный',
        'Староста',
        'Участвует в мероприятиях',
        'Неконфликтный',
        'Опаздывает / пропуски',
        'Слабая мотивация',
        'Связь с родителями'
    ];

    function cloneDefaultActions() {
        return DEFAULT_AI_ACTIONS.map(a => ({ ...a }));
    }

    function normalizeAiActions(raw) {
        if (!Array.isArray(raw) || raw.length === 0) return cloneDefaultActions();
        const result = [];
        const seen = new Set();
        for (const item of raw) {
            if (!item || typeof item !== 'object' || !item.id) continue;
            const id = String(item.id).trim();
            if (!id || seen.has(id)) continue;
            seen.add(id);
            const builtin = DEFAULT_AI_ACTIONS.find(d => d.id === id);
            if (builtin) {
                result.push({
                    id: builtin.id,
                    label: String(item.label || builtin.label).trim().slice(0, 32) || builtin.label,
                    kind: builtin.kind,
                    enabled: Boolean(item.enabled)
                });
            } else if (item.kind === 'custom' && String(item.prompt || '').trim()) {
                result.push({
                    id,
                    label: String(item.label || 'Своя кнопка').trim().slice(0, 32) || 'Своя кнопка',
                    kind: 'custom',
                    prompt: String(item.prompt).trim().slice(0, 500),
                    enabled: item.enabled !== false
                });
            }
        }
        // Append any newly introduced built-in actions that weren't in saved storage
        for (const d of DEFAULT_AI_ACTIONS) {
            if (!seen.has(d.id)) result.push({ ...d });
        }
        return result;
    }

    function ensureBottomDock() {
        let dock = document.getElementById('mesh-bottom-dock');
        if (!dock) {
            dock = document.createElement('div');
            dock.id = 'mesh-bottom-dock';
            dock.style.cssText = 'position:fixed; bottom:24px; left:50%; transform:translateX(-50%); z-index:9999999; display:flex; align-items:flex-end; justify-content:center; gap:8px; pointer-events:none;';
            document.body.append(dock);
        }
        if (!dock.querySelector('#mesh-dock-quick-slot')) {
            const slot = document.createElement('div');
            slot.id = 'mesh-dock-quick-slot';
            slot.hidden = true;
            dock.append(slot);
        }
        return dock;
    }

    let quickSlotClearTimer = null;
    function syncQuickSlotObscured() {
        const slot = document.getElementById('mesh-dock-quick-slot');
        if (!slot) return;
        const aiPop = root?.querySelector('#mesh-ai-popover');
        const obscured = Boolean((drawer && !drawer.hidden) || (aiPop && !aiPop.hidden));
        slot.dataset.obscured = obscured ? 'true' : 'false';
    }

    let aiActions = cloneDefaultActions();
    let curatorGroups = [];
    let teacherMemories = [];
    let renderQuickGridFn = null;
    let renderEditorListFn = null;
    let renderMemoryListFn = null;
    let syncKnowledgeFn = null;

    function loadAiConfig(onDone) {
        if (typeof chrome === 'undefined' || !chrome.storage?.local) {
            onDone?.();
            return;
        }
        chrome.storage.local.get([AI_ACTIONS_KEY, CURATOR_KEY, MEMORY_KEY, 'meshAbsenceMonitor'], (stored) => {
            aiActions = normalizeAiActions(stored?.[AI_ACTIONS_KEY]);
            const bridge = window.MeshChromeBridge;
            const savedGroups = Array.isArray(stored?.[CURATOR_KEY]) ? stored[CURATOR_KEY] : [];
            const monitorGroup = stored?.meshAbsenceMonitor?.groupName || '';
            curatorGroups = bridge
                ? (savedGroups.length ? bridge.normalizeCuratorGroups(savedGroups) : bridge.mergeCuratorGroups([], [], monitorGroup))
                : savedGroups;
            teacherMemories = bridge?.normalizeMemories
                ? bridge.normalizeMemories(stored?.[MEMORY_KEY])
                : (Array.isArray(stored?.[MEMORY_KEY]) ? stored[MEMORY_KEY] : []);
            renderQuickGridFn?.();
            renderEditorListFn?.();
            renderMemoryListFn?.();
            onDone?.();
        });
    }

    function saveTeacherMemories(nextList) {
        const bridge = window.MeshChromeBridge;
        teacherMemories = bridge?.normalizeMemories ? bridge.normalizeMemories(nextList) : (Array.isArray(nextList) ? nextList : []);
        if (typeof chrome !== 'undefined' && chrome.storage?.local) {
            chrome.storage?.local.set({ [MEMORY_KEY]: teacherMemories });
        }
        renderMemoryListFn?.();
        return teacherMemories;
    }

    function saveAiConfig(nextActions) {
        aiActions = normalizeAiActions(nextActions);
        if (typeof chrome !== 'undefined' && chrome.storage?.local) {
            chrome.storage.local.set({ [AI_ACTIONS_KEY]: aiActions });
        }
        renderQuickGridFn?.();
        renderEditorListFn?.();
        return aiActions;
    }

    function ensureUI() {
        if (root?.isConnected) return;
        const style = document.createElement('style');
        style.textContent = `
            #mesh-task-center {
                position:relative; z-index:9999998; pointer-events:auto;
                color:var(--mesh-tc-text, #0f172a);
                font:13px/1.45 -apple-system,BlinkMacSystemFont,'SF Pro Text',system-ui,sans-serif;
            }
            #mesh-task-center * { box-sizing:border-box; }
            #mesh-task-center button {
                font:inherit; cursor:pointer;
                border:1px solid var(--mesh-tc-glass-border, rgba(15, 23, 42, 0.12));
                border-radius:10px; padding:6px 10px;
                background:var(--mesh-tc-glass-btn, rgba(255, 255, 255, 0.64));
                color:var(--mesh-tc-btn-text, var(--mesh-tc-text, #0f172a));
                box-shadow:inset 0 1px 0 var(--mesh-tc-glass-highlight, rgba(255, 255, 255, 0.85));
                transition:background-color .16s ease, border-color .16s ease, transform .12s ease;
            }
            #mesh-task-center button:hover {
                background:var(--mesh-tc-glass-btn-hover, rgba(255, 255, 255, 0.92));
                border-color:var(--mesh-tc-accent, #2563eb);
            }
            #mesh-task-center button:active { transform:scale(0.98); }
            #mesh-task-center button:focus-visible { outline:2px solid var(--mesh-tc-accent, #2563eb); outline-offset:2px; }
            #mesh-task-center button:disabled { cursor:default; opacity:.55; transform:none; }

            .mesh-dock-actions { display:flex; align-items:center; gap:8px; flex-wrap:nowrap; }
            #mesh-dock-quick-slot {
                position:absolute; bottom:calc(100% + 14px); left:50%;
                display:inline-flex; align-items:center; justify-content:center;
                width:max-content; max-width:calc(100vw - 24px);
                transform:translateX(-50%) translateY(0) scale(1);
                opacity:1; visibility:visible; pointer-events:auto;
                transition:opacity .22s cubic-bezier(.22, 1, .36, 1), transform .24s cubic-bezier(.22, 1, .36, 1), visibility .22s;
                z-index:9999997;
                font:12px/1 -apple-system,BlinkMacSystemFont,'SF Pro Text',system-ui,sans-serif;
                color:var(--mesh-tc-text, #0f172a);
            }
            #mesh-dock-quick-slot * { box-sizing:border-box; }
            #mesh-dock-quick-slot[hidden],
            #mesh-dock-quick-slot[data-obscured="true"] {
                display:inline-flex !important;
                opacity:0; visibility:hidden; pointer-events:none;
                transform:translateX(-50%) translateY(10px) scale(0.96);
            }
            #mesh-dock-grade-bar {
                display:inline-flex; align-items:center; justify-content:center; flex-wrap:nowrap; gap:6px;
                padding:4px 6px; border-radius:999px; max-width:100%;
                border:1px solid var(--mesh-tc-glass-border, rgba(15, 23, 42, 0.14));
                background:var(--mesh-tc-glass-bg, rgba(255, 255, 255, 0.74));
                backdrop-filter:blur(12px) saturate(160%);
                -webkit-backdrop-filter:blur(12px) saturate(160%);
                color:var(--mesh-tc-text, #0f172a);
                box-shadow:
                    0 8px 26px var(--mesh-tc-shadow, rgba(15, 23, 42, 0.14)),
                    inset 0 1px 0 var(--mesh-tc-glass-highlight, rgba(255, 255, 255, 0.92));
            }
            @media (max-width: 760px) {
                #mesh-dock-grade-bar { flex-wrap:wrap; border-radius:18px; padding:6px; }
            }
            .mesh-dock-grade-badge {
                display:inline-flex; align-items:center; justify-content:center;
                min-width:22px; height:22px; padding:0 7px; border-radius:999px;
                background:var(--mesh-tc-accent, #2563eb); color:#ffffff;
                font-size:11px; font-weight:700; line-height:1; flex-shrink:0;
            }
            #mesh-dock-grade-bar button {
                display:inline-flex; align-items:center; justify-content:center;
                height:30px; padding:0 11px; border-radius:999px; cursor:pointer;
                font:600 12px/1 -apple-system,BlinkMacSystemFont,'SF Pro Text',system-ui,sans-serif;
                white-space:nowrap;
                border:1px solid var(--mesh-tc-glass-border, rgba(15, 23, 42, 0.12));
                background:var(--mesh-tc-glass-btn, rgba(255, 255, 255, 0.64));
                color:var(--mesh-tc-btn-text, var(--mesh-tc-text, #0f172a));
                box-shadow:inset 0 1px 0 var(--mesh-tc-glass-highlight, rgba(255, 255, 255, 0.85));
                transition:background-color .16s ease, border-color .16s ease, transform .12s ease, filter .16s ease;
            }
            #mesh-dock-grade-bar button:hover {
                background:var(--mesh-tc-glass-btn-hover, rgba(255, 255, 255, 0.92));
                border-color:var(--mesh-tc-accent, #2563eb);
            }
            #mesh-dock-grade-bar button:active { transform:scale(0.98); }
            #mesh-dock-grade-bar button:focus-visible { outline:2px solid var(--mesh-tc-accent, #2563eb); outline-offset:2px; }
            #mesh-dock-grade-bar button:disabled { cursor:default; opacity:.55; transform:none; }
            #mesh-dock-grade-bar button.mesh-dock-primary {
                background:var(--mesh-tc-accent, #2563eb); color:#ffffff;
                border-color:var(--mesh-tc-accent, #2563eb); box-shadow:none;
            }
            #mesh-dock-grade-bar button.mesh-dock-primary:hover {
                background:var(--mesh-tc-accent, #2563eb); filter:brightness(1.08);
            }
            #mesh-dock-grade-bar button.mesh-dock-danger {
                color:var(--mesh-tc-error, #dc2626);
                border-color:rgba(220, 38, 38, 0.35);
            }
            #mesh-dock-grade-bar select {
                display:inline-flex; align-items:center; justify-content:center;
                height:30px; padding:0 8px; border-radius:999px;
                font:600 12px/1 -apple-system,BlinkMacSystemFont,'SF Pro Text',system-ui,sans-serif;
                cursor:pointer; outline:none; white-space:nowrap;
                background:var(--mesh-tc-glass-btn, rgba(255, 255, 255, 0.64));
                color:var(--mesh-tc-btn-text, var(--mesh-tc-text, #0f172a));
                border:1px solid var(--mesh-tc-glass-border, rgba(15, 23, 42, 0.14));
                transition:border-color .16s ease, background-color .16s ease;
            }
            #mesh-dock-grade-bar select:hover,
            #mesh-dock-grade-bar select:focus-visible {
                border-color:var(--mesh-tc-accent, #2563eb);
            }
            .mesh-dock-sep { width:1px; height:18px; background:var(--mesh-tc-glass-border, rgba(15, 23, 42, 0.16)); flex-shrink:0; margin:0 2px; }
            .mesh-dock-grade-label { font-size:12px; font-weight:600; padding:0 6px; white-space:nowrap; }
            #mesh-task-center .mesh-dock-btn {
                display:inline-flex; align-items:center; justify-content:center; height:36px; padding:0 15px;
                border-radius:999px; font-size:12px; font-weight:600; line-height:1; white-space:nowrap;
                border:1px solid var(--mesh-tc-glass-border, rgba(15, 23, 42, 0.14));
                background:var(--mesh-tc-glass-bg, rgba(255, 255, 255, 0.74));
                backdrop-filter:blur(12px) saturate(160%);
                -webkit-backdrop-filter:blur(12px) saturate(160%);
                color:var(--mesh-tc-btn-text, var(--mesh-tc-text, #0f172a));
                box-shadow:
                    0 8px 26px var(--mesh-tc-shadow, rgba(15, 23, 42, 0.14)),
                    inset 0 1px 0 var(--mesh-tc-glass-highlight, rgba(255, 255, 255, 0.92));
            }
            #mesh-task-center .mesh-dock-btn:hover,
            #mesh-task-center .mesh-dock-btn[aria-expanded="true"] {
                background:var(--mesh-tc-glass-btn-hover, rgba(255, 255, 255, 0.92));
                border-color:var(--mesh-tc-accent, #2563eb);
            }
            #mesh-task-launcher { margin:0; position:relative; }
            #mesh-task-badge {
                position:absolute; top:-6px; right:-6px;
                min-width:18px; height:18px; padding:0 5px;
                border-radius:999px;
                background:var(--mesh-tc-accent, #2563eb);
                color:#ffffff;
                font-size:10px; font-weight:700; line-height:18px;
                display:inline-flex; align-items:center; justify-content:center;
                box-shadow:0 2px 6px rgba(0, 0, 0, 0.32);
                pointer-events:none;
            }
            #mesh-task-badge[hidden] { display:none !important; }

            #mesh-task-drawer,
            #mesh-ai-popover {
                position:absolute; bottom:calc(100% + 12px); left:50%; transform:translateX(-50%);
                background:var(--mesh-tc-glass-bg, rgba(255, 255, 255, 0.76));
                backdrop-filter:blur(12px) saturate(160%);
                -webkit-backdrop-filter:blur(12px) saturate(160%);
                border:1px solid var(--mesh-tc-glass-border, rgba(15, 23, 42, 0.14));
                border-radius:20px;
                box-shadow:
                    0 20px 54px var(--mesh-tc-shadow, rgba(15, 23, 42, 0.18)),
                    inset 0 1px 0 var(--mesh-tc-glass-highlight, rgba(255, 255, 255, 0.92));
                animation:meshGlassRise .18s cubic-bezier(.22, 1, .36, 1);
            }
            #mesh-task-drawer {
                width:min(390px,calc(100vw - 28px));
                max-height:calc(100vh - 140px);
                overflow:auto;
            }
            #mesh-task-drawer[hidden],
            #mesh-ai-popover[hidden] { display:none !important; }

            #mesh-ai-popover {
                width:min(430px,calc(100vw - 28px));
                max-height:calc(100vh - 90px);
                overflow-y:auto;
                padding:12px;
                display:flex; flex-direction:column; gap:9px;
            }
            @keyframes meshGlassRise {
                from { opacity:0; transform:translate(-50%, 10px) scale(0.98); }
                to { opacity:1; transform:translate(-50%, 0) scale(1); }
            }
            @media (prefers-reduced-motion: reduce) {
                #mesh-task-drawer, #mesh-ai-popover { animation:none; }
            }
            @media (prefers-reduced-transparency: reduce) {
                #mesh-task-center .mesh-dock-btn, #mesh-task-drawer, #mesh-ai-popover {
                    backdrop-filter:none; -webkit-backdrop-filter:none;
                    background:var(--mesh-tc-surface, #ffffff);
                }
            }

            .mesh-ai-pop-head {
                display:flex; align-items:center; justify-content:space-between; gap:8px;
                font-size:12px; color:var(--mesh-tc-muted, #475569);
            }
            .mesh-ai-brand { display:flex; align-items:center; gap:6px; color:var(--mesh-tc-text, #0f172a); font-weight:700; }
            .mesh-ai-pill {
                display:inline-flex; align-items:center;
                font-size:10px; font-weight:600; padding:2px 8px; border-radius:999px;
                background:var(--mesh-tc-glass-accent-soft, rgba(37, 99, 235, 0.14));
                color:var(--mesh-tc-accent, #2563eb);
                border:1px solid transparent;
                transition:background-color .2s ease, color .2s ease, border-color .2s ease;
            }
            .mesh-ai-pill.is-active {
                background:rgba(16, 185, 129, 0.18);
                color:#10b981;
                border-color:rgba(16, 185, 129, 0.5);
            }
            .mesh-ai-pill.is-active::before {
                content:""; width:6px; height:6px; border-radius:50%;
                background:#10b981; display:inline-block; margin-right:5px;
                box-shadow:0 0 6px rgba(16, 185, 129, 0.8);
            }
            .mesh-ai-pop-actions { display:flex; align-items:center; gap:5px; }
            #mesh-task-center .mesh-ai-pop-mini-btn { padding:4px 9px; font-size:11px; border-radius:8px; }
            #mesh-task-center .mesh-ai-pop-mini-btn.active {
                background:var(--mesh-tc-glass-accent-soft, rgba(37, 99, 235, 0.16));
                border-color:var(--mesh-tc-accent, #2563eb);
                color:var(--mesh-tc-accent, #2563eb);
            }

            .mesh-ai-quick-grid {
                display:flex; flex-wrap:wrap; gap:6px;
            }
            .mesh-ai-quick-grid[hidden] { display:none !important; }
            .mesh-ai-context-line {
                font-size:11px; color:var(--mesh-tc-muted, #475569);
                display:flex; align-items:center; justify-content:space-between; gap:8px;
                padding:0 2px;
            }
            .mesh-ai-kbd {
                font-size:10px; padding:1px 5px; border-radius:5px;
                border:1px solid var(--mesh-tc-glass-border, rgba(15, 23, 42, 0.14));
                background:var(--mesh-tc-glass-btn, rgba(255, 255, 255, 0.55));
                color:var(--mesh-tc-muted, #475569);
                white-space:nowrap;
            }
            .mesh-ai-flag-row {
                display:flex; align-items:center; justify-content:space-between; gap:6px;
                padding:5px 7px; border-radius:8px;
                background:var(--mesh-tc-glass-btn, rgba(255, 255, 255, 0.55));
                border:1px solid var(--mesh-tc-glass-border, rgba(15, 23, 42, 0.1));
                font:10px/1.3 ui-monospace,SFMono-Regular,Menlo,monospace;
                word-break:break-all;
            }
            #mesh-task-center .mesh-ai-quick-btn[data-context-match="true"] {
                border-color:var(--mesh-tc-accent, #2563eb);
            }
            #mesh-task-center .mesh-ai-quick-btn {
                padding:5px 11px; font-size:12px; font-weight:500; border-radius:999px;
                background:var(--mesh-tc-glass-elevated, rgba(255, 255, 255, 0.54));
            }
            #mesh-task-center .mesh-ai-quick-btn.active {
                background:var(--mesh-tc-glass-accent-soft, rgba(37, 99, 235, 0.16));
                border-color:var(--mesh-tc-accent, #2563eb);
                color:var(--mesh-tc-accent, #2563eb);
            }

            .mesh-ai-glass-card {
                padding:9px 10px; border-radius:13px;
                background:var(--mesh-tc-glass-elevated, rgba(255, 255, 255, 0.52));
                border:1px solid var(--mesh-tc-glass-border, rgba(15, 23, 42, 0.1));
                display:flex; flex-direction:column; gap:7px;
            }
            .mesh-ai-glass-card[hidden] { display:none !important; }

            .mesh-ai-select, .mesh-ai-input-sm {
                width:100%; height:32px; padding:0 9px; border-radius:9px;
                border:1px solid var(--mesh-tc-glass-border, rgba(15, 23, 42, 0.14));
                background:var(--mesh-tc-glass-btn, rgba(255, 255, 255, 0.68));
                color:var(--mesh-tc-text, #0f172a);
                font:12px/1.3 inherit; outline:none;
            }
            .mesh-ai-select:focus, .mesh-ai-input-sm:focus { border-color:var(--mesh-tc-accent, #2563eb); }

            #mesh-task-center .mesh-ai-doc-option {
                width:100%; text-align:left; display:flex; flex-direction:column; gap:2px;
                padding:6px 9px; border-radius:9px;
                background:var(--mesh-tc-glass-btn, rgba(255, 255, 255, 0.56));
            }
            #mesh-task-center .mesh-ai-doc-option strong { font-size:12px; font-weight:600; color:var(--mesh-tc-text, #0f172a); }
            #mesh-task-center .mesh-ai-doc-option span { font-size:10px; color:var(--mesh-tc-muted, #475569); }

            .mesh-ai-char-tags { display:flex; flex-wrap:wrap; gap:5px; }
            #mesh-task-center .mesh-ai-char-tag {
                padding:3px 9px; font-size:11px; border-radius:999px;
                color:var(--mesh-tc-muted, #475569);
            }
            #mesh-task-center .mesh-ai-char-tag.selected {
                background:var(--mesh-tc-glass-accent-soft, rgba(37, 99, 235, 0.18));
                border-color:var(--mesh-tc-accent, #2563eb);
                color:var(--mesh-tc-text, #0f172a);
                font-weight:600;
            }

            .mesh-ai-editor-list {
                max-height:175px; overflow:auto; display:flex; flex-direction:column; gap:5px;
            }
            .mesh-ai-editor-row {
                display:flex; align-items:center; gap:5px;
                padding:4px 6px; border-radius:9px;
                background:var(--mesh-tc-glass-btn, rgba(255, 255, 255, 0.5));
                border:1px solid var(--mesh-tc-glass-border, rgba(15, 23, 42, 0.08));
            }
            #mesh-task-center .mesh-ai-editor-row input[type="text"] {
                flex:1; min-width:0; border:none !important; background:transparent !important; box-shadow:none !important;
                padding:2px 4px !important;
                color:var(--mesh-tc-text, #0f172a) !important; font:12px/1.3 inherit; outline:none;
            }
            #mesh-task-center .mesh-ai-icon-sm { padding:2px 6px; font-size:11px; border-radius:6px; }
            .mesh-ai-editor-add { display:flex; flex-direction:column; gap:5px; padding-top:4px; border-top:1px solid var(--mesh-tc-glass-border, rgba(15, 23, 42, 0.1)); }
            .mesh-ai-editor-foot { display:flex; justify-content:space-between; align-items:center; gap:6px; }

            #mesh-ai-pop-reply {
                max-height:290px; overflow-y:auto; padding:8px; border-radius:14px;
                background:var(--mesh-tc-glass-elevated, rgba(255, 255, 255, 0.42));
                border:1px solid var(--mesh-tc-glass-border, rgba(15, 23, 42, 0.1));
                font-size:12px; line-height:1.48; word-break:break-word;
                display:flex; flex-direction:column; gap:7px;
            }
            #mesh-ai-pop-reply[hidden] { display:none !important; }
            .mesh-ai-chat-msg {
                max-width:92%; padding:7px 10px; border-radius:12px;
                font-size:12px; line-height:1.48; word-break:break-word;
            }
            .mesh-ai-chat-user {
                align-self:flex-end;
                background:var(--mesh-tc-glass-accent-soft, rgba(37, 99, 235, 0.16));
                border:1px solid var(--mesh-tc-accent, rgba(37, 99, 235, 0.35));
                color:var(--mesh-tc-text, #0f172a);
                border-bottom-right-radius:4px;
                white-space:pre-wrap;
            }
            .mesh-ai-chat-bot {
                align-self:flex-start; width:100%; max-width:100%;
                background:var(--mesh-tc-glass-btn, rgba(255, 255, 255, 0.68));
                border:1px solid var(--mesh-tc-glass-border, rgba(15, 23, 42, 0.1));
                color:var(--mesh-tc-text, #0f172a);
                border-bottom-left-radius:4px;
            }
            #mesh-ai-pop-reply table { width:100%; border-collapse:collapse; font-size:11px; margin:4px 0; }
            #mesh-ai-pop-reply th, #mesh-ai-pop-reply td { border:1px solid var(--mesh-tc-glass-border, rgba(15, 23, 42, 0.12)); padding:4px 6px; text-align:left; }
            #mesh-ai-pop-reply th { background:var(--mesh-tc-glass-btn, rgba(255, 255, 255, 0.6)); font-weight:600; }
            #mesh-ai-pop-reply .md-heading { margin:8px 0 4px; font-size:12px; font-weight:700; border-bottom:1px solid var(--mesh-tc-glass-border, rgba(15, 23, 42, 0.12)); padding-bottom:2px; }
            #mesh-ai-pop-reply .md-heading:first-child { margin-top:0; }
            #mesh-ai-pop-reply .md-para { margin:4px 0; line-height:1.5; }
            #mesh-ai-pop-reply .md-list { margin:4px 0; padding-left:16px; line-height:1.5; }
            #mesh-ai-pop-reply .md-list li { margin:2px 0; }
            #mesh-ai-pop-reply .mesh-pop-chips { display:flex; flex-wrap:wrap; gap:5px; margin-top:6px; }
            #mesh-task-center .mesh-pop-chip { padding:3px 8px; font-size:11px; border-radius:8px; }
            .mesh-ai-reply-bar { display:flex; flex-wrap:wrap; gap:6px; }
            .mesh-ai-reply-bar[hidden] { display:none !important; }

            .mesh-ai-pop-form { display:flex; gap:6px; align-items:center; }
            #mesh-ai-pop-input {
                flex:1; min-width:0; height:36px; padding:0 12px; border-radius:12px;
                border:1px solid var(--mesh-tc-glass-border, rgba(15, 23, 42, 0.14));
                background:var(--mesh-tc-glass-elevated, rgba(255, 255, 255, 0.62));
                color:var(--mesh-tc-text, #0f172a);
                font:12px/1.3 inherit; outline:none;
            }
            #mesh-ai-pop-input:focus { border-color:var(--mesh-tc-accent, #2563eb); }

            .mesh-task-header { display:flex; align-items:center; justify-content:space-between; padding:12px 14px; border-bottom:1px solid var(--mesh-tc-glass-border, rgba(15, 23, 42, 0.1)); }
            .mesh-task-tabs { display:flex; gap:6px; padding:8px 12px; border-bottom:1px solid var(--mesh-tc-glass-border, rgba(15, 23, 42, 0.08)); }
            .mesh-task-tab {
                flex:1; height:30px; padding:0 10px; border-radius:10px; border:1px solid transparent;
                background:transparent; color:var(--mesh-tc-muted, #475569); font:600 12px/1 inherit;
                cursor:pointer; display:inline-flex; align-items:center; justify-content:center; gap:6px;
            }
            .mesh-task-tab[aria-selected="true"] {
                background:var(--mesh-tc-glass-elevated, rgba(255, 255, 255, 0.68));
                color:var(--mesh-tc-text, #0f172a);
                border-color:var(--mesh-tc-glass-border, rgba(15, 23, 42, 0.14));
            }
            #mesh-history-count {
                display:inline-flex; align-items:center; justify-content:center; min-width:16px; height:16px;
                padding:0 5px; border-radius:999px; font-size:10px; font-weight:700;
                background:var(--mesh-tc-accent, #2563eb); color:#fff;
            }
            #mesh-history-count[hidden] { display:none; }
            #mesh-task-list, #mesh-task-controls, #mesh-history-list { padding:0 12px; }
            #mesh-history-list { max-height:42vh; overflow-y:auto; }
            #mesh-history-empty { padding:14px; margin:0; color:var(--mesh-tc-muted, #475569); }
            .mesh-history-row {
                margin:8px 0; padding:9px 11px; display:flex; align-items:center; justify-content:space-between; gap:10px;
                background:var(--mesh-tc-glass-elevated, rgba(255, 255, 255, 0.56));
                border:1px solid var(--mesh-tc-glass-border, rgba(15, 23, 42, 0.1));
                border-radius:12px;
            }
            .mesh-history-info { min-width:0; flex:1; }
            .mesh-history-title { font-weight:600; font-size:12px; overflow-wrap:anywhere; }
            .mesh-history-meta { font-size:11px; color:var(--mesh-tc-muted, #475569); margin-top:2px; overflow-wrap:anywhere; }
            .mesh-history-row[data-undone="true"] .mesh-history-title { text-decoration:line-through; opacity:0.65; }
            .mesh-history-undo {
                flex-shrink:0; height:26px; padding:0 10px; border-radius:8px; font:600 11px/1 inherit;
                border:1px solid var(--mesh-tc-glass-border, rgba(15, 23, 42, 0.16));
                background:var(--mesh-tc-glass-bg, rgba(255, 255, 255, 0.65));
                color:var(--mesh-tc-text, #0f172a); cursor:pointer;
            }
            .mesh-history-undo:disabled { opacity:0.55; cursor:default; }
            .mesh-task-row {
                margin:10px 0; padding:11px;
                background:var(--mesh-tc-glass-elevated, rgba(255, 255, 255, 0.56));
                border:1px solid var(--mesh-tc-glass-border, rgba(15, 23, 42, 0.1));
                border-radius:13px; overflow-wrap:anywhere;
            }
            .mesh-task-title { font-weight:650; margin-bottom:5px; }
            .mesh-task-status { color:var(--mesh-tc-accent, #2563eb); font-size:11px; }
            .mesh-task-row[data-status="error"] .mesh-task-status { color:var(--mesh-tc-error, #dc2626); }
            .mesh-task-row[data-status="done"] .mesh-task-status { color:var(--mesh-tc-done, #059669); }
            .mesh-task-message { color:var(--mesh-tc-message, var(--mesh-tc-text, #0f172a)); margin:6px 0; white-space:pre-wrap; }
            .mesh-task-row progress { width:100%; height:6px; accent-color:var(--mesh-tc-progress, #2563eb); }
            .mesh-task-actions { display:flex; gap:6px; margin-top:8px; flex-wrap:wrap; }
            #mesh-task-empty { padding:14px; margin:0; color:var(--mesh-tc-muted, #475569); }
            #mesh-task-center #mesh-robot-panel, #mesh-task-center #mesh-ktp-panel, #mesh-task-center #speedmesh-mentor-panel {
                position:static !important; inset:auto !important; transform:none !important; width:100% !important; max-width:100% !important;
                margin:10px 0 !important; padding:11px !important;
                border:1px solid var(--mesh-tc-glass-border, rgba(15, 23, 42, 0.1)) !important;
                border-radius:13px !important;
                background:var(--mesh-tc-glass-elevated, rgba(255, 255, 255, 0.56)) !important;
                color:var(--mesh-tc-text, #0f172a) !important; box-shadow:none !important; gap:10px !important; flex-wrap:wrap !important; transition:none !important;
            }
            #mesh-task-center #mesh-robot-panel > div, #mesh-task-center #speedmesh-mentor-panel > div { margin-left:0 !important; max-width:100%; flex-wrap:wrap; }
            #mesh-task-center #mesh-robot-panel button, #mesh-task-center #speedmesh-mentor-panel button { padding:7px 10px !important; font-size:12px !important; }
            #mesh-task-center #mesh-robot-panel select { max-width:100%; }
        `;
        (document.head || document.documentElement).append(style);
        root = document.createElement('div');
        root.id = 'mesh-task-center';
        root.innerHTML = `<section id="mesh-task-drawer" aria-label="Центр задач" hidden>
            <div class="mesh-task-header"><strong>Центр задач</strong><button type="button" id="mesh-task-close" aria-label="Свернуть центр задач">×</button></div>
            <div class="mesh-task-tabs" role="tablist">
                <button type="button" id="mesh-tab-tasks" class="mesh-task-tab" role="tab" aria-selected="true">Задачи</button>
                <button type="button" id="mesh-tab-history" class="mesh-task-tab" role="tab" aria-selected="false">История <span id="mesh-history-count" hidden>0</span></button>
            </div>
            <div id="mesh-tasks-panel">
                <div id="mesh-task-controls"></div><div id="mesh-task-list" aria-live="polite"></div>
                <p id="mesh-task-empty">Здесь появятся текущие задачи и их результаты.</p>
                <div class="mesh-task-header"><small>Задачи этой вкладки</small><button type="button" id="mesh-task-clear">Убрать завершённые</button></div>
            </div>
            <div id="mesh-history-panel" hidden>
                <div id="mesh-history-list" aria-live="polite"></div>
                <p id="mesh-history-empty">История действий пока пуста.</p>
                <div class="mesh-task-header"><small>Последние действия (до 100)</small><button type="button" id="mesh-history-clear">Очистить историю</button></div>
            </div>
        </section><section id="mesh-ai-popover" aria-label="Беседа с МЭШ" hidden>
            <div class="mesh-ai-pop-head">
                <div class="mesh-ai-brand">Беседа с МЭШ <span class="mesh-ai-pill" id="mesh-ai-engine-pill">Nano</span></div>
                <div class="mesh-ai-pop-actions">
                    <button type="button" id="mesh-ai-actions-toggle" class="mesh-ai-pop-mini-btn" hidden>Действия</button>
                    <button type="button" id="mesh-ai-hw-tpl-btn" class="mesh-ai-pop-mini-btn" title="Шаблоны домашних заданий">ДЗ</button>
                    <button type="button" id="mesh-ai-memory-btn" class="mesh-ai-pop-mini-btn" title="Локальная память Gemini Nano">Память</button>
                    <button type="button" id="mesh-ai-edit-btn" class="mesh-ai-pop-mini-btn">Настроить</button>
                    <button type="button" id="mesh-ai-pop-close" class="mesh-ai-pop-mini-btn" aria-label="Свернуть">×</button>
                </div>
            </div>
            <div id="mesh-ai-context-line" class="mesh-ai-context-line">
                <span id="mesh-ai-context-text">Страница МЭШ · Аналитика JS всегда, ИИ опционально</span>
                <span class="mesh-ai-kbd">Alt+K</span>
            </div>
            <div id="mesh-ai-nano-guide" class="mesh-ai-glass-card" hidden>
                <div style="font-size:12px;font-weight:600;">Как включить встроенный Gemini Nano в Chrome</div>
                <div style="font-size:11px;color:var(--mesh-tc-muted, #475569);">1. Откройте флаг и выберите <b>Enabled BypassPerfRequirement</b>:</div>
                <div class="mesh-ai-flag-row">
                    <span>chrome://flags/#optimization-guide-on-device-model</span>
                    <button type="button" class="mesh-ai-icon-sm mesh-ai-copy-flag" data-copy="chrome://flags/#optimization-guide-on-device-model">Копир.</button>
                </div>
                <div style="font-size:11px;color:var(--mesh-tc-muted, #475569);">2. Включите Prompt API (<b>Enabled</b>) и перезапустите Chrome:</div>
                <div class="mesh-ai-flag-row">
                    <span>chrome://flags/#prompt-api-for-gemini-nano</span>
                    <button type="button" class="mesh-ai-icon-sm mesh-ai-copy-flag" data-copy="chrome://flags/#prompt-api-for-gemini-nano">Копир.</button>
                </div>
                <div style="display:flex;justify-content:flex-end;">
                    <button type="button" id="mesh-ai-nano-guide-close" class="mesh-ai-pop-mini-btn">Понятно</button>
                </div>
            </div>
            <select id="mesh-ai-student-select" class="mesh-ai-select" hidden title="Фокус: вся группа или конкретный студент">
                <option value="">Вся группа</option>
            </select>
            <div id="mesh-ai-quick-grid" class="mesh-ai-quick-grid"></div>
            <div id="mesh-ai-doc-picker" class="mesh-ai-glass-card" hidden>
                <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;">
                    <span id="mesh-ai-doc-picker-title" style="font-size:11px;font-weight:700;">Выберите группу или студента</span>
                    <button type="button" id="mesh-ai-doc-picker-close" class="mesh-ai-pop-mini-btn" aria-label="Отмена">×</button>
                </div>
                <input type="text" id="mesh-ai-doc-search" class="mesh-ai-input-sm" placeholder="Поиск по ФИО, группе или предмету..." autocomplete="off">
                <div id="mesh-ai-doc-list" class="mesh-ai-editor-list" style="max-height:190px;overflow-y:auto;"></div>
            </div>
            <div id="mesh-ai-char-panel" class="mesh-ai-glass-card" hidden>
                <select id="mesh-ai-char-purpose" class="mesh-ai-select" title="Назначение характеристики">
                    <option value="Для Совета профилактики (СП) / администрации">Назначение: Совет профилактики / СП</option>
                    <option value="По месту требования (общая)">Назначение: по месту требования (общая)</option>
                    <option value="Для практики">Назначение: производственная практика</option>
                    <option value="Для стипендии / поощрения">Назначение: стипендия / поощрение</option>
                    <option value="Для военкомата">Назначение: военкомат</option>
                </select>
                <div id="mesh-ai-char-tags" class="mesh-ai-char-tags"></div>
                <div style="display:flex;gap:6px;">
                    <button type="button" id="mesh-ai-char-run" class="mesh-ai-pop-mini-btn" style="flex:1;">Сформировать</button>
                    <button type="button" id="mesh-ai-char-cancel" class="mesh-ai-pop-mini-btn">Отмена</button>
                </div>
            </div>
            <div id="mesh-ai-memory-panel" class="mesh-ai-glass-card" hidden>
                <div class="mesh-ai-editor-foot">
                    <span style="font-size:11px;font-weight:600;">Память Gemini Nano</span>
                    <button type="button" id="mesh-ai-memory-clear" class="mesh-ai-pop-mini-btn" hidden>Очистить всё</button>
                </div>
                <div id="mesh-ai-memory-list" class="mesh-ai-editor-list"></div>
                <div style="display:flex;gap:5px;">
                    <input type="text" id="mesh-ai-memory-input" class="mesh-ai-input-sm" style="flex:1;" maxlength="1000" placeholder="Запомнить правило или заметку...">
                    <button type="button" id="mesh-ai-memory-add" class="mesh-ai-pop-mini-btn">Запомнить</button>
                </div>
            </div>
            <div id="mesh-ai-editor" class="mesh-ai-glass-card" hidden>
                <div style="font-size:11px;font-weight:600;">Видимые кнопки и порядок</div>
                <div id="mesh-ai-editor-list" class="mesh-ai-editor-list"></div>
                <div class="mesh-ai-editor-add">
                    <input type="text" id="mesh-ai-custom-label" class="mesh-ai-input-sm" placeholder="Название своей кнопки (например: Замечание)">
                    <input type="text" id="mesh-ai-custom-prompt" class="mesh-ai-input-sm" placeholder="Инструкция для Gemini Nano">
                    <button type="button" id="mesh-ai-custom-add" class="mesh-ai-pop-mini-btn">Добавить кнопку</button>
                </div>
                <input type="text" id="mesh-ai-curator-input" class="mesh-ai-input-sm" placeholder="Кураторские группы (например: ИС-21, ПК-11)">
                <div class="mesh-ai-editor-foot">
                    <button type="button" id="mesh-ai-editor-reset" class="mesh-ai-pop-mini-btn">Сбросить</button>
                    <button type="button" id="mesh-ai-editor-done" class="mesh-ai-pop-mini-btn">Готово</button>
                </div>
            </div>
            <div id="mesh-ai-hw-tpl-panel" class="mesh-ai-glass-card" hidden>
                <div style="display:flex;justify-content:space-between;align-items:center;">
                    <span style="font-size:11px;font-weight:600;">Шаблоны домашних заданий</span>
                    <button type="button" id="mesh-ai-hw-tpl-close" class="mesh-ai-pop-mini-btn">×</button>
                </div>
                <div id="mesh-ai-hw-tpl-list" class="mesh-ai-editor-list"></div>
                <div style="display:flex;gap:5px;">
                    <input type="text" id="mesh-ai-hw-tpl-input" class="mesh-ai-input-sm" style="flex:1;" maxlength="400" placeholder="Новый шаблон ДЗ...">
                    <button type="button" id="mesh-ai-hw-tpl-add" class="mesh-ai-pop-mini-btn">Добавить</button>
                </div>
            </div>
            <div id="mesh-ai-pop-reply" hidden></div>
            <div id="mesh-ai-reply-bar" class="mesh-ai-reply-bar" hidden>
                <button type="button" id="mesh-ai-pop-copy" class="mesh-ai-pop-mini-btn">Копировать</button>
                <button type="button" id="mesh-ai-pop-dl" class="mesh-ai-pop-mini-btn" hidden>Скачать .txt</button>
                <button type="button" id="mesh-ai-pop-docx" class="mesh-ai-pop-mini-btn" hidden>Скачать .docx</button>
                <button type="button" id="mesh-ai-pop-hw" class="mesh-ai-pop-mini-btn" hidden>Вставить в ДЗ</button>
                <button type="button" class="mesh-ai-pop-mini-btn mesh-ai-rewrite-chip" data-rewrite="Сделай короче" hidden>Короче</button>
                <button type="button" class="mesh-ai-pop-mini-btn mesh-ai-rewrite-chip" data-rewrite="Перепиши мягче" hidden>Мягче</button>
                <button type="button" class="mesh-ai-pop-mini-btn mesh-ai-rewrite-chip" data-rewrite="Сделай официальнее" hidden>Официальнее</button>
                <button type="button" id="mesh-ai-pop-clear" class="mesh-ai-pop-mini-btn" style="margin-left:auto;">Очистить</button>
            </div>
            <form class="mesh-ai-pop-form" id="mesh-ai-pop-form">
                <input type="text" id="mesh-ai-pop-input" placeholder="Спросить или выставить оценки..." autocomplete="off">
                <button type="submit" id="mesh-ai-pop-send" class="mesh-ai-pop-mini-btn" style="height:36px;padding:0 13px;border-radius:12px;">Отправить</button>
            </form>
        </section><div class="mesh-dock-actions"><button type="button" id="mesh-task-launcher" class="mesh-dock-btn" aria-expanded="false" aria-controls="mesh-task-drawer"><span id="mesh-task-label">Задачи</span><span id="mesh-task-badge" hidden></span></button><button type="button" id="mesh-ai-launcher" class="mesh-dock-btn" aria-expanded="false" aria-controls="mesh-ai-popover">Спросить</button></div>`;
        ensureBottomDock().append(root);

        launcher = root.querySelector('#mesh-task-launcher');
        const aiLauncher = root.querySelector('#mesh-ai-launcher');
        const aiPopover = root.querySelector('#mesh-ai-popover');
        const aiStudentSelect = root.querySelector('#mesh-ai-student-select');
        const aiContextText = root.querySelector('#mesh-ai-context-text');
        const aiNanoGuide = root.querySelector('#mesh-ai-nano-guide');
        const aiNanoGuideClose = root.querySelector('#mesh-ai-nano-guide-close');
        const aiQuickGrid = root.querySelector('#mesh-ai-quick-grid');
        const aiActionsToggle = root.querySelector('#mesh-ai-actions-toggle');
        const aiHwTplBtn = root.querySelector('#mesh-ai-hw-tpl-btn');
        const aiHwTplPanel = root.querySelector('#mesh-ai-hw-tpl-panel');
        const aiHwTplList = root.querySelector('#mesh-ai-hw-tpl-list');
        const aiHwTplInput = root.querySelector('#mesh-ai-hw-tpl-input');
        const aiHwTplAdd = root.querySelector('#mesh-ai-hw-tpl-add');
        const aiHwTplClose = root.querySelector('#mesh-ai-hw-tpl-close');
        const aiMemoryBtn = root.querySelector('#mesh-ai-memory-btn');
        const aiMemoryPanel = root.querySelector('#mesh-ai-memory-panel');
        const aiMemoryList = root.querySelector('#mesh-ai-memory-list');
        const aiMemoryInput = root.querySelector('#mesh-ai-memory-input');
        const aiMemoryAdd = root.querySelector('#mesh-ai-memory-add');
        const aiMemoryClear = root.querySelector('#mesh-ai-memory-clear');
        const aiEditBtn = root.querySelector('#mesh-ai-edit-btn');
        const aiEditor = root.querySelector('#mesh-ai-editor');
        const aiEditorList = root.querySelector('#mesh-ai-editor-list');
        const aiCustomLabel = root.querySelector('#mesh-ai-custom-label');
        const aiCustomPrompt = root.querySelector('#mesh-ai-custom-prompt');
        const aiCustomAdd = root.querySelector('#mesh-ai-custom-add');
        const aiCuratorInput = root.querySelector('#mesh-ai-curator-input');
        const aiEditorReset = root.querySelector('#mesh-ai-editor-reset');
        const aiEditorDone = root.querySelector('#mesh-ai-editor-done');
        const aiCharPanel = root.querySelector('#mesh-ai-char-panel');
        const aiDocPicker = root.querySelector('#mesh-ai-doc-picker');
        const aiDocPickerTitle = root.querySelector('#mesh-ai-doc-picker-title');
        const aiDocPickerClose = root.querySelector('#mesh-ai-doc-picker-close');
        const aiDocSearch = root.querySelector('#mesh-ai-doc-search');
        const aiDocList = root.querySelector('#mesh-ai-doc-list');
        const aiCharPurpose = root.querySelector('#mesh-ai-char-purpose');
        const aiCharTagsWrap = root.querySelector('#mesh-ai-char-tags');
        const aiCharRun = root.querySelector('#mesh-ai-char-run');
        const aiCharCancel = root.querySelector('#mesh-ai-char-cancel');
        const aiInput = root.querySelector('#mesh-ai-pop-input');
        const aiSend = root.querySelector('#mesh-ai-pop-send');
        const aiReply = root.querySelector('#mesh-ai-pop-reply');
        const aiReplyBar = root.querySelector('#mesh-ai-reply-bar');
        const aiCopy = root.querySelector('#mesh-ai-pop-copy');
        const aiDl = root.querySelector('#mesh-ai-pop-dl');
        const aiDocx = root.querySelector('#mesh-ai-pop-docx');
        const aiHw = root.querySelector('#mesh-ai-pop-hw');
        const aiClear = root.querySelector('#mesh-ai-pop-clear');
        const aiClose = root.querySelector('#mesh-ai-pop-close');
        const aiForm = root.querySelector('#mesh-ai-pop-form');

        let compactNanoSession = null;
        let compactBusy = false;
        let compactAbortController = null;
        let compactPendingGrade = null;
        let lastReplyKind = '';
        let compactLastStudent = '';
        let compactLastReply = '';
        let pendingDocContext = null;

        // Populate characteristic tag chips
        CHAR_TAGS.forEach(tag => {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'mesh-ai-char-tag';
            btn.dataset.tag = tag;
            btn.textContent = tag;
            btn.onclick = () => btn.classList.toggle('selected');
            aiCharTagsWrap.append(btn);
        });

        function detectPageSection(snap) {
            const href = String(location?.href || '').toLowerCase();
            if (href.includes('/mentor/') || href.includes('group-management')) return 'curator';
            if (href.includes('/schedule')) return 'schedule';
            if (href.includes('/planning')) return 'ktp';
            if (href.includes('/homework')) return 'homework';
            if (snap?.students?.length > 0 || href.includes('/journal')) return 'journal';
            return 'general';
        }

        function updateContextLine(snap) {
            if (!aiContextText) return;
            const section = detectPageSection(snap);
            const count = snap?.students?.length || 0;
            if (section === 'journal' && count > 0) {
                aiContextText.textContent = `Журнал · ${count} студ.`;
            } else if (section === 'schedule') {
                aiContextText.textContent = 'Расписание · фокус на ДЗ и сводку';
            } else if (section === 'ktp') {
                aiContextText.textContent = 'Планирование (КТП)';
            } else if (section === 'curator') {
                aiContextText.textContent = 'Кураторство · должники и служебные';
            } else if (section === 'homework') {
                aiContextText.textContent = 'Домашние задания';
            } else {
                aiContextText.textContent = 'Страница МЭШ · локальный Nano';
            }
        }

        let lastCachedJournalUrl = '';
        let lastCachedJournalAt = 0;

        function saveJournalToLocalKnowledge(snap) {
            const bridge = window.MeshChromeBridge;
            if (!bridge?.buildKnowledgeEntry || !snap?.students?.length) return;
            if (typeof chrome === 'undefined' || !chrome.storage?.local) return;
            const now = Date.now();
            if (snap.url === lastCachedJournalUrl && now - lastCachedJournalAt < 10000) return;
            lastCachedJournalUrl = snap.url || '';
            lastCachedJournalAt = now;
            const entry = bridge.buildKnowledgeEntry(snap, now);
            if (!entry) return;
            chrome.storage.local.get(['meshChromeKnowledge'], (stored) => {
                const k = stored?.meshChromeKnowledge || { journals: {}, apiGroups: {} };
                if (!k.journals) k.journals = {};
                k.journals[entry.key] = entry;
                const keys = Object.keys(k.journals);
                if (keys.length > 30) {
                    keys.sort((a, b) => (k.journals[a].updatedAt || 0) - (k.journals[b].updatedAt || 0));
                    for (const oldKey of keys.slice(0, keys.length - 30)) delete k.journals[oldKey];
                }
                chrome.storage.local.set({ meshChromeKnowledge: k });
            });
        }

        function populateStudentOptions(students) {
            if (!aiStudentSelect) return;
            const prev = aiStudentSelect.value;
            aiStudentSelect.innerHTML = '<option value="">Вся группа</option>';
            for (const s of students) {
                const opt = document.createElement('option');
                opt.value = s.name;
                opt.textContent = `${s.name}${s.avg ? ` (${s.avg})` : ''}`;
                aiStudentSelect.append(opt);
            }
            if (prev && students.some(s => s.name === prev)) aiStudentSelect.value = prev;
            aiStudentSelect.hidden = students.length === 0;
        }

        function getBestAvailableContext(activeData, knowledge) {
            if (activeData?.students?.length > 0) return activeData;
            const journals = Object.values(knowledge?.journals || {});
            const norm = v => String(v || '').toUpperCase().replace(/[\s._-]/g, '');
            const primaryNorm = norm(curatorGroups[0] || '');
            if (journals.length > 0) {
                journals.sort((a, b) => {
                    const aMatch = primaryNorm && norm(`${a.title || ''} ${a.group || ''}`).includes(primaryNorm) ? 1 : 0;
                    const bMatch = primaryNorm && norm(`${b.title || ''} ${b.group || ''}`).includes(primaryNorm) ? 1 : 0;
                    if (aMatch !== bMatch) return bMatch - aMatch;
                    return (b.updatedAt || 0) - (a.updatedAt || 0);
                });
                const best = journals[0];
                if (Array.isArray(best?.students) && best.students.length > 0) {
                    return {
                        title: best.title || 'Кэш журнала МЭШ',
                        url: best.url || activeData?.url || '',
                        students: best.students,
                        fromBackgroundCache: true
                    };
                }
            }
            const apiEntries = Object.values(knowledge?.apiGroups || {});
            if (apiEntries.length > 0) {
                apiEntries.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
                const g = apiEntries[0];
                const roster = Array.isArray(g?.students) ? g.students : [];
                if (roster.length > 0) {
                    return {
                        title: `Группа ${g.groupName || curatorGroups[0] || ''}`.trim(),
                        url: activeData?.url || '',
                        students: roster.map(s => ({
                            name: typeof s === 'string' ? s : (s.name || ''),
                            avg: s?.avg || '',
                            marks: Array.isArray(s?.marks) ? s.marks : [],
                            nCount: Number(s?.nCount) || 0,
                            bCount: Number(s?.bCount) || 0
                        })).filter(s => s.name),
                        fromBackgroundCache: true
                    };
                }
            }
            return activeData || { title: document.title, url: location.href, students: [] };
        }

        let bgSyncInFlight = false;
        async function warmKnowledgeInBackground({ force = false } = {}) {
            if (bgSyncInFlight) return false;
            const bridge = window.MeshChromeBridge;
            if (!bridge?.fetchGroupDataFromMeshApi || typeof chrome === 'undefined' || !chrome.storage?.local) return false;
            bgSyncInFlight = true;
            try {
                const stored = await new Promise(resolve => chrome.storage.local.get(['meshChromeKnowledge', CURATOR_KEY, 'meshAbsenceMonitor'], r => resolve(r || {})));
                const k = stored.meshChromeKnowledge || { journals: {}, apiGroups: {} };
                if (!k.apiGroups) k.apiGroups = {};
                if (!force && Date.now() - (k.lastBgSyncAt || 0) < 10 * 60 * 1000) return false;

                const groupsSet = new Set();
                (Array.isArray(stored[CURATOR_KEY]) ? stored[CURATOR_KEY] : curatorGroups).forEach(g => { if (g) groupsSet.add(String(g).trim()); });
                if (stored.meshAbsenceMonitor?.groupName) groupsSet.add(String(stored.meshAbsenceMonitor.groupName).trim());
                try {
                    const mentor = JSON.parse(sessionStorage.getItem('MESH_MENTOR_GROUPS') || '[]');
                    (Array.isArray(mentor) ? mentor : []).forEach(g => {
                        const name = g?.class_unit_name || g?.short_name || g?.name;
                        if (name && groupsSet.size < 8) groupsSet.add(String(name).trim());
                    });
                } catch {}
                const targets = [...groupsSet].filter(Boolean).slice(0, 8);
                if (targets.length === 0) return false;

                let updated = false;
                for (let idx = 0; idx < targets.length; idx++) {
                    const groupName = targets[idx];
                    if (idx > 0) await new Promise(r => setTimeout(r, 150));
                    try {
                        const res = await bridge.fetchGroupDataFromMeshApi(groupName);
                        if (res?.found && Array.isArray(res.students) && res.students.length > 0) {
                            k.apiGroups[groupName] = {
                                groupName: res.groupName || groupName,
                                subjects: res.subjects || [],
                                students: res.students,
                                todayAbsences: res.todayAbsences || [],
                                updatedAt: Date.now()
                            };
                            updated = true;
                        }
                    } catch {}
                }
                if (updated) {
                    k.lastBgSyncAt = Date.now();
                    await new Promise(resolve => chrome.storage.local.set({ meshChromeKnowledge: k }, resolve));
                    refreshStudentsSelect();
                }
                return updated;
            } finally {
                bgSyncInFlight = false;
            }
        }
        syncKnowledgeFn = () => warmKnowledgeInBackground({ force: true });

        function refreshStudentsSelect() {
            const bridge = window.MeshChromeBridge;
            if (!bridge || !aiStudentSelect) return null;
            let snap = null;
            try { snap = bridge.extractPageContext(); } catch { return null; }
            const section = detectPageSection(snap);
            const students = section === 'journal' && Array.isArray(snap?.students) ? snap.students : [];
            if (students.length > 0) {
                saveJournalToLocalKnowledge(snap);
                populateStudentOptions(students);
            } else {
                populateStudentOptions([]);
            }
            updateContextLine(snap);
            return snap;
        }

        function appendUserBubble(text) {
            const raw = String(text || '').trim();
            if (!raw) return null;
            aiReply.hidden = false;
            const el = document.createElement('div');
            el.className = 'mesh-ai-chat-msg mesh-ai-chat-user';
            el.textContent = raw;
            aiReply.append(el);
            aiReply.scrollTop = aiReply.scrollHeight;
            return el;
        }

        function renderCompactReply(text, kind = '', bubbleEl = null, isNano = false) {
            const bridge = window.MeshChromeBridge;
            lastReplyKind = kind;
            const raw = String(text || '');
            const isStatus = /^(?:Gemini Nano анализирует|Подтягиваю данные|Ищу данные)/i.test(raw);
            if (raw && !isStatus) {
                compactLastReply = raw;
            }
            aiReply.hidden = false;
            aiReply.dataset.rawText = raw;
            if (aiReplyBar) aiReplyBar.hidden = !raw;
            if (aiDl) aiDl.hidden = !(kind === 'characteristic' || kind === 'memo');
            if (aiDocx) aiDocx.hidden = !(kind === 'characteristic' || kind === 'memo');
            if (aiHw) aiHw.hidden = kind !== 'homework';
            root.querySelectorAll('.mesh-ai-rewrite-chip').forEach(ch => {
                ch.hidden = !isNano || !raw || isStatus;
            });
            const target = bubbleEl && bubbleEl.isConnected ? bubbleEl : document.createElement('div');
            if (!target.isConnected) {
                target.className = 'mesh-ai-chat-msg mesh-ai-chat-bot';
                aiReply.append(target);
            }
            if (bridge && typeof bridge.renderMarkdownInto === 'function') {
                bridge.renderMarkdownInto(target, raw);
            } else {
                target.textContent = raw;
            }
            aiReply.scrollTop = aiReply.scrollHeight;
            return target;
        }

        const SECTION_PRIORITIES = {
            journal: ['ask_next', 'borderline', 'absences', 'summary', 'risks', 'parent'],
            schedule: ['schedule_today', 'homework', 'quiz', 'summary'],
            homework: ['homework', 'quiz', 'summary'],
            ktp: ['homework', 'quiz', 'summary', 'table'],
            curator: ['debtors', 'memo', 'max', 'characteristic']
        };

        function renderQuickGrid() {
            if (!aiQuickGrid) return;
            aiQuickGrid.innerHTML = '';
            const enabledActions = aiActions.filter(a => a.enabled);
            const section = detectPageSection();
            const priorityIds = SECTION_PRIORITIES[section] || [];
            const ordered = priorityIds.length > 0
                ? enabledActions.slice().sort((a, b) => {
                    const ia = priorityIds.indexOf(a.id);
                    const ib = priorityIds.indexOf(b.id);
                    if (ia !== -1 && ib !== -1) return ia - ib;
                    if (ia !== -1) return -1;
                    if (ib !== -1) return 1;
                    return 0;
                })
                : enabledActions;
            for (const action of ordered) {
                const btn = document.createElement('button');
                btn.type = 'button';
                btn.className = 'mesh-ai-quick-btn';
                btn.dataset.actionId = action.id;
                if (priorityIds.includes(action.id)) btn.dataset.contextMatch = 'true';
                btn.textContent = action.label;
                btn.disabled = compactBusy;
                btn.onclick = () => handleQuickAction(action);
                aiQuickGrid.append(btn);
            }
        }
        renderQuickGridFn = renderQuickGrid;

        function renderEditorList() {
            if (!aiEditorList) return;
            aiEditorList.innerHTML = '';
            if (aiCuratorInput) aiCuratorInput.value = curatorGroups.join(', ');
            aiActions.forEach((action, idx) => {
                const row = document.createElement('div');
                row.className = 'mesh-ai-editor-row';

                const cb = document.createElement('input');
                cb.type = 'checkbox';
                cb.checked = Boolean(action.enabled);
                cb.title = 'Показывать кнопку';
                cb.onchange = () => {
                    action.enabled = cb.checked;
                    saveAiConfig(aiActions);
                };

                const nameInput = document.createElement('input');
                nameInput.type = 'text';
                nameInput.value = action.label;
                nameInput.maxLength = 32;
                nameInput.title = action.kind === 'custom' ? action.prompt : 'Название кнопки';
                nameInput.onchange = () => {
                    const next = nameInput.value.trim();
                    if (next) {
                        action.label = next;
                        saveAiConfig(aiActions);
                    }
                };

                const upBtn = document.createElement('button');
                upBtn.type = 'button';
                upBtn.className = 'mesh-ai-icon-sm';
                upBtn.textContent = '↑';
                upBtn.disabled = idx === 0;
                upBtn.onclick = () => {
                    if (idx === 0) return;
                    const copy = aiActions.slice();
                    [copy[idx - 1], copy[idx]] = [copy[idx], copy[idx - 1]];
                    saveAiConfig(copy);
                };

                const downBtn = document.createElement('button');
                downBtn.type = 'button';
                downBtn.className = 'mesh-ai-icon-sm';
                downBtn.textContent = '↓';
                downBtn.disabled = idx === aiActions.length - 1;
                downBtn.onclick = () => {
                    if (idx >= aiActions.length - 1) return;
                    const copy = aiActions.slice();
                    [copy[idx], copy[idx + 1]] = [copy[idx + 1], copy[idx]];
                    saveAiConfig(copy);
                };

                row.append(cb, nameInput, upBtn, downBtn);
                if (action.kind === 'custom') {
                    const delBtn = document.createElement('button');
                    delBtn.type = 'button';
                    delBtn.className = 'mesh-ai-icon-sm';
                    delBtn.textContent = '×';
                    delBtn.title = 'Удалить кнопку';
                    delBtn.onclick = () => {
                        saveAiConfig(aiActions.filter(a => a.id !== action.id));
                    };
                    row.append(delBtn);
                }
                aiEditorList.append(row);
            });
        }
        renderEditorListFn = renderEditorList;

        function renderMemoryList() {
            if (aiMemoryBtn) {
                aiMemoryBtn.textContent = teacherMemories.length > 0 ? `Память (${teacherMemories.length})` : 'Память';
            }
            if (aiMemoryClear) aiMemoryClear.hidden = teacherMemories.length === 0;
            if (!aiMemoryList) return;
            aiMemoryList.innerHTML = '';
            if (teacherMemories.length === 0) {
                const emptyNote = document.createElement('div');
                emptyNote.style.cssText = 'font-size:11px;color:var(--mesh-tc-muted, #475569);padding:4px 2px;';
                emptyNote.textContent = 'Пока ничего не сохранено. Добавьте правило или заметку ниже.';
                aiMemoryList.append(emptyNote);
                return;
            }
            teacherMemories.forEach((mem) => {
                const row = document.createElement('div');
                row.className = 'mesh-ai-editor-row';
                const txt = document.createElement('span');
                txt.style.cssText = 'flex:1;min-width:0;font-size:11px;line-height:1.35;overflow-wrap:anywhere;cursor:pointer;';
                txt.title = 'Нажмите ✎ или дважды кликните для редактирования';
                txt.textContent = mem.text;

                const editBtn = document.createElement('button');
                editBtn.type = 'button';
                editBtn.className = 'mesh-ai-icon-sm mesh-ai-memory-edit';
                editBtn.textContent = '✎';
                editBtn.title = 'Редактировать запись';

                const del = document.createElement('button');
                del.type = 'button';
                del.className = 'mesh-ai-icon-sm';
                del.textContent = '×';
                del.title = 'Удалить из памяти';
                del.onclick = () => {
                    saveTeacherMemories(teacherMemories.filter(m => m.id !== mem.id));
                    if (compactNanoSession) { try { compactNanoSession.destroy(); } catch {} compactNanoSession = null; }
                };

                const startInlineEdit = () => {
                    row.innerHTML = '';
                    const inp = document.createElement('input');
                    inp.type = 'text';
                    inp.maxLength = 1000;
                    inp.value = mem.text;
                    const saveBtn = document.createElement('button');
                    saveBtn.type = 'button';
                    saveBtn.className = 'mesh-ai-icon-sm mesh-ai-memory-save';
                    saveBtn.textContent = '✓';
                    saveBtn.title = 'Сохранить';
                    const cancelBtn = document.createElement('button');
                    cancelBtn.type = 'button';
                    cancelBtn.className = 'mesh-ai-icon-sm';
                    cancelBtn.textContent = '×';
                    cancelBtn.title = 'Отмена';
                    const commitEdit = () => {
                        const nextText = (inp.value || '').trim().slice(0, 1000);
                        if (!nextText) { renderMemoryList(); return; }
                        const bridge = window.MeshChromeBridge;
                        const nextList = bridge?.upsertMemory
                            ? bridge.upsertMemory(teacherMemories, nextText, { id: mem.id }).list
                            : teacherMemories.map(m => (m.id === mem.id ? { ...m, text: nextText, updatedAt: Date.now() } : m));
                        saveTeacherMemories(nextList);
                        if (compactNanoSession) { try { compactNanoSession.destroy(); } catch {} compactNanoSession = null; }
                    };
                    saveBtn.onclick = commitEdit;
                    cancelBtn.onclick = () => renderMemoryList();
                    inp.addEventListener('keydown', (e) => {
                        if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); commitEdit(); }
                        if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); renderMemoryList(); }
                    });
                    row.append(inp, saveBtn, cancelBtn);
                    inp.focus();
                };
                editBtn.onclick = startInlineEdit;
                txt.ondblclick = startInlineEdit;

                row.append(txt, editBtn, del);
                aiMemoryList.append(row);
            });
        }
        renderMemoryListFn = renderMemoryList;

        function setQuickActionsVisible(visible) {
            if (aiQuickGrid) aiQuickGrid.hidden = !visible;
            if (aiActionsToggle) aiActionsToggle.hidden = visible;
            if (aiStudentSelect) {
                if (!visible) aiStudentSelect.hidden = true;
                else refreshStudentsSelect();
            }
        }

        function setBusyUI(next) {
            compactBusy = next;
            if (aiSend) {
                aiSend.textContent = next ? 'Стоп' : 'Отправить';
                aiSend.type = next ? 'button' : 'submit';
                aiSend.disabled = false;
            }
            if (aiCharRun) aiCharRun.disabled = next;
            aiQuickGrid.querySelectorAll('button').forEach(b => { b.disabled = next; });
        }

        async function callLocalOllama(systemPrompt, finalPrompt, signal) {
            if (typeof chrome === 'undefined' || !chrome.storage?.local) return null;
            const cfg = await new Promise(resolve => chrome.storage.local.get(['meshOllamaConfig'], r => resolve(r?.meshOllamaConfig || null)));
            if (!cfg?.enabled) return null;
            let baseUrl = '';
            try {
                const u = new URL(String(cfg.url || 'http://localhost:11434'));
                if (u.protocol !== 'http:' || (u.hostname !== 'localhost' && u.hostname !== '127.0.0.1')) return null;
                baseUrl = u.origin;
            } catch {
                return null;
            }
            const model = String(cfg.model || 'qwen2.5:3b').trim() || 'qwen2.5:3b';
            const res = await fetch(`${baseUrl}/api/generate`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ model, system: systemPrompt, prompt: finalPrompt, stream: false }),
                signal
            });
            if (!res.ok) throw new Error(`Ollama HTTP ${res.status}`);
            const data = await res.json();
            return String(data?.response || '').trim();
        }

        async function runNanoPrompt(finalPrompt, replyKind = '', resetSession = false) {
            if (compactBusy) return;
            setBusyUI(true);
            compactAbortController = typeof AbortController !== 'undefined' ? new AbortController() : null;
            const botBubble = renderCompactReply('Gemini Nano анализирует локально...', '');
            try {
                const lm = window.LanguageModel || self.ai?.languageModel;
                const bridge = window.MeshChromeBridge;
                const systemPrompt = bridge ? bridge.buildSystemPrompt(curatorGroups, teacherMemories) : 'Отвечай кратко на русском языке.';
                if (!lm || typeof lm.create !== 'function') {
                    const ollamaText = await callLocalOllama(systemPrompt, finalPrompt, compactAbortController?.signal);
                    if (ollamaText !== null) {
                        const cleanedOllama = bridge?.cleanNanoResponse ? bridge.cleanNanoResponse(ollamaText) : ollamaText;
                        renderCompactReply(cleanedOllama || 'Пустой ответ от Ollama.', replyKind, botBubble, true);
                        return;
                    }
                    if (aiNanoGuide) aiNanoGuide.hidden = false;
                    throw new Error('Аналитика выше работает на чистом JS без ИИ. Для генерации текста включите Gemini Nano (2 шага выше) или локальный Ollama в настройках.');
                }
                if (aiNanoGuide) aiNanoGuide.hidden = true;
                const initialPrompts = bridge?.buildNanoInitialPrompts
                    ? bridge.buildNanoInitialPrompts(curatorGroups, teacherMemories)
                    : [{ role: 'system', content: systemPrompt }];
                if (compactNanoSession && (resetSession || (compactNanoSession.inputQuota > 0 && compactNanoSession.inputUsage / compactNanoSession.inputQuota > 0.72))) {
                    try { compactNanoSession.destroy(); } catch {}
                    compactNanoSession = null;
                }
                if (!compactNanoSession) {
                    try {
                        compactNanoSession = await lm.create({
                            temperature: 0.1,
                            topK: 3,
                            initialPrompts,
                            expectedOutputs: [{ type: 'text', languages: ['ru'] }]
                        });
                    } catch {
                        compactNanoSession = await lm.create({ systemPrompt, temperature: 0.1, topK: 3 });
                    }
                }
                let replyText = '';
                const opts = compactAbortController ? { signal: compactAbortController.signal } : undefined;
                if (typeof compactNanoSession.promptStreaming === 'function') {
                    const stream = opts
                        ? compactNanoSession.promptStreaming(finalPrompt, opts)
                        : compactNanoSession.promptStreaming(finalPrompt);
                    for await (const chunk of stream) {
                        replyText = (replyText && chunk.startsWith(replyText)) ? chunk : replyText + chunk;
                        botBubble.textContent = replyText;
                        aiReply.scrollTop = aiReply.scrollHeight;
                    }
                } else {
                    replyText = opts
                        ? await compactNanoSession.prompt(finalPrompt, opts)
                        : await compactNanoSession.prompt(finalPrompt);
                }
                const cleaned = bridge?.cleanNanoResponse ? bridge.cleanNanoResponse(replyText) : String(replyText || '').trim();
                renderCompactReply(cleaned || 'Пустой ответ от Gemini Nano.', replyKind, botBubble, true);
            } catch (err) {
                if (err?.name === 'AbortError') {
                    const partial = (botBubble?.textContent || '').trim();
                    const keep = partial && !partial.startsWith('Gemini Nano анализирует') ? `${partial}\n\n_(остановлено)_` : 'Генерация остановлена.';
                    renderCompactReply(keep, replyKind, botBubble);
                } else {
                    if (compactNanoSession) { try { compactNanoSession.destroy(); } catch {} compactNanoSession = null; }
                    renderCompactReply(err?.message || 'Ошибка Gemini Nano', '', botBubble);
                }
            } finally {
                compactAbortController = null;
                setBusyUI(false);
                aiInput?.focus();
            }
        }

        async function handleQuickAction(action) {
            const bridge = window.MeshChromeBridge;
            if (!bridge) return;
            aiEditor.hidden = true;
            aiEditBtn.classList.remove('active');
            if (aiMemoryPanel) aiMemoryPanel.hidden = true;
            if (aiMemoryBtn) aiMemoryBtn.classList.remove('active');
            const activeData = refreshStudentsSelect() || bridge.extractPageContext();
            const selectedStudent = aiStudentSelect?.value || '';
            if (selectedStudent) compactLastStudent = selectedStudent;
            setQuickActionsVisible(false);

            if (action.kind === 'characteristic' || action.kind === 'memo' || action.id === 'parent' || action.id === 'feedback') {
                const keepCharPanel = action.kind === 'characteristic';
                if (keepCharPanel) aiCharPanel.hidden = false;
                await openDocPicker(action, activeData, { keepCharPanel });
                return;
            }
            if (aiDocPicker) aiDocPicker.hidden = true;
            aiCharPanel.hidden = true;

            if (action.kind === 'ask_next' && typeof bridge.buildAskPriorityReport === 'function') {
                renderCompactReply(bridge.buildAskPriorityReport(activeData));
                return;
            }
            if (action.kind === 'borderline' && typeof bridge.buildBorderlineReport === 'function') {
                renderCompactReply(bridge.buildBorderlineReport(activeData));
                return;
            }
            if (action.kind === 'absences' && typeof bridge.buildAbsencesReport === 'function') {
                renderCompactReply(bridge.buildAbsencesReport(activeData));
                return;
            }
            if (action.kind === 'schedule_today' && typeof bridge.buildTodayScheduleReport === 'function') {
                renderCompactReply(bridge.buildTodayScheduleReport(activeData));
                return;
            }
            if (action.kind === 'audit') {
                if (!activeData?.students?.length) {
                    renderCompactReply('Аудит доступен на вкладке с открытым журналом МЭШ.');
                    return;
                }
                renderCompactReply(bridge.formatAuditReport(bridge.auditJournal(activeData)));
                return;
            }
            if (action.kind === 'debtors') {
                let summary = null;
                try { summary = (await chrome.storage.local.get(['meshMentorLastSummary']))?.meshMentorLastSummary || null; } catch {}
                renderCompactReply(bridge.formatDebtorsReport(bridge.buildDebtorsRegistry(summary)));
                return;
            }
            if (action.kind === 'max') {
                let monitorState = null;
                try { monitorState = (await chrome.storage.local.get(['meshAbsenceMonitorState']))?.meshAbsenceMonitorState || null; } catch {}
                const res = bridge.buildMaxAbsenceSummary({ curatorGroups, monitorState, journalData: activeData });
                renderCompactReply(res.text);
                return;
            }
            if (action.kind === 'memo') {
                let summary = null;
                let knowledge = null;
                try {
                    const st = await new Promise(resolve => chrome.storage.local.get(['meshMentorLastSummary', 'meshChromeKnowledge'], resolve));
                    summary = st?.meshMentorLastSummary || null;
                    knowledge = st?.meshChromeKnowledge || null;
                } catch {}
                const targetData = getBestAvailableContext(activeData, knowledge);
                const debtorsRegistry = bridge.buildDebtorsRegistry(summary);
                const prompt = bridge.buildMemoPrompt(targetData, { studentName: selectedStudent, debtorsRegistry, curatorGroups });
                await runNanoPrompt(prompt, 'memo');
                return;
            }
            if (action.kind === 'custom') {
                const prompt = bridge.buildFreeQuestionPrompt(action.prompt, activeData, { curatorGroups, memories: teacherMemories });
                await runNanoPrompt(prompt, '');
                return;
            }
            const prompt = bridge.buildPresetPrompt(action.id, activeData, {
                compact: true,
                studentName: selectedStudent,
                curatorGroups,
                memories: teacherMemories
            });
            await runNanoPrompt(prompt, action.id === 'homework' ? 'homework' : '');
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
            aiLauncher.setAttribute('aria-expanded', String(open));
            if (open) {
                drawer.hidden = true;
                launcher.setAttribute('aria-expanded', 'false');
                refreshStudentsSelect();
                renderQuickGrid();
                refreshAiEngineBadge();
                setTimeout(() => aiInput?.focus(), 30);
            }
            syncQuickSlotObscured();
        }

        async function refreshAiEngineBadge() {
            const pill = root?.querySelector('#mesh-ai-engine-pill');
            if (!pill) return;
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

            if (nanoReady) {
                pill.textContent = 'Nano';
                pill.classList.add('is-active');
                pill.title = 'Активен локальный Gemini Nano';
                return;
            }

            let ollamaReady = false;
            try {
                if (typeof chrome !== 'undefined' && chrome.storage?.local) {
                    const cfg = await new Promise(resolve => chrome.storage.local.get(['meshOllamaConfig'], r => resolve(r?.meshOllamaConfig || null)));
                    if (cfg?.enabled) {
                        const u = new URL(String(cfg.url || 'http://localhost:11434'));
                        if (u.protocol === 'http:' && (u.hostname === 'localhost' || u.hostname === '127.0.0.1')) {
                            const ac = typeof AbortController !== 'undefined' ? new AbortController() : null;
                            const timer = ac ? setTimeout(() => ac.abort(), 1500) : null;
                            try {
                                const res = await fetch(`${u.origin}/api/tags`, ac ? { signal: ac.signal } : undefined);
                                ollamaReady = Boolean(res?.ok);
                            } finally {
                                if (timer) clearTimeout(timer);
                            }
                        }
                    }
                }
            } catch {}

            if (ollamaReady) {
                pill.textContent = 'Ollama';
                pill.classList.add('is-active');
                pill.title = 'Активен локальный Ollama';
            } else {
                pill.textContent = 'JS';
                pill.classList.remove('is-active');
                pill.title = 'Работает аналитика на чистом JS (Nano и Ollama неактивны)';
            }
        }

        async function runCompactQuestion(question) {
            if (compactBusy || !question) return;
            setQuickActionsVisible(false);
            aiCharPanel.hidden = true;
            aiEditor.hidden = true;
            aiEditBtn.classList.remove('active');
            if (aiMemoryPanel) aiMemoryPanel.hidden = true;
            if (aiMemoryBtn) aiMemoryBtn.classList.remove('active');
            appendUserBubble(question);
            const bridge = window.MeshChromeBridge;
            if (bridge?.parseMemoryCommand) {
                const memCmd = bridge.parseMemoryCommand(question);
                if (memCmd) {
                    if (memCmd.action === 'list') {
                        if (teacherMemories.length === 0) {
                            renderCompactReply('### Память Gemini Nano\nПока ничего не сохранено. Напишите, например: **«Запомни: тон писем родителям — мягкий и деловой»** или нажмите кнопку **Память** сверху.');
                        } else {
                            renderCompactReply('### Память Gemini Nano (' + teacherMemories.length + ')\n' + teacherMemories.map((m, i) => `${i + 1}. ${m.text}`).join('\n'));
                        }
                        return;
                    }
                    if (memCmd.action === 'recall') {
                        const hits = typeof bridge.searchMemories === 'function'
                            ? bridge.searchMemories(teacherMemories, memCmd.query)
                            : teacherMemories.filter(m => m.text.toLowerCase().includes(memCmd.query.toLowerCase()));
                        renderCompactReply(hits.length > 0
                            ? `### Найдено в памяти по «${memCmd.query}» (${hits.length})\n` + hits.map((m, i) => `${i + 1}. ${m.text}`).join('\n')
                            : `В памяти нет записей про «${memCmd.query}».`);
                        return;
                    }
                    if (memCmd.action === 'clear') {
                        saveTeacherMemories([]);
                        if (compactNanoSession) { try { compactNanoSession.destroy(); } catch {} compactNanoSession = null; }
                        renderCompactReply('### Память очищена\nВсе сохранённые заметки и правила удалены.');
                        return;
                    }
                    if (memCmd.action === 'add') {
                        const res = typeof bridge.upsertMemory === 'function'
                            ? bridge.upsertMemory(teacherMemories, memCmd.text)
                            : { list: teacherMemories.concat([{ id: 'mem_' + Date.now(), text: memCmd.text, createdAt: Date.now() }]), replaced: false, previousText: '', item: { text: memCmd.text } };
                        saveTeacherMemories(res.list);
                        if (compactNanoSession) { try { compactNanoSession.destroy(); } catch {} compactNanoSession = null; }
                        renderCompactReply(res.replaced
                            ? `### Обновил в памяти\n- Было: ~~${res.previousText}~~\n- Стало: ${res.item.text}`
                            : `### Запомнил\n- ${res.item.text}\n\nЗапись сохранена локально.`);
                        return;
                    }
                    if (memCmd.action === 'remove') {
                        const ql = memCmd.query.toLowerCase();
                        const before = teacherMemories.length;
                        const filtered = teacherMemories.filter(m => !m.text.toLowerCase().includes(ql));
                        saveTeacherMemories(filtered);
                        if (compactNanoSession) { try { compactNanoSession.destroy(); } catch {} compactNanoSession = null; }
                        const removed = before - filtered.length;
                        renderCompactReply(removed > 0
                            ? `Удалил из памяти записей: **${removed}**.`
                            : `В памяти не найдено записей с «${memCmd.query}».`);
                        return;
                    }
                }
            }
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
            const activeData = refreshStudentsSelect() || (bridge ? bridge.extractPageContext() : { title: document.title, url: location.href, students: [] });
            if (bridge && activeData?.students?.length > 0) {
                const gCmd = bridge.parseGradeCommand(question, activeData);
                if (gCmd) {
                    if (gCmd.entries.length === 0) {
                        renderCompactReply('Студент не найден в открытом журнале. Уточните фамилию.');
                        return;
                    }
                    if (gCmd.dateQuery) {
                        const cols = bridge.matchLessonColumnsByDate(activeData, gCmd.dateQuery);
                        if (cols.length === 1) {
                            showCompactGradeConfirm(gCmd.entries, cols[0]);
                            return;
                        }
                    }
                    askCompactDate(gCmd, activeData);
                    return;
                }
            }

            let localStore = {};
            try {
                localStore = (await chrome.storage.local.get(['meshChromeKnowledge', 'meshMentorLastSummary', 'meshAbsenceMonitorState', CURATOR_KEY])) || {};
            } catch {}
            if (Array.isArray(localStore[CURATOR_KEY])) curatorGroups = localStore[CURATOR_KEY];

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

            if (resolved && resolved.mode === 'cross-group') {
                const crossPrompt = `ФАКТЫ:\n${resolved.contextText}\n\nВОПРОС ПРЕПОДАВАТЕЛЯ: ${question}\nОтветь кратко, без смайликов и строго по фактам группы ${resolved.requestedGroup}.`;
                await runNanoPrompt(crossPrompt, '', true);
                return;
            }

            if (!bridge) {
                await runNanoPrompt(question, '');
                return;
            }

            // Поддержка уточняющих реплик ("сделай короче", "перепиши мягче") и местоимений ("напиши ему родителям")
            const followUp = typeof bridge.resolveFollowUpQuery === 'function'
                ? bridge.resolveFollowUpQuery(question, { lastStudent: compactLastStudent, lastReply: compactLastReply })
                : null;
            if (followUp?.type === 'rewrite' && followUp.rewritePrompt) {
                // Если сессия Nano уже жива, шлём короткую правку прямо в неё (быстрее в 3 раза и помнит контекст)
                if (compactNanoSession) {
                    await runNanoPrompt(`${question}. Сохрани все факты, фамилии и цифры без изменений. Без вступлений и смайликов.`, lastReplyKind, false);
                } else {
                    await runNanoPrompt(followUp.rewritePrompt, lastReplyKind, false);
                }
                return;
            }
            const resolvedFollowUpStudent = followUp?.type === 'student' ? followUp.resolvedStudent : '';
            const lookupQuestion = resolvedFollowUpStudent ? `${question} (${resolvedFollowUpStudent})` : question;

            // Поиск студента по всей локальной базе (кэш журналов, сводка куратора, пропуски, API), даже если открыто Расписание
            if (typeof bridge.resolveStudentAcrossKnowledge === 'function') {
                let studentRes = bridge.resolveStudentAcrossKnowledge(lookupQuestion, {
                    activeData,
                    knowledge: localStore.meshChromeKnowledge || null,
                    mentorSummary: localStore.meshMentorLastSummary || null,
                    monitorState: localStore.meshAbsenceMonitorState || null
                });
                // Если студент не найден в кэше, но у преподавателя задана кураторская группа — пробуем подтянуть состав через API МЭШ
                if (studentRes && !studentRes.found && studentRes.missingStudentQuery && curatorGroups.length > 0 && typeof bridge.fetchGroupDataFromMeshApi === 'function') {
                    renderCompactReply(`Ищу данные по «${studentRes.missingStudentQuery}» в группе ${curatorGroups[0]}...`);
                    const liveGroup = await bridge.fetchGroupDataFromMeshApi(curatorGroups[0]).catch(() => null);
                    if (liveGroup?.found) {
                        const k = localStore.meshChromeKnowledge || { journals: {}, apiGroups: {} };
                        if (!k.apiGroups) k.apiGroups = {};
                        k.apiGroups[bridge.normalizeGroupToken(curatorGroups[0])] = liveGroup;
                        try { chrome.storage.local.set({ meshChromeKnowledge: k }); } catch {}
                        studentRes = bridge.resolveStudentAcrossKnowledge(lookupQuestion, {
                            activeData,
                            knowledge: k,
                            mentorSummary: localStore.meshMentorLastSummary || null,
                            monitorState: localStore.meshAbsenceMonitorState || null
                        });
                    }
                }
                if (studentRes) {
                    if (studentRes.found) {
                        if (studentRes.studentName) compactLastStudent = studentRes.studentName;
                        if (!studentRes.isGenerative) {
                            renderCompactReply(studentRes.answer, '');
                            return;
                        }
                        const stPrompt = `ФАКТЫ ПО СТУДЕНТУ (из локальной базы МЭШ):\n${studentRes.contextText}\n\nЗАДАЧА ПРЕПОДАВАТЕЛЯ: ${lookupQuestion}\nОтветь кратко, на русском, без смайликов и строго по фактам выше.`;
                        await runNanoPrompt(stPrompt, '', true);
                        return;
                    }
                    // Не найден на не-журнальной странице — честный ответ вместо галлюцинации по расписанию
                    renderCompactReply(studentRes.answer, '');
                    return;
                }
            }
            // Точные расчёты и списки по журналу выполняем кодом мгновенно (без галлюцинаций)
            if (typeof bridge.tryAnswerDeterministicQuery === 'function') {
                const det = bridge.tryAnswerDeterministicQuery(lookupQuestion, activeData);
                if (det?.matched) {
                    if (det.studentName) compactLastStudent = det.studentName;
                    renderCompactReply(det.answer, '');
                    return;
                }
            }
            if (/(зелен\w*\s+домик|сделай\s+домик|выда[йть]\s+дз|выстав\w*\s+дз)/i.test(question)) {
                renderCompactReply('Запускаю авто-выдачу ДЗ с подбором материалов из Библиотеки МЭШ...', '');
                if (window.MeshGreenHouses?.run) {
                    const res = await window.MeshGreenHouses.run({ auto: false });
                    const lines = (res.details || []).slice(0, 8).map(d =>
                        d.error
                            ? `- **${d.subject}**: ошибка (${d.error})`
                            : `- **${d.subject}** (${d.date}): ${d.material}`
                    );
                    const summary = `### Зелёные домики\nВыдано ДЗ: **${res.created || 0}**, пропущено (уже есть): **${res.skipped || 0}**, ошибок: **${res.errors || 0}**.`
                        + (lines.length ? `\n${lines.join('\n')}` : '');
                    renderCompactReply(summary, '');
                } else {
                    renderCompactReply('Модуль авто-домиков доступен на страницах МЭШ `/spo/`.', '');
                }
                return;
            }
            if (/(созда[йть]\s+ктп|сгенерируй\s+ктп|новое\s+ктп)/i.test(question)) {
                window.MeshKtpAiWizard?.open?.({ initialMode: 'create' });
                renderCompactReply('Открыл **ИИ-мастер КТП [BETA]** в режиме создания КТП с нуля (шапка, часы и материалы Библиотеки МЭШ).', '');
                return;
            }
            const intent = bridge.detectIntent(question);
            const mentioned = typeof bridge.findMentionedStudents === 'function' ? bridge.findMentionedStudents(question, activeData) : [];
            const focusedStudent = mentioned[0]?.name || resolvedFollowUpStudent || aiStudentSelect?.value || '';
            if (focusedStudent) compactLastStudent = focusedStudent;
            const debtorsRegistry = intent === 'memo' && typeof bridge.buildDebtorsRegistry === 'function'
                ? bridge.buildDebtorsRegistry(localStore.meshMentorLastSummary || null)
                : null;
            const finalPrompt = ['table', 'summary', 'risks', 'homework', 'parent', 'dynamics', 'characteristic', 'memo', 'quiz', 'feedback'].includes(intent)
                ? bridge.buildPresetPrompt(intent, activeData, { compact: true, curatorGroups, studentName: focusedStudent, debtorsRegistry, memories: teacherMemories })
                : bridge.buildFreeQuestionPrompt(lookupQuestion, activeData, { curatorGroups, memories: teacherMemories });
            await runNanoPrompt(finalPrompt, intent);
        }

        function collectAllDocTargets(activeData, knowledge, mentorSummary) {
            const bridge = window.MeshChromeBridge;
            const groups = [];
            const seenGroups = new Set();
            const studentMap = new Map();
            const normName = n => String(n || '').replace(/^\d+\s*\.?\s*/, '').replace(/\s+/g, ' ').trim();
            const detectGroup = (raw) => {
                if (!bridge?.extractGroupMentions) return '';
                return bridge.extractGroupMentions(String(raw || ''))[0]?.raw || '';
            };

            const addStudentRecord = (st, sourceTitle, groupHint) => {
                const name = normName(typeof st === 'string' ? st : st?.name);
                if (!name) return;
                const key = name.toLowerCase();
                if (!studentMap.has(key)) {
                    studentMap.set(key, {
                        name,
                        group: groupHint || '',
                        sources: [],
                        marks: [],
                        avgs: [],
                        totalN: 0,
                        totalB: 0
                    });
                }
                const entry = studentMap.get(key);
                if (!entry.group && groupHint) entry.group = groupHint;
                const avgStr = st?.avg ? String(st.avg).replace(',', '.') : '';
                const avgNum = parseFloat(avgStr);
                const marks = Array.isArray(st?.marks) ? st.marks.slice(0, 15) : [];
                const nCount = Number(st?.nCount) || 0;
                const bCount = Number(st?.bCount) || 0;
                const dup = entry.sources.some(src => src.title === sourceTitle);
                if (!dup) {
                    entry.sources.push({ title: sourceTitle, avg: avgStr, marks, nCount, bCount });
                    if (!isNaN(avgNum) && avgNum > 0) entry.avgs.push(avgNum);
                    marks.forEach(m => entry.marks.push(m));
                    entry.totalN += nCount;
                    entry.totalB += bCount;
                }
            };

            if (activeData?.students?.length > 0) {
                const gHint = detectGroup(`${activeData.title || ''} ${activeData.url || ''}`) || curatorGroups[0] || '';
                groups.push({ id: 'active', label: `Текущий журнал: ${activeData.title || 'МЭШ'}`, groupName: gHint, data: activeData });
                if (gHint) seenGroups.add(gHint.toUpperCase());
                activeData.students.forEach(s => addStudentRecord(s, activeData.title || 'Текущий журнал', gHint));
            }

            const journals = Object.values(knowledge?.journals || {}).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
            for (const j of journals) {
                if (!Array.isArray(j?.students) || j.students.length === 0) continue;
                const gHint = j.group || detectGroup(`${j.title || ''} ${j.url || ''}`) || '';
                if (gHint && !seenGroups.has(gHint.toUpperCase())) {
                    seenGroups.add(gHint.toUpperCase());
                    groups.push({ id: `j_${gHint}`, label: `Группа ${gHint} (${j.title || 'журнал'})`, groupName: gHint, data: { title: j.title, url: j.url || '', students: j.students } });
                }
                j.students.forEach(s => addStudentRecord(s, j.title || 'Журнал', gHint));
            }

            const apiGroups = Object.values(knowledge?.apiGroups || {}).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
            for (const g of apiGroups) {
                const roster = Array.isArray(g?.students) ? g.students : [];
                if (roster.length === 0) continue;
                const gName = g.groupName || '';
                const gData = {
                    title: Array.isArray(g.subjects) && g.subjects.length ? `${gName}: ${g.subjects.slice(0, 3).join(', ')}` : `Группа ${gName}`,
                    url: activeData?.url || '',
                    students: roster.map(s => ({
                        name: typeof s === 'string' ? s : (s.name || ''),
                        avg: s?.avg || '',
                        marks: Array.isArray(s?.marks) ? s.marks : [],
                        nCount: Number(s?.nCount) || 0,
                        bCount: Number(s?.bCount) || 0
                    })).filter(s => s.name)
                };
                if (gName && !seenGroups.has(gName.toUpperCase())) {
                    seenGroups.add(gName.toUpperCase());
                    groups.push({ id: `api_${gName}`, label: `Группа ${gName} (вся группа)`, groupName: gName, data: gData });
                }
                const titleLabel = gData.title || `Группа ${gName}`;
                gData.students.forEach(s => addStudentRecord(s, titleLabel, gName));
            }

            if (mentorSummary?.students?.length > 0) {
                const gName = mentorSummary.courseName || curatorGroups[0] || '';
                if (gName && !seenGroups.has(gName.toUpperCase())) {
                    seenGroups.add(gName.toUpperCase());
                    groups.push({
                        id: `sum_${gName}`,
                        label: `Сводка группы ${gName}`,
                        groupName: gName,
                        data: {
                            title: `Сводная ведомость ${gName}`,
                            url: '',
                            students: mentorSummary.students.map(s => ({ name: s.name, avg: s.overallAvg ? String(s.overallAvg) : '', marks: [], nCount: 0, bCount: 0 }))
                        }
                    });
                }
                mentorSummary.students.forEach(s => addStudentRecord({ name: s.name, avg: s.overallAvg ? String(s.overallAvg) : '' }, `Сводка ${gName}`, gName));
            }

            const students = Array.from(studentMap.values()).map(st => {
                const avg = st.avgs.length > 0 ? (st.avgs.reduce((a, b) => a + b, 0) / st.avgs.length).toFixed(2) : '';
                const titles = st.sources.map(s => s.title).join(', ');
                return {
                    ...st,
                    avg,
                    searchText: `${st.name} ${st.group} ${titles}`.toLowerCase()
                };
            }).sort((a, b) => a.name.localeCompare(b.name, 'ru'));

            return { groups, students };
        }

        function buildTargetContextForStudent(studentEntry, fallbackData) {
            const titles = studentEntry.sources.map(s => s.title).filter(Boolean).join(', ') || fallbackData?.title || 'МЭШ';
            const breakdown = studentEntry.sources.map(s => {
                const bits = [];
                if (s.avg) bits.push(`ср. ${s.avg}`);
                if (s.marks?.length) bits.push(`оценки: [${s.marks.slice(0, 8).join(', ')}]`);
                if (s.nCount) bits.push(`н: ${s.nCount}`);
                if (s.bCount) bits.push(`б: ${s.bCount}`);
                return `- ${s.title}: ${bits.join(', ') || 'данные по составу группы'}`;
            }).join('\n');
            return {
                data: {
                    title: titles,
                    url: fallbackData?.url || '',
                    students: [{
                        name: studentEntry.name,
                        avg: studentEntry.avg,
                        marks: studentEntry.marks.slice(0, 16),
                        nCount: studentEntry.totalN,
                        bCount: studentEntry.totalB
                    }]
                },
                studentName: studentEntry.name,
                groupName: studentEntry.group || curatorGroups[0] || '',
                extraFacts: studentEntry.sources.length > 0 ? `ДАННЫЕ ПО ЖУРНАЛАМ СТУДЕНТА:\n${breakdown}` : ''
            };
        }

        async function runDocActionWithTarget(action, targetCtx, summary) {
            const bridge = window.MeshChromeBridge;
            if (!bridge) return;
            if (targetCtx.studentName) compactLastStudent = targetCtx.studentName;
            const effectiveGroups = targetCtx.groupName ? [targetCtx.groupName] : curatorGroups;
            if (action.kind === 'characteristic') {
                pendingDocContext = targetCtx;
                aiCharPanel.hidden = false;
                return;
            }
            const extraBlock = targetCtx.extraFacts ? `\n\n${targetCtx.extraFacts}` : '';
            if (action.kind === 'memo') {
                const debtorsRegistry = bridge.buildDebtorsRegistry(summary);
                const prompt = bridge.buildMemoPrompt(targetCtx.data, {
                    studentName: targetCtx.studentName || '',
                    debtorsRegistry,
                    curatorGroups: effectiveGroups
                }) + extraBlock;
                await runNanoPrompt(prompt, 'memo');
                return;
            }
            const prompt = bridge.buildPresetPrompt(action.id, targetCtx.data, {
                compact: true,
                studentName: targetCtx.studentName || '',
                curatorGroups: effectiveGroups,
                memories: teacherMemories
            }) + extraBlock;
            await runNanoPrompt(prompt, '');
        }

        async function openDocPicker(action, activeData, { keepCharPanel = false } = {}) {
            if (!aiDocPicker || !aiDocList || !aiDocSearch) return;
            if (!keepCharPanel) aiCharPanel.hidden = true;
            let knowledge = null;
            let summary = null;
            try {
                const st = await new Promise(resolve => chrome.storage.local.get(['meshChromeKnowledge', 'meshMentorLastSummary'], resolve));
                knowledge = st?.meshChromeKnowledge || null;
                summary = st?.meshMentorLastSummary || null;
            } catch {}

            const { groups, students } = collectAllDocTargets(activeData, knowledge, summary);
            if (groups.length === 0 && students.length === 0) {
                const fallbackCtx = { data: activeData || { title: document.title, url: location.href, students: [] }, studentName: '', groupName: curatorGroups[0] || '', extraFacts: '' };
                await runDocActionWithTarget(action, fallbackCtx, summary);
                return;
            }

            if (aiDocPickerTitle) aiDocPickerTitle.textContent = `${action.label}: выберите группу или студента`;
            aiDocSearch.value = '';
            aiDocPicker.hidden = false;

            const renderList = (query = '') => {
                const q = String(query || '').trim().toLowerCase();
                aiDocList.innerHTML = '';
                const matchedGroups = groups.filter(g => !q || `${g.label} ${g.groupName}`.toLowerCase().includes(q));
                const matchedStudents = students.filter(s => !q || s.searchText.includes(q));

                if (action.kind !== 'characteristic') {
                    matchedGroups.slice(0, 6).forEach(g => {
                        const btn = document.createElement('button');
                        btn.type = 'button';
                        btn.className = 'mesh-ai-doc-option';
                        const strong = document.createElement('strong');
                        strong.textContent = g.label;
                        const span = document.createElement('span');
                        span.textContent = `Вся группа · студентов: ${g.data?.students?.length || 0}`;
                        btn.append(strong, span);
                        btn.onclick = async () => {
                            aiDocPicker.hidden = true;
                            await runDocActionWithTarget(action, { data: g.data, studentName: '', groupName: g.groupName || curatorGroups[0] || '', extraFacts: '' }, summary);
                        };
                        aiDocList.append(btn);
                    });
                }

                matchedStudents.slice(0, 35).forEach(st => {
                    const btn = document.createElement('button');
                    btn.type = 'button';
                    btn.className = 'mesh-ai-doc-option';
                    const strong = document.createElement('strong');
                    strong.textContent = st.name;
                    const span = document.createElement('span');
                    const meta = [
                        st.group || null,
                        st.avg ? `ср. ${st.avg}` : null,
                        `журналов: ${st.sources.length}`
                    ].filter(Boolean).join(' · ');
                    span.textContent = meta;
                    btn.append(strong, span);
                    btn.onclick = async () => {
                        aiDocPicker.hidden = true;
                        await runDocActionWithTarget(action, buildTargetContextForStudent(st, activeData), summary);
                    };
                    aiDocList.append(btn);
                });

                if (aiDocList.children.length === 0) {
                    const emptyEl = document.createElement('div');
                    emptyEl.style.cssText = 'font-size:11px;color:var(--mesh-tc-muted, #475569);padding:8px;';
                    emptyEl.textContent = 'Ничего не найдено. Попробуйте другую фамилию или группу.';
                    aiDocList.append(emptyEl);
                }
            };

            aiDocSearch.oninput = () => renderList(aiDocSearch.value);
            if (aiDocPickerClose) {
                aiDocPickerClose.onclick = () => {
                    aiDocPicker.hidden = true;
                    setQuickActionsVisible(true);
                };
            }
            renderList('');
            setTimeout(() => aiDocSearch?.focus(), 20);
        }

        // Characteristic inline panel handlers
        aiCharCancel.onclick = () => {
            pendingDocContext = null;
            aiCharPanel.hidden = true;
            setQuickActionsVisible(true);
        };
        aiCharRun.onclick = async () => {
            const bridge = window.MeshChromeBridge;
            if (!bridge) return;
            let activeData = pendingDocContext?.data || refreshStudentsSelect() || bridge.extractPageContext();
            if (!pendingDocContext && !activeData?.students?.length && typeof chrome !== 'undefined' && chrome.storage?.local) {
                try {
                    const st = await new Promise(resolve => chrome.storage.local.get(['meshChromeKnowledge'], resolve));
                    activeData = getBestAvailableContext(activeData, st?.meshChromeKnowledge);
                } catch {}
            }
            const tags = Array.from(aiCharTagsWrap.querySelectorAll('.mesh-ai-char-tag.selected')).map(b => b.dataset.tag).filter(Boolean);
            const purpose = aiCharPurpose?.value || 'Для Совета профилактики (СП) / администрации';
            const studentName = pendingDocContext ? pendingDocContext.studentName : (aiStudentSelect?.value || '');
            const effectiveGroups = pendingDocContext?.groupName ? [pendingDocContext.groupName] : curatorGroups;
            const extraBlock = pendingDocContext?.extraFacts ? `\n\n${pendingDocContext.extraFacts}` : '';
            pendingDocContext = null;
            aiCharPanel.hidden = true;
            setQuickActionsVisible(false);
            const prompt = bridge.buildCharacteristicPrompt(activeData, studentName, { tags, purpose, curatorGroups: effectiveGroups }) + extraBlock;
            await runNanoPrompt(prompt, 'characteristic');
        };

        if (aiActionsToggle) {
            aiActionsToggle.onclick = () => {
                if (aiDocPicker) aiDocPicker.hidden = true;
                pendingDocContext = null;
                aiCharPanel.hidden = true;
                setQuickActionsVisible(true);
            };
        }

        // Memory panel handlers
        if (aiMemoryBtn && aiMemoryPanel) {
            aiMemoryBtn.onclick = () => {
                const willOpen = aiMemoryPanel.hidden;
                aiMemoryPanel.hidden = !willOpen;
                aiMemoryBtn.classList.toggle('active', willOpen);
                if (willOpen) {
                    aiEditor.hidden = true;
                    aiEditBtn.classList.remove('active');
                    aiCharPanel.hidden = true;
                    renderMemoryList();
                    setTimeout(() => aiMemoryInput?.focus(), 20);
                }
            };
        }
        if (aiMemoryAdd && aiMemoryInput) {
            const addInlineMemory = () => {
                const text = (aiMemoryInput.value || '').trim().slice(0, 1000);
                if (!text) return;
                aiMemoryInput.value = '';
                const bridge = window.MeshChromeBridge;
                const nextList = bridge?.upsertMemory
                    ? bridge.upsertMemory(teacherMemories, text).list
                    : teacherMemories.concat([{ id: 'mem_' + Date.now(), text, createdAt: Date.now() }]);
                saveTeacherMemories(nextList);
                if (compactNanoSession) { try { compactNanoSession.destroy(); } catch {} compactNanoSession = null; }
            };
            aiMemoryAdd.onclick = addInlineMemory;
            aiMemoryInput.addEventListener('keydown', (e) => {
                if (e.key === 'Enter') {
                    e.preventDefault();
                    e.stopPropagation();
                    addInlineMemory();
                }
            });
        }
        if (aiMemoryClear) {
            aiMemoryClear.onclick = () => {
                saveTeacherMemories([]);
                if (compactNanoSession) { try { compactNanoSession.destroy(); } catch {} compactNanoSession = null; }
            };
        }

        // Editor handlers
        aiEditBtn.onclick = () => {
            const willOpen = aiEditor.hidden;
            aiEditor.hidden = !willOpen;
            aiEditBtn.classList.toggle('active', willOpen);
            if (willOpen) {
                aiCharPanel.hidden = true;
                if (aiMemoryPanel) aiMemoryPanel.hidden = true;
                if (aiMemoryBtn) aiMemoryBtn.classList.remove('active');
                setQuickActionsVisible(true);
                renderEditorList();
            }
        };
        aiEditorDone.onclick = () => {
            aiEditor.hidden = true;
            aiEditBtn.classList.remove('active');
        };
        aiEditorReset.onclick = () => saveAiConfig(cloneDefaultActions());
        aiCustomAdd.onclick = () => {
            const label = (aiCustomLabel.value || '').trim();
            const prompt = (aiCustomPrompt.value || '').trim();
            if (!label || !prompt) return;
            const next = aiActions.concat([{
                id: 'custom_' + Date.now(),
                label: label.slice(0, 32),
                prompt: prompt.slice(0, 500),
                kind: 'custom',
                enabled: true
            }]);
            aiCustomLabel.value = '';
            aiCustomPrompt.value = '';
            saveAiConfig(next);
        };
        aiCuratorInput.onchange = () => {
            const bridge = window.MeshChromeBridge;
            curatorGroups = bridge ? bridge.normalizeCuratorGroups(aiCuratorInput.value) : aiCuratorInput.value.split(',').map(s => s.trim()).filter(Boolean);
            aiCuratorInput.value = curatorGroups.join(', ');
            if (typeof chrome !== 'undefined' && chrome.storage?.local) {
                chrome.storage.local.set({ [CURATOR_KEY]: curatorGroups });
            }
            if (compactNanoSession) { try { compactNanoSession.destroy(); } catch {} compactNanoSession = null; }
        };

        // Reply action buttons
        aiCopy.onclick = () => {
            navigator.clipboard?.writeText(aiReply.dataset.rawText || aiReply.textContent || '').then(() => {
                aiCopy.textContent = 'Скопировано';
                setTimeout(() => { aiCopy.textContent = 'Копировать'; }, 1200);
            });
        };
        aiDl.onclick = () => {
            const text = aiReply.dataset.rawText || aiReply.textContent || '';
            if (!text) return;
            const fileName = lastReplyKind === 'memo' ? 'служебная_записка.txt' : 'характеристика.txt';
            const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = fileName;
            document.body.appendChild(a);
            a.click();
            a.remove();
            setTimeout(() => URL.revokeObjectURL(url), 1000);
        };
        if (aiDocx) {
            aiDocx.onclick = async () => {
                const text = aiReply.dataset.rawText || aiReply.textContent || '';
                if (!text) return;
                const title = lastReplyKind === 'memo' ? 'Служебная записка' : 'Характеристика студента';
                const fileName = lastReplyKind === 'memo' ? 'служебная_записка.docx' : 'характеристика.docx';
                try {
                    const blob = await buildDocxBlob(title, text);
                    const url = URL.createObjectURL(blob);
                    const a = document.createElement('a');
                    a.href = url;
                    a.download = fileName;
                    document.body.appendChild(a);
                    a.click();
                    a.remove();
                    setTimeout(() => URL.revokeObjectURL(url), 1000);
                } catch (err) {
                    aiDocx.textContent = err?.message || 'Ошибка .docx';
                    setTimeout(() => { aiDocx.textContent = 'Скачать .docx'; }, 2000);
                }
            };
        }

        // --- Шаблоны домашних заданий ---
        const HW_TPL_KEY = 'meshHwTemplates';
        const DEFAULT_HW_TEMPLATES = [
            'Подготовить конспект по теме занятия и ответить на контрольные вопросы.',
            'Выполнить практическое задание № __ и прикрепить файл отчёта.',
            'Повторить пройденный материал и подготовиться к проверочной работе.'
        ];
        let hwTemplates = DEFAULT_HW_TEMPLATES.slice();

        function renderHwTemplates() {
            if (!aiHwTplList) return;
            aiHwTplList.innerHTML = '';
            hwTemplates.forEach((tpl, idx) => {
                const row = document.createElement('div');
                row.className = 'mesh-ai-editor-item';
                const span = document.createElement('span');
                span.style.cssText = 'flex:1;font-size:11px;line-height:1.3;';
                span.textContent = tpl;
                const useBtn = document.createElement('button');
                useBtn.type = 'button';
                useBtn.className = 'mesh-ai-pop-mini-btn';
                useBtn.textContent = 'Вставить';
                useBtn.onclick = () => {
                    try { navigator.clipboard?.writeText?.(tpl); } catch {}
                    const r = window.MeshChromeBridge?.fillHomeworkFieldOnPage?.(tpl);
                    useBtn.textContent = r?.ok ? 'Вставлено' : 'Скопир.';
                    setTimeout(() => { useBtn.textContent = 'Вставить'; }, 1500);
                };
                const delBtn = document.createElement('button');
                delBtn.type = 'button';
                delBtn.className = 'mesh-ai-icon-sm';
                delBtn.textContent = '×';
                delBtn.onclick = () => {
                    hwTemplates = hwTemplates.filter((_, i) => i !== idx);
                    chrome.storage?.local?.set?.({ [HW_TPL_KEY]: hwTemplates });
                    renderHwTemplates();
                };
                row.append(span, useBtn, delBtn);
                aiHwTplList.append(row);
            });
        }

        if (aiHwTplBtn && aiHwTplPanel) {
            chrome.storage?.local?.get?.([HW_TPL_KEY], (res) => {
                if (Array.isArray(res?.[HW_TPL_KEY]) && res[HW_TPL_KEY].length > 0) hwTemplates = res[HW_TPL_KEY];
                renderHwTemplates();
            });
            aiHwTplBtn.onclick = () => {
                const next = aiHwTplPanel.hidden;
                aiHwTplPanel.hidden = !next;
                if (next) renderHwTemplates();
            };
            aiHwTplClose.onclick = () => { aiHwTplPanel.hidden = true; };
            aiHwTplAdd.onclick = () => {
                const val = (aiHwTplInput?.value || '').trim().slice(0, 400);
                if (!val) return;
                hwTemplates.unshift(val);
                aiHwTplInput.value = '';
                chrome.storage?.local?.set?.({ [HW_TPL_KEY]: hwTemplates });
                renderHwTemplates();
            };
        }
        aiHw.onclick = () => {
            const text = aiReply.dataset.rawText || aiReply.textContent || '';
            if (!text || !window.MeshChromeBridge?.fillHomeworkFieldOnPage) return;
            try { navigator.clipboard?.writeText(text); } catch {}
            const r = window.MeshChromeBridge.fillHomeworkFieldOnPage(text);
            aiHw.textContent = r?.ok ? 'Вставлено в ДЗ' : (r?.error || 'Скопировано');
            setTimeout(() => { aiHw.textContent = 'Вставить в ДЗ'; }, 2200);
        };
        if (aiClear) {
            aiClear.onclick = () => {
                if (compactAbortController) { try { compactAbortController.abort(); } catch {} compactAbortController = null; }
                if (compactNanoSession) { try { compactNanoSession.destroy(); } catch {} compactNanoSession = null; }
                compactLastStudent = '';
                compactLastReply = '';
                aiReply.hidden = true;
                aiReply.innerHTML = '';
                aiReply.dataset.rawText = '';
                if (aiReplyBar) aiReplyBar.hidden = true;
                if (aiNanoGuide) aiNanoGuide.hidden = true;
                setQuickActionsVisible(true);
            };
        }
        if (aiNanoGuideClose && aiNanoGuide) {
            aiNanoGuideClose.onclick = () => { aiNanoGuide.hidden = true; };
        }
        root.querySelectorAll('.mesh-ai-rewrite-chip').forEach(btn => {
            btn.onclick = () => {
                const cmd = btn.dataset.rewrite;
                if (cmd) runCompactQuestion(cmd);
            };
        });
        root.querySelectorAll('.mesh-ai-copy-flag').forEach(btn => {
            btn.onclick = () => {
                const val = btn.dataset.copy;
                if (!val) return;
                navigator.clipboard?.writeText(val).then(() => {
                    btn.textContent = 'Готово';
                    setTimeout(() => { btn.textContent = 'Копир.'; }, 1200);
                });
            };
        });

        function submitCompactInput() {
            if (compactBusy) return;
            const q = (aiInput.value || '').trim();
            if (!q) return;
            aiInput.value = '';
            runCompactQuestion(q);
        }

        aiSend.addEventListener('click', (e) => {
            if (compactBusy) {
                e.preventDefault();
                if (compactAbortController) { try { compactAbortController.abort(); } catch {} }
            }
        });
        aiInput.addEventListener('keydown', (e) => {
            if ((e.key === 'Enter' || e.code === 'Enter' || e.code === 'NumpadEnter') && !e.shiftKey && !e.isComposing) {
                e.preventDefault();
                e.stopPropagation();
                submitCompactInput();
            }
        });
        aiForm.addEventListener('submit', (e) => {
            e.preventDefault();
            submitCompactInput();
        });
        aiClose.onclick = () => setCompactOpen(false);
        aiLauncher.onclick = () => setCompactOpen(aiPopover.hidden);

        // Глобальная горячая клавиша Alt+K для мгновенного открытия/закрытия MeshChrome AI
        document.addEventListener('keydown', (e) => {
            if (e.altKey && !e.ctrlKey && !e.metaKey && (e.code === 'KeyK' || String(e.key || '').toLowerCase() === 'k')) {
                e.preventDefault();
                setCompactOpen(aiPopover.hidden);
            }
        });
        // Light-dismiss: закрытие всплывающих панелей кликом вне центра задач
        document.addEventListener('mousedown', (e) => {
            if (!root?.isConnected) return;
            if (root.contains(e.target)) return;
            if (!aiPopover.hidden) setCompactOpen(false);
            if (!drawer.hidden) setOpen(false);
        });

        drawer = root.querySelector('#mesh-task-drawer');
        list = root.querySelector('#mesh-task-list');
        controls = root.querySelector('#mesh-task-controls');
        empty = root.querySelector('#mesh-task-empty');
        tasksPanelEl = root.querySelector('#mesh-tasks-panel');
        historyPanelEl = root.querySelector('#mesh-history-panel');
        historyListEl = root.querySelector('#mesh-history-list');
        historyEmptyEl = root.querySelector('#mesh-history-empty');
        historyCountEl = root.querySelector('#mesh-history-count');
        tabTasksBtn = root.querySelector('#mesh-tab-tasks');
        tabHistoryBtn = root.querySelector('#mesh-tab-history');
        const setDrawerTab = (tab) => {
            activeDrawerTab = tab === 'history' ? 'history' : 'tasks';
            tabTasksBtn.setAttribute('aria-selected', String(activeDrawerTab === 'tasks'));
            tabHistoryBtn.setAttribute('aria-selected', String(activeDrawerTab === 'history'));
            tasksPanelEl.hidden = activeDrawerTab !== 'tasks';
            historyPanelEl.hidden = activeDrawerTab !== 'history';
        };
        tabTasksBtn.onclick = () => setDrawerTab('tasks');
        tabHistoryBtn.onclick = () => setDrawerTab('history');
        root.querySelector('#mesh-history-clear').onclick = () => {
            historyEntries = [];
            historyUndoCallbacks.clear();
            saveHistoryToStorage();
            renderHistory();
        };
        loadHistoryFromStorage();
        renderHistory();
        if (controls && typeof MutationObserver === 'function') {
            new MutationObserver(() => refresh()).observe(controls, {
                childList: true,
                subtree: true,
                attributes: true,
                attributeFilter: ['style', 'hidden']
            });
        }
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

        renderQuickGrid();
        loadAiConfig();
        if (location?.hostname === 'school.mos.ru') {
            setTimeout(() => { warmKnowledgeInBackground(); }, 2500);
        }

        if (typeof chrome !== 'undefined' && chrome.storage?.onChanged?.addListener) {
            chrome.storage.onChanged.addListener((changes, area) => {
                if (area !== 'local') return;
                const bridge = window.MeshChromeBridge;
                if (changes[MEMORY_KEY]) {
                    teacherMemories = bridge?.normalizeMemories
                        ? bridge.normalizeMemories(changes[MEMORY_KEY].newValue)
                        : (Array.isArray(changes[MEMORY_KEY].newValue) ? changes[MEMORY_KEY].newValue : []);
                    renderMemoryList();
                    if (compactNanoSession) { try { compactNanoSession.destroy(); } catch {} compactNanoSession = null; }
                }
                if (changes[AI_ACTIONS_KEY]) {
                    aiActions = normalizeAiActions(changes[AI_ACTIONS_KEY].newValue);
                    renderQuickGrid();
                    renderEditorList();
                }
                if (changes[CURATOR_KEY]) {
                    curatorGroups = bridge?.normalizeCuratorGroups
                        ? bridge.normalizeCuratorGroups(changes[CURATOR_KEY].newValue || [])
                        : (Array.isArray(changes[CURATOR_KEY].newValue) ? changes[CURATOR_KEY].newValue : []);
                    renderEditorList();
                    if (compactNanoSession) { try { compactNanoSession.destroy(); } catch {} compactNanoSession = null; }
                }
                if (changes.meshOllamaConfig) {
                    refreshAiEngineBadge();
                }
            });
        }

        // Тихое автосохранение открытого журнала в локальную базу знаний для поиска с других страниц (например, Расписания)
        document.addEventListener('SpeedmeshDOMReady', () => {
            if (!String(location?.href || '').includes('/journal')) return;
            const bridge = window.MeshChromeBridge;
            if (!bridge?.extractPageContext) return;
            try {
                const snap = bridge.extractPageContext();
                if (snap?.students?.length > 0) saveJournalToLocalKnowledge(snap);
            } catch {}
        });

        // Живая синхронизация памяти Gemini Nano при редактировании из меню popup.html
        if (typeof chrome !== 'undefined' && chrome.storage?.onChanged) {
            chrome.storage.onChanged.addListener((changes, area) => {
                if (area === 'local' && changes[MEMORY_KEY]) {
                    const bridge = window.MeshChromeBridge;
                    const nextVal = changes[MEMORY_KEY].newValue;
                    teacherMemories = bridge?.normalizeMemories
                        ? bridge.normalizeMemories(nextVal)
                        : (Array.isArray(nextVal) ? nextVal : []);
                    if (compactNanoSession) { try { compactNanoSession.destroy(); } catch {} compactNanoSession = null; }
                }
            });
        }
    }

    function setOpen(open) {
        ensureUI();
        drawer.hidden = !open;
        launcher.setAttribute('aria-expanded', String(open));
        if (open) {
            const aiPop = root.querySelector('#mesh-ai-popover');
            const aiBtn = root.querySelector('#mesh-ai-launcher');
            if (aiPop) aiPop.hidden = true;
            if (aiBtn) aiBtn.setAttribute('aria-expanded', 'false');
        }
        syncQuickSlotObscured();
    }

    function countAvailableControls() {
        if (!controls) return 0;
        let count = 0;
        for (const el of Array.from(controls.children)) {
            if (el.hidden || el.style?.display === 'none' || el.style?.visibility === 'hidden') continue;
            if (typeof window !== 'undefined' && window.getComputedStyle) {
                try {
                    const cs = window.getComputedStyle(el);
                    if (cs.display === 'none' || cs.visibility === 'hidden') continue;
                } catch {}
            }
            count++;
        }
        return count;
    }

    function refresh() {
        ensureUI();
        const running = [...tasks.values()].filter(active).length;
        const errors = [...tasks.values()].filter(task => task.status === 'error').length;
        const labelEl = launcher.querySelector('#mesh-task-label');
        const labelText = running ? `Задачи · ${running} в работе` : errors ? `Задачи · ошибок: ${errors}` : 'Задачи';
        if (labelEl) labelEl.textContent = labelText;
        else launcher.textContent = labelText;

        const badgeEl = launcher.querySelector('#mesh-task-badge');
        const available = countAvailableControls();
        if (badgeEl) {
            badgeEl.hidden = available === 0;
            badgeEl.textContent = available > 0 ? '+' : '';
        }
        launcher.title = available > 0 ? `Доступно действий в этом разделе: ${available}` : '';
        empty.hidden = tasks.size > 0;
    }

    function render(task) {
        task.row.dataset.status = task.status;
        task.row.querySelector('.mesh-task-status').textContent = labels[task.status] || task.status;
        task.row.querySelector('.mesh-task-message').textContent = task.message || '';
        const progress = task.row.querySelector('progress');
        progress.hidden = !(task.total > 0);
        if (task.total > 0) { progress.max = task.total; progress.value = Math.min(task.current, task.total); }
        const count = task.row.querySelector('.mesh-task-count');
        if (count) count.textContent = task.total > 0 ? `${task.current} / ${task.total}` : '';
        const stop = task.row.querySelector('.mesh-task-stop');
        stop.hidden = !task.cancellable || !active(task);
        stop.disabled = task.cancelled;
        refresh();
    }

    function loadHistoryFromStorage() {
        try {
            const raw = window.sessionStorage?.getItem(HISTORY_STORAGE_KEY);
            if (!raw) return;
            const parsed = JSON.parse(raw);
            if (Array.isArray(parsed)) {
                historyEntries = parsed.slice(0, HISTORY_LIMIT).map(item => ({
                    id: String(item.id || `h_${++historySequence}`),
                    type: String(item.type || 'action'),
                    label: String(item.label || ''),
                    detail: String(item.detail || ''),
                    meta: item.meta && typeof item.meta === 'object' ? item.meta : {},
                    time: Number(item.time) || Date.now(),
                    undone: !!item.undone
                }));
            }
        } catch {}
    }

    function saveHistoryToStorage() {
        try {
            const serializable = historyEntries.slice(0, HISTORY_LIMIT).map(e => ({
                id: e.id, type: e.type, label: e.label, detail: e.detail, meta: e.meta, time: e.time, undone: !!e.undone
            }));
            window.sessionStorage?.setItem(HISTORY_STORAGE_KEY, JSON.stringify(serializable));
        } catch {}
    }

    function formatHistoryTime(ts) {
        try {
            const d = new Date(ts);
            return d.toTimeString().slice(0, 8);
        } catch { return ''; }
    }

    function renderHistory() {
        if (!historyListEl || !historyEmptyEl) return;
        if (historyCountEl) {
            historyCountEl.textContent = String(historyEntries.length);
            historyCountEl.hidden = historyEntries.length === 0;
        }
        historyEmptyEl.hidden = historyEntries.length > 0;
        historyListEl.innerHTML = '';
        historyEntries.forEach(entry => {
            const row = document.createElement('div');
            row.className = 'mesh-history-row';
            row.dataset.historyId = entry.id;
            row.dataset.undone = String(!!entry.undone);

            const info = document.createElement('div');
            info.className = 'mesh-history-info';
            const titleEl = document.createElement('div');
            titleEl.className = 'mesh-history-title';
            titleEl.textContent = entry.label;
            const metaEl = document.createElement('div');
            metaEl.className = 'mesh-history-meta';
            metaEl.textContent = [entry.detail, formatHistoryTime(entry.time)].filter(Boolean).join(' · ');
            info.append(titleEl, metaEl);
            row.append(info);

            const hasCb = historyUndoCallbacks.has(entry.id) || (typeof fallbackUndoHandler === 'function' && entry.meta && Object.keys(entry.meta).length > 0);
            if (entry.undone || hasCb) {
                const btn = document.createElement('button');
                btn.type = 'button';
                btn.className = 'mesh-history-undo';
                btn.textContent = entry.undone ? 'Отменено' : 'Отменить';
                btn.disabled = !!entry.undone;
                btn.onclick = async () => {
                    if (entry.undone || btn.disabled) return;
                    btn.disabled = true;
                    btn.textContent = '…';
                    try {
                        const cb = historyUndoCallbacks.get(entry.id);
                        const ok = cb ? await cb() : (fallbackUndoHandler ? await fallbackUndoHandler(entry) : false);
                        if (ok) {
                            entry.undone = true;
                            saveHistoryToStorage();
                            renderHistory();
                        } else {
                            btn.disabled = false;
                            btn.textContent = 'Отменить';
                        }
                    } catch {
                        btn.disabled = false;
                        btn.textContent = 'Отменить';
                    }
                };
                row.append(btn);
            }
            historyListEl.append(row);
        });
    }

    function openOnboardingModal() {
        ensureUI();
        document.getElementById('mesh-onboarding-modal')?.remove();
        let step = 0;
        const overlay = document.createElement('div');
        overlay.id = 'mesh-onboarding-modal';
        overlay.style.cssText = 'position:fixed;inset:0;z-index:10000002;background:rgba(15,23,42,0.72);backdrop-filter:blur(8px);display:flex;align-items:center;justify-content:center;padding:16px;font:13px/1.45 -apple-system,BlinkMacSystemFont,"SF Pro Text",system-ui,sans-serif;color:#f8fafc;';
        const card = document.createElement('div');
        card.style.cssText = 'width:480px;max-width:95vw;background:#1e293b;border:1px solid #334155;border-radius:18px;padding:20px;box-shadow:0 24px 60px rgba(0,0,0,0.55);display:flex;flex-direction:column;gap:14px;';
        overlay.appendChild(card);

        let groupVal = curatorGroups.join(', ');
        const steps = [
            {
                title: 'Добро пожаловать в Speedmesh',
                render: () => `<p style="margin:0;color:#cbd5e1;">Быстрые оценки, нижний док с задачами и таймером, сводные ведомости и аналитика работают локально на чистом JS — без облаков и без потери данных.</p><div style="margin-top:8px;padding:10px;border-radius:10px;background:#0f172a;border:1px solid #334155;font-size:12px;color:#94a3b8;">• ЛКМ по клетке — оценка, ПКМ — отмена/удаление<br>• Нижняя полоска появляется с первой оценки<br>• Alt+K — окно «Беседа с МЭШ»</div>`
            },
            {
                title: 'Кураторская группа (необязательно)',
                render: () => `<p style="margin:0 0 8px;color:#cbd5e1;">Укажите шифр группы (например, <b>ИС-21</b>), чтобы работали сводные отчёты и монитор пропусков.</p><input id="mesh-ob-group" type="text" value="${groupVal.replace(/"/g, '&quot;')}" placeholder="Например: ИС-21, ПК-11" style="width:100%;padding:8px 10px;border-radius:10px;border:1px solid #475569;background:#0f172a;color:#f8fafc;">`
            },
            {
                title: 'Локальный ИИ (Gemini Nano или Ollama)',
                render: () => `<p style="margin:0 0 8px;color:#cbd5e1;">Аналитика и таблицы работают всегда без ИИ. Для генерации характеристик и докладных включите флаги Chrome или локальный Ollama в настройках.</p><div style="display:flex;flex-direction:column;gap:6px;font-size:12px;"><div style="display:flex;justify-content:space-between;align-items:center;gap:8px;background:#0f172a;padding:7px 10px;border-radius:8px;"><span>chrome://flags/#optimization-guide-on-device-model</span><button type="button" class="mesh-ob-copy" data-copy="chrome://flags/#optimization-guide-on-device-model" style="background:#334155;color:#fff;border:none;border-radius:6px;padding:4px 8px;cursor:pointer;">Копир.</button></div><div style="display:flex;justify-content:space-between;align-items:center;gap:8px;background:#0f172a;padding:7px 10px;border-radius:8px;"><span>chrome://flags/#prompt-api-for-gemini-nano</span><button type="button" class="mesh-ob-copy" data-copy="chrome://flags/#prompt-api-for-gemini-nano" style="background:#334155;color:#fff;border:none;border-radius:6px;padding:4px 8px;cursor:pointer;">Копир.</button></div></div>`
            }
        ];

        const close = (saveGroup) => {
            if (saveGroup && groupVal.trim()) {
                const listGroups = groupVal.split(',').map(s => s.trim()).filter(Boolean);
                curatorGroups = listGroups;
                chrome.storage?.local?.set?.({ [CURATOR_KEY]: listGroups });
                chrome.runtime?.sendMessage?.({ action: 'setAbsenceMonitor', settings: { enabled: true, groupName: listGroups[0], minutes: 5 } }).catch?.(() => {});
            }
            chrome.storage?.local?.set?.({ meshOnboardingDone: true });
            document.removeEventListener('keydown', onEsc);
            overlay.remove();
        };
        const onEsc = (e) => { if (e.key === 'Escape') close(false); };
        document.addEventListener('keydown', onEsc);
        overlay.onclick = (e) => { if (e.target === overlay) close(false); };

        function drawStep() {
            const s = steps[step];
            card.innerHTML = `<div style="display:flex;justify-content:space-between;align-items:center;"><strong style="font-size:15px;">${s.title}</strong><span style="font-size:12px;color:#94a3b8;">Шаг ${step + 1} из ${steps.length}</span></div><div>${s.render()}</div><div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-top:4px;"><button type="button" id="mesh-ob-skip" style="background:transparent;color:#94a3b8;border:1px solid #334155;border-radius:8px;padding:6px 12px;cursor:pointer;">Пропустить</button><div style="display:flex;gap:8px;">${step > 0 ? '<button type="button" id="mesh-ob-prev" style="background:#334155;color:#fff;border:none;border-radius:8px;padding:6px 12px;cursor:pointer;">Назад</button>' : ''}<button type="button" id="mesh-ob-next" style="background:#2563eb;color:#fff;border:none;border-radius:8px;padding:6px 14px;cursor:pointer;font-weight:600;">${step === steps.length - 1 ? 'Готово' : 'Далее'}</button></div></div>`;
            const grpInput = card.querySelector('#mesh-ob-group');
            if (grpInput) grpInput.oninput = (e) => { groupVal = e.target.value; };
            card.querySelectorAll('.mesh-ob-copy').forEach(b => {
                b.onclick = () => {
                    try { navigator.clipboard?.writeText?.(b.dataset.copy || ''); } catch {}
                    b.textContent = 'OK';
                    setTimeout(() => { b.textContent = 'Копир.'; }, 1200);
                };
            });
            card.querySelector('#mesh-ob-skip').onclick = () => close(false);
            const prevBtn = card.querySelector('#mesh-ob-prev');
            if (prevBtn) prevBtn.onclick = () => { step--; drawStep(); };
            card.querySelector('#mesh-ob-next').onclick = () => {
                if (step < steps.length - 1) { step++; drawStep(); }
                else close(true);
            };
        }
        drawStep();
        document.body.appendChild(overlay);
    }

    if (typeof chrome !== 'undefined' && chrome.runtime?.onMessage) {
        chrome.runtime.onMessage.addListener((req) => {
            if (req?.action === 'openOnboarding') openOnboardingModal();
        });
    }
    if (typeof chrome !== 'undefined' && chrome.storage?.local && location?.hostname === 'school.mos.ru') {
        chrome.storage.local.get(['meshOnboardingDone'], (res) => {
            if (!res?.meshOnboardingDone && document.body) openOnboardingModal();
        });
    }

    async function buildDocxBlob(title, text) {
        if (typeof window.JSZip !== 'function') throw new Error('JSZip не загружен');
        const esc = s => String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
        const lines = [String(title || ''), ...String(text || '').split(/\r?\n/)].filter((l, i) => i === 0 ? Boolean(l) : true);
        const paras = lines.map((line, idx) => {
            const pPr = idx === 0 && title ? '<w:rPr><w:b/></w:rPr>' : '';
            return `<w:p><w:r>${pPr}<w:t xml:space="preserve">${esc(line)}</w:t></w:r></w:p>`;
        }).join('');
        const nsW = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
        const nsCt = 'http://schemas.openxmlformats.org/package/2006/content-types';
        const nsRel = 'http://schemas.openxmlformats.org/package/2006/relationships';
        const nsDoc = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument';
        const zip = new window.JSZip();
        zip.file('[Content_Types].xml', `<?xml version="1.0" encoding="UTF-8"?><Types xmlns="${nsCt}"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`);
        zip.file('_rels/.rels', `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="${nsRel}"><Relationship Id="rId1" Type="${nsDoc}" Target="word/document.xml"/></Relationships>`);
        zip.file('word/document.xml', `<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="${nsW}"><w:body>${paras}<w:sectPr/></w:body></w:document>`);
        return zip.generateAsync({ type: 'blob', mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' });
    }

    window.MeshTasks = {
        open() { setOpen(true); },
        close() { setOpen(false); },
        openOnboarding: openOnboardingModal,
        buildDocxBlob,
        syncKnowledgeNow() { ensureUI(); return syncKnowledgeFn ? syncKnowledgeFn() : Promise.resolve(false); },
        recordAction({ type = 'action', label = '', detail = '', meta = {}, undo = null } = {}) {
            ensureUI();
            const id = `h_${Date.now()}_${++historySequence}`;
            const entry = {
                id,
                type: String(type || 'action'),
                label: String(label || ''),
                detail: String(detail || ''),
                meta: meta && typeof meta === 'object' ? { ...meta } : {},
                time: Date.now(),
                undone: false
            };
            historyEntries.unshift(entry);
            if (historyEntries.length > HISTORY_LIMIT) {
                const removed = historyEntries.splice(HISTORY_LIMIT);
                removed.forEach(r => historyUndoCallbacks.delete(r.id));
            }
            if (typeof undo === 'function') historyUndoCallbacks.set(id, undo);
            saveHistoryToStorage();
            renderHistory();
            return id;
        },
        getHistory() {
            return historyEntries.map(e => ({ ...e, meta: { ...e.meta } }));
        },
        clearHistory() {
            historyEntries = [];
            historyUndoCallbacks.clear();
            saveHistoryToStorage();
            renderHistory();
        },
        setHistoryUndoHandler(fn) {
            fallbackUndoHandler = typeof fn === 'function' ? fn : null;
            renderHistory();
        },
        getAiActionsConfig() { return aiActions.map(a => ({ ...a })); },
        saveAiActionsConfig(next) { return saveAiConfig(next); },
        resetAiActionsConfig() { return saveAiConfig(cloneDefaultActions()); },
        attachPanel(panel) {
            ensureUI();
            if (panel && panel.parentElement !== controls) controls.append(panel);
            refresh();
        },
        setDockQuickPanel(element) {
            ensureUI();
            const slot = ensureBottomDock().querySelector('#mesh-dock-quick-slot');
            if (!slot) return;
            clearTimeout(quickSlotClearTimer);
            if (element) {
                const wasHidden = slot.hidden;
                if (element.parentElement !== slot) {
                    slot.innerHTML = '';
                    slot.append(element);
                }
                if (wasHidden) void slot.offsetWidth;
                slot.hidden = false;
                syncQuickSlotObscured();
            } else {
                slot.hidden = true;
                quickSlotClearTimer = setTimeout(() => {
                    if (slot.hidden) slot.innerHTML = '';
                }, 240);
            }
        },
        registerControl(id, element) {
            ensureUI();
            if (!element) return;
            element.dataset.meshTaskControl = id;
            controls.querySelector(`[data-mesh-task-control="${id}"]`)?.remove();
            controls.append(element);
            refresh();
        },
        unregisterControl(id) {
            controls?.querySelector(`[data-mesh-task-control="${id}"]`)?.remove();
            refresh();
        },
        start({ title, total = 0, message = '', cancellable = false, onCancel } = {}) {
            ensureUI();
            // Bound session history without discarding active operations.
            const completed = [...tasks.values()].filter(task => !active(task));
            while (completed.length >= 10) { const old = completed.shift(); old.row.remove(); tasks.delete(old.id); }
            const task = {
                id: ++sequence, status: 'running', title: title || 'Задача', total, current: 0,
                message, cancelled: false, cancellable: cancellable || !!onCancel,
                row: document.createElement('article')
            };
            task.row.className = 'mesh-task-row';
            task.row.innerHTML = '<div class="mesh-task-title"></div><span class="mesh-task-status"></span> <span class="mesh-task-count"></span><div class="mesh-task-message"></div><progress aria-label="Прогресс задачи"></progress><div class="mesh-task-actions"><button type="button" class="mesh-task-stop">Остановить</button></div>';
            task.row.querySelector('.mesh-task-title').textContent = task.title;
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
