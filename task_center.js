// Shared Liquid Glass bottom hub for MESH tasks & local Gemini Nano quick actions.
// Tasks are never replayed after reload. No Chrome side panel is used.
(function () {
    if (window.MeshTasks) return;
    const tasks = new Map();
    let sequence = 0;
    let root, launcher, drawer, list, controls, empty;
    const labels = { running: 'В работе', stopping: 'Останавливается', done: 'Готово', error: 'Ошибка', cancelled: 'Остановлено' };
    const active = task => task.status === 'running' || task.status === 'stopping';

    const AI_ACTIONS_KEY = 'meshAiQuickActions';
    const CURATOR_KEY = 'meshChromeCuratorGroups';
    const MEMORY_KEY = 'meshAiMemory';

    const DEFAULT_AI_ACTIONS = [
        { id: 'summary', label: 'Сводка', kind: 'preset', enabled: true },
        { id: 'risks', label: 'Риски', kind: 'preset', enabled: true },
        { id: 'characteristic', label: 'Характеристика', kind: 'characteristic', enabled: true },
        { id: 'memo', label: 'Служебная', kind: 'memo', enabled: true },
        { id: 'homework', label: 'Идеи ДЗ', kind: 'preset', enabled: true },
        { id: 'debtors', label: 'Должники', kind: 'debtors', enabled: true },
        { id: 'table', label: 'Таблица', kind: 'preset', enabled: false },
        { id: 'parent', label: 'Родителям', kind: 'preset', enabled: false },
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
            dock.style.cssText = 'position:fixed; bottom:6px; left:50%; transform:translateX(-50%); z-index:9999999; display:flex; align-items:flex-end; justify-content:center; gap:8px; pointer-events:none;';
            document.body.append(dock);
        }
        return dock;
    }

    let aiActions = cloneDefaultActions();
    let curatorGroups = [];
    let teacherMemories = [];
    let renderQuickGridFn = null;
    let renderEditorListFn = null;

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
            onDone?.();
        });
    }

    function saveTeacherMemories(nextList) {
        const bridge = window.MeshChromeBridge;
        teacherMemories = bridge?.normalizeMemories ? bridge.normalizeMemories(nextList) : (Array.isArray(nextList) ? nextList : []);
        if (typeof chrome !== 'undefined' && chrome.storage?.local) {
            chrome.storage.local.set({ [MEMORY_KEY]: teacherMemories });
        }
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

            .mesh-dock-actions { display:flex; align-items:center; gap:8px; }
            #mesh-task-center .mesh-dock-btn {
                display:inline-flex; align-items:center; justify-content:center; height:36px; padding:0 15px;
                border-radius:999px; font-size:12px; font-weight:600; line-height:1; white-space:nowrap;
                border:1px solid var(--mesh-tc-glass-border, rgba(15, 23, 42, 0.14));
                background:var(--mesh-tc-glass-bg, rgba(255, 255, 255, 0.74));
                backdrop-filter:blur(22px) saturate(185%);
                -webkit-backdrop-filter:blur(22px) saturate(185%);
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
            #mesh-task-launcher { margin:0; }

            #mesh-task-drawer,
            #mesh-ai-popover {
                position:absolute; bottom:calc(100% + 12px); left:50%; transform:translateX(-50%);
                background:var(--mesh-tc-glass-bg, rgba(255, 255, 255, 0.76));
                backdrop-filter:blur(26px) saturate(190%);
                -webkit-backdrop-filter:blur(26px) saturate(190%);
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
                font-size:10px; font-weight:600; padding:2px 7px; border-radius:999px;
                background:var(--mesh-tc-glass-accent-soft, rgba(37, 99, 235, 0.14));
                color:var(--mesh-tc-accent, #2563eb);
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
            #mesh-task-list, #mesh-task-controls { padding:0 12px; }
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
            #mesh-task-center #mesh-robot-panel, #mesh-task-center #mesh-ktp-panel {
                position:static !important; inset:auto !important; transform:none !important; width:100% !important; max-width:100% !important;
                margin:10px 0 !important; padding:11px !important;
                border:1px solid var(--mesh-tc-glass-border, rgba(15, 23, 42, 0.1)) !important;
                border-radius:13px !important;
                background:var(--mesh-tc-glass-elevated, rgba(255, 255, 255, 0.56)) !important;
                color:var(--mesh-tc-text, #0f172a) !important; box-shadow:none !important; gap:10px !important; flex-wrap:wrap !important; transition:none !important;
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
        </section><section id="mesh-ai-popover" aria-label="Центр задач MeshChrome Nano" hidden>
            <div class="mesh-ai-pop-head">
                <div class="mesh-ai-brand">MeshChrome <span class="mesh-ai-pill">Nano</span></div>
                <div class="mesh-ai-pop-actions">
                    <button type="button" id="mesh-ai-actions-toggle" class="mesh-ai-pop-mini-btn" hidden>Действия</button>
                    <button type="button" id="mesh-ai-edit-btn" class="mesh-ai-pop-mini-btn">Настроить</button>
                    <button type="button" id="mesh-ai-pop-close" class="mesh-ai-pop-mini-btn" aria-label="Свернуть">×</button>
                </div>
            </div>
            <div id="mesh-ai-context-line" class="mesh-ai-context-line">
                <span id="mesh-ai-context-text">Страница МЭШ</span>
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
            <div id="mesh-ai-char-panel" class="mesh-ai-glass-card" hidden>
                <select id="mesh-ai-char-purpose" class="mesh-ai-select" title="Назначение характеристики">
                    <option value="Для администрации / СП">Назначение: администрация / СП</option>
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
            <div id="mesh-ai-pop-reply" hidden></div>
            <div id="mesh-ai-reply-bar" class="mesh-ai-reply-bar" hidden>
                <button type="button" id="mesh-ai-pop-copy" class="mesh-ai-pop-mini-btn">Копировать</button>
                <button type="button" id="mesh-ai-pop-dl" class="mesh-ai-pop-mini-btn" hidden>Скачать .txt</button>
                <button type="button" id="mesh-ai-pop-hw" class="mesh-ai-pop-mini-btn" hidden>Вставить в ДЗ</button>
                <button type="button" id="mesh-ai-pop-clear" class="mesh-ai-pop-mini-btn" style="margin-left:auto;">Очистить</button>
            </div>
            <form class="mesh-ai-pop-form" id="mesh-ai-pop-form">
                <input type="text" id="mesh-ai-pop-input" placeholder="Спросить или выставить оценки..." autocomplete="off">
                <button type="submit" id="mesh-ai-pop-send" class="mesh-ai-pop-mini-btn" style="height:36px;padding:0 13px;border-radius:12px;">Отправить</button>
            </form>
        </section><div class="mesh-dock-actions"><button type="button" id="mesh-task-launcher" class="mesh-dock-btn" aria-expanded="false" aria-controls="mesh-task-drawer">Задачи</button><button type="button" id="mesh-ai-launcher" class="mesh-dock-btn" aria-expanded="false" aria-controls="mesh-ai-popover">MeshChrome AI</button></div>`;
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

        function refreshStudentsSelect() {
            const bridge = window.MeshChromeBridge;
            if (!bridge || !aiStudentSelect) return null;
            let snap = null;
            try { snap = bridge.extractPageContext(); } catch { return null; }
            const students = Array.isArray(snap?.students) ? snap.students : [];
            if (students.length > 0) saveJournalToLocalKnowledge(snap);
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

        function renderCompactReply(text, kind = '', bubbleEl = null) {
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
            if (aiHw) aiHw.hidden = kind !== 'homework';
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
            schedule: ['homework', 'summary', 'table'],
            homework: ['homework', 'summary'],
            ktp: ['homework', 'summary', 'table'],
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

        async function runNanoPrompt(finalPrompt, replyKind = '', resetSession = false) {
            if (compactBusy) return;
            setBusyUI(true);
            compactAbortController = typeof AbortController !== 'undefined' ? new AbortController() : null;
            const botBubble = renderCompactReply('Gemini Nano анализирует локально...', '');
            try {
                const lm = window.LanguageModel || self.ai?.languageModel;
                if (!lm || typeof lm.create !== 'function') {
                    if (aiNanoGuide) aiNanoGuide.hidden = false;
                    throw new Error('Встроенный Gemini Nano ещё не включён в Chrome. Следуйте 2 шагам выше.');
                }
                if (aiNanoGuide) aiNanoGuide.hidden = true;
                const bridge = window.MeshChromeBridge;
                const systemPrompt = bridge ? bridge.buildSystemPrompt(curatorGroups, teacherMemories) : 'Отвечай кратко на русском языке.';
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
                renderCompactReply(cleaned || 'Пустой ответ от Gemini Nano.', replyKind, botBubble);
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
            const activeData = refreshStudentsSelect() || bridge.extractPageContext();
            const selectedStudent = aiStudentSelect?.value || '';
            if (selectedStudent) compactLastStudent = selectedStudent;
            setQuickActionsVisible(false);

            if (action.kind === 'characteristic') {
                aiCharPanel.hidden = false;
                return;
            }
            aiCharPanel.hidden = true;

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
                try { summary = (await chrome.storage.local.get(['meshMentorLastSummary']))?.meshMentorLastSummary || null; } catch {}
                const debtorsRegistry = bridge.buildDebtorsRegistry(summary);
                const prompt = bridge.buildMemoPrompt(activeData, { studentName: selectedStudent, debtorsRegistry, curatorGroups });
                await runNanoPrompt(prompt, 'memo');
                return;
            }
            if (action.kind === 'custom') {
                const prompt = bridge.buildFreeQuestionPrompt(action.prompt, activeData, { curatorGroups });
                await runNanoPrompt(prompt, '');
                return;
            }
            const prompt = bridge.buildPresetPrompt(action.id, activeData, {
                compact: true,
                studentName: selectedStudent,
                curatorGroups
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
                setTimeout(() => aiInput?.focus(), 30);
            }
        }

        async function runCompactQuestion(question) {
            if (compactBusy || !question) return;
            setQuickActionsVisible(false);
            aiCharPanel.hidden = true;
            aiEditor.hidden = true;
            aiEditBtn.classList.remove('active');
            appendUserBubble(question);
            const bridge = window.MeshChromeBridge;
            if (bridge?.parseMemoryCommand) {
                const memCmd = bridge.parseMemoryCommand(question);
                if (memCmd) {
                    if (memCmd.action === 'list') {
                        if (teacherMemories.length === 0) {
                            renderCompactReply('### Память Gemini Nano\nПока ничего не сохранено. Напишите, например: **«Запомни: тон писем родителям — мягкий и деловой»**.\n\nУправлять памятью можно в меню расширения -> «Инструменты».');
                        } else {
                            renderCompactReply('### Память Gemini Nano (' + teacherMemories.length + ')\n' + teacherMemories.map((m, i) => `${i + 1}. ${m.text}`).join('\n') + '\n\nРедактировать или удалить записи можно в меню расширения -> «Инструменты».');
                        }
                        return;
                    }
                    if (memCmd.action === 'add') {
                        saveTeacherMemories(teacherMemories.concat([{ id: 'mem_' + Date.now(), text: memCmd.text, createdAt: Date.now() }]));
                        if (compactNanoSession) { try { compactNanoSession.destroy(); } catch {} compactNanoSession = null; }
                        renderCompactReply(`### Запомнил\n- ${memCmd.text}\n\nЗапись сохранена локально. Посмотреть все записи можно в меню расширения -> «Инструменты».`);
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
                localStore = await chrome.storage.local.get(['meshChromeKnowledge', 'meshMentorLastSummary', 'meshAbsenceMonitorState', CURATOR_KEY]);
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
            const intent = bridge.detectIntent(question);
            const mentioned = typeof bridge.findMentionedStudents === 'function' ? bridge.findMentionedStudents(question, activeData) : [];
            const focusedStudent = mentioned[0]?.name || resolvedFollowUpStudent || aiStudentSelect?.value || '';
            if (focusedStudent) compactLastStudent = focusedStudent;
            const debtorsRegistry = intent === 'memo' && typeof bridge.buildDebtorsRegistry === 'function'
                ? bridge.buildDebtorsRegistry(localStore.meshMentorLastSummary || null)
                : null;
            const finalPrompt = ['table', 'summary', 'risks', 'homework', 'parent', 'dynamics', 'characteristic', 'memo', 'quiz', 'feedback'].includes(intent)
                ? bridge.buildPresetPrompt(intent, activeData, { compact: true, curatorGroups, studentName: focusedStudent, debtorsRegistry })
                : bridge.buildFreeQuestionPrompt(lookupQuestion, activeData, { curatorGroups });
            await runNanoPrompt(finalPrompt, intent);
        }

        // Characteristic inline panel handlers
        aiCharCancel.onclick = () => {
            aiCharPanel.hidden = true;
            setQuickActionsVisible(true);
        };
        aiCharRun.onclick = async () => {
            const bridge = window.MeshChromeBridge;
            if (!bridge) return;
            const activeData = refreshStudentsSelect() || bridge.extractPageContext();
            const tags = Array.from(aiCharTagsWrap.querySelectorAll('.mesh-ai-char-tag.selected')).map(b => b.dataset.tag).filter(Boolean);
            const purpose = aiCharPurpose?.value || 'Для администрации / СП';
            const studentName = aiStudentSelect?.value || '';
            aiCharPanel.hidden = true;
            setQuickActionsVisible(false);
            const prompt = bridge.buildCharacteristicPrompt(activeData, studentName, { tags, purpose, curatorGroups });
            await runNanoPrompt(prompt, 'characteristic');
        };

        if (aiActionsToggle) {
            aiActionsToggle.onclick = () => {
                aiCharPanel.hidden = true;
                setQuickActionsVisible(true);
            };
        }

        // Editor handlers
        aiEditBtn.onclick = () => {
            const willOpen = aiEditor.hidden;
            aiEditor.hidden = !willOpen;
            aiEditBtn.classList.toggle('active', willOpen);
            if (willOpen) {
                aiCharPanel.hidden = true;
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
    }

    function refresh() {
        ensureUI();
        const running = [...tasks.values()].filter(active).length;
        const errors = [...tasks.values()].filter(task => task.status === 'error').length;
        launcher.textContent = running ? `Задачи · ${running} в работе` : errors ? `Задачи · ошибок: ${errors}` : 'Задачи';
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

    window.MeshTasks = {
        open() { setOpen(true); },
        close() { setOpen(false); },
        getAiActionsConfig() { return aiActions.map(a => ({ ...a })); },
        saveAiActionsConfig(next) { return saveAiConfig(next); },
        resetAiActionsConfig() { return saveAiConfig(cloneDefaultActions()); },
        attachPanel(panel) {
            ensureUI();
            if (panel && panel.parentElement !== controls) controls.append(panel);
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
