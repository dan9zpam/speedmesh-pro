const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');

function loadGreenEnv(t, { storageSync = {}, storageLocal = {}, fetchImpl } = {}) {
    const dom = new JSDOM('<!doctype html><html><body></body></html>', {
        url: 'https://school.mos.ru/spo/teacher/account/schedule',
        runScripts: 'outside-only'
    });
    const w = dom.window;
    t.after(() => w.close());
    w.document.cookie = 'aupd_token=tok';
    w.document.cookie = 'profile_id=555001';
    const localStore = { ...storageLocal };

    w.chrome = {
        storage: {
            sync: {
                get: (keys, cb) => cb?.({ autoGreenHouses: true, ...storageSync })
            },
            local: {
                get: (keys, cb) => {
                    const out = {};
                    (Array.isArray(keys) ? keys : Object.keys(keys || {})).forEach(k => {
                        if (k in localStore) out[k] = localStore[k];
                    });
                    cb?.(out);
                },
                set: (obj, cb) => {
                    Object.assign(localStore, obj);
                    cb?.();
                }
            }
        },
        runtime: {
            sendMessage: (_msg, cb) => cb?.({ ok: false })
        }
    };
    if (fetchImpl) w.fetch = fetchImpl;

    w.eval(fs.readFileSync(path.join(__dirname, '../ktp_ai_wizard.js'), 'utf8'));
    w.eval(fs.readFileSync(path.join(__dirname, '../green_houses.js'), 'utf8'));
    return { w, gh: w.MeshGreenHouses, localStore };
}

test('selectLessonsNeedingHomework skips existing homeworks and deduplicates double pairs', (t) => {
    const { gh } = loadGreenEnv(t);
    const selected = gh.selectLessonsNeedingHomework([
        { id: 1, date: '2026-12-24', group_id: 10, subject_id: 20, has_homework: true },
        { id: 2, date: '2026-12-24', group_id: 10, subject_id: 21, homeworks_to_verify: [{ id: 9 }] },
        { id: 3, date: '2026-12-24', group_id: 10, subject_id: 22, topic: 'Алгоритмы' },
        { id: 4, date: '2026-12-24', group_id: 10, subject_id: 22, topic: 'Алгоритмы (2 час пары)' }
    ]);
    assert.equal(selected.length, 1);
    assert.equal(selected[0].id, 3);
});

test('runGreenHouses matches Library materials, validates UUIDs, and posts homework via dynamic teacher_id', async (t) => {
    const postedPayloads = [];
    const { gh, localStore } = loadGreenEnv(t, {
        fetchImpl: async (url, opts) => {
            const u = String(url);
            if (u.includes('/groups/10/students')) {
                return { ok: true, json: async () => [{ id: 101 }, { id: 102 }] };
            }
            if (u.includes('/api/lib/search/v3/materials')) {
                return {
                    ok: true,
                    json: async () => ({
                        data: [{ uuid: 'mat-uuid-1', original_uuid: 'orig-1', name: 'Базы данных SQL', type: 'LessonTemplate' }]
                    })
                };
            }
            if (u.includes('/api/materials/v3/materials/bulk/uuids')) {
                return { ok: true, json: async () => [{ uuid: 'mat-uuid-1' }] };
            }
            if (u.includes('/core/teacher/v1/homeworks') && opts?.method === 'POST') {
                postedPayloads.push(JSON.parse(opts.body));
                return { ok: true, json: async () => ({ id: 888 }) };
            }
            return { ok: false, status: 404, text: async () => '' };
        }
    });

    const res = await gh.run({
        auto: false,
        scheduleItems: [
            { id: 1, date: '2026-12-24', prev_date: '2026-12-22', group_id: 10, subject_id: 22, subject_name: 'Базы данных', topic: 'Запросы SQL' },
            { id: 2, date: '2026-12-24', prev_date: '2026-12-22', group_id: 10, subject_id: 22, subject_name: 'Базы данных', topic: 'Запросы SQL' }
        ]
    });

    assert.equal(res.created, 1);
    assert.equal(res.errors, 0);
    assert.equal(postedPayloads.length, 1);
    assert.equal(postedPayloads[0].teacher_id, 555001);
    assert.equal(postedPayloads[0].date_assigned_on, '22.12.2026');
    assert.equal(postedPayloads[0].date_prepared_for, '24.12.2026');
    assert.deepEqual([...postedPayloads[0].homework_entries[0].student_ids], [101, 102]);
    const entryData = JSON.parse(postedPayloads[0].homework_entries[0].data);
    assert.deepEqual(entryData.material_ids, ['mat-uuid-1']);
    assert.equal(localStore.meshKtpRecalcPending, 0);
});

test('runGreenHouses respects auto cooldown unless meshKtpRecalcPending is set', async (t) => {
    const recent = Date.now() - 60000;
    const env1 = loadGreenEnv(t, { storageLocal: { meshGreenHousesLastAuto: recent } });
    const r1 = await env1.gh.run({ auto: true, scheduleItems: [] });
    assert.equal(r1.skipped, true);
    assert.equal(r1.reason, 'cooldown');

    const env2 = loadGreenEnv(t, {
        storageLocal: { meshGreenHousesLastAuto: recent, meshKtpRecalcPending: Date.now() }
    });
    const r2 = await env2.gh.run({ auto: true, scheduleItems: [] });
    assert.equal(r2.skipped, 0);
    assert.equal(r2.created, 0);
});
