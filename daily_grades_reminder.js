(() => {
    const ALARM_NAME = 'speedmesh-daily-grades-check';
    const CHECK_INTERVAL_MINUTES = 30;

    function getMoscowDateParts(now = new Date()) {
        const mskMs = now.getTime() + 3 * 3600 * 1000;
        const msk = new Date(mskMs);
        const y = msk.getUTCFullYear();
        const m = String(msk.getUTCMonth() + 1).padStart(2, '0');
        const d = String(msk.getUTCDate()).padStart(2, '0');
        return {
            dayKey: `${y}-${m}-${d}`,
            hour: msk.getUTCHours()
        };
    }

    function summarizeMissingGrades(byJournal) {
        const map = byJournal && typeof byJournal === 'object' ? byJournal : {};
        const items = [];
        let totalDays = 0;

        for (const [key, entry] of Object.entries(map)) {
            if (!entry || !Array.isArray(entry.dates) || entry.dates.length === 0) continue;
            totalDays += entry.dates.length;
            items.push({
                key,
                groupName: entry.groupName || 'Журнал',
                subjectName: entry.subjectName || '',
                url: entry.url || 'https://school.mos.ru/spo',
                dates: entry.dates
            });
        }
        return { totalDays, items };
    }

    async function checkAndNotifyMorning(now = new Date()) {
        const { dayKey, hour } = getMoscowDateParts(now);
        const store = await chrome.storage?.local?.get?.(['meshMissingGradesByJournal', 'meshMissingGradesState']) || {};
        const state = store.meshMissingGradesState || {};
        const summary = summarizeMissingGrades(store.meshMissingGradesByJournal);

        if (hour < 8 || summary.totalDays === 0) {
            return { notified: false, reason: hour < 8 ? 'before_morning' : 'none_missing', summary };
        }
        if (state.lastNotifiedDay === dayKey || state.dismissedDay === dayKey) {
            return { notified: false, reason: 'already_handled_today', summary };
        }

        const preview = summary.items
            .slice(0, 2)
            .map(it => `${it.groupName}: ${it.dates.slice(0, 3).join(', ')}`)
            .join('; ');
        const msg = `Без оценок дней: ${summary.totalDays}. ${preview}`;

        try {
            chrome.notifications?.create?.(`speedmesh-missing-grades-${dayKey}`, {
                type: 'basic',
                iconUrl: 'icons/icon128.png',
                title: 'Speedmesh · Невыставленные оценки',
                message: msg,
                silent: true
            });
        } catch {}

        await chrome.storage?.local?.set?.({
            meshMissingGradesState: { ...state, lastNotifiedDay: dayKey }
        });
        return { notified: true, dayKey, summary };
    }

    function ensureAlarm() {
        try {
            chrome.alarms?.get?.(ALARM_NAME, (existing) => {
                if (!existing) {
                    chrome.alarms.create(ALARM_NAME, { periodInMinutes: CHECK_INTERVAL_MINUTES });
                }
            });
        } catch {}
    }

    chrome.runtime?.onInstalled?.addListener?.(() => {
        ensureAlarm();
        checkAndNotifyMorning().catch(() => {});
    });

    chrome.runtime?.onStartup?.addListener?.(() => {
        ensureAlarm();
        checkAndNotifyMorning().catch(() => {});
    });

    chrome.alarms?.onAlarm?.addListener?.((alarm) => {
        if (alarm?.name === ALARM_NAME) {
            checkAndNotifyMorning().catch(() => {});
        }
    });

    chrome.runtime?.onMessage?.addListener?.((req, _sender, sendResponse) => {
        if (req?.action === 'getMissingGradesSummary') {
            chrome.storage.local.get(['meshMissingGradesByJournal', 'meshMissingGradesState'], (store) => {
                const { dayKey } = getMoscowDateParts(new Date());
                const state = store?.meshMissingGradesState || {};
                const summary = summarizeMissingGrades(store?.meshMissingGradesByJournal);
                sendResponse({
                    ...summary,
                    dismissedToday: state.dismissedDay === dayKey
                });
            });
            return true;
        }
        if (req?.action === 'dismissMissingGradesToday') {
            const { dayKey } = getMoscowDateParts(new Date());
            chrome.storage.local.get(['meshMissingGradesState'], async (store) => {
                const state = store?.meshMissingGradesState || {};
                await chrome.storage.local.set({
                    meshMissingGradesState: { ...state, dismissedDay: dayKey }
                });
                sendResponse({ ok: true });
            });
            return true;
        }
    });

    ensureAlarm();

    globalThis.MeshDailyGradesReminder = {
        getMoscowDateParts,
        summarizeMissingGrades,
        checkAndNotifyMorning
    };
})();
