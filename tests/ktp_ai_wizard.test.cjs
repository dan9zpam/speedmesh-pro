const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');

function loadWizard(t, url = 'https://school.mos.ru/spo/teacher/study-process/planning') {
    const dom = new JSDOM('<!doctype html><html><head></head><body></body></html>', {
        url,
        runScripts: 'outside-only',
        pretendToBeVisual: true
    });
    const w = dom.window;
    t.after(() => w.close());
    w.document.cookie = 'aupd_token=tok123';
    w.document.cookie = 'profile_id=999';
    w.chrome = {
        storage: {
            sync: { get: (_keys, cb) => cb({ ollamaEnabled: false }) }
        },
        runtime: { sendMessage: (_msg, cb) => cb?.({ ok: false }) }
    };
    const code = fs.readFileSync(path.join(__dirname, '../ktp_ai_wizard.js'), 'utf8');
    w.eval(code);
    return { w, wiz: w.MeshKtpAiWizard };
}

test('cleanTopicForSearch strips prefixes and extracts concise fallback queries', (t) => {
    const { wiz } = loadWizard(t);
    const q1 = wiz.cleanTopicForSearch('Лабораторная работа №3: Создание таблиц в SQL, нормализация');
    assert.ok(q1.includes('Создание таблиц в SQL, нормализация'));
    assert.ok(q1.includes('Создание таблиц в SQL'));

    const q2 = wiz.cleanTopicForSearch('ПЗ № 2. Настройка маршрутизации');
    assert.equal(q2[0], 'Настройка маршрутизации');
});

test('loadLessonPlan resolves calendar_plans ID to course_lesson_plan_id when lesson_plans returns 404', async (t) => {
    const { w, wiz } = loadWizard(t);
    const calls = [];
    w.fetch = async (url) => {
        calls.push(url);
        if (url.endsWith('/lesson_plans/555')) {
            return { ok: false, status: 404, json: async () => ({}) };
        }
        if (url.endsWith('/calendar_plans/555')) {
            return { ok: true, status: 200, json: async () => ({ id: 555, course_lesson_plan_id: 777 }) };
        }
        if (url.endsWith('/lesson_plans/777')) {
            return { ok: true, status: 200, json: async () => ({ id: 777, name: 'Информатика', modules: [] }) };
        }
        return { ok: false, status: 500, json: async () => ({}) };
    };

    const plan = await wiz.loadLessonPlan(555);
    assert.equal(plan.id, 777);
    assert.equal(calls.length, 3);
});

test('generateSearchQueriesBatch parses Gemini Nano JSON and falls back cleanly without AI', async (t) => {
    const { w, wiz } = loadWizard(t);
    w.LanguageModel = {
        create: async () => ({
            prompt: async () => '```json\n[{"i":0,"q":["Основы SQL","Запросы SELECT"]}]\n```',
            destroy: () => {}
        })
    };

    const withAi = await wiz.generateSearchQueriesBatch([{ lessonName: 'Тема 1. Язык SQL' }], 'Базы данных');
    assert.deepEqual([...withAi[0].slice(0, 2)], ['Основы SQL', 'Запросы SELECT']);
    assert.ok(withAi[0].includes('Язык SQL'));

    delete w.LanguageModel;
    const noAi = await wiz.generateSearchQueriesBatch([{ lessonName: 'Тема 2. Индексы' }], 'Базы данных');
    assert.deepEqual([...noAi[0]], ['Индексы']);
});

test('searchLibraryMaterials caches queries and validateMaterialUuids filters out invalid UUIDs', async (t) => {
    const { w, wiz } = loadWizard(t);
    let searchCalls = 0;
    w.fetch = async (url) => {
        if (url.includes('/api/lib/search/v3/materials')) {
            searchCalls++;
            return {
                ok: true,
                status: 200,
                json: async () => ({
                    data: [
                        { uuid: 'u-valid', original_uuid: 'o-valid', name: 'SQL презентация', type: 'LessonTemplate' },
                        { uuid: 'u-stale', original_uuid: 'o-stale', name: 'Битый материал', type: 'Test' }
                    ]
                })
            };
        }
        if (url.includes('/api/materials/v3/materials/bulk/uuids')) {
            return {
                ok: true,
                status: 200,
                json: async () => [{ uuid: 'u-valid' }]
            };
        }
        return { ok: false, status: 404 };
    };

    const cache = new Map();
    const hits1 = await wiz.searchLibraryMaterials('SQL', cache);
    const hits2 = await wiz.searchLibraryMaterials('  sql ', cache);
    assert.equal(searchCalls, 1);
    assert.equal(hits1.length, 2);
    assert.equal(hits2.length, 2);

    const valid = await wiz.validateMaterialUuids(['u-valid', 'u-stale']);
    assert.equal(valid.has('u-valid'), true);
    assert.equal(valid.has('u-stale'), false);
});

test('mergeMaterialsIntoPlan appends scripts with forLesson/forHome without duplicates', (t) => {
    const { wiz } = loadWizard(t);
    const plan = {
        id: 10,
        modules: [{
            name: 'Модуль 1',
            topics: [{
                name: 'Тема 1',
                lessons: [
                    { id: 101, name: 'Урок 1', scripts: JSON.stringify([{ uuid: 'existing-u', learningTargets: { forLesson: true, forHome: false } }]) },
                    { id: 102, name: 'Урок 2', scripts: '[]' }
                ]
            }]
        }]
    };

    const { plan: updated, attachedCount } = wiz.mergeMaterialsIntoPlan(plan, [
        { moduleIdx: 0, topicIdx: 0, lessonIdx: 0, material: { uuid: 'existing-u', original_uuid: 'existing-o' }, forLesson: true, forHome: true },
        { moduleIdx: 0, topicIdx: 0, lessonIdx: 1, newName: 'Урок 2 (новый)', material: { uuid: 'new-u', original_uuid: 'new-o' }, forLesson: true, forHome: true }
    ]);

    assert.equal(attachedCount, 1);
    const l1Scripts = JSON.parse(updated.modules[0].topics[0].lessons[0].scripts);
    const l2Scripts = JSON.parse(updated.modules[0].topics[0].lessons[1].scripts);
    assert.equal(l1Scripts.length, 1);
    assert.equal(l2Scripts.length, 1);
    assert.deepEqual(l2Scripts[0], {
        uuid: 'new-u',
        original_uuid: 'new-o',
        learningTargets: { forLesson: true, forHome: true },
        isHiddenFromStudents: false
    });
    assert.equal(updated.modules[0].topics[0].lessons[1].name, 'Урок 2 (новый)');
});

test('full modal flow loads plan, matches Library materials, and saves via PUT', async (t) => {
    const { w, wiz } = loadWizard(t);
    w.sessionStorage.setItem('MESH_KTP_IDS', '[777]');
    w.sessionStorage.setItem('MESH_KTP_DETAILS', JSON.stringify({ '777': { discipline: 'Информатика', group: 'ИСП2311' } }));

    let putBody = null;
    w.fetch = async (url, opts) => {
        if (url.endsWith('/lesson_plans/777') && (!opts || opts.method === 'GET')) {
            return {
                ok: true,
                status: 200,
                json: async () => ({
                    id: 777,
                    name: 'Информатика',
                    modules: [{
                        name: 'М1',
                        topics: [{
                            name: 'Т1',
                            lessons: [{ id: 1, name: 'Алгоритмы и структуры данных', scripts: '[]' }]
                        }]
                    }]
                })
            };
        }
        if (url.includes('/api/lib/search/v3/materials')) {
            return {
                ok: true,
                status: 200,
                json: async () => ({
                    data: [{ uuid: 'mat-1', original_uuid: 'orig-1', name: 'Алгоритмы: базовый курс', type: 'LessonTemplate' }]
                })
            };
        }
        if (url.includes('/api/materials/v3/materials/bulk/uuids')) {
            return { ok: true, status: 200, json: async () => [{ uuid: 'mat-1' }] };
        }
        if (url.endsWith('/lesson_plans/777') && opts?.method === 'PUT') {
            putBody = JSON.parse(opts.body);
            return { ok: true, status: 200, json: async () => ({ ok: true }) };
        }
        return { ok: false, status: 404 };
    };

    wiz.open();
    const modal = w.document.getElementById('mesh-ktp-ai-wizard-modal');
    assert.ok(modal);

    await w.document.getElementById('mesh-wiz-load-btn').click();
    await new Promise(r => setTimeout(r, 20));
    await w.document.getElementById('mesh-wiz-match-btn').click();
    await new Promise(r => setTimeout(r, 30));

    assert.ok(modal.textContent.includes('Алгоритмы: базовый курс'));
    await w.document.getElementById('mesh-wiz-save-btn').click();
    await new Promise(r => setTimeout(r, 20));

    assert.ok(putBody);
    const savedScripts = JSON.parse(putBody.modules[0].topics[0].lessons[0].scripts);
    assert.equal(savedScripts[0].uuid, 'mat-1');
    assert.deepEqual(savedScripts[0].learningTargets, { forLesson: true, forHome: true });
});

test('wizard rejects non-numeric Plan ID and blocks save when both target columns are unchecked', async (t) => {
    const { w, wiz } = loadWizard(t);
    let fetchCalls = 0;
    w.fetch = async (url, opts) => {
        fetchCalls++;
        if (url.endsWith('/lesson_plans/777') && (!opts || opts.method === 'GET')) {
            return {
                ok: true,
                status: 200,
                json: async () => ({
                    id: 777,
                    name: 'Информатика',
                    modules: [{ name: 'М1', topics: [{ name: 'Т1', lessons: [{ id: 1, name: 'Тема 1', scripts: '[]' }] }] }]
                })
            };
        }
        if (url.includes('/api/lib/search/v3/materials')) {
            return { ok: true, status: 200, json: async () => ({ data: [{ uuid: 'm1', original_uuid: 'm1', name: 'Мат', type: 'Test' }] }) };
        }
        if (url.includes('/api/materials/v3/materials/bulk/uuids')) {
            return { ok: true, status: 200, json: async () => [{ uuid: 'm1' }] };
        }
        return { ok: false, status: 500 };
    };

    wiz.open();
    const idInput = w.document.getElementById('mesh-wiz-plan-id');
    const statusEl = w.document.getElementById('mesh-wiz-status');
    idInput.value = 'abc-123';
    await w.document.getElementById('mesh-wiz-load-btn').click();
    assert.equal(fetchCalls, 0);
    assert.ok(statusEl.textContent.includes('только из цифр'));

    idInput.value = '777';
    await w.document.getElementById('mesh-wiz-load-btn').click();
    await new Promise(r => setTimeout(r, 40));
    await w.document.getElementById('mesh-wiz-match-btn').click();
    const saveBtn = w.document.getElementById('mesh-wiz-save-btn');
    for (let i = 0; i < 20 && saveBtn.disabled; i++) {
        await new Promise(r => setTimeout(r, 20));
    }
    assert.equal(saveBtn.disabled, false);

    w.document.getElementById('mesh-wiz-for-lesson').checked = false;
    w.document.getElementById('mesh-wiz-for-home').checked = false;
    const beforeSaveCalls = fetchCalls;
    await saveBtn.click();
    assert.equal(fetchCalls, beforeSaveCalls);
    assert.ok(statusEl.textContent.includes('хотя бы одну колонку'));
});

test('buildKtpPlanByHours builds exact lesson counts matching hours and validates mismatched sums', (t) => {
    const { wiz } = loadWizard(t);
    assert.throws(() => wiz.buildKtpPlanByHours('Тема 1', {
        courseHours: 10, theoreticHours: 4, practicalHours: 4, attestationHours: 0
    }), /не совпадает/);

    const built = wiz.buildKtpPlanByHours('Введение\nАлгоритмы\nПрактика 1', {
        courseHours: 10,
        theoreticHours: 4,
        practicalHours: 4,
        attestationHours: 2,
        hoursPerLesson: 2
    });
    assert.equal(built.stats.totalLessons, 5);
    assert.equal(built.stats.theoryCount, 2);
    assert.equal(built.stats.practiceCount, 2);
    assert.equal(built.stats.attestationCount, 1);

    const lessons = built.modules[0].topics[0].lessons;
    assert.equal(lessons.length, 5);
    assert.equal(lessons[0].lesson_type_spo_id, 1);
    assert.equal(lessons[2].lesson_type_spo_id, 2);
    assert.equal(lessons[4].is_intermediate_attestation, true);
    assert.equal(lessons[0].name, 'Введение');
    assert.ok(lessons[3].name.includes('Практическое занятие'));
});

test('createKtpFromScratch executes parent POST -> child POST -> PUT modules with dynamic owner_id', async (t) => {
    const { w, wiz } = loadWizard(t);
    const calls = [];
    w.fetch = async (url, opts) => {
        calls.push({ url, method: opts.method, body: JSON.parse(opts.body) });
        if (url.endsWith('/lesson_plans/parent')) {
            return { ok: true, status: 200, json: async () => ({ id: 901 }) };
        }
        if (url.endsWith('/lesson_plans') && opts.method === 'POST') {
            return { ok: true, status: 200, json: async () => ({ id: 902 }) };
        }
        if (url.endsWith('/lesson_plans/902') && opts.method === 'PUT') {
            return { ok: true, status: 200, json: async () => ({ id: 902 }) };
        }
        return { ok: false, status: 500 };
    };

    const built = wiz.buildKtpPlanByHours('Урок 1\nУрок 2', {
        courseHours: 4, theoreticHours: 2, practicalHours: 2, attestationHours: 0
    });
    const res = await wiz.createKtpFromScratch({
        name: 'МДК.01.01',
        discipline_code: 'МДК.01.01',
        subject_id: 11,
        profession_specialty_id: 22,
        qualification_id: 33,
        knowledge_field_id: 44,
        course_hours: 4,
        theoretic_hours: 2,
        practical_hours: 2,
        attestation_hours: 0
    }, built.modules);

    assert.equal(res.parentId, 901);
    assert.equal(res.childId, 902);
    assert.equal(calls.length, 3);
    assert.deepEqual([...calls[0].body.owner_ids], [999]);
    assert.equal(calls[1].body.course_lesson_plan_spo_id, 901);
    assert.equal(calls[2].body.modules[0].topics[0].lessons.length, 2);
});
