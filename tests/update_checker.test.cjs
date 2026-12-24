const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function loadUpdateChecker({ currentVersion = '3.9.0', localStore = {}, fetchImpl } = {}) {
    const store = { ...localStore };
    const badgeCalls = [];
    const alarmsCreated = [];
    const messageListeners = [];

    const chrome = {
        runtime: {
            getManifest: () => ({ version: currentVersion }),
            onInstalled: { addListener: () => {} },
            onStartup: { addListener: () => {} },
            onMessage: { addListener: fn => messageListeners.push(fn) }
        },
        storage: {
            local: {
                get: (keys, cb) => {
                    const out = {};
                    const list = Array.isArray(keys) ? keys : Object.keys(keys || {});
                    list.forEach(k => { if (k in store) out[k] = store[k]; });
                    if (cb) { cb(out); return; }
                    return Promise.resolve(out);
                },
                set: (obj, cb) => {
                    Object.assign(store, obj);
                    if (cb) { cb(); return; }
                    return Promise.resolve();
                }
            }
        },
        action: {
            setBadgeText: arg => badgeCalls.push(arg),
            setBadgeBackgroundColor: () => {},
            setBadgeTextColor: () => {}
        },
        alarms: {
            get: (_name, cb) => cb?.(null),
            create: (name, opts) => alarmsCreated.push({ name, opts }),
            onAlarm: { addListener: () => {} }
        }
    };

    const sandbox = {
        chrome,
        fetch: fetchImpl || (async () => ({ ok: false })),
        Date,
        Promise,
        console,
        globalThis: {}
    };
    sandbox.globalThis = sandbox;
    const code = fs.readFileSync(path.join(__dirname, '../update_checker.js'), 'utf8');
    vm.runInNewContext(code, sandbox);

    return {
        api: sandbox.MeshUpdateChecker,
        store,
        badgeCalls,
        alarmsCreated,
        sendMessage: (req) => new Promise(resolve => {
            for (const fn of messageListeners) {
                fn(req, {}, resolve);
            }
        })
    };
}

test('compareVersions handles semver comparisons accurately', () => {
    const { api } = loadUpdateChecker();
    assert.equal(api.compareVersions('3.10.0', '3.9.0'), 1);
    assert.equal(api.compareVersions('v3.9.0', '3.9.0'), 0);
    assert.equal(api.compareVersions('3.8.9', '3.9.0'), -1);
});

test('checkForUpdates sets NEW badge when GitHub Release is newer and picks zip asset', async () => {
    const env = loadUpdateChecker({
        currentVersion: '3.9.0',
        fetchImpl: async () => ({
            ok: true,
            json: async () => ({
                tag_name: 'v3.10.0',
                name: 'Release v3.10.0',
                html_url: 'https://github.com/dan9zpam/speedmesh-pro/releases/tag/v3.10.0',
                assets: [
                    { name: 'speedmesh-v3.10.0.zip', browser_download_url: 'https://github.com/dan9zpam/speedmesh-pro/releases/download/v3.10.0/speedmesh-v3.10.0.zip' }
                ]
            })
        })
    });

    assert.equal(env.alarmsCreated[0].name, 'speedmesh-update-check');
    assert.equal(env.alarmsCreated[0].opts.periodInMinutes, 1440);

    const info = await env.api.checkForUpdates();
    assert.equal(info.hasUpdate, true);
    assert.equal(info.version, '3.10.0');
    assert.ok(info.zipUrl.endsWith('speedmesh-v3.10.0.zip'));
    assert.equal(env.badgeCalls.at(-1).text, 'NEW');

    // Dismissing clears badge and suppresses NEW on next check
    await env.sendMessage({ action: 'dismissSpeedmeshUpdate', version: '3.10.0' });
    assert.equal(env.badgeCalls.at(-1).text, '');

    const infoAfterDismiss = await env.api.checkForUpdates();
    assert.equal(infoAfterDismiss.hasUpdate, false);
    assert.equal(env.badgeCalls.at(-1).text, '');
});

test('fetchLatestRelease falls back to manifest.json when Releases API fails', async () => {
    const env = loadUpdateChecker({
        currentVersion: '3.9.0',
        fetchImpl: async (url) => {
            if (url.includes('api.github.com')) return { ok: false, status: 403 };
            return {
                ok: true,
                json: async () => ({ version: '3.9.5' })
            };
        }
    });

    const info = await env.api.checkForUpdates();
    assert.equal(info.hasUpdate, true);
    assert.equal(info.version, '3.9.5');
    assert.equal(info.zipUrl, 'https://github.com/dan9zpam/speedmesh-pro/archive/refs/heads/main.zip');
});
