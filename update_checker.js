(() => {
    const UPDATE_ALARM = 'speedmesh-update-check';
    const CHECK_INTERVAL_MINUTES = 1440; // раз в сутки
    const CHECK_INTERVAL_MS = CHECK_INTERVAL_MINUTES * 60 * 1000;
    const RELEASES_API = 'https://api.github.com/repos/dan9zpam/speedmesh-pro/releases/latest';
    const MANIFEST_RAW = 'https://raw.githubusercontent.com/dan9zpam/speedmesh-pro/main/manifest.json';
    const FALLBACK_ZIP = 'https://github.com/dan9zpam/speedmesh-pro/archive/refs/heads/main.zip';
    const RELEASES_PAGE = 'https://github.com/dan9zpam/speedmesh-pro/releases';

    function normalizeVersion(v) {
        return String(v || '').trim().replace(/^v/i, '');
    }

    function compareVersions(a, b) {
        const pa = normalizeVersion(a).split('.').map(n => parseInt(n, 10) || 0);
        const pb = normalizeVersion(b).split('.').map(n => parseInt(n, 10) || 0);
        const len = Math.max(pa.length, pb.length, 3);
        for (let i = 0; i < len; i++) {
            const va = pa[i] || 0;
            const vb = pb[i] || 0;
            if (va > vb) return 1;
            if (va < vb) return -1;
        }
        return 0;
    }

    async function fetchLatestRelease() {
        try {
            const res = await fetch(RELEASES_API, {
                cache: 'no-store',
                headers: { 'Accept': 'application/vnd.github+json' }
            });
            if (res.ok) {
                const data = await res.json();
                const version = normalizeVersion(data?.tag_name);
                if (version) {
                    const assets = Array.isArray(data.assets) ? data.assets : [];
                    const zipAsset = assets.find(a => a?.browser_download_url && /\.zip$/i.test(a.name || a.browser_download_url));
                    return {
                        version,
                        zipUrl: zipAsset?.browser_download_url || data.zipball_url || FALLBACK_ZIP,
                        releaseUrl: data.html_url || RELEASES_PAGE,
                        title: data.name || `v${version}`
                    };
                }
            }
        } catch {}

        try {
            const res = await fetch(MANIFEST_RAW, { cache: 'no-store' });
            if (res.ok) {
                const data = await res.json();
                const version = normalizeVersion(data?.version);
                if (version) {
                    return {
                        version,
                        zipUrl: FALLBACK_ZIP,
                        releaseUrl: RELEASES_PAGE,
                        title: `v${version}`
                    };
                }
            }
        } catch {}

        return null;
    }

    function setUpdateBadge(visible) {
        try {
            if (!chrome.action?.setBadgeText) return;
            chrome.action.setBadgeText({ text: visible ? 'NEW' : '' });
            if (visible) {
                chrome.action.setBadgeBackgroundColor?.({ color: '#ef4444' });
                chrome.action.setBadgeTextColor?.({ color: '#ffffff' });
            }
        } catch {}
    }

    async function checkForUpdates() {
        const currentVer = normalizeVersion(chrome.runtime?.getManifest?.().version || '0.0.0');
        const latest = await fetchLatestRelease();
        const stored = await chrome.storage?.local?.get?.(['ignoredUpdate', 'meshUpdateInfo']) || {};
        if (!latest) {
            return stored.meshUpdateInfo || { hasUpdate: false, version: currentVer, checkedAt: Date.now() };
        }

        const isNewer = compareVersions(latest.version, currentVer) > 0;
        const isIgnored = stored.ignoredUpdate === latest.version;
        const hasUpdate = isNewer && !isIgnored;

        setUpdateBadge(hasUpdate);

        const info = {
            version: latest.version,
            zipUrl: latest.zipUrl,
            releaseUrl: latest.releaseUrl,
            title: latest.title,
            hasUpdate,
            checkedAt: Date.now()
        };
        await chrome.storage?.local?.set?.({ meshUpdateInfo: info });
        return info;
    }

    function ensureUpdateAlarm() {
        try {
            chrome.alarms?.get?.(UPDATE_ALARM, (existing) => {
                if (!existing) {
                    chrome.alarms.create(UPDATE_ALARM, { periodInMinutes: CHECK_INTERVAL_MINUTES });
                }
            });
        } catch {}
    }

    chrome.runtime?.onInstalled?.addListener?.(() => {
        ensureUpdateAlarm();
        checkForUpdates().catch(() => {});
    });

    chrome.runtime?.onStartup?.addListener?.(() => {
        ensureUpdateAlarm();
        checkForUpdates().catch(() => {});
    });

    chrome.alarms?.onAlarm?.addListener?.((alarm) => {
        if (alarm?.name === UPDATE_ALARM) {
            checkForUpdates().catch(() => {});
        }
    });

    chrome.runtime?.onMessage?.addListener?.((req, _sender, sendResponse) => {
        if (req?.action === 'getSpeedmeshUpdate') {
            chrome.storage.local.get(['meshUpdateInfo', 'ignoredUpdate'], async (store) => {
                const cached = store?.meshUpdateInfo;
                const currentVer = normalizeVersion(chrome.runtime?.getManifest?.().version || '0.0.0');
                const fresh = cached && (Date.now() - (cached.checkedAt || 0) < CHECK_INTERVAL_MS);
                if (fresh) {
                    const hasUpdate = compareVersions(cached.version, currentVer) > 0 && store.ignoredUpdate !== cached.version;
                    setUpdateBadge(hasUpdate);
                    sendResponse({ ...cached, hasUpdate });
                    return;
                }
                const info = await checkForUpdates();
                sendResponse(info);
            });
            return true;
        }
        if (req?.action === 'checkSpeedmeshUpdate') {
            checkForUpdates().then(sendResponse).catch(() => sendResponse({ hasUpdate: false }));
            return true;
        }
        if (req?.action === 'dismissSpeedmeshUpdate') {
            const ver = normalizeVersion(req.version);
            chrome.storage.local.get(['meshUpdateInfo'], async (store) => {
                const nextInfo = store?.meshUpdateInfo ? { ...store.meshUpdateInfo, hasUpdate: false } : undefined;
                const patch = ver ? { ignoredUpdate: ver } : {};
                if (nextInfo) patch.meshUpdateInfo = nextInfo;
                await chrome.storage.local.set(patch);
                setUpdateBadge(false);
                sendResponse({ ok: true });
            });
            return true;
        }
    });

    ensureUpdateAlarm();

    globalThis.MeshUpdateChecker = {
        normalizeVersion,
        compareVersions,
        fetchLatestRelease,
        setUpdateBadge,
        checkForUpdates
    };
})();
