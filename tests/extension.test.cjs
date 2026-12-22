const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');
const JSZip = require('../jszip.min.js');
const source = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');

function setup(t, url = 'https://school.mos.ru/journal') {
    const dom = new JSDOM('<!doctype html><html><head></head><body></body></html>', { url, runScripts: 'outside-only', pretendToBeVisual: true });
    const w = dom.window;
    w.Headers = Headers;
    t.after(() => w.close());
    Object.defineProperty(w.HTMLElement.prototype, 'innerText', { get() { return this.textContent; }, set(v) { this.textContent = v; } });
    w.HTMLElement.prototype.scrollIntoView = () => {};
    const intervals = new Map(), timeouts = new Map();
    let id = 0;
    w.setInterval = (fn, delay) => { intervals.set(++id, { fn, delay }); return id; };
    w.clearInterval = key => intervals.delete(key);
    w.setTimeout = (fn, delay) => { timeouts.set(++id, { fn, delay }); return id; };
    w.clearTimeout = key => timeouts.delete(key);
    const changes = [], messages = [], alerts = [], logs = [], requests = [];
    const settings = {};
    w.console = { log() {}, warn() {}, error: (...args) => logs.push(args) };
    w.confirm = () => true;
    w.alert = text => alerts.push(text);
    w.prompt = text => alerts.push(text);
    w.chrome = {
        storage: {
            local: { get: (keys, cb) => cb({}), set() {} },
            sync: { get: (keys, cb) => cb(settings) },
            onChanged: { addListener: fn => changes.push(fn) }
        },
        runtime: { getURL: file => 'chrome-extension://test/' + file, onMessage: { addListener: fn => messages.push(fn) } }
    };
    w.fetch = async (...args) => { requests.push(args); return { ok: false, status: 503, text: async () => 'Unavailable' }; };
    w.document.cookie = 'aupd_token=test';
    w.document.cookie = 'profile_id=123';
    const tick = delay => [...intervals.values()].filter(v => v.delay === delay).forEach(v => v.fn());
    const flush = async (rounds = 10) => {
        for (let n = 0; n < rounds; n++) {
            await new Promise(resolve => setImmediate(resolve));
            const ready = [...timeouts.entries()].filter(([, v]) => v.delay <= 1000);
            ready.forEach(([key, { fn }]) => { timeouts.delete(key); fn(); });
        }
    };
    const load = (file, hook = '') => {
        let code = source(file);
        if (hook) code = code.replace(/\}\)\(\);?\s*$/, hook + '\n})();');
        if (file === 'content.js') code += '\nwindow.coreTest = { isRunning: () => isRobotActive };';
        w.eval(code);
    };
    return { w, tick, flush, load, settings, changes, alerts, logs, requests, timeouts };
}

function gradeCells(w, count = 1) {
    w.document.body.innerHTML = '<table><tbody>' + Array.from({ length: count }, (_, i) => `<tr><td data-test-component="markCell-${i + 1}_100_200" data-robot-target-grade="5"></td></tr>`).join('') + '</tbody></table>';
}

test('legacy pending grades never replay; SPA navigation removes the panel despite important CSS', async t => {
    const s = setup(t);
    s.w.sessionStorage.setItem('SPEEDMESH_PENDING_GRADES', JSON.stringify([{ attr: 'markCell-1_100_200', grade: '5' }]));
    s.load('content.js'); s.tick(50);
    s.w.eval('drawRobotPanel(0)');
    assert.equal(s.w.getComputedStyle(s.w.document.getElementById('mesh-robot-panel')).display, 'flex');
    s.w.history.pushState({}, '', '/schedule'); s.tick(300);
    await s.flush();
    assert.equal(s.w.document.getElementById('mesh-robot-panel'), null);
    assert.equal(s.w.sessionStorage.getItem('SPEEDMESH_PENDING_GRADES'), null);
    assert.equal(s.requests.length, 0);
});

for (const failure of [401, 403, 429, 500, 502, 'network']) {
    test(`grade failure ${failure} stops without reload or automatic retries`, async t => {
        const s = setup(t); s.load('content.js'); s.tick(50); gradeCells(s.w, 2);
        let calls = 0;
        s.w.fetch = async () => {
            calls++;
            if (failure === 'network') throw new Error('Disconnected');
            return { ok: false, status: failure, text: async () => 'Error' };
        };
        const pending = s.w.eval('startSmartMatrixAPI(false)');
        await s.flush(); await pending;
        assert.equal(calls, 1);
        assert.equal(s.w.coreTest.isRunning(), false);
        assert.equal(s.w.sessionStorage.getItem('SPEEDMESH_PENDING_GRADES'), null);
        assert.equal(s.logs.some(args => String(args).includes('Not implemented')), false);
    });
}

test('leaving the journal during a request stops subsequent marks and removes the progress panel', async t => {
    const s = setup(t); s.load('content.js'); s.tick(50); gradeCells(s.w, 2); s.w.eval('drawRobotPanel(2)');
    let resolveRequest, calls = 0;
    s.w.fetch = () => { calls++; return new Promise(resolve => { resolveRequest = resolve; }); };
    const pending = s.w.eval('startSmartMatrixAPI(false)');
    s.w.history.pushState({}, '', '/schedule'); s.tick(300);
    resolveRequest({ ok: true, json: async () => ({ id: 1 }) });
    await s.flush(); await pending;
    assert.equal(calls, 1);
    assert.equal(s.w.document.getElementById('mesh-robot-panel'), null);
    assert.equal(s.w.coreTest.isRunning(), false);
});

test('widget updates do not scan the journal; real page mutations are throttled', async t => {
    const s = setup(t); s.load('content.js'); s.tick(50); await s.flush();
    const card = s.w.document.createElement('div'); card.id = 'mesh-timer-card'; s.w.document.body.append(card);
    await s.flush();
    for (let i = 0; i < 10; i++) { card.textContent = String(i); await Promise.resolve(); }
    assert.equal([...s.timeouts.values()].filter(v => v.delay === 350).length, 0);
    const table = s.w.document.createElement('table'); s.w.document.body.append(table);
    await Promise.resolve(); table.textContent = 'changed'; await Promise.resolve();
    assert.equal([...s.timeouts.values()].filter(v => v.delay === 350).length, 1);
});

test('KTP runs finish and recalc in background, hides outside planning and retains completion', async t => {
    const s = setup(t, 'https://school.mos.ru/planning/programs');
    s.w.sessionStorage.setItem('MESH_KTP_IDS', '[7]');
    s.load('ktp.js'); s.tick(500); await s.flush();
    const panel = s.w.document.getElementById('mesh-ktp-panel');
    const runButton = panel.querySelector('#ktp-btn-run');
    s.tick(500);
    assert.equal(panel.querySelector('#ktp-btn-run'), runButton);
    let finishRequest;
    s.w.fetch = url => {
        s.requests.push(url);
        return url.includes('/finish?') ? new Promise(resolve => { finishRequest = resolve; }) : Promise.resolve({ ok: true, status: 200, text: async () => '{}' });
    };
    runButton.click(); runButton.click();
    assert.equal(s.requests.length, 1);
    s.w.history.pushState({}, '', '/schedule'); s.tick(500);
    assert.equal(s.w.getComputedStyle(panel).display, 'none');
    finishRequest({ ok: true, status: 200, text: async () => '{}' });
    await s.flush();
    assert.equal(s.requests.length, 2);
    assert(s.requests[1].includes('/recalc?'));
    assert(panel.textContent.includes('Готово'));
    s.w.history.pushState({}, '', '/planning/programs'); s.tick(500);
    assert.equal(s.w.getComputedStyle(panel).display, 'flex');
    assert(panel.textContent.includes('Готово'));
    s.changes.forEach(fn => fn({ ktpModule: { newValue: false } }, 'sync')); s.tick(500);
    assert.equal(s.w.getComputedStyle(panel).display, 'none');
});

test('timer starts in bottom-center dock despite old saved position and settings open above it', t => {
    const s = setup(t);
    s.w.chrome.storage.local.get = (keys, cb) => cb({ timerLeft: '100px', timerTop: '10px' });
    s.load('task_center.js'); s.load('timer.js'); s.tick(1000);
    const dock = s.w.document.getElementById('mesh-bottom-dock');
    const card = s.w.document.getElementById('mesh-timer-card');
    const tc = s.w.document.getElementById('mesh-task-center');
    assert.equal(dock.style.left, '50%');
    assert.equal(dock.style.transform, 'translateX(-50%)');
    assert.equal(dock.style.bottom, '24px');
    assert.equal(dock.style.display, 'flex');
    assert.equal(card.parentElement, dock);
    assert.equal(tc.parentElement, dock);
    assert.equal(card.style.top, '');
    assert.equal(s.w.document.getElementById('mesh-timer-settings-panel').style.bottom, '110%');
});

async function workbook(rows, sharedStrings = '') {
    const zip = new JSZip();
    zip.file('xl/worksheets/sheet1.xml', `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${rows}</sheetData></worksheet>`);
    if (sharedStrings) zip.file('xl/sharedStrings.xml', `<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">${sharedStrings}</sst>`);
    return zip.generateAsync({ type: 'uint8array' });
}
const str = (ref, value) => `<c r="${ref}" t="inlineStr"><is><t>${value}</t></is></c>`;
const num = (ref, value) => `<c r="${ref}"><v>${value}</v></c>`;

function summary(s) {
    s.w.JSZip = JSZip;
    s.load('mentor_journals.js', 'window.summaryTest = { parseJournalXlsx, buildAndShowSummarySheet, renderSummaryModalUI, isStudentName };');
    return s.w.summaryTest;
}

test('XLSX reads shared and inline names, double marks and ignores totals, dates, absences and topics', async t => {
    const s = setup(t), api = summary(s);
    const data = await workbook(
        `<row r="1">${str('A1', 'ФИО')}${str('F1', 'Средний балл')}${str('G1', 'Итог')}${str('H1', 'Тема урока')}</row>` +
        `<row r="2"><c r="A2" t="s"><v>0</v></c>${num('B2', 5)}${str('C2', '4/5')}${str('D2', 'н')}${str('E2', '01.10')}${num('F2', 4.67)}${num('G2', 3)}${num('H2', 2)}</row>` +
        `<row r="3">${str('A3', 'Петров И.В.')}${num('B3', 52)}${str('C3', '2/5abc')}${str('D3', 'б')}</row>`,
        '<si><r><t>Иванов </t></r><r><t>Иван Иванович</t></r></si>');
    const parsed = await api.parseJournalXlsx(data);
    assert.equal(parsed.length, 2);
    assert.equal(parsed[0].avg, 4.67); assert.equal(parsed[0].marksCount, 3);
    assert.equal(parsed[1].name, 'Петров И.В.'); assert.equal(parsed[1].avg, 2); assert.equal(parsed[1].marksCount, 1);
    const zip = new JSZip();
    await assert.rejects(api.parseJournalXlsx(await zip.generateAsync({ type: 'uint8array' })), /отсутствует/);
});

test('summary fetches fresh exports, does not attest missing data, and fails visibly for unavailable journals', async t => {
    const s = setup(t), api = summary(s);
    const good = await workbook(`<row r="1">${str('A1', 'Иванов Иван')}${num('B1', 5)}</row><row r="2">${str('A2', 'Петров Петр')}${num('B2', 2)}</row>`);
    const empty = await workbook(`<row r="1">${str('A1', 'Иванов Иван')}${str('B1', 'н')}</row>`);
    const groups = [{ id: 1, name: 'ИСП2311 Предмет &lt;1&gt;' }, { id: 2, name: 'ИСП2311 Предмет 2' }];
    s.w.fetch = async url => { s.requests.push(url); return { ok: true, blob: async () => url.includes('group_ids=1') ? good : empty }; };
    const btn = s.w.document.createElement('button'); btn.innerText = 'Ведомость'; s.w.document.body.append(btn);
    let pending = api.buildAndShowSummarySheet(groups, btn); await s.flush(30); await pending;
    const modal = s.w.document.getElementById('speedmesh-summary-modal'); assert(modal);
    assert(modal.querySelector('#mesh-summary-tbody').textContent.includes('Нет данных'));
    assert.equal(btn.style.pointerEvents, 'auto');
    modal.remove();
    s.w.fetch = async url => { s.requests.push(url); return { ok: false, status: 500 }; };
    pending = api.buildAndShowSummarySheet(groups, btn); await s.flush(30); await pending;
    assert.equal(s.requests.length, 4);
    assert.equal(s.w.document.getElementById('speedmesh-summary-modal'), null);
    assert(s.w.document.getElementById('speedmesh-toast-notify').textContent.includes('HTTP 500'));
    assert.equal(btn.style.pointerEvents, 'auto');
});

test('KTP interceptor replaces visited lists and keeps IDs on detail responses', async t => {
    const s = setup(t);
    let data;
    s.w.fetch = async () => ({ clone: () => ({ json: async () => data }) });
    s.load('ktp_interceptor.js');
    const request = async response => {
        data = response;
        await s.w.fetch('https://school.mos.ru/api/profeducation/plan/teacher/v1/calendar_plans');
        await Promise.resolve();
        return JSON.parse(s.w.sessionStorage.getItem('MESH_KTP_IDS'));
    };
    assert.deepEqual(await request([{ id: 1 }, { id: 2 }]), [1, 2]);
    assert.deepEqual(await request({ items: [{ id: 3, name: 'План 3', discipline_name: 'Информатика', group_name: 'ИСП2311' }] }), [3]);
    const details = JSON.parse(s.w.sessionStorage.getItem('MESH_KTP_DETAILS'));
    assert.deepEqual(details['3'], { name: 'План 3', discipline: 'Информатика', group: 'ИСП2311' });
    assert.deepEqual(await request({ id: 3, name: 'Details' }), [3]);
    assert.deepEqual(await request({ items: [] }), []);
});

test('KTP retries 504/400 recalc errors, succeeds on retry, and strips huge HTML/base64 from logs', async t => {
    const s = setup(t, 'https://school.mos.ru/planning/programs');
    s.w.__MESH_KTP_RETRY_DELAY_MS__ = 10;
    s.w.sessionStorage.setItem('MESH_KTP_IDS', '[42,99]');
    s.w.sessionStorage.setItem('MESH_KTP_DETAILS', JSON.stringify({
        '42': { discipline: 'Базы данных', group: 'ИСП2311' },
        '99': { discipline: 'Алгоритмы', group: 'ИСП2312' }
    }));
    s.load('ktp.js'); s.tick(500); await s.flush();

    let finish42 = 0, recalc42 = 0;
    const html504 = '<!DOCTYPE html><html><head><title>Сервисы МЭШ временно недоступны</title></head><body><img src="data:image/png;base64,AAAA"></body></html>';
    s.w.fetch = async url => {
        s.requests.push(url);
        if (url.includes('/42/finish')) {
            finish42++;
            return finish42 === 1
                ? { ok: false, status: 504, text: async () => html504 }
                : { ok: true, status: 200, text: async () => '{}' };
        }
        if (url.includes('/42/recalc')) {
            recalc42++;
            return recalc42 === 1
                ? { ok: false, status: 400, text: async () => JSON.stringify({ message: 'В данный момент происходит пересчет календарного плана' }) }
                : { ok: true, status: 201, text: async () => '{}' };
        }
        if (url.includes('/99/finish')) return { ok: false, status: 504, text: async () => html504 };
        if (url.includes('/99/recalc')) return { ok: false, status: 400, text: async () => JSON.stringify({ message: 'В данный момент происходит пересчет календарного плана' }) };
        return { ok: true, status: 200, text: async () => '{}' };
    };

    let exportedBlob;
    s.w.URL.createObjectURL = blob => { exportedBlob = blob; return 'blob:https://school.mos.ru/ktp-log'; };
    s.w.URL.revokeObjectURL = () => {};
    s.w.HTMLAnchorElement.prototype.click = () => {};

    s.w.document.getElementById('ktp-btn-run').click();
    await s.flush(40);

    assert.equal(finish42, 2);
    assert.equal(recalc42, 2);
    const panel = s.w.document.getElementById('mesh-ktp-panel');
    assert.ok(panel.textContent.includes('Успешно: 1 | Ошибок: 1'));
    assert.ok(panel.textContent.includes('ID: 99'));
    assert.ok(panel.textContent.includes('Алгоритмы'));

    panel.querySelector('#ktp-btn-log').click();
    const logText = await new Promise((resolve, reject) => {
        const reader = new s.w.FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = reject;
        reader.readAsText(exportedBlob);
    });
    assert.ok(logText.includes('ID: 42'));
    assert.ok(logText.includes('ID: 99'));
    assert.ok(logText.includes('Сервисы МЭШ временно недоступны'));
    assert.equal(logText.includes('<html'), false);
    assert.equal(logText.includes('data:image/png;base64'), false);
});

test('summary CSV export preserves names, decimal separators and quoted headers', async t => {
    const s = setup(t), api = summary(s);
    const subject = 'ОС "Практика" <тест>';
    const students = [{ name: 'Иванов Иван', subjects: { [subject]: 4.5 }, overallAvg: 4.5, failedCount: 0, status: 'Отличник' }];
    let exported, filename, revoked;
    s.w.URL.createObjectURL = blob => { exported = blob; return 'blob:https://school.mos.ru/test'; };
    s.w.URL.revokeObjectURL = value => { revoked = value; };
    s.w.HTMLAnchorElement.prototype.click = function () { filename = this.download; };
    api.renderSummaryModalUI('ИСП2311', 2026, 2027, [subject], students, '03.11.2026', '2026-11-03');
    const modal = s.w.document.getElementById('speedmesh-summary-modal');
    assert.equal(modal.querySelector('th[title]').getAttribute('title'), subject);
    modal.querySelector('#mesh-summary-export-csv').click();
    const csv = await new Promise((resolve, reject) => {
        const reader = new s.w.FileReader(); reader.onload = () => resolve(reader.result); reader.onerror = reject; reader.readAsText(exported);
    });
    assert(csv.includes('ОС ""Практика"" <тест>'));
    assert(csv.includes('"Иванов Иван";"4,50"'));
    assert.equal(filename, 'Сводная_ведомость_ИСП2311_на_2026-11-03.csv');
    await s.flush();
    assert.equal(revoked, 'blob:https://school.mos.ru/test');
});

test('task center keeps active tasks during clear, handles stop once and preserves results across routes', t => {
    const s = setup(t); s.load('task_center.js');
    let stopped = 0;
    const task = s.w.MeshTasks.start({ title: '<Оценки>', total: 3, onCancel: () => stopped++ });
    task.update({ current: 1, message: 'Проверка' });
    const row = s.w.document.querySelector('.mesh-task-row');
    assert.equal(row.querySelector('.mesh-task-title').textContent, '<Оценки>');
    assert.equal(row.querySelector('progress').value, 1);
    row.querySelector('.mesh-task-stop').click(); row.querySelector('.mesh-task-stop').click();
    assert.equal(stopped, 1); assert.equal(task.cancelled, true); assert.equal(row.dataset.status, 'stopping');
    s.w.document.getElementById('mesh-task-clear').click(); assert(row.isConnected);
    s.w.history.pushState({}, '', '/schedule'); assert(row.isConnected);
    task.finish('cancelled', 'Отправка остановлена'); task.update({ message: 'Late update' });
    assert.equal(row.querySelector('.mesh-task-message').textContent, 'Отправка остановлена');
    s.w.document.getElementById('mesh-task-close').click();
    assert.equal(s.w.document.getElementById('mesh-task-launcher').getAttribute('aria-expanded'), 'false');
    s.w.document.getElementById('mesh-task-clear').click(); assert(!row.isConnected);
});

test('task launcher badge shows count of available actions in current section and hides when none', t => {
    const s = setup(t, 'https://school.mos.ru/spo/teacher/journal/1');
    s.load('task_center.js');
    const doc = s.w.document;
    const badge = doc.getElementById('mesh-task-badge');
    assert.ok(badge);
    assert.equal(badge.hidden, true);
    assert.equal(badge.textContent, '');

    const p1 = doc.createElement('div');
    p1.id = 'panel-1';
    s.w.MeshTasks.attachPanel(p1);
    assert.equal(badge.hidden, false);
    assert.equal(badge.textContent, '+');

    const p2 = doc.createElement('button');
    s.w.MeshTasks.registerControl('c2', p2);
    assert.equal(badge.hidden, false);
    assert.equal(badge.textContent, '+');

    p1.style.display = 'none';
    s.w.MeshTasks.attachPanel(p1);
    assert.equal(badge.textContent, '+');

    s.w.MeshTasks.unregisterControl('c2');
    assert.equal(badge.hidden, true);
    assert.equal(badge.textContent, '');
});

test('mentor journals panel docks inside task center controls instead of floating', t => {
    const s = setup(t, 'https://school.mos.ru/spo/teacher/mentor/journals');
    s.w.sessionStorage.setItem('MESH_AUTH_HEADERS', JSON.stringify({ Authorization: 'Bearer tok', 'Profile-Id': '1' }));
    s.load('task_center.js');
    s.load('mentor_journals.js');
    s.tick(1500);
    const panel = s.w.document.getElementById('speedmesh-mentor-panel');
    const controls = s.w.document.getElementById('mesh-task-controls');
    const badge = s.w.document.getElementById('mesh-task-badge');
    assert.ok(panel);
    assert.equal(panel.parentElement, controls);
    assert.equal(badge.hidden, false);
    assert.equal(badge.textContent, '+');
});

test('blank-screen watchdog reloads once on empty /spo/ page and shows recovery banner within cooldown', t => {
    const s = setup(t, 'https://school.mos.ru/spo/teacher/account/schedule');
    s.w.document.body.innerHTML = '<div id="root"></div>';
    let reloads = 0;
    s.w.meshTestReload = () => { reloads++; };
    s.load('task_center.js');
    s.load('content.js');

    // First blank check triggers one auto-reload
    s.w.meshTestBlankRecovery();
    assert.equal(reloads, 1);
    assert.equal(s.w.document.getElementById('mesh-blank-recovery'), null);

    // Second check within 60s cooldown does NOT loop reload — shows recovery banner instead
    s.w.meshTestBlankRecovery();
    assert.equal(reloads, 1);
    assert.ok(s.w.document.getElementById('mesh-blank-recovery'));
});

test('right-click deletes existing grade with dismissible confirmation and removes unsent fast grade immediately', async t => {
    const s = setup(t, 'https://school.mos.ru/spo/teacher/study-process/journal/my/100');
    const localStore = {};
    s.w.chrome.storage.local = {
        get: (keys, cb) => {
            const out = {};
            (Array.isArray(keys) ? keys : [keys]).forEach(k => { if (k in localStore) out[k] = localStore[k]; });
            if (cb) cb(out);
        },
        set: (obj) => Object.assign(localStore, obj)
    };
    const deleteCalls = [];
    s.w.fetch = async (url, opts = {}) => {
        if (opts.method === 'DELETE') {
            deleteCalls.push({ url, headers: opts.headers || {}, credentials: opts.credentials });
            return { ok: true, json: async () => ({}) };
        }
        return { ok: false, status: 404, json: async () => ({}) };
    };
    s.w.document.body.innerHTML = `
        <table><tbody>
            <tr>
                <td><span>Иванов Иван</span></td>
                <td id="td-empty"><div data-test-id="markCell-10_20_0"></div></td>
                <td id="td-grade1"><div data-test-id="markCell-10_21_0"><span>5</span></div></td>
                <td id="td-grade2"><div data-test-id="markCell-10_22_0"><span>4</span></div></td>
                <td id="td-extra">
                    <div data-test-id="markCell-10_24_0"><span>5</span></div>
                    <div class="mesh-phantom-grade mesh-phantom-dormant" data-active="true" data-grade="4">4</div>
                </td>
                <td id="td-fast">
                    <div data-test-id="markCell-10_23_0"></div>
                    <div class="mesh-phantom-grade" data-active="true" data-grade="5">5</div>
                </td>
                <td id="td-weighted"><div data-test-id="markCell-10_25_0" data-disabled-by="NOT_DISABLED"><span>4</span><span>2</span></div></td>
                <td id="td-locked"><div data-test-id="markCell-10_26_0" data-disabled-by="IS_MARK_CHANGE_ALLOWED"><span>3</span></div></td>
            </tr>
        </tbody></table>`;
    s.w.sessionStorage.setItem('MESH_AUTH_HEADERS', JSON.stringify({
        'X-Mes-RoleId': '30',
        'x-mes-hostid': '1',
        'aid': '14',
        'Authorization': 'Bearer tok',
        'Profile-Id': '3551141'
    }));
    s.w.sessionStorage.setItem('MESH_MARKS_MAP', JSON.stringify({ '10_21': 501, '10_22': 502, '10_24': 504, '10_25': 505, '10_26': 506 }));
    s.load('task_center.js');
    s.load('content.js');

    const ctxEv = () => new s.w.MouseEvent('contextmenu', { button: 2, bubbles: true, cancelable: true });

    // 1. Empty cell -> right-click suppresses browser menu and does not delete
    const emptyNotCancelled = s.w.document.getElementById('td-empty').firstElementChild.dispatchEvent(ctxEv());
    await s.flush(2);
    assert.equal(emptyNotCancelled, false);
    assert.equal(s.w.document.getElementById('mesh-delete-confirm-modal'), null);
    assert.equal(deleteCalls.length, 0);

    // 2. Unsent fast-grade -> right-click removes it immediately without confirmation or DELETE
    const ph = s.w.document.querySelector('#td-fast .mesh-phantom-grade');
    const fastNotCancelled = ph.dispatchEvent(ctxEv());
    assert.equal(fastNotCancelled, false);
    assert.equal(ph.dataset.active, 'false');
    assert.equal(s.w.document.getElementById('mesh-delete-confirm-modal'), null);
    assert.equal(deleteCalls.length, 0);

    // 3. Existing grade -> opens confirmation modal; Cancel aborts DELETE
    s.w.document.querySelector('#td-grade1 span').dispatchEvent(ctxEv());
    await s.flush(2);
    let modal = s.w.document.getElementById('mesh-delete-confirm-modal');
    assert.ok(modal);
    s.w.document.getElementById('mesh-del-confirm-cancel').click();
    await s.flush(2);
    assert.equal(s.w.document.getElementById('mesh-delete-confirm-modal'), null);
    assert.equal(deleteCalls.length, 0);

    // 4. Confirm with "Больше не спрашивать" checked -> deletes and persists skip setting
    s.w.document.querySelector('#td-grade1 span').dispatchEvent(ctxEv());
    await s.flush(2);
    s.w.document.getElementById('mesh-del-skip-confirm').checked = true;
    s.w.document.getElementById('mesh-del-confirm-ok').click();
    await s.flush(3);
    assert.equal(localStore.meshSkipDeleteConfirm, true);
    assert.equal(deleteCalls.length, 1);
    assert.match(deleteCalls[0].url, /\/marks\/501$/);
    assert.equal(deleteCalls[0].headers['X-Mes-RoleId'], '30');
    assert.equal(deleteCalls[0].headers['x-mes-hostid'], '1');
    assert.equal(deleteCalls[0].headers['aid'], '14');
    assert.equal(deleteCalls[0].credentials, 'include');

    // 5. Subsequent right-click on another graded cell deletes immediately without modal
    s.w.document.querySelector('#td-grade2 span').dispatchEvent(ctxEv());
    await s.flush(3);
    assert.equal(s.w.document.getElementById('mesh-delete-confirm-modal'), null);
    assert.equal(deleteCalls.length, 2);
    assert.match(deleteCalls[1].url, /\/marks\/502$/);

    // 6. Occupied cell with extra fast grade: real browser sequence (mousedown button=2 then contextmenu)
    // 1st right-click removes ONLY unsent extra grade; 2nd right-click deletes existing grade
    const extraPh = s.w.document.querySelector('#td-extra .mesh-phantom-grade');
    const downRmb = () => new s.w.MouseEvent('mousedown', { button: 2, bubbles: true, cancelable: true });
    extraPh.dispatchEvent(downRmb());
    extraPh.dispatchEvent(ctxEv());
    await s.flush(2);
    assert.equal(extraPh.dataset.active, 'false');
    assert.equal(deleteCalls.length, 2);

    extraPh.dispatchEvent(downRmb());
    extraPh.dispatchEvent(ctxEv());
    await s.flush(3);
    assert.equal(deleteCalls.length, 3);
    assert.match(deleteCalls[2].url, /\/marks\/504$/);

    // 7. Weighted cell hides both grade and weight spans after DELETE
    s.w.document.querySelector('#td-weighted span').dispatchEvent(ctxEv());
    await s.flush(3);
    s.tick(700);
    assert.equal(deleteCalls.length, 4);
    assert.match(deleteCalls[3].url, /\/marks\/505$/);
    const weightedSpans = s.w.document.querySelectorAll('#td-weighted [data-test-id] span');
    assert.equal(weightedSpans[0].style.display, 'none');
    assert.equal(weightedSpans[1].style.display, 'none');

    // 8. Locked cell does NOT trigger DELETE
    s.w.document.querySelector('#td-locked span').dispatchEvent(ctxEv());
    await s.flush(3);
    assert.equal(deleteCalls.length, 4);
});

test('compact green sent-grade badge fits inside cell and records grade_add action in history', async t => {
    const s = setup(t, 'https://school.mos.ru/spo/teacher/study-process/journal/my/100');
    s.load('task_center.js'); s.load('content.js'); s.tick(50);
    gradeCells(s.w, 1);
    s.w.fetch = async () => ({ ok: true, json: async () => ({ id: 777 }) });
    const pending = s.w.eval('startSmartMatrixAPI(false)');
    await s.flush(4); s.tick(50); await pending;

    s.w.eval('runCoreLogic()');
    const styleEl = s.w.document.getElementById('mesh-injected-styles');
    assert.ok(styleEl.textContent.includes('inset: 2px !important'));
    const badge = s.w.document.querySelector('.api-success-badge');
    assert.ok(badge);
    assert.ok(!badge.textContent.includes('✅'));
    assert.equal(badge.querySelector('sub')?.textContent, '2');

    const hist = s.w.MeshTasks.getHistory();
    assert.equal(hist.length, 1);
    assert.equal(hist[0].type, 'grade_add');
    assert.equal(hist[0].meta.markId, 777);
});

test('batch delete mode selects multiple unlocked cells, deletes them with confirmation, and records history', async t => {
    const s = setup(t, 'https://school.mos.ru/spo/teacher/study-process/journal/my/100');
    const deleteCalls = [];
    s.w.fetch = async (url, opts = {}) => {
        if (opts.method === 'DELETE') {
            deleteCalls.push({ url, headers: opts.headers || {} });
            return { ok: true, json: async () => ({}) };
        }
        return { ok: false, status: 404, json: async () => ({}) };
    };
    s.w.document.body.innerHTML = `
        <table><tbody>
            <tr>
                <td id="b-name"><span>Петров Пётр</span></td>
                <td id="b-1"><div data-test-id="markCell-20_31_10" data-disabled-by="NOT_DISABLED"><span>5</span></div></td>
                <td id="b-2"><div data-test-id="markCell-20_32_10" data-disabled-by="NOT_DISABLED"><span>4</span><span>2</span></div></td>
                <td id="b-lock"><div data-test-id="markCell-20_33_10" data-disabled-by="IS_MARK_CHANGE_ALLOWED"><span>3</span></div></td>
                <td id="b-empty"><div data-test-id="markCell-20_34_10" data-disabled-by="NOT_DISABLED"></div></td>
            </tr>
        </tbody></table>`;
    s.w.sessionStorage.setItem('MESH_AUTH_HEADERS', JSON.stringify({
        'X-Mes-RoleId': '30', 'x-mes-hostid': '1', 'aid': '14', 'Authorization': 'Bearer tok', 'Profile-Id': '3551141'
    }));
    s.w.sessionStorage.setItem('MESH_MARKS_MAP', JSON.stringify({ '20_31': 601, '20_32': 602, '20_33': 603 }));
    s.load('task_center.js');
    s.load('content.js');
    s.w.eval('runCoreLogic()');

    s.w.document.getElementById('mesh-batch-del-start').click();
    const downLmb = () => new s.w.MouseEvent('mousedown', { button: 0, bubbles: true, cancelable: true });
    s.w.document.querySelector('#b-1 span').dispatchEvent(downLmb());
    s.w.document.querySelector('#b-2 span').dispatchEvent(downLmb());
    s.w.document.querySelector('#b-lock span').dispatchEvent(downLmb());

    assert.equal(s.w.document.querySelector('#b-1 [data-test-id]').classList.contains('mesh-batch-del-selected'), true);
    assert.equal(s.w.document.querySelector('#b-2 [data-test-id]').classList.contains('mesh-batch-del-selected'), true);
    assert.equal(s.w.document.querySelector('#b-lock [data-test-id]').classList.contains('mesh-batch-del-selected'), false);
    assert.equal(s.w.document.getElementById('mesh-batch-del-count').textContent, '2');

    // ПКМ по выделенной ячейке в режиме удаления снимает выделение и не открывает диалог одиночного удаления
    const ctxUnselect = new s.w.MouseEvent('contextmenu', { bubbles: true, cancelable: true });
    s.w.document.querySelector('#b-2 span').dispatchEvent(ctxUnselect);
    await s.flush(2);
    assert.equal(ctxUnselect.defaultPrevented, true);
    assert.equal(s.w.document.querySelector('#b-2 [data-test-id]').classList.contains('mesh-batch-del-selected'), false);
    assert.equal(s.w.document.getElementById('mesh-batch-del-count').textContent, '1');
    assert.equal(s.w.document.getElementById('mesh-delete-confirm-modal'), null);

    // ПКМ по невыделенной ячейке, пустой ячейке оценок и текстовому узлу фантома тоже подавляет меню браузера, а по ФИО — нет
    const ctxUnselected = new s.w.MouseEvent('contextmenu', { bubbles: true, cancelable: true });
    s.w.document.querySelector('#b-lock span').dispatchEvent(ctxUnselected);
    assert.equal(ctxUnselected.defaultPrevented, true);
    assert.equal(s.w.document.getElementById('mesh-delete-confirm-modal'), null);

    const ctxEmpty = new s.w.MouseEvent('contextmenu', { bubbles: true, cancelable: true });
    s.w.document.getElementById('b-empty').dispatchEvent(ctxEmpty);
    assert.equal(ctxEmpty.defaultPrevented, true);

    const emptyPhText = s.w.document.querySelector('#b-empty .mesh-phantom-grade')?.firstChild;
    assert.ok(emptyPhText, 'Phantom text node exists');
    const ctxText = new s.w.MouseEvent('contextmenu', { bubbles: true, cancelable: true });
    emptyPhText.dispatchEvent(ctxText);
    assert.equal(ctxText.defaultPrevented, true);

    const ctxName = new s.w.MouseEvent('contextmenu', { bubbles: true, cancelable: true });
    s.w.document.querySelector('#b-name span').dispatchEvent(ctxName);
    assert.equal(ctxName.defaultPrevented, false);

    // Возвращаем выделение для проверки массового удаления
    s.w.document.querySelector('#b-2 span').dispatchEvent(downLmb());
    assert.equal(s.w.document.getElementById('mesh-batch-del-count').textContent, '2');

    s.w.document.getElementById('mesh-batch-del-run').click();
    await s.flush(2);
    s.w.document.getElementById('mesh-del-confirm-ok').click();
    await s.flush(4); s.tick(20);
    await s.flush(4); s.tick(20);
    await s.flush(4); s.tick(700);

    assert.equal(deleteCalls.length, 2);
    assert.match(deleteCalls[0].url, /\/marks\/601$/);
    assert.match(deleteCalls[1].url, /\/marks\/602$/);
    assert.equal(deleteCalls[0].headers['X-Mes-RoleId'], '30');
    assert.equal(s.w.document.querySelector('#b-1 span').style.display, 'none');
    assert.equal(s.w.document.querySelectorAll('#b-2 span')[0].style.display, 'none');
    assert.equal(s.w.document.querySelectorAll('#b-2 span')[1].style.display, 'none');
    assert.equal(s.w.document.getElementById('mesh-batch-del-run'), null);
    assert.equal(s.w.MeshTasks.getHistory().filter(h => h.type === 'grade_delete').length, 2);
});

test('action history tab renders entries and undoes both grade_add and grade_delete actions', async t => {
    const s = setup(t, 'https://school.mos.ru/spo/teacher/study-process/journal/my/100');
    const calls = [];
    s.w.fetch = async (url, opts = {}) => {
        const method = opts.method || 'GET';
        calls.push({ method, url, body: opts.body ? JSON.parse(opts.body) : null });
        if (method === 'POST') return { ok: true, json: async () => ({ id: 888 }) };
        if (method === 'DELETE') return { ok: true, json: async () => ({}) };
        return { ok: false, status: 404, json: async () => ({}) };
    };
    s.w.document.body.innerHTML = `
        <table><tbody>
            <tr>
                <td><span>Сидоров Сидор</span></td>
                <td id="h-add"><div data-test-id="markCell-30_41_12" data-disabled-by="NOT_DISABLED"></div></td>
                <td id="h-del"><div data-test-id="markCell-30_42_12" data-disabled-by="NOT_DISABLED"><span>4</span><span>2</span></div></td>
            </tr>
        </tbody></table>`;
    s.w.sessionStorage.setItem('MESH_AUTH_HEADERS', JSON.stringify({
        'X-Mes-RoleId': '30', 'x-mes-hostid': '1', 'aid': '14', 'Authorization': 'Bearer tok', 'Profile-Id': '3551141'
    }));
    s.w.sessionStorage.setItem('MESH_MARKS_MAP', JSON.stringify({ '30_42': 902 }));
    s.load('task_center.js');
    s.load('content.js');
    s.w.eval('runCoreLogic()');

    // 1. Send a grade (records grade_add)
    const addCell = s.w.document.querySelector('#h-add [data-test-id]');
    addCell.dataset.robotTargetGrade = '5';
    const pendingAdd = s.w.eval('startSmartMatrixAPI(false)');
    await s.flush(4); s.tick(50); await pendingAdd;

    // 2. Right-click delete another grade with skipConfirm=true via local storage or confirm modal
    s.w.document.querySelector('#h-del span').dispatchEvent(new s.w.MouseEvent('contextmenu', { button: 2, bubbles: true, cancelable: true }));
    await s.flush(2);
    s.w.document.getElementById('mesh-del-confirm-ok').click();
    await s.flush(3);
    s.tick(700);

    // Open History tab
    s.w.MeshTasks.open();
    s.w.document.getElementById('mesh-tab-history').click();
    const rows = Array.from(s.w.document.querySelectorAll('.mesh-history-row'));
    assert.equal(rows.length, 2);
    // Newest first: rows[0] is grade_delete, rows[1] is grade_add
    rows[0].querySelector('.mesh-history-undo').click();
    await s.flush(3);
    const restorePost = calls.find(c => c.method === 'POST' && c.body?.student_profile_id === 30 && c.body?.schedule_lesson_id === 42);
    assert.ok(restorePost);
    assert.equal(restorePost.body.grade_origins[0].grade_origin, '4');
    assert.equal(restorePost.body.weight, 2);
    assert.equal(s.w.document.querySelector('#h-del span').style.display, '');

    rows[1].querySelector('.mesh-history-undo').click();
    await s.flush(3);
    s.tick(700);
    assert.ok(calls.some(c => c.method === 'DELETE' && /\/marks\/888$/.test(c.url)));

    const updatedRows = Array.from(s.w.document.querySelectorAll('.mesh-history-row'));
    assert.equal(updatedRows[0].dataset.undone, 'true');
    assert.equal(updatedRows[1].dataset.undone, 'true');
});

test('itog column (internalMark and header-based) submits marks without weight, supports PKM delete and undo restore', async t => {
    const s = setup(t, 'https://school.mos.ru/spo/teacher/study-process/journal/my/100');
    const calls = [];
    s.w.fetch = async (url, opts = {}) => {
        const method = opts.method || 'GET';
        calls.push({ method, url, body: opts.body ? JSON.parse(opts.body) : null });
        if (method === 'POST' && url.includes('/internal_marks')) return { ok: true, json: async () => ({ id: 9101 }) };
        if (method === 'POST' && url.includes('/marks')) return { ok: true, json: async () => ({ id: 9102 }) };
        if (method === 'DELETE') return { ok: true, json: async () => ({}) };
        return { ok: false, status: 404, json: async () => ({}) };
    };
    s.w.document.body.innerHTML = `
        <table>
            <thead>
                <tr>
                    <th>Список студентов</th>
                    <th id="th-itog1">итог 1</th>
                    <th id="th-itog2">итог 2</th>
                </tr>
            </thead>
            <tbody>
                <tr>
                    <td><span>Кузнецов Кирилл</span></td>
                    <td id="td-itog1"><div data-test-id="markCell-50_133410_internalMark" data-disabled-by="NOT_DISABLED"></div></td>
                    <td id="td-itog2"><div data-test-id="markCell-50_999_10" data-disabled-by="NOT_DISABLED"></div></td>
                </tr>
            </tbody>
        </table>`;
    const rect = (left, width) => () => ({ left, right: left + width, width, top: 0, bottom: 30, height: 30 });
    s.w.document.getElementById('th-itog1').getBoundingClientRect = rect(150, 40);
    s.w.document.getElementById('td-itog1').getBoundingClientRect = rect(150, 40);
    s.w.document.getElementById('th-itog2').getBoundingClientRect = rect(200, 40);
    s.w.document.getElementById('td-itog2').getBoundingClientRect = rect(200, 40);

    s.w.sessionStorage.setItem('MESH_AUTH_HEADERS', JSON.stringify({
        'X-Mes-RoleId': '30', 'x-mes-hostid': '1', 'aid': '14', 'Authorization': 'Bearer tok', 'Profile-Id': '3551141'
    }));
    s.w.sessionStorage.setItem('MESH_JOURNAL_GROUP_INFO_100', JSON.stringify({
        id: 100, subject_id: 40575464, parent_subject_id: null, knowledge_field_id: 36192120, academic_year_id: 14
    }));

    s.load('task_center.js');
    s.load('content.js');
    s.w.eval('runCoreLogic()');

    // Verify both itog cells got phantom '+' triggers (not blocked by isTotalColumn)
    assert.ok(s.w.document.querySelector('#td-itog1 .mesh-phantom-grade'));
    assert.ok(s.w.document.querySelector('#td-itog2 .mesh-phantom-grade'));

    s.w.document.querySelector('#td-itog1 [data-test-id]').dataset.robotTargetGrade = '5';
    s.w.document.querySelector('#td-itog2 [data-test-id]').dataset.robotTargetGrade = '4';
    const pending = s.w.eval('startSmartMatrixAPI(false)');
    await s.flush(4); s.tick(20);
    await s.flush(4); s.tick(20);
    await pending;

    const internalPost = calls.find(c => c.method === 'POST' && c.url.includes('/internal_marks'));
    assert.ok(internalPost);
    assert.equal(internalPost.body.value, 5);
    assert.equal(internalPost.body.attestation_period_id, 133410);
    assert.equal(internalPost.body.grade_system_type, 'five');
    assert.equal('weight' in internalPost.body, false);

    const regularPost = calls.find(c => c.method === 'POST' && c.url.endsWith('/marks'));
    assert.ok(regularPost);
    assert.equal(regularPost.body.weight, 1);

    const b1 = s.w.document.querySelector('#td-itog1 .api-success-badge');
    const b2 = s.w.document.querySelector('#td-itog2 .api-success-badge');
    assert.equal(b1?.querySelector('sub'), null);
    assert.equal(b2?.querySelector('sub'), null);

    // PKM delete on internalMark cell -> DELETE /internal_marks/9101
    b1.dispatchEvent(new s.w.MouseEvent('contextmenu', { button: 2, bubbles: true, cancelable: true }));
    await s.flush(2);
    s.w.document.getElementById('mesh-del-confirm-ok').click();
    await s.flush(3);
    s.tick(700);
    assert.ok(calls.some(c => c.method === 'DELETE' && /\/internal_marks\/9101$/.test(c.url)));

    // Undo in History restores via POST /internal_marks
    s.w.MeshTasks.open();
    s.w.document.getElementById('mesh-tab-history').click();
    const firstRow = s.w.document.querySelector('.mesh-history-row');
    firstRow.querySelector('.mesh-history-undo').click();
    await s.flush(3);
    assert.equal(calls.filter(c => c.method === 'POST' && c.url.includes('/internal_marks')).length, 2);
    assert.equal(s.w.document.querySelector('.mesh-history-row').dataset.undone, 'true');
});

test('grades report progress in the center and stop after a requested cancellation', async t => {
    const s = setup(t); s.load('task_center.js'); s.load('content.js'); s.tick(50); gradeCells(s.w, 2);
    let finishRequest, calls = 0;
    s.w.fetch = () => { calls++; return new Promise(resolve => { finishRequest = resolve; }); };
    const pending = s.w.eval('startSmartMatrixAPI(false)');
    const taskRow = s.w.document.querySelector('.mesh-task-row');
    taskRow.querySelector('.mesh-task-stop').click();
    finishRequest({ ok: true, json: async () => ({ id: 1 }) });
    await s.flush(); await pending;
    assert.equal(calls, 1); assert.equal(taskRow.dataset.status, 'cancelled');
    assert(taskRow.textContent.includes('Выставлено: 1'));
    assert.equal(s.w.document.getElementById('mesh-robot-panel').parentElement.id, 'mesh-task-controls');
});

test('KTP cancellation completes the current finish/recalc pair, retains logs, and skips the next plan', async t => {
    const s = setup(t, 'https://school.mos.ru/planning/programs');
    s.load('task_center.js'); s.w.sessionStorage.setItem('MESH_KTP_IDS', '[7,8]');
    s.load('ktp.js'); s.tick(500); await s.flush();
    let finishRequest;
    s.w.fetch = url => {
        s.requests.push(url);
        return url.includes('/finish?') ? new Promise(resolve => { finishRequest = resolve; }) : Promise.resolve({ ok: true, status: 200, text: async () => '{}' });
    };
    s.w.document.getElementById('ktp-btn-run').click();
    const taskRow = s.w.document.querySelector('.mesh-task-row');
    taskRow.querySelector('.mesh-task-stop').click();
    s.w.history.pushState({}, '', '/schedule'); s.tick(500);
    finishRequest({ ok: true, status: 200, text: async () => '{}' }); await s.flush(20);
    assert.equal(s.requests.length, 2); assert(s.requests[1].includes('/7/recalc?'));
    assert.equal(taskRow.dataset.status, 'cancelled');
    assert(taskRow.textContent.includes('Скачать лог'));
    assert.equal(s.w.getComputedStyle(s.w.document.getElementById('mesh-ktp-panel')).display, 'none');
});

test('summary cancellation restores the trigger and does not create a partial report', async t => {
    const s = setup(t); s.load('task_center.js'); const api = summary(s);
    const task = s.w.MeshTasks.start({ title: 'Ведомость', cancellable: true });
    const btn = s.w.document.createElement('button'); btn.innerText = 'Ведомость';
    s.w.document.querySelector('.mesh-task-stop').click();
    await api.buildAndShowSummarySheet([{ id: 1, name: 'Предмет' }], btn, undefined, task);
    assert.equal(s.requests.length, 0); assert.equal(btn.style.pointerEvents, 'auto');
    assert.equal(s.w.document.getElementById('speedmesh-summary-modal'), null);
    assert.equal(s.w.document.querySelector('.mesh-task-row').dataset.status, 'cancelled');
});

test('Excel download creates a real XLSX and reports completion in the task center', async t => {
    const s = setup(t); s.load('task_center.js'); const api = summary(s); s.load('excel_export.js');
    let exported, filename;
    s.w.URL.createObjectURL = blob => { exported = blob; return 'blob:https://school.mos.ru/xlsx'; };
    s.w.URL.revokeObjectURL = () => {};
    s.w.HTMLAnchorElement.prototype.click = function () { filename = this.download; };
    api.renderSummaryModalUI('ИСП2311', 2026, 2027, ['ОС'], [{ name: 'Иванов Иван', subjects: { ОС: 4.5 }, overallAvg: 4.5, failedCount: 0, status: 'Отличник' }], '03.11.2026', '2026-11-03');
    const btn = s.w.document.getElementById('mesh-summary-export-xlsx'); btn.click();
    await s.flush(30);
    assert.equal(btn.disabled, false);
    assert.equal(filename, 'Сводная_ведомость_ИСП2311_на_2026-11-03.xlsx');
    assert.equal(exported.type, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    const bytes = await new Promise(resolve => { const reader = new s.w.FileReader(); reader.onload = () => resolve(new Uint8Array(reader.result)); reader.readAsArrayBuffer(exported); });
    const zip = await JSZip.loadAsync(bytes); assert(zip.file('xl/workbook.xml'));
    assert.equal(s.w.document.querySelector('.mesh-task-row').dataset.status, 'done');
});

test('journal rescans show dock grade bar without forcing task center open', t => {
    const s = setup(t); s.load('task_center.js'); s.load('content.js');
    s.w.eval('drawRobotPanel(2)');
    const drawer = s.w.document.getElementById('mesh-task-drawer');
    const slot = s.w.document.getElementById('mesh-dock-quick-slot');
    const bar = s.w.document.getElementById('mesh-dock-grade-bar');
    assert.equal(drawer.hidden, true);
    assert.equal(slot.hidden, false);
    assert.ok(bar);
    assert.ok(bar.querySelector('#mesh-dock-send-btn'));
    assert.ok(bar.querySelector('#mesh-dock-cp-btn'));
    assert.ok(bar.querySelector('#mesh-dock-del-btn'));
    assert.ok(bar.querySelector('#mesh-dock-reset-btn'));
    s.w.MeshTasks.open();
    assert.equal(drawer.hidden, false);
    s.w.document.getElementById('mesh-task-close').click();
    s.w.eval('drawRobotPanel(2)');
    assert.equal(drawer.hidden, true);
});

test('failed Excel creation restores the button and displays an error task', async t => {
    const s = setup(t); s.load('task_center.js'); const api = summary(s);
    s.w.MeshExcel = { createSummaryWorkbook: async () => { throw new Error('Тестовая ошибка'); } };
    api.renderSummaryModalUI('ИСП2311', 2026, 2027, [], [], '03.11.2026', '2026-11-03');
    const button = s.w.document.getElementById('mesh-summary-export-xlsx'); button.click();
    await s.flush();
    assert.equal(button.disabled, false);
    const row = s.w.document.querySelector('.mesh-task-row');
    assert.equal(row.dataset.status, 'error'); assert(row.textContent.includes('Тестовая ошибка'));
});

test('grade submission survives lowercase authorization captured by a background monitor', async t => {
    const s = setup(t); s.w.Headers = Headers;
    s.load('task_center.js'); s.load('content.js'); s.tick(50); gradeCells(s.w);
    s.w.sessionStorage.setItem('MESH_KTP_HEADERS', JSON.stringify({ authorization: 'Bearer captured-token', 'profile-id': '123', 'x-mes-subsystem': 'teacherspow' }));
    let received;
    s.w.fetch = async (url, options) => {
        const headers = new Headers(options.headers); received = headers;
        const valid = headers.get('authorization') === 'Bearer captured-token' && headers.get('profile-id') === '123';
        return { ok: valid, status: valid ? 200 : 401, text: async () => 'Invalid authorization', json: async () => ({ id: 1 }) };
    };
    const pending = s.w.eval('startSmartMatrixAPI(false)'); await s.flush(); await pending;
    assert.equal(received.get('authorization'), 'Bearer captured-token');
    assert.equal(received.get('profile-id'), '123');
    assert.equal(s.w.document.querySelector('.mesh-task-row').dataset.status, 'done');
});

test('selecting a grade on a markCell wrapper preserves it until the send button is clicked', async t => {
    const s = setup(t); s.w.Headers = Headers;
    s.w.document.body.innerHTML = '<table><tr><td>Иванов Иван</td><td data-test-component="markCell-1_100_200"></td></tr></table>';
    s.load('task_center.js'); s.load('content.js'); s.tick(50);
    const mark = s.w.document.querySelector('[data-test-component^="markCell"]');
    const phantom = mark.querySelector('.mesh-phantom-grade'); assert(phantom);
    phantom.dispatchEvent(new s.w.MouseEvent('mousedown', { bubbles: true, button: 0 }));
    assert.equal(mark.dataset.robotTargetGrade, '2');
    assert(s.w.document.getElementById('mesh-robot-btn'));
    let payload;
    s.w.fetch = async (url, options) => { payload = JSON.parse(options.body); return { ok: true, json: async () => ({ id: 1 }) }; };
    s.w.document.getElementById('mesh-global-weight').value = '1';
    s.w.document.getElementById('mesh-robot-btn').click(); await s.flush();
    assert.equal(payload.weight, 1);
    assert.equal(payload.grade_origins[0].grade_origin, '2');
    assert.equal(s.w.document.querySelector('.mesh-task-row').dataset.status, 'done');
});

test('grade submission repairs already concatenated copies of the same captured credentials', async t => {
    const s = setup(t); s.load('task_center.js'); s.load('content.js'); s.tick(50); gradeCells(s.w);
    s.w.sessionStorage.setItem('MESH_AUTH_HEADERS', JSON.stringify({ authorization: 'Bearer recovered-token, Bearer recovered-token', 'profile-id': '123, 123' }));
    let received;
    s.w.fetch = async (url, options) => { received = new Headers(options.headers); return { ok: true, json: async () => ({ id: 1 }) }; };
    const pending = s.w.eval('startSmartMatrixAPI(false)'); await s.flush(); await pending;
    assert.equal(received.get('authorization'), 'Bearer recovered-token');
    assert.equal(received.get('profile-id'), '123');
});

test('a confirmed grade in a nested markCell cannot be selected for a duplicate submission', async t => {
    const s = setup(t);
    s.w.document.body.innerHTML = '<table><tr><td>Иванов Иван</td><td><div data-test-component="markCell-1_100_200"></div></td></tr></table>';
    s.load('task_center.js'); s.load('content.js'); s.tick(50);
    const mark = s.w.document.querySelector('[data-test-component^="markCell"]');
    const cell = mark.parentElement;
    cell.querySelector('.mesh-phantom-grade').dispatchEvent(new s.w.MouseEvent('mousedown', { bubbles: true, button: 0 }));
    s.w.fetch = async () => ({ ok: true, json: async () => ({ id: 1 }) });
    s.w.document.getElementById('mesh-robot-btn').click(); await s.flush();
    s.w.eval('runCoreLogic()');
    assert(cell.querySelector('.api-success-badge'));
    assert.equal(cell.querySelector('.mesh-phantom-grade'), null);
    assert.equal(cell.hasAttribute('data-robot-target-grade'), false);
});

test('occupied grade cells allow adding extra fast grades and absence mode disables fast grades', async t => {
    const s = setup(t);
    s.w.document.body.innerHTML = `
        <button id="abs-toggle" aria-pressed="false">Отметка об отсутствии</button>
        <table>
            <tr>
                <td>Иванов Иван</td>
                <td data-test-component="markCell-1_100_200">5</td>
                <td data-test-component="markCell-2_100_200">н</td>
                <td data-test-component="markCell-3_100_200"></td>
            </tr>
        </table>`;
    s.load('task_center.js'); s.load('content.js'); s.tick(50);

    const occupied = s.w.document.querySelector('[data-test-component="markCell-1_100_200"]');
    const absenceCell = s.w.document.querySelector('[data-test-component="markCell-2_100_200"]');
    const emptyCell = s.w.document.querySelector('[data-test-component="markCell-3_100_200"]');

    // Occupied grade cell gets a compact extra phantom button; absence cell does not
    const extraPh = occupied.querySelector('.mesh-phantom-grade');
    assert(extraPh, 'occupied grade cell should have an extra fast-grade button');
    assert.equal(extraPh.classList.contains('mesh-phantom-extra'), true);
    assert.equal(absenceCell.querySelector('.mesh-phantom-grade'), null);
    assert(emptyCell.querySelector('.mesh-phantom-grade'));

    // Clicking the extra phantom selects a grade for submission
    extraPh.dispatchEvent(new s.w.MouseEvent('mousedown', { bubbles: true, button: 0 }));
    assert.equal(extraPh.dataset.active, 'true');
    assert.equal(extraPh.classList.contains('mesh-phantom-extra'), true);

    // Turning on «Отметка об отсутствии» immediately removes all fast-grade phantoms
    const absToggle = s.w.document.getElementById('abs-toggle');
    absToggle.setAttribute('aria-pressed', 'true');
    s.w.eval('runCoreLogic()');
    assert.equal(s.w.document.querySelectorAll('.mesh-phantom-grade').length, 0);

    // Turning absence mode back off restores fast-grade phantoms
    absToggle.setAttribute('aria-pressed', 'false');
    s.w.eval('runCoreLogic()');
    assert.equal(s.w.document.querySelectorAll('.mesh-phantom-grade').length, 2);

    // AntD switch with empty button text + sibling label + active "Расширенный" toggle before it
    s.w.document.body.insertAdjacentHTML('afterbegin', `
        <div class="ant-segmented-item-selected">Расширенный</div>
        <div class="switch-wrap">
            <button id="antd-abs-switch" role="switch" aria-checked="true" class="ant-switch ant-switch-checked"></button>
            <span>Отметка об отсутствии</span>
        </div>`);
    s.w.eval('runCoreLogic()');
    assert.equal(s.w.document.querySelectorAll('.mesh-phantom-grade').length, 0);

    // Real MESH SPO JournalControlPanelMode button
    s.w.document.body.insertAdjacentHTML('afterbegin', `<button data-test-id="JournalControlPanelMode" type="button">Отметки об отсутствии</button>`);
    s.w.eval('runCoreLogic()');
    assert.equal(s.w.document.querySelectorAll('.mesh-phantom-grade').length, 0);
    s.w.document.querySelector('[data-test-id="JournalControlPanelMode"]').textContent = 'Расширенный режим';
    s.w.eval('runCoreLogic()');
    assert.equal(s.w.document.querySelectorAll('.mesh-phantom-grade').length, 2);
});

test('grade submission works with modern MESH data-test-id="markCell-..." attribute', async t => {
    const s = setup(t);
    s.w.document.body.innerHTML = '<table><tr><td>Иванов Иван</td><td><div data-test-id="markCell-123_456_0"></div></td></tr></table>';
    s.load('task_center.js'); s.load('content.js'); s.tick(50);
    const cell = s.w.document.querySelector('[data-test-id^="markCell"]').parentElement;
    const ph = cell.querySelector('.mesh-phantom-grade');
    assert(ph, 'data-test-id markCell should receive a fast-grade phantom');
    ph.dispatchEvent(new s.w.MouseEvent('mousedown', { bubbles: true, button: 0 }));
    let postedBody = null;
    s.w.fetch = async (url, opts) => {
        postedBody = JSON.parse(opts.body);
        return { ok: true, json: async () => ({ id: 99 }) };
    };
    s.w.document.getElementById('mesh-robot-btn').click(); await s.flush();
    assert.equal(postedBody.student_profile_id, 123);
    assert.equal(postedBody.schedule_lesson_id, 456);
    assert(cell.querySelector('.api-success-badge'));
});

test('colorizeAverageGrades recolors cell when React updates average from 5,00 to 3,00', async t => {
    const s = setup(t);
    s.w.document.body.innerHTML = '<table><tr><td>Иванов Иван</td><td id="avg-td"><div><span>5,00</span></div></td></tr></table>';
    s.load('task_center.js'); s.load('content.js'); s.tick(50);
    const td = s.w.document.getElementById('avg-td');
    const div = td.querySelector('div');
    assert.equal(div.style.color, 'rgb(39, 174, 96)'); // green for 5,00

    td.querySelector('span').textContent = '3,00';
    s.w.eval('colorizeAverageGrades()');
    assert.equal(div.style.color, 'rgb(243, 156, 18)'); // orange for 3,00
});

test('colorizeAverageGrades restores color when React wipes inner styles or theme stamps data-mesh-dark-text, and clearColoredAverageGrades cleans up', async t => {
    const s = setup(t);
    s.w.document.body.innerHTML = '<table><tr><td>Иванов Иван</td><td id="avg-td"><div><span>5,00</span></div></td></tr></table>';
    s.load('task_center.js'); s.load('content.js'); s.tick(50);
    const td = s.w.document.getElementById('avg-td');

    // 1. React replaces inner node / wipes inline color while dataset.meshColored stays '5,00'
    td.innerHTML = '<div><span>5,00</span></div>';
    assert.equal(td.dataset.meshColored, '5,00');
    assert.equal(td.querySelector('div').style.color, '');
    s.w.eval('colorizeAverageGrades()');
    assert.equal(td.querySelector('div').style.color, 'rgb(39, 174, 96)');
    assert.equal(td.style.getPropertyValue('--mesh-avg-color'), '#27ae60');

    // 2. Adaptive theme stamps data-mesh-dark-text="1" on td, div, span
    td.setAttribute('data-mesh-dark-text', '1');
    td.querySelector('div').setAttribute('data-mesh-dark-text', '1');
    td.querySelector('span').setAttribute('data-mesh-dark-text', '1');
    s.w.eval('colorizeAverageGrades()');
    assert.equal(td.hasAttribute('data-mesh-dark-text'), false);
    assert.equal(td.querySelector('[data-mesh-dark-text]'), null);
    assert.equal(td.style.getPropertyValue('--mesh-avg-color'), '#27ae60');

    // 3. clearColoredAverageGrades cleans up dataset, CSS variable, and inline styles
    s.w.eval('clearColoredAverageGrades()');
    assert.equal(td.dataset.meshColored, undefined);
    assert.equal(td.style.getPropertyValue('--mesh-avg-color'), '');
    assert.equal(td.querySelector('div').style.color, '');
});

test('students with fewer than 4 grades show an exclamation badge next to their name without polluting textContent', async t => {
    const s = setup(t);
    s.w.document.body.innerHTML = `<table>
        <thead>
            <tr><th rowspan="2">Обучающийся</th><th colspan="4">Ноябрь</th><th rowspan="2">Средний балл</th></tr>
            <tr><th>10.11</th><th>14.11</th><th>18.11</th><th>25.11</th></tr>
        </thead>
        <tbody>
            <tr id="r0"><td><span>Иванов Иван</span></td><td><div data-test-id="markCell-1_1_0">н</div></td><td><div data-test-id="markCell-1_2_0">б</div></td><td></td><td></td><td>—</td></tr>
            <tr id="r3"><td><span>Петров Пётр</span></td><td><div data-test-id="markCell-2_1_0">52</div></td><td><div data-test-id="markCell-2_2_0">4</div></td><td><div data-test-id="markCell-2_3_0">3</div></td><td><div id="p4" data-test-id="markCell-2_4_0"></div></td><td>4,00</td></tr>
            <tr id="r4"><td><span>Сидорова Анна</span></td><td><div data-test-id="markCell-3_1_0">5</div></td><td><div data-test-id="markCell-3_2_0">4</div></td><td><div data-test-id="markCell-3_3_0">5</div></td><td><div data-test-id="markCell-3_4_0">4</div></td><td>4,50</td></tr>
        </tbody>
    </table>`;
    s.load('task_center.js'); s.load('content.js'); s.tick(50);

    const b0 = s.w.document.querySelector('#r0 .mesh-low-marks-badge');
    const b3 = s.w.document.querySelector('#r3 .mesh-low-marks-badge');
    const b4 = s.w.document.querySelector('#r4 .mesh-low-marks-badge');

    assert(b0 && b0.classList.contains('mesh-low-marks-zero'), '0 grades should show red exclamation badge');
    assert(b3 && !b3.classList.contains('mesh-low-marks-zero'), '3 grades (including weighted 52 as 1 grade) should show amber exclamation badge');
    assert.equal(b4, null, '4 grades should not show exclamation badge');
    assert.equal(s.w.document.querySelector('#r3 td').textContent.trim(), 'Петров Пётр', 'name textContent stays clean');

    // Clicking the exclamation badge opens the Liquid Glass info popover with reason, count and last grade date
    b3.click();
    const pop = s.w.document.getElementById('mesh-low-marks-popover');
    assert(pop, 'clicking badge should open info popover');
    assert.match(pop.textContent, /Петров Пётр/);
    assert.match(pop.textContent, /3 из 4/);
    assert.match(pop.textContent, /18\.11 \(Ноябрь\)/);

    // Clicking outside closes the popover
    s.w.document.body.click();
    assert.equal(s.w.document.getElementById('mesh-low-marks-popover'), null);

    // Adding a 4th grade removes the badge automatically
    s.w.document.getElementById('p4').textContent = '5';
    s.w.eval('highlightLowGradeCountStudents()');
    assert.equal(s.w.document.querySelector('#r3 .mesh-low-marks-badge'), null);

    // Locked / non-markCell columns, multi-mark cells, and absence+grade cells are all counted accurately
    s.w.document.querySelector('tbody').insertAdjacentHTML('beforeend', `
        <tr id="r_complex">
            <td><span>Морозов Олег</span></td>
            <td>5</td>
            <td><div data-test-id="markCell-4_1_0"><div>5</div><div>4</div></div></td>
            <td><div data-test-id="markCell-4_2_0"><div>н</div><div>4</div></div></td>
            <td>4,50</td>
        </tr>`);
    s.w.eval('highlightLowGradeCountStudents()');
    assert.equal(s.w.document.querySelector('#r_complex .mesh-low-marks-badge'), null, '4 grades across locked, multi-mark and absence+grade cells should NOT show badge');

    // Virtualization guard: 0 visible lesson marks but non-zero summary avg (5,00) does NOT show false red ! badge
    s.w.document.querySelector('tbody').insertAdjacentHTML('beforeend', `
        <tr id="r_virt_hidden">
            <td><span>Васильев Олег</span></td>
            <td></td><td></td><td></td><td>5,00</td>
        </tr>`);
    s.w.eval('highlightLowGradeCountStudents()');
    assert.equal(s.w.document.querySelector('#r_virt_hidden .mesh-low-marks-badge'), null, 'virtualized off-screen marks with 5,00 avg must not trigger false ! badge');

    // Horizontal column virtualization: already-seen lesson cells stay cached when scrolled out of DOM
    s.w.document.querySelector('tbody').insertAdjacentHTML('beforeend', `
        <tr id="r_virt_cache">
            <td><span>Кузнецов Артём</span></td>
            <td><div data-test-id="markCell-5_1_0">5</div></td>
            <td><div data-test-id="markCell-5_2_0">4</div></td>
            <td>4,50</td>
        </tr>`);
    s.w.eval('highlightLowGradeCountStudents()');
    assert.ok(s.w.document.querySelector('#r_virt_cache .mesh-low-marks-badge'), '2 marks shows badge');
    // Simulate scrolling right: old 2 cells unmount, 2 new cells mount
    s.w.document.getElementById('r_virt_cache').innerHTML = `
        <td><span>Кузнецов Артём</span></td>
        <td><div data-test-id="markCell-5_3_0">5</div></td>
        <td><div data-test-id="markCell-5_4_0">4</div></td>
        <td>4,50</td>`;
    s.w.eval('highlightLowGradeCountStudents()');
    assert.equal(s.w.document.querySelector('#r_virt_cache .mesh-low-marks-badge'), null, '4 total marks across scrolled views removes badge');
});

test('MESH Нет оценок export is an empty journal, while an unknown XLSX remains an error', async t => {
    const s = setup(t), api = summary(s);
    const empty = await workbook(`<row r="1">${str('A1', 'Нет оценок')}</row>`);
    assert.equal((await api.parseJournalXlsx(empty)).length, 0);
    const unknown = await workbook(`<row r="1">${str('A1', 'Сервис временно недоступен')}</row>`);
    await assert.rejects(api.parseJournalXlsx(unknown), /Не удалось распознать/);
});

test('repeated printed rosters merge lesson marks and never use absence totals as grades', async t => {
    const s = setup(t), api = summary(s);
    const bytes = await workbook(
        `<row r="1">${str('A1', '№')}${str('B1', 'Студент')}${str('C1', 'сен')}${str('E1', 'н')}${str('G1', 'Дата')}${str('H1', 'Тема')}</row>` +
        `<row r="2">${num('C2', 7)}${num('D2', 7)}${num('E2', 2)}</row>` +
        `<row r="3">${num('A3', 1)}${str('B3', 'Иванов Иван')}${num('C3', 5)}${num('D3', 4)}${num('E3', 2)}${num('F3', 5)}</row>` +
        `<row r="4">${num('A4', 2)}${str('B4', 'Петров Петр')}${str('C4', 'н')}${str('D4', 'н')}${num('E4', 4)}</row>` +
        `<row r="51">${str('A51', '№')}${str('B51', 'Студент')}${str('C51', 'н')}${str('G51', 'Дата')}${str('H51', 'Тема')}</row>` +
        `<row r="53">${num('A53', 1)}${str('B53', 'Иванов Иван')}${num('C53', 3)}${num('D53', 2)}</row>` +
        `<row r="54">${num('A54', 2)}${str('B54', 'Петров Петр')}${num('C54', 2)}</row>` +
        `<row r="101">${str('A101', '№')}${str('B101', 'Студент')}${str('C101', 'ноя')}${str('E101', 'н')}</row>` +
        `<row r="103">${num('A103', 1)}${str('B103', 'Иванов Иван')}${num('C103', 3)}${num('E103', 5)}</row>`
    );
    const parsed = await api.parseJournalXlsx(bytes);
    assert.equal(parsed.length, 2);
    const ivan = parsed.find(student => student.name === 'Иванов Иван');
    const petr = parsed.find(student => student.name === 'Петров Петр');
    assert.equal(ivan.marksCount, 3); assert.equal(ivan.avg, 4);
    assert.equal(petr.marksCount, 0); assert.equal(petr.avg, null);
});

test('empty disciplines do not block summary and stay visible as unknown values', async t => {
    const s = setup(t); s.load('task_center.js'); const api = summary(s);
    const good = await workbook(`<row r="1">${str('A1', 'Иванов Иван')}${num('B1', 5)}</row>`);
    const empty = await workbook(`<row r="1">${str('A1', 'Нет оценок')}</row>`);
    s.w.fetch = async url => ({ ok: true, blob: async () => url.includes('group_ids=1') ? good : empty });
    const task = s.w.MeshTasks.start({ title: 'Сводная ведомость' });
    const pending = api.buildAndShowSummarySheet([{ id: 1, name: 'ИСП2311 ОС' }, { id: 2, name: 'ИСП2311 Практика' }], null, undefined, task);
    await s.flush(30); await pending;
    const modal = s.w.document.getElementById('speedmesh-summary-modal'); assert(modal);
    assert(modal.querySelector('details').textContent.includes('ИСП2311 Практика'));
    assert(modal.querySelector('#mesh-summary-tbody').textContent.includes('Нет данных'));
    assert.equal(s.w.document.querySelector('.mesh-task-row').dataset.status, 'done');
    assert(s.w.document.querySelector('.mesh-task-message').textContent.includes('Без оценок: 1'));
});

test('all-empty MESH journals explain that no marks are available without a parsing failure', async t => {
    const s = setup(t); s.load('task_center.js'); const api = summary(s);
    const empty = await workbook(`<row r="1">${str('A1', 'Нет оценок')}</row>`);
    s.w.fetch = async () => ({ ok: true, blob: async () => empty });
    const task = s.w.MeshTasks.start({ title: 'Сводная ведомость' });
    const pending = api.buildAndShowSummarySheet([{ id: 1, name: 'ИСП2311 Практика' }], null, undefined, task);
    await s.flush(20); await pending;
    assert.equal(s.w.document.querySelector('.mesh-task-row').dataset.status, 'done');
    assert(s.w.document.getElementById('speedmesh-toast-notify').textContent.includes('пока нет оценок'));
    assert.equal(s.w.document.getElementById('speedmesh-summary-modal'), null);
});
