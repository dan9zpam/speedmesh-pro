// Separate local settings: cookie cleanup is specific to this browser.
const CLEANUP_ALARM = 'mesh-cookie-cleanup';
const SETTINGS_KEY = 'meshCookieCleanup';
const AUTO_RECOVERY_COOLDOWN_MS = 90000;
const PAGE_LOAD_CACHE_COOLDOWN_MS = 60000;
const ALLOWED_HOURS = [0, 1, 6, 12, 24, 168];
const MESH_DOMAINS = ['school.mos.ru', 'dnevnik.mos.ru'];
const MESH_ORIGINS = ['https://school.mos.ru', 'https://dnevnik.mos.ru'];
let queue = Promise.resolve();

function serial(task) {
    const result = queue.then(task);
    queue = result.catch(() => {});
    return result;
}

async function getSettings() {
    const stored = (await chrome.storage.local.get(SETTINGS_KEY))[SETTINGS_KEY];
    return {
        hours: ALLOWED_HOURS.includes(stored?.hours) ? stored.hours : 24,
        nextAt: stored?.nextAt || null,
        last: stored?.last || null,
        deferred: stored?.deferred === true,
        lastAutoRecoveryAt: stored?.lastAutoRecoveryAt || null,
        clearCacheOnLoad: stored?.clearCacheOnLoad === true,
        lastCacheClearAt: stored?.lastCacheClearAt || null
    };
}

async function saveSettings(settings) {
    await chrome.storage.local.set({ [SETTINGS_KEY]: settings });
}

async function schedule(settings) {
    if (!settings.hours) {
        await chrome.alarms.clear(CLEANUP_ALARM);
        return;
    }
    if (!settings.nextAt) {
        settings.nextAt = Date.now() + settings.hours * 3600000;
        await saveSettings(settings);
    }
    const alarm = await chrome.alarms.get(CLEANUP_ALARM);
    if (!alarm || alarm.scheduledTime <= Date.now() ||
        (!settings.deferred && alarm.scheduledTime !== settings.nextAt)) {
        await chrome.alarms.create(CLEANUP_ALARM, {
            when: Math.max(Date.now() + 60000, settings.nextAt)
        });
    }
}

async function clearCookies(settings, { includeHttpCache = false } = {}) {
    let removed = 0;
    let failed = 0;
    for (const domain of MESH_DOMAINS) {
        let cookies;
        try {
            cookies = await chrome.cookies.getAll({ domain });
        } catch (error) {
            failed++;
            continue;
        }
        // Do not remove shared .mos.ru cookies belonging to other services.
        cookies = cookies.filter(cookie => {
            const host = cookie.domain.replace(/^\./, '');
            return host === domain || host.endsWith('.' + domain);
        });
        // The API removes the matching cookie with the longest path first.
        cookies.sort((a, b) => b.path.length - a.path.length);
        for (const cookie of cookies) {
            const details = {
                url: `https://${cookie.domain.replace(/^\./, '')}${cookie.path}`,
                name: cookie.name,
                storeId: cookie.storeId
            };
            if (cookie.partitionKey) details.partitionKey = cookie.partitionKey;
            try {
                if (await chrome.cookies.remove(details)) removed++;
                else failed++;
            } catch (error) {
                failed++;
            }
        }
    }
    let siteDataCleared = false;
    let httpCacheCleared = false;
    if (chrome.browsingData && typeof chrome.browsingData.remove === 'function') {
        // Chrome API поддерживает origins для cacheStorage/indexedDB/localStorage/serviceWorkers, но НЕ для cache!
        try {
            await chrome.browsingData.remove(
                { origins: MESH_ORIGINS },
                {
                    cacheStorage: true,
                    indexedDB: true,
                    localStorage: true,
                    serviceWorkers: true
                }
            );
            siteDataCleared = true;
        } catch (error) {
            console.warn('MESH site data cleanup failed:', error);
        }
        if (includeHttpCache) {
            try {
                if (typeof chrome.browsingData.removeCache === 'function') {
                    await chrome.browsingData.removeCache({ since: 0 });
                } else {
                    await chrome.browsingData.remove({ since: 0 }, { cache: true });
                }
                httpCacheCleared = true;
            } catch (error) {
                console.warn('MESH HTTP cache cleanup failed:', error);
            }
        }
    }
    settings.deferred = false;
    settings.last = { at: Date.now(), removed, failed, siteDataCleared, httpCacheCleared };
    settings.nextAt = settings.hours ? Date.now() + settings.hours * 3600000 : null;
    await saveSettings(settings);
    await schedule(settings);
    return settings;
}

async function clearCacheOnly(settings) {
    let cacheStorageCleared = false;
    if (chrome.browsingData && typeof chrome.browsingData.remove === 'function') {
        try {
            await chrome.browsingData.remove(
                { origins: MESH_ORIGINS },
                {
                    cacheStorage: true,
                    serviceWorkers: true
                }
            );
            cacheStorageCleared = true;
        } catch (error) {
            console.warn('MESH cacheStorage cleanup failed:', error);
        }
    }
    settings.lastCacheClearAt = Date.now();
    await saveSettings(settings);
    return { ...settings, cacheStorageCleared, httpCacheCleared: false };
}

async function runPageLoadCacheCleanup() {
    const settings = await getSettings();
    if (!settings.clearCacheOnLoad) {
        return { ok: false, disabled: true, ...settings };
    }
    if (settings.lastCacheClearAt && (Date.now() - settings.lastCacheClearAt) < PAGE_LOAD_CACHE_COOLDOWN_MS) {
        return { ok: false, throttled: true, ...settings };
    }
    const updated = await clearCacheOnly(settings);
    return { ok: true, ...updated };
}

function isMeshUrl(value) {
    try {
        const url = new URL(value);
        return ['http:', 'https:'].includes(url.protocol) && MESH_DOMAINS.some(domain =>
            url.hostname === domain || url.hostname.endsWith('.' + domain));
    } catch {
        return false;
    }
}

async function runScheduledCleanup() {
    const settings = await getSettings();
    if (!settings.hours || !settings.nextAt || settings.nextAt > Date.now()) return;
    // Query all windows, including inactive and discarded tabs and pending navigation.
    let tabs;
    try {
        tabs = await chrome.tabs.query({});
    } catch (error) {
        // Keep a retry scheduled if tab inspection temporarily fails.
        await schedule(settings);
        throw error;
    }
    if (tabs.some(tab => isMeshUrl(tab.url) || isMeshUrl(tab.pendingUrl))) {
        settings.deferred = true;
        await saveSettings(settings);
        await schedule(settings);
        return;
    }
    await clearCookies(settings);
}

function checkScheduledCleanup() {
    serial(runScheduledCleanup)
        .catch(error => console.error('MESH cookie cleanup failed:', error));
}

chrome.alarms.onAlarm.addListener(alarm => {
    if (alarm.name === CLEANUP_ALARM) checkScheduledCleanup();
});
chrome.tabs.onRemoved.addListener(checkScheduledCleanup);
chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
    if (changeInfo.url || changeInfo.status === 'complete') checkScheduledCleanup();
    const targetUrl = changeInfo.url || tab?.url;
    const isLoadingMesh = isMeshUrl(targetUrl) && (
        changeInfo.status === 'loading' ||
        (Boolean(changeInfo.url) && tab?.status === 'loading')
    );
    if (isLoadingMesh) {
        serial(runPageLoadCacheCleanup)
            .catch(error => console.warn('MESH page-load cache cleanup failed:', error));
    }
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (sender.id !== chrome.runtime.id) return;
    const isPopup = sender.url === chrome.runtime.getURL('popup.html');
    const isMeshTab = isMeshUrl(sender.tab?.url || sender.url);
    if (message?.action === 'clearMeshSiteData' && isMeshTab) {
        serial(async () => {
            const current = await getSettings();
            if (message.auto === true && current.lastAutoRecoveryAt && (Date.now() - current.lastAutoRecoveryAt) < AUTO_RECOVERY_COOLDOWN_MS) {
                return { ok: false, throttled: true, ...current };
            }
            const settings = await clearCookies(current, { includeHttpCache: true });
            if (message.auto === true) {
                settings.lastAutoRecoveryAt = Date.now();
                await saveSettings(settings);
            }
            return { ok: true, ...settings };
        }).then(sendResponse, error => sendResponse({ ok: false, error: error.message }));
        return true;
    }
    if (!isPopup) return;
    if (!['getCookieCleanup', 'setCookieCleanup', 'clearMeshCookies', 'setCacheOnLoad'].includes(message?.action)) return;
    serial(async () => {
        let settings = await getSettings();
        if (message.action === 'setCookieCleanup') {
            if (!ALLOWED_HOURS.includes(message.hours)) throw new Error('Недопустимый интервал');
            settings.deferred = false;
            settings.hours = message.hours;
            settings.nextAt = settings.hours ? Date.now() + settings.hours * 3600000 : null;
            await saveSettings(settings);
        } else if (message.action === 'setCacheOnLoad') {
            settings.clearCacheOnLoad = Boolean(message.enabled);
            await saveSettings(settings);
        }
        if (message.action === 'clearMeshCookies') settings = await clearCookies(settings, { includeHttpCache: true });
        else await schedule(settings);
        return { ok: true, ...settings };
    }).then(sendResponse, error => sendResponse({ ok: false, error: error.message }));
    return true;
});

// Recreate a lost alarm after restarting Chrome or reloading the extension.
function restoreSchedule() {
    serial(async () => schedule(await getSettings()))
        .catch(error => console.error('MESH cookie schedule failed:', error));
}
chrome.runtime.onStartup.addListener(restoreSchedule);
chrome.runtime.onInstalled.addListener(restoreSchedule);
restoreSchedule();
