const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { JSDOM } = require('jsdom');

function loadReminder({ localStore = {} } = {}) {
    const store = { ...localStore };
    const notifications = [];
    const chrome = {
        storage: {
            local: {
                get: (keys, cb) => {
                    const out = {};
                    (Array.isArray(keys) ? keys : Object.keys(keys || {})).forEach(k => {
                        if (k in store) out[k] = store[k];
                    });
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
        alarms: {
            get: (_n, cb) => cb?.(null),
            create: () => {},
            onAlarm: { addListener: () => {} }
        },
        notifications: {
            create: (id, opts) => notifications.push({ id, opts })
        },
        runtime: {
            onInstalled: { addListener: () => {} },
            onStartup: { addListener: () => {} },
            onMessage: { addListener: () => {} }
        }
    };
    const sandbox = { chrome, Date, Promise, console, globalThis: {} };
    sandbox.globalThis = sandbox;
    vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../daily_grades_reminder.js'), 'utf8'), sandbox);
    return { api: sandbox.MeshDailyGradesReminder, store, notifications };
}

test('checkAndNotifyMorning notifies silently once per Moscow morning and skips before 08:00', async () => {
    const env = loadReminder({
        localStore: {
            meshMissingGradesByJournal: {
                '/spo/journal/1': { groupName: 'ИС-21', subjectName: 'Информатика', url: 'https://school.mos.ru/spo/journal/1', dates: ['22.12', '23.12'] }
            }
        }
    });

    // 07:30 MSK (04:30 UTC) -> before morning
    const early = await env.api.checkAndNotifyMorning(new Date('2026-12-24T04:30:00Z'));
    assert.equal(early.notified, false);
    assert.equal(early.reason, 'before_morning');
    assert.equal(env.notifications.length, 0);

    // 08:15 MSK (05:15 UTC) -> notifies once silently
    const morning1 = await env.api.checkAndNotifyMorning(new Date('2026-12-24T05:15:00Z'));
    assert.equal(morning1.notified, true);
    assert.equal(env.notifications.length, 1);
    assert.equal(env.notifications[0].opts.silent, true);
    assert.ok(env.notifications[0].opts.message.includes('ИС-21'));

    // Second check same day -> deduplicated
    const morning2 = await env.api.checkAndNotifyMorning(new Date('2026-12-24T06:00:00Z'));
    assert.equal(morning2.notified, false);
    assert.equal(env.notifications.length, 1);
});

test('content.js scanMissingGradesOnJournal detects past columns with no numeric grades and ignores future dates', (t) => {
    const dom = new JSDOM(`<!doctype html><html><head><title>ИС-21</title></head><body>
        <table>
            <thead>
                <tr><th>Студент</th><th>22.12</th><th>23.12</th><th>28.12</th></tr>
            </thead>
            <tbody>
                <tr>
                    <td>Иванов И.</td>
                    <td data-test-component="markCell-1_1"><span>5</span></td>
                    <td data-test-component="markCell-1_2"><span>н</span></td>
                    <td data-test-component="markCell-1_3"></td>
                </tr>
                <tr>
                    <td>Петров П.</td>
                    <td data-test-component="markCell-2_1"><span>4</span></td>
                    <td data-test-component="markCell-2_2"></td>
                    <td data-test-component="markCell-2_3"></td>
                </tr>
            </tbody>
        </table>
    </body></html>`, { url: 'https://school.mos.ru/spo/teacher/study-process/journal/my/100', runScripts: 'outside-only' });
    const w = dom.window;
    t.after(() => w.close());
    w.HTMLElement.prototype.scrollIntoView = () => {};
    const localStore = {};
    w.chrome = {
        storage: {
            sync: { get: (_k, cb) => cb?.({}) },
            local: {
                get: (k, cb) => cb?.({ meshMissingGradesByJournal: localStore.meshMissingGradesByJournal }),
                set: (obj, cb) => { Object.assign(localStore, obj); cb?.(); }
            },
            onChanged: { addListener: () => {} }
        },
        runtime: { getURL: f => f, onMessage: { addListener: () => {} } }
    };

    w.eval(fs.readFileSync(path.join(__dirname, '../content.js'), 'utf8'));
    // Test date: 2026-12-24 -> 22.12 has grades, 23.12 has no numeric grades (only 'н' and empty), 28.12 is future
    w.MeshMissingGradesScanner.scanMissingGradesOnJournal(new Date('2026-12-24T09:00:00Z'));

    const saved = localStore.meshMissingGradesByJournal['/spo/teacher/study-process/journal/my/100'];
    assert.ok(saved);
    assert.deepEqual([...saved.dates], ['23.12']);
    assert.equal(saved.groupName, 'ИС-21');
});
