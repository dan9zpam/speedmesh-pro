// ==========================================
// ⏳ MESH Timer (Расширенные Темы)
// ==========================================
(function() {
    let isEnabled = true;
    let customSchedule = null;
    let timerNoteStr = "";
    let currentTheme = 'default';
    
    let customPrefs = {};
    chrome.storage.local.get(['timerCustomTheme', 'timerCustomBg', 'timerCustomText', 'timerOpacity'], (d) => {
        customPrefs = d || {};
    });
    chrome.storage.onChanged.addListener((changes, namespace) => {
        if (namespace === 'local') {
            if (changes.timerCustomTheme) customPrefs.timerCustomTheme = changes.timerCustomTheme.newValue;
            if (changes.timerCustomBg) customPrefs.timerCustomBg = changes.timerCustomBg.newValue;
            
            if (changes.timerOpacity) customPrefs.timerOpacity = changes.timerOpacity.newValue;
            if (changes.timerCustomText) customPrefs.timerCustomText = changes.timerCustomText.newValue;
        }
    });

    // 🎨 ЦВЕТОВЫЕ ТЕМЫ ДЛЯ ТАЙМЕРА (8 штук!)
    const themes = {
        liquid_glass: {
            bg: 'rgba(255, 255, 255, 0.1)', border: '1px solid rgba(255, 255, 255, 0.4)', text: '#ffffff', infoText: '#eaeaea',
            breakDot: '#af52de', breakBar: 'rgba(255, 255, 255, 0.5)', lessonDot: '#ffffff', lessonBar: 'rgba(255, 255, 255, 0.3)',
            warnDot: '#ff453a', warnBar: 'rgba(255, 255, 255, 0.5)', specDot: '#ff9f0a', specBar: 'rgba(255, 255, 255, 0.5)',
            idleDot: '#ffffff', idleBar: 'rgba(255, 255, 255, 0.2)', noteBg: 'rgba(255, 255, 255, 0.2)', noteBorder: '1px solid rgba(255,255,255,0.4)', noteText: '#ffffff',
            isLiquid: true
        },
        apple_light: {
            bg: 'rgba(255, 255, 255, 0.25)', border: '1px solid rgba(255, 255, 255, 0.4)', text: '#000', infoText: '#333',
            breakDot: '#af52de', breakBar: 'rgba(175, 82, 222, 0.3)', lessonDot: '#34c759', lessonBar: 'rgba(52, 199, 89, 0.3)',
            warnDot: '#ff3b30', warnBar: 'rgba(255, 59, 48, 0.3)', specDot: '#ff9500', specBar: 'rgba(255, 149, 0, 0.3)',
            idleDot: '#8e8e93', idleBar: 'rgba(142, 142, 147, 0.3)', noteBg: 'rgba(255, 255, 255, 0.4)', noteBorder: '1px solid rgba(255,255,255,0.5)', noteText: '#000'
        },
        apple_dark: {
            bg: 'rgba(40, 40, 40, 0.3)', border: '1px solid rgba(255, 255, 255, 0.15)', text: '#fff', infoText: '#ccc',
            breakDot: '#bf5af2', breakBar: 'rgba(191, 90, 242, 0.3)', lessonDot: '#32d74b', lessonBar: 'rgba(50, 215, 75, 0.3)',
            warnDot: '#ff453a', warnBar: 'rgba(255, 69, 58, 0.3)', specDot: '#ff9f0a', specBar: 'rgba(255, 159, 10, 0.3)',
            idleDot: '#98989d', idleBar: 'rgba(152, 152, 157, 0.3)', noteBg: 'rgba(60, 60, 60, 0.4)', noteBorder: '1px solid rgba(255,255,255,0.2)', noteText: '#fff'
        },
        default: {
            bg: 'rgba(15, 23, 42, 0.5)', border: '1px solid rgba(255, 255, 255, 0.1)', text: '#fff', infoText: '#cbd5e1',
            breakDot: '#8b5cf6', breakBar: 'rgba(139, 92, 246, 0.3)', lessonDot: '#10b981', lessonBar: 'rgba(16, 185, 129, 0.3)',
            warnDot: '#ef4444', warnBar: 'rgba(239, 68, 68, 0.3)', specDot: '#f59e0b', specBar: 'rgba(245, 158, 11, 0.3)',
            idleDot: '#64748b', idleBar: 'rgba(100, 116, 139, 0.3)', noteBg: 'rgba(15, 23, 42, 0.85)', noteBorder: '1px solid rgba(139, 92, 246, 0.5)', noteText: '#e2e8f0'
        },
        minimal: {
            bg: 'rgba(255, 255, 255, 0.4)', border: '1px solid #cbd5e1', text: '#0f172a', infoText: '#475569',
            breakDot: '#8b5cf6', breakBar: 'rgba(139, 92, 246, 0.2)', lessonDot: '#3b82f6', lessonBar: 'rgba(59, 130, 246, 0.2)',
            warnDot: '#ef4444', warnBar: 'rgba(239, 68, 68, 0.2)', specDot: '#f59e0b', specBar: 'rgba(245, 158, 11, 0.2)',
            idleDot: '#94a3b8', idleBar: 'rgba(148, 163, 184, 0.2)', noteBg: 'rgba(255, 255, 255, 0.4)', noteBorder: '1px solid #94a3b8', noteText: '#334155'
        },
        hacker: {
            bg: 'rgba(0, 0, 0, 0.5)', border: '1px solid #22c55e', text: '#22c55e', infoText: '#16a34a',
            breakDot: '#22c55e', breakBar: 'rgba(34, 197, 94, 0.2)', lessonDot: '#22c55e', lessonBar: 'rgba(34, 197, 94, 0.2)',
            warnDot: '#22c55e', warnBar: 'rgba(34, 197, 94, 0.2)', specDot: '#22c55e', specBar: 'rgba(34, 197, 94, 0.2)',
            idleDot: '#064e3b', idleBar: 'rgba(6, 78, 59, 0.2)', noteBg: 'rgba(0, 0, 0, 0.9)', noteBorder: '1px solid #16a34a', noteText: '#22c55e'
        },
        cyberpunk: {
            bg: 'rgba(20, 0, 30, 0.95)', border: '1px solid #f0a', text: '#0ff', infoText: '#ffeb3b',
            breakDot: '#f0a', breakBar: 'rgba(255, 0, 170, 0.3)', lessonDot: '#0f0', lessonBar: 'rgba(0, 255, 0, 0.2)',
            warnDot: '#f00', warnBar: 'rgba(255, 0, 0, 0.3)', specDot: '#ffeb3b', specBar: 'rgba(255, 235, 59, 0.3)',
            idleDot: '#404', idleBar: 'rgba(68, 0, 68, 0.3)', noteBg: 'rgba(20, 0, 30, 0.85)', noteBorder: '1px solid #0ff', noteText: '#ffeb3b'
        },
        vaporwave: {
            bg: 'linear-gradient(135deg, rgba(255, 113, 206, 0.9) 0%, rgba(1, 205, 254, 0.9) 100%)', border: '1px solid #fff', text: '#fff', infoText: '#fff',
            breakDot: '#fff', breakBar: 'rgba(255, 255, 255, 0.3)', lessonDot: '#fff', lessonBar: 'rgba(255, 255, 255, 0.3)',
            warnDot: '#fffc00', warnBar: 'rgba(255, 252, 0, 0.4)', specDot: '#05ffa1', specBar: 'rgba(5, 255, 161, 0.3)',
            idleDot: 'rgba(255,255,255,0.5)', idleBar: 'rgba(255, 255, 255, 0.1)', noteBg: 'rgba(255, 113, 206, 0.8)', noteBorder: '1px solid #fff', noteText: '#fff'
        },
        ocean: {
            bg: 'rgba(3, 15, 38, 0.95)', border: '1px solid #00f0ff', text: '#00f0ff', infoText: '#0ea5e9',
            breakDot: '#38bdf8', breakBar: 'rgba(56, 189, 248, 0.2)', lessonDot: '#00f0ff', lessonBar: 'rgba(0, 240, 255, 0.2)',
            warnDot: '#ef4444', warnBar: 'rgba(239, 68, 68, 0.3)', specDot: '#fbbf24', specBar: 'rgba(251, 191, 36, 0.2)',
            idleDot: '#1e3a8a', idleBar: 'rgba(30, 58, 138, 0.3)', noteBg: 'rgba(3, 15, 38, 0.85)', noteBorder: '1px solid #0ea5e9', noteText: '#38bdf8'
        },
        autumn: {
            bg: 'rgba(67, 36, 17, 0.95)', border: '1px solid #d97706', text: '#fde68a', infoText: '#fdba74',
            breakDot: '#d97706', breakBar: 'rgba(217, 119, 6, 0.3)', lessonDot: '#f59e0b', lessonBar: 'rgba(245, 158, 11, 0.3)',
            warnDot: '#dc2626', warnBar: 'rgba(220, 38, 38, 0.4)', specDot: '#fcd34d', specBar: 'rgba(252, 211, 77, 0.3)',
            idleDot: '#78350f', idleBar: 'rgba(120, 53, 15, 0.3)', noteBg: 'rgba(67, 36, 17, 0.85)', noteBorder: '1px solid #f59e0b', noteText: '#fde68a'
        },
        dracula: {
            bg: 'rgba(40, 42, 54, 0.95)', border: '1px solid #ff79c6', text: '#f8f8f2', infoText: '#bd93f9',
            breakDot: '#ff79c6', breakBar: 'rgba(255, 121, 198, 0.3)', lessonDot: '#50fa7b', lessonBar: 'rgba(80, 250, 123, 0.3)',
            warnDot: '#ff5555', warnBar: 'rgba(255, 85, 85, 0.4)', specDot: '#f1fa8c', specBar: 'rgba(241, 250, 140, 0.3)',
            idleDot: '#6272a4', idleBar: 'rgba(98, 114, 164, 0.3)', noteBg: 'rgba(40, 42, 54, 0.85)', noteBorder: '1px solid #bd93f9', noteText: '#f8f8f2'
        },
        crimson: {
            bg: 'rgba(18, 11, 13, 0.92)', border: '1px solid #521c27', text: '#f5e8ea', infoText: '#b88f96',
            breakDot: '#f87171', breakBar: 'rgba(248, 113, 113, 0.25)', lessonDot: '#34d399', lessonBar: 'rgba(52, 211, 153, 0.22)',
            warnDot: '#ef4444', warnBar: 'rgba(239, 68, 68, 0.35)', specDot: '#fbbf24', specBar: 'rgba(251, 191, 36, 0.25)',
            idleDot: '#966b72', idleBar: 'rgba(150, 107, 114, 0.22)', noteBg: 'rgba(29, 16, 20, 0.92)', noteBorder: '1px solid #ef4444', noteText: '#f5e8ea'
        },
        emerald: {
            bg: 'rgba(13, 21, 17, 0.92)', border: '1px solid #1f3d2e', text: '#e8f5ee', infoText: '#8fb8a1',
            breakDot: '#4ade80', breakBar: 'rgba(74, 222, 128, 0.24)', lessonDot: '#22c55e', lessonBar: 'rgba(34, 197, 94, 0.22)',
            warnDot: '#f87171', warnBar: 'rgba(248, 113, 113, 0.32)', specDot: '#fbbf24', specBar: 'rgba(251, 191, 36, 0.25)',
            idleDot: '#6f9681', idleBar: 'rgba(111, 150, 129, 0.22)', noteBg: 'rgba(20, 33, 26, 0.92)', noteBorder: '1px solid #22c55e', noteText: '#e8f5ee'
        },
        violet: {
            bg: 'rgba(18, 13, 26, 0.92)', border: '1px solid #382557', text: '#f2ecfa', infoText: '#b39ed6',
            breakDot: '#c084fc', breakBar: 'rgba(192, 132, 252, 0.24)', lessonDot: '#34d399', lessonBar: 'rgba(52, 211, 153, 0.22)',
            warnDot: '#f87171', warnBar: 'rgba(248, 113, 113, 0.32)', specDot: '#fbbf24', specBar: 'rgba(251, 191, 36, 0.25)',
            idleDot: '#8b76b0', idleBar: 'rgba(139, 118, 176, 0.22)', noteBg: 'rgba(27, 20, 40, 0.92)', noteBorder: '1px solid #a855f7', noteText: '#f2ecfa'
        },
        'light-violet': {
            bg: 'rgba(255, 255, 255, 0.94)', border: '1px solid #d8cceb', text: '#1b132b', infoText: '#5b4b75',
            breakDot: '#7c3aed', breakBar: 'rgba(124, 58, 237, 0.16)', lessonDot: '#047857', lessonBar: 'rgba(4, 120, 87, 0.16)',
            warnDot: '#dc2626', warnBar: 'rgba(220, 38, 38, 0.2)', specDot: '#d97706', specBar: 'rgba(217, 119, 6, 0.18)',
            idleDot: '#6b5a88', idleBar: 'rgba(107, 90, 136, 0.14)', noteBg: 'rgba(243, 237, 255, 0.94)', noteBorder: '1px solid #7c3aed', noteText: '#1b132b'
        },
        'mono-violet': {
            bg: 'rgba(10, 10, 14, 0.94)', border: '1px solid #6d28d9', text: '#f8f7fc', infoText: '#b7a7d6',
            breakDot: '#c084fc', breakBar: 'rgba(192, 132, 252, 0.24)', lessonDot: '#34d399', lessonBar: 'rgba(52, 211, 153, 0.22)',
            warnDot: '#f87171', warnBar: 'rgba(248, 113, 113, 0.3)', specDot: '#fbbf24', specBar: 'rgba(251, 191, 36, 0.24)',
            idleDot: '#7d7394', idleBar: 'rgba(125, 115, 148, 0.2)', noteBg: 'rgba(255, 255, 255, 0.95)', noteBorder: '1px solid #6d28d9', noteText: '#111116'
        },
        'light-emerald': {
            bg: 'rgba(255, 255, 255, 0.94)', border: '1px solid #c7dfd0', text: '#0f2419', infoText: '#3d634f',
            breakDot: '#15803d', breakBar: 'rgba(21, 128, 61, 0.16)', lessonDot: '#16a34a', lessonBar: 'rgba(22, 163, 74, 0.16)',
            warnDot: '#dc2626', warnBar: 'rgba(220, 38, 38, 0.2)', specDot: '#d97706', specBar: 'rgba(217, 119, 6, 0.18)',
            idleDot: '#4f7862', idleBar: 'rgba(79, 120, 98, 0.14)', noteBg: 'rgba(233, 247, 238, 0.94)', noteBorder: '1px solid #15803d', noteText: '#0f2419'
        }
    };

    chrome.storage.sync.get(['timerMode', 'customBellsText', 'timerNoteText', 'timerTheme'], (data) => {
        if (data && data.timerMode !== undefined) {
            isEnabled = data.timerMode;
            const card = document.getElementById('mesh-timer-card');
            if (card) card.style.display = isEnabled ? 'flex' : 'none';
        }
        if (data && data.customBellsText) customSchedule = parseCustomSchedule(data.customBellsText);
        if (data && data.timerNoteText) timerNoteStr = data.timerNoteText;
        if (data && data.timerTheme) currentTheme = data.timerTheme;
    });

    chrome.runtime.onMessage.addListener((req) => {
        if (req && req.action === "updateSettings" && req.settings && req.settings.timerMode !== undefined) {
            isEnabled = req.settings.timerMode;
            const card = document.getElementById('mesh-timer-card');
            if (card) card.style.display = isEnabled ? 'flex' : 'none';
        }
        if (req && req.action === "updateTimerData") {
            chrome.storage.sync.get(['customBellsText', 'timerNoteText', 'timerTheme'], (data) => {
                customSchedule = parseCustomSchedule(data?.customBellsText);
                timerNoteStr = data?.timerNoteText || "";
                currentTheme = data?.timerTheme || 'default';
                updateTimer(); 
            });
        }
    });

    function parseCustomSchedule(text) {
        if (!text || text.trim() === "") return null;
        let lines = text.split('\n');
        let newSchedule = [];
        lines.forEach(line => {
            let match = line.match(/(\d{1,2}):(\d{2})\s*-\s*(\d{1,2}):(\d{2})/);
            if (match) {
                let sh = Number(match[1]), sm = Number(match[2]);
                let eh = Number(match[3]), em = Number(match[4]);
                if (sh > 23 || eh > 23 || sm > 59 || em > 59) return;
                if (sh * 60 + sm >= eh * 60 + em) return;
                let startFmt = `${String(sh).padStart(2, '0')}:${String(sm).padStart(2, '0')}`;
                let endFmt = `${String(eh).padStart(2, '0')}:${String(em).padStart(2, '0')}`;
                newSchedule.push({ type: 'lesson', start: startFmt, end: endFmt, title: 'Пара' });
            }
        });
        if (newSchedule.length === 0) return null;
        let fullSchedule = [];
        for (let i = 0; i < newSchedule.length; i++) {
            fullSchedule.push(newSchedule[i]);
            if (i < newSchedule.length - 1) {
                if (getMinutes(newSchedule[i].end) < getMinutes(newSchedule[i + 1].start)) {
                    fullSchedule.push({ type: 'break', start: newSchedule[i].end, end: newSchedule[i+1].start, title: 'Перемена' });
                }
            }
        }
        return fullSchedule;
    }

    const scheduleData = {
        mon: [{ type: 'special', start: '08:10', end: '08:30', title: 'Флаг/Разговоры' }, { type: 'break', start: '08:30', end: '09:00', title: 'Перемена' }, { type: 'lesson', start: '09:00', end: '09:45', title: '1 урок' }, { type: 'break', start: '09:45', end: '09:55', title: 'Перемена' }, { type: 'lesson', start: '09:55', end: '10:40', title: '2 урок' }, { type: 'break', start: '10:40', end: '11:00', title: 'Перемена' }, { type: 'lesson', start: '11:00', end: '11:45', title: '3 урок' }, { type: 'break', start: '11:45', end: '12:05', title: 'Перемена' }, { type: 'lesson', start: '12:05', end: '12:50', title: '4 урок' }, { type: 'break', start: '12:50', end: '13:10', title: 'Перемена' }, { type: 'lesson', start: '13:10', end: '13:55', title: '5 урок' }, { type: 'break', start: '13:55', end: '14:15', title: 'Перемена' }, { type: 'lesson', start: '14:15', end: '15:00', title: '6 урок' }, { type: 'break', start: '15:00', end: '15:10', title: 'Перемена' }, { type: 'lesson', start: '15:10', end: '15:55', title: '7 урок' }, { type: 'break', start: '15:55', end: '16:15', title: 'Перемена' }, { type: 'lesson', start: '16:15', end: '17:00', title: '8 урок' }, { type: 'break', start: '17:00', end: '17:10', title: 'Перемена' }, { type: 'lesson', start: '17:10', end: '17:55', title: '9 урок' }, { type: 'break', start: '17:55', end: '18:05', title: 'Перемена' }, { type: 'lesson', start: '18:05', end: '18:50', title: '10 урок' }],
        tue: [{ type: 'lesson', start: '09:00', end: '09:45', title: '1 урок' }, { type: 'break', start: '09:45', end: '09:55', title: 'Перемена' }, { type: 'lesson', start: '09:55', end: '10:40', title: '2 урок' }, { type: 'break', start: '10:40', end: '11:00', title: 'Перемена' }, { type: 'lesson', start: '11:00', end: '11:45', title: '3 урок' }, { type: 'break', start: '11:45', end: '12:05', title: 'Перемена' }, { type: 'lesson', start: '12:05', end: '12:50', title: '4 урок' }, { type: 'break', start: '12:50', end: '13:10', title: 'Перемена' }, { type: 'lesson', start: '13:10', end: '13:55', title: '5 урок' }, { type: 'break', start: '13:55', end: '14:15', title: 'Перемена' }, { type: 'lesson', start: '14:15', end: '15:00', title: '6 урок' }, { type: 'break', start: '15:00', end: '15:10', title: 'Перемена' }, { type: 'lesson', start: '15:10', end: '15:55', title: '7 урок' }, { type: 'break', start: '15:55', end: '16:15', title: 'Перемена' }, { type: 'lesson', start: '16:15', end: '17:00', title: '8 урок' }, { type: 'break', start: '17:00', end: '17:10', title: 'Перемена' }, { type: 'lesson', start: '17:10', end: '17:55', title: '9 урок' }, { type: 'break', start: '17:55', end: '18:05', title: 'Перемена' }, { type: 'lesson', start: '18:05', end: '18:50', title: '10 урок' }],
        sat: [{ type: 'lesson', start: '09:00', end: '09:45', title: '1 урок' }, { type: 'break', start: '09:45', end: '09:50', title: 'Перемена' }, { type: 'lesson', start: '09:50', end: '10:35', title: '2 урок' }, { type: 'break', start: '10:35', end: '10:45', title: 'Перемена' }, { type: 'lesson', start: '10:45', end: '11:30', title: '3 урок' }, { type: 'break', start: '11:30', end: '11:35', title: 'Перемена' }, { type: 'lesson', start: '11:35', end: '12:20', title: '4 урок' }, { type: 'break', start: '12:20', end: '12:40', title: 'Перемена' }, { type: 'lesson', start: '12:40', end: '13:25', title: '5 урок' }, { type: 'break', start: '13:25', end: '13:30', title: 'Перемена' }, { type: 'lesson', start: '13:30', end: '14:15', title: '6 урок' }, { type: 'break', start: '14:15', end: '14:25', title: 'Перемена' }, { type: 'lesson', start: '14:25', end: '15:10', title: '7 урок' }, { type: 'break', start: '15:10', end: '15:15', title: 'Перемена' }, { type: 'lesson', start: '15:15', end: '16:00', title: '8 урок' }, { type: 'break', start: '16:00', end: '16:20', title: 'Перемена' }, { type: 'lesson', start: '16:20', end: '17:05', title: '9 урок' }, { type: 'break', start: '17:05', end: '17:10', title: 'Перемена' }, { type: 'lesson', start: '17:10', end: '17:55', title: '10 урок' }]
    };

    function getMinutes(timeStr) { const [h, m] = timeStr.split(':').map(Number); return h * 60 + m; }
    function getCurrentScheduleKey() { const day = new Date().getDay(); if (day === 1) return 'mon'; if (day === 6) return 'sat'; if (day === 0) return 'mon'; return 'tue'; }
    const pad = n => n.toString().padStart(2, '0');

    function initDOM() {
        if (!document.getElementById('mesh-timer-styles')) {
            const style = document.createElement('style');
            style.id = 'mesh-timer-styles';
            style.innerHTML = `
                
                .mesh-liquid-effect {
                    box-shadow: inset 0 1px 1px rgba(255,255,255,0.5), 0 8px 32px rgba(0,0,0,0.3) !important;
                }
                .mesh-liquid-effect::before {
                    content: ''; position: absolute; top: 0; left: -100%; width: 50%; height: 100%;
                    background: linear-gradient(to right, rgba(255,255,255,0) 0%, rgba(255,255,255,0.4) 50%, rgba(255,255,255,0) 100%);
                    transform: skewX(-20deg); animation: mesh-glare 4s infinite; z-index: 0; pointer-events: none;
                }
                .mesh-liquid-effect::after {
                    content: ''; position: absolute; top: 0; left: 0; right: 0; bottom: 0;
                    background-image: linear-gradient(135deg, rgba(255,255,255,0.4) 0%, rgba(255,255,255,0) 40%, rgba(255,255,255,0) 60%, rgba(255,255,255,0.1) 100%);
                    z-index: 0; pointer-events: none;
                }
                @keyframes mesh-glare {
                    0% { left: -100%; } 20% { left: 200%; } 100% { left: 200%; }
                }
                #mesh-timer-inner {
                    transition: border-radius 0.3s; /* Убрали all, чтобы ползунки не лагали */
                }
            `;
            document.head.appendChild(style);
        }

        if (document.getElementById('mesh-timer-card')) return;
        let dock = document.getElementById('mesh-bottom-dock');
        if (!dock) {
            dock = document.createElement('div');
            dock.id = 'mesh-bottom-dock';
            dock.style.cssText = 'position:fixed; bottom:24px; left:50%; transform:translateX(-50%); z-index:9999999; display:flex; align-items:flex-end; justify-content:center; gap:8px; pointer-events:none;';
            document.body.appendChild(dock);
        }
        const card = document.createElement('div');
        card.id = 'mesh-timer-card';
        card.title = 'Двойной клик: открыть журнал текущего урока';
        card.style.cssText = `position: relative; z-index: 9999999; pointer-events: auto; font-family: 'Segoe UI', sans-serif; display: flex; flex-direction: column; gap: 4px; cursor: pointer; user-select: none; align-items: center; transition: 0.3s;`;
        card.innerHTML = `
            <div id="mesh-timer-inner" style="position: relative; border-radius: 18px; padding: 4px 10px; display: flex; align-items: center; gap: 6px; overflow: hidden; backdrop-filter: blur(10px) saturate(180%); box-shadow: 0 4px 15px rgba(0,0,0,0.3); transition: all 0.3s; ">
                <div id="mesh-timer-bg" style="position:absolute; top:0; left:0; height:100%; width:0%; z-index:0; transition:width 1s linear, background 0.3s;"></div>
                <div style="position:relative; z-index:2; display:flex; align-items:center; gap:6px;">
                    <div id="mesh-timer-dot" style="width:8px; height:8px; border-radius:50%; transition: all 0.3s;"></div>
                    <div id="mesh-timer-val" style="font-family:monospace; font-size:13px; font-weight:bold; letter-spacing:0.5px; width:46px; transition: color 0.3s;">--:--</div>
                    <div id="mesh-timer-info" style="font-size:11px; font-weight:600; white-space:nowrap; transition: color 0.3s;">Загрузка...</div>
                    <div id="mesh-timer-settings-btn" style="cursor:pointer; font-size:12px; margin-left:3px; opacity:0.3; transition:0.2s;" title="Настройки">⚙️</div>
                </div>
            </div>
            
            <div id="mesh-timer-settings-panel" style="display:none; position:absolute; bottom:110%; left:50%; transform:translateX(-50%); background:rgba(20,25,30,0.9); backdrop-filter:blur(10px); padding:10px; border-radius:12px; border:1px solid rgba(255,255,255,0.1); width:200px; flex-direction:column; gap:8px; z-index:10000000; box-shadow: 0 5px 20px rgba(0,0,0,0.5);">
                <div style="color:white; font-size:11px; font-weight:bold; margin-bottom:2px; display:flex; justify-content:space-between;">
                    <span>Настройки</span>
                    <span id="mesh-timer-reset-colors" style="cursor:pointer; color:#e74c3c; font-size:9px;">Сброс цветов</span>
                </div>
                <label style="color:#aaa; font-size:10px; display:flex; justify-content:space-between; align-items:center;">Стиль: 
                    <select id="mesh-timer-theme-select" style="background:#0f172a; color:white; border:1px solid #334; border-radius:4px; font-size:10px; padding:2px; cursor:pointer;">
                        <option value="default">Неоновый космос</option>
                        <option value="crimson">Чёрно-красная (Crimson)</option>
                        <option value="emerald">Чёрно-зелёная (Emerald)</option>
                        <option value="violet">Чёрно-фиолетовая (Violet)</option>
                        <option value="light-violet">Бело-фиолетовая (Light Violet)</option>
                        <option value="mono-violet">Чёрно-бело-фиолетовая (Mono Violet)</option>
                        <option value="light-emerald">Бело-зелёная (Light Emerald)</option>
                        <option value="minimal">Светлый минимализм</option>
                        <option value="hacker">Матрица</option>
<option value="apple_light">Apple Glass (Светлая)</option>
                        <option value="apple_dark">Apple Glass (Темная)</option>
                        <option value="liquid_glass">Liquid Glass (Отражения)</option>
                    </select>
                </label>
                <label style="color:#aaa; font-size:10px; display:flex; justify-content:space-between; align-items:center;">Свой фон: <input type="color" id="mesh-timer-color-bg" style="width:24px; height:24px; border:none; background:none; cursor:pointer; padding:0;"></label>
                <label style="color:#aaa; font-size:10px; display:flex; justify-content:space-between; align-items:center;">Свой текст: <input type="color" id="mesh-timer-color-text" style="width:24px; height:24px; border:none; background:none; cursor:pointer; padding:0;"></label>
                <div style="height:1px; background:rgba(255,255,255,0.1); margin:4px 0;"></div>
                <label style="color:#aaa; font-size:10px; display:flex; justify-content:space-between;">Размер: <input type="range" id="mesh-timer-scale" min="0.5" max="2.0" step="0.1" value="1.0" style="width:80px;"></label>
                <label style="color:#aaa; font-size:10px; display:flex; justify-content:space-between;">Скругление: <input type="range" id="mesh-timer-radius" min="0" max="40" step="2" value="30" style="width:80px;"></label>
                <label style="color:#aaa; font-size:10px; display:flex; justify-content:space-between;">Прозрачность: <input type="range" id="mesh-timer-opacity" min="0.0" max="1.0" step="0.1" value="0.5" style="width:80px;"></label>
                <label style="color:#aaa; font-size:10px; display:flex; justify-content:space-between;">Стекло: <input type="range" id="mesh-timer-glass" min="0" max="20" step="1" value="10" style="width:80px;"></label>
            </div>

            <div id="mesh-timer-note-box" style="display: none; border-radius: 12px; padding: 4px 12px; font-size: 11px; text-align: center; backdrop-filter: blur(10px) saturate(180%); box-shadow: 0 4px 15px rgba(0,0,0,0.2); max-width: 250px; word-wrap: break-word; transition: all 0.3s; margin-top:6px;">
                <span id="mesh-timer-note-text" style="font-weight: 600; transition: color 0.3s;"></span>
            </div>
        `;
        
        // Listeners for custom properties
        setTimeout(() => {
            const btn = document.getElementById('mesh-timer-settings-btn');
            const panel = document.getElementById('mesh-timer-settings-panel');
            const inner = document.getElementById('mesh-timer-inner');
            const note = document.getElementById('mesh-timer-note-box');
            
            if (btn && panel) {
                btn.onmouseover = () => btn.style.opacity = '1';
                btn.onmouseout = () => btn.style.opacity = '0.3';
                btn.onclick = (e) => {
                    e.stopPropagation();
                    const willOpen = panel.style.display === 'none';
                    if (willOpen) {
                        const rect = card.getBoundingClientRect();
                        if (rect.top < 260) {
                            panel.style.top = '110%';
                            panel.style.bottom = 'auto';
                        } else {
                            panel.style.bottom = '110%';
                            panel.style.top = 'auto';
                        }
                        panel.style.display = 'flex';
                    } else {
                        panel.style.display = 'none';
                    }
                };
            }
            
            chrome.storage.local.get(['timerScale', 'timerRadius', 'timerGlass'], (d) => {
                if (d.timerScale) { inner.style.zoom = d.timerScale; document.getElementById('mesh-timer-scale').value = d.timerScale; }
                if (d.timerRadius) { inner.style.borderRadius = `${d.timerRadius}px`; note.style.borderRadius = `${Math.max(4, d.timerRadius-10)}px`; document.getElementById('mesh-timer-radius').value = d.timerRadius; }
                if (d.timerGlass) { inner.style.backdropFilter = `blur(${d.timerGlass}px) saturate(180%)`; document.getElementById('mesh-timer-glass').value = d.timerGlass; }
            });
            
            document.getElementById('mesh-timer-scale').oninput = (e) => {
                inner.style.zoom = e.target.value;
                chrome.storage.local.set({timerScale: e.target.value});
            };
            document.getElementById('mesh-timer-radius').oninput = (e) => {
                inner.style.borderRadius = `${e.target.value}px`;
                note.style.borderRadius = `${Math.max(4, e.target.value-10)}px`;
                chrome.storage.local.set({timerRadius: e.target.value});
            };
            
            chrome.storage.local.get(['timerCustomTheme', 'timerCustomBg', 'timerCustomText', 'timerOpacity'], (d) => {
                if (d.timerCustomTheme) { document.getElementById('mesh-timer-theme-select').value = d.timerCustomTheme; }
                if (d.timerCustomBg) { document.getElementById('mesh-timer-color-bg').value = d.timerCustomBg; }
                if (d.timerCustomText) { document.getElementById('mesh-timer-color-text').value = d.timerCustomText; }
            });

            
            
            
            document.getElementById('mesh-timer-reset-colors').onclick = () => {
                chrome.storage.local.remove(['timerCustomBg', 'timerCustomText', 'timerOpacity', 'timerScale', 'timerRadius', 'timerGlass', 'timerCustomTheme'], () => {
                    document.getElementById('mesh-timer-color-bg').value = '#000000';
                    document.getElementById('mesh-timer-color-text').value = '#000000';
                    document.getElementById('mesh-timer-theme-select').value = 'default';
                    document.getElementById('mesh-timer-opacity').value = '0.5';
                    document.getElementById('mesh-timer-scale').value = '1.0';
                    document.getElementById('mesh-timer-radius').value = '30';
                    document.getElementById('mesh-timer-glass').value = '10';
                    
                    customPrefs = {};
                    inner.style.zoom = '1.0';
                    inner.style.borderRadius = `18px`;
                    note.style.borderRadius = `12px`;
                    inner.style.backdropFilter = `blur(10px) saturate(180%)`;
                    updateTimer();
                });
            };

            
            chrome.storage.local.get(['timerOpacity'], (d) => {
                if (d.timerOpacity !== undefined) { document.getElementById('mesh-timer-opacity').value = d.timerOpacity; }
            });
            

                    document.getElementById('mesh-timer-opacity').oninput = (e) => {
                customPrefs.timerOpacity = parseFloat(e.target.value);
                chrome.storage.local.set({timerOpacity: customPrefs.timerOpacity});
                updateTimer(); // Моментальное обновление без лагов
            };
            document.getElementById('mesh-timer-glass').oninput = (e) => {
                inner.style.backdropFilter = `blur(${e.target.value}px) saturate(180%)`;
                chrome.storage.local.set({timerGlass: e.target.value});
            };
            document.getElementById('mesh-timer-color-bg').oninput = (e) => {
                customPrefs.timerCustomBg = e.target.value;
                chrome.storage.local.set({timerCustomBg: e.target.value});
                updateTimer();
            };
            document.getElementById('mesh-timer-color-text').oninput = (e) => {
                customPrefs.timerCustomText = e.target.value;
                chrome.storage.local.set({timerCustomText: e.target.value});
                updateTimer();
            };
            document.getElementById('mesh-timer-theme-select').onchange = (e) => {
                customPrefs.timerCustomTheme = e.target.value;
                chrome.storage.local.set({timerCustomTheme: e.target.value});
                updateTimer();
            };

        }, 100);

        dock.appendChild(card);
        if (!isEnabled) card.style.display = 'none';

        
        // Двойной клик по таймеру: переход в журнал текущего урока
        card.ondblclick = (e) => {
            if (e.target.id === 'mesh-timer-settings-btn' || e.target.closest('#mesh-timer-settings-panel')) return;
            e.preventDefault();
            e.stopPropagation();
            navigateToCurrentLessonJournal();
        };

        // Кастомная логика перетаскивания (без лишних кнопок)
        card.onmousedown = (e) => {
            if (e.target.closest('input, select, button, #mesh-timer-settings-btn, #mesh-timer-settings-panel')) return;
            dragState.active = true;
            dragState.moved = false;
            dragState.startX = e.clientX; dragState.startY = e.clientY;
            const rect = card.getBoundingClientRect();
            dragState.initialX = rect.left; dragState.initialY = rect.top;
        };

        ensureGlobalTimerListeners();
    }

    const dragState = { active: false, moved: false, startX: 0, startY: 0, initialX: 0, initialY: 0 };
    let globalTimerListenersBound = false;

    function ensureGlobalTimerListeners() {
        if (globalTimerListenersBound) return;
        globalTimerListenersBound = true;

        document.addEventListener('mousemove', (e) => {
            if (!dragState.active) return;
            const card = document.getElementById('mesh-timer-card');
            if (!card) return;
            const dx = e.clientX - dragState.startX;
            const dy = e.clientY - dragState.startY;
            if (!dragState.moved && Math.hypot(dx, dy) <= 4) return;
            if (!dragState.moved) {
                dragState.moved = true;
                if (card.parentElement !== document.body) document.body.appendChild(card);
                card.style.position = 'fixed';
                card.style.transition = 'none';
                card.style.transform = 'none';
            }
            const maxX = Math.max(0, window.innerWidth - card.offsetWidth);
            const maxY = Math.max(0, window.innerHeight - card.offsetHeight);
            card.style.left = Math.max(0, Math.min(maxX, dragState.initialX + dx)) + 'px';
            card.style.top = Math.max(0, Math.min(maxY, dragState.initialY + dy)) + 'px';
            card.style.bottom = 'auto';
            card.style.right = 'auto';
        });

        document.addEventListener('mouseup', () => {
            if (dragState.active) {
                dragState.active = false;
                const card = document.getElementById('mesh-timer-card');
                if (card && dragState.moved) card.style.transition = '0.3s';
                dragState.moved = false;
            }
        });

        document.addEventListener('click', (e) => {
            const panel = document.getElementById('mesh-timer-settings-panel');
            if (!panel || panel.style.display === 'none') return;
            if (!e.target.closest('#mesh-timer-settings-panel, #mesh-timer-settings-btn')) {
                panel.style.display = 'none';
            }
        });

        document.addEventListener('keydown', (e) => {
            if (e.key !== 'Escape') return;
            const panel = document.getElementById('mesh-timer-settings-panel');
            if (panel && panel.style.display !== 'none') panel.style.display = 'none';
        });

        // Start in the bottom-center dock on each page load; dragging is session-only.
        window.addEventListener('resize', () => {
            const dock = document.getElementById('mesh-bottom-dock');
            const card = document.getElementById('mesh-timer-card');
            if (!card) return;
            if (dock && card.parentElement !== dock) dock.appendChild(card);
            card.style.position = 'relative';
            card.style.left = 'auto';
            card.style.top = 'auto';
            card.style.right = 'auto';
            card.style.bottom = 'auto';
            card.style.transform = 'none';
        });
    }

    function updateTimer() {
        if (!isEnabled || !document.getElementById('mesh-timer-card')) return;
        

        const activeThemeStr = customPrefs.timerCustomTheme || currentTheme || 'default';
        const th = themes[activeThemeStr] || themes.default;
        

        let applyBg = th.bg;
        if (customPrefs.timerCustomBg) { applyBg = customPrefs.timerCustomBg + '80'; }
        
        // Apply custom opacity if set
        if (customPrefs.timerOpacity !== undefined) {
            // Replace the alpha value in rgba
            if (applyBg.startsWith('rgba')) {
                applyBg = applyBg.replace(/[^,]+(?=\))/, ` ${customPrefs.timerOpacity}`);
            } else if (applyBg.startsWith('#') && applyBg.length === 9) {
                // Hex with alpha #RRGGBBAA
                let alphaHex = Math.round(customPrefs.timerOpacity * 255).toString(16).padStart(2, '0');
                applyBg = applyBg.substring(0, 7) + alphaHex;
            }
        }
        
        const innerEl = document.getElementById('mesh-timer-inner');
        innerEl.style.background = applyBg;
        
        if (th.isLiquid) innerEl.classList.add('mesh-liquid-effect');
        else innerEl.classList.remove('mesh-liquid-effect');

        let applyText = customPrefs.timerCustomText || th.text;
        document.getElementById('mesh-timer-inner').style.border = th.border;
        document.getElementById('mesh-timer-val').style.color = applyText;
        document.getElementById('mesh-timer-info').style.color = customPrefs.timerCustomText || th.infoText;
        document.getElementById('mesh-timer-settings-btn').style.color = applyText;


        const noteBox = document.getElementById('mesh-timer-note-box');
        noteBox.style.background = th.noteBg; noteBox.style.border = th.noteBorder; document.getElementById('mesh-timer-note-text').style.color = th.noteText;

        if (timerNoteStr.trim() !== "") { document.getElementById('mesh-timer-note-text').textContent = timerNoteStr; noteBox.style.display = 'block'; } 
        else { noteBox.style.display = 'none'; }

        const now = new Date(); const currentMins = now.getHours() * 60 + now.getMinutes() + now.getSeconds() / 60;
        const todayKey = getCurrentScheduleKey(); const isSunday = now.getDay() === 0;

        const elTime = document.getElementById('mesh-timer-val'); const elInfo = document.getElementById('mesh-timer-info');
        const elBar = document.getElementById('mesh-timer-bg'); const elDot = document.getElementById('mesh-timer-dot');

        if (isSunday) { elTime.textContent = "--:--"; elInfo.textContent = "Выходной"; elBar.style.width = '0%'; elDot.style.background = th.idleDot; elDot.style.boxShadow = 'none'; return; }

        const data = (customSchedule && customSchedule.length > 0) ? customSchedule : scheduleData[todayKey];
        let activeFound = false;

        for (let i = 0; i < data.length; i++) {
            const item = data[i]; const startMins = getMinutes(item.start); const endMins = getMinutes(item.end);
            if (currentMins >= startMins && currentMins < endMins) {
                activeFound = true;
                const totalDur = (endMins - startMins) * 60; const elap = (currentMins - startMins) * 60; const rem = totalDur - elap;
                elTime.textContent = rem >= 3600 ? `${Math.floor(rem/3600)}:${pad(Math.floor((rem%3600)/60))}:${pad(Math.floor(rem%60))}` : `${pad(Math.floor(rem/60))}:${pad(Math.floor(rem%60))}`;
                elBar.style.width = `${(elap / totalDur) * 100}%`;

                if (item.type === 'break') { elInfo.textContent = `Перемена`; elDot.style.background = th.breakDot; elDot.style.boxShadow = `0 0 8px ${th.breakDot}`; elBar.style.background = th.breakBar; } 
                else if (item.type === 'special') { elInfo.textContent = item.title; elDot.style.background = th.specDot; elDot.style.boxShadow = `0 0 8px ${th.specDot}`; elBar.style.background = th.specBar; } 
                else { elInfo.textContent = item.title; elDot.style.background = (rem < 300) ? th.warnDot : th.lessonDot; elDot.style.boxShadow = (rem < 300) ? `0 0 8px ${th.warnDot}` : `0 0 8px ${th.lessonDot}`; elBar.style.background = (rem < 300) ? th.warnBar : th.lessonBar; }
                break;
            }
        }
        if (!activeFound) {
            const firstStart = getMinutes(data[0].start);
            if (currentMins < firstStart) {
                const diff = firstStart - currentMins; elTime.textContent = diff >= 60 ? `${Math.floor(diff/60)}:${pad(Math.floor(diff%60))}` : `${pad(Math.floor(diff%60))}:00`;
                elInfo.textContent = "До занятий"; elBar.style.width = '100%'; elDot.style.background = th.lessonDot; elDot.style.boxShadow = `0 0 8px ${th.lessonDot}`;
            } else { elTime.textContent = "--:--"; elInfo.textContent = "Уроки окончены"; elBar.style.width = '100%'; elDot.style.background = th.idleDot; elDot.style.boxShadow = 'none'; }
        }

    }

    function navigateToCurrentLessonJournal() {
        const now = new Date();
        const currentMins = now.getHours() * 60 + now.getMinutes();

        // 1. Если уже на странице расписания: ищем карточку текущего урока ТОЛЬКО на СЕГОДНЯ
        if (window.location.href.includes('/schedule')) {
            let dayOfWeek = now.getDay(); // 0 - Вс, 1 - Пн, 2 - Вт, 3 - Ср, 4 - Чт, 5 - Пт, 6 - Сб
            if (dayOfWeek === 0) dayOfWeek = 1;

            let todayCards = Array.from(document.querySelectorAll(`[data-test-component^="scheduleDay-${dayOfWeek}-Card-"]`));
            
            // Запасной вариант: поиск контейнера текущего дня по числу месяца (напр. "20 окт")
            if (todayCards.length === 0) {
                const dayContainers = Array.from(document.querySelectorAll('[data-test-component^="scheduleDay-"]'));
                const todayStr = `${now.getDate()} `;
                const matchDay = dayContainers.find(d => (d.innerText || '').includes(todayStr));
                if (matchDay) {
                    todayCards = Array.from(matchDay.querySelectorAll('[data-test-component*="Card-"]'));
                }
            }
            if (todayCards.length === 0) {
                todayCards = Array.from(document.querySelectorAll('[data-test-component^="scheduleDay-"][data-test-component*="-Card-"]'));
            }

            let targetCard = null;

            for (let c of todayCards) {
                const text = c.innerText;
                const m = text.match(/(\d{2}:\d{2})\s*-\s*(\d{2}:\d{2})/);
                if (m) {
                    const s = getMinutes(m[1]);
                    const e = getMinutes(m[2]);
                    if (currentMins >= s && currentMins <= e) {
                        targetCard = c;
                        break;
                    }
                }
            }
            if (!targetCard && todayCards.length > 0) {
                for (let c of todayCards) {
                    const text = c.innerText;
                    const m = text.match(/(\d{2}:\d{2})\s*-\s*(\d{2}:\d{2})/);
                    if (m && getMinutes(m[1]) > currentMins) {
                        targetCard = c;
                        break;
                    }
                }
            }
            if (!targetCard && todayCards.length > 0) {
                targetCard = todayCards[0];
            }

            if (targetCard) {
                const btnMagazine = targetCard.querySelector('[data-test-component="buttonToMagazine"]');
                if (btnMagazine) {
                    btnMagazine.click();
                    return;
                }
                const allEls = Array.from(targetCard.querySelectorAll('a, button, span, div'));
                const jLink = allEls.find(el => el.textContent.trim() === 'К журналу') || 
                              allEls.find(el => (el.innerText && el.innerText.toLowerCase().includes('журнал')) || (el.href && el.href.includes('journal')));
                if (jLink) {
                    if (jLink.href) { window.location.href = jLink.href; return; }
                    jLink.click();
                    if (jLink.parentElement) jLink.parentElement.click();
                    return;
                }
            }
            window.location.href = 'https://school.mos.ru/spo/teacher/study-process/journal/my';
            return;
        }

        // 2. Если уже в журнале: двойной клик возвращает в расписание
        if (window.location.href.includes('/journal')) {
            window.location.href = 'https://school.mos.ru/spo/teacher/account/schedule';
            return;
        }

        // 3. С любой другой страницы (напр. /account): переходим в расписание с флагом авто-открытия
        window.sessionStorage.setItem('SPEEDMESH_AUTO_OPEN_JOURNAL', '1');
        window.location.href = 'https://school.mos.ru/spo/teacher/account/schedule';
    }

    // Авто-переход в журнал при загрузке расписания (если был двойной клик)
    if (window.location.href.includes('/schedule') && window.sessionStorage.getItem('SPEEDMESH_AUTO_OPEN_JOURNAL') === '1') {
        window.sessionStorage.removeItem('SPEEDMESH_AUTO_OPEN_JOURNAL');
        let attempts = 0;
        const autoCheck = setInterval(() => {
            attempts++;
            const dayOfWeek = (new Date().getDay() === 0) ? 1 : new Date().getDay();
            const todayCards = Array.from(document.querySelectorAll(`[data-test-component^="scheduleDay-${dayOfWeek}-Card-"]`));
            if (todayCards.length > 0 || attempts > 25) {
                clearInterval(autoCheck);
                navigateToCurrentLessonJournal();
            }
        }, 200);
    }

    let isTimerInitialized = false;
    let timerInterval = setInterval(() => { 
        try { 
            if (document.body) { 
                if (!document.getElementById('mesh-timer-card')) {
                    isTimerInitialized = false; 
                }
                if (!isTimerInitialized) { 
                    initDOM(); 
                    if (document.getElementById('mesh-timer-card')) isTimerInitialized = true; 
                } 
                updateTimer(); 
            } 
        } catch(e) { 
            if (e.message && e.message.includes('context')) clearInterval(timerInterval);
            else console.error("Speedmesh Timer Error:", e);
        } 
    }, 1000);
})();