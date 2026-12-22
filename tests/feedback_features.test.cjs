const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');
const JSZip = require('../jszip.min.js');

const root = path.resolve(__dirname, '..');

function makeChromeStub(overrides = {}) {
    const syncStore = { ...(overrides.sync || {}) };
    const localStore = { ...(overrides.local || {}) };
    const messageListeners = [];
    const createdTabs = [];
    return {
        syncStore,
        localStore,
        messageListeners,
        createdTabs,
        chrome: {
            storage: {
                sync: {
                    get: (keys, cb) => {
                        if (!keys) return cb?.({ ...syncStore });
                        const out = {};
                        (Array.isArray(keys) ? keys : [keys]).forEach(k => { if (k in syncStore) out[k] = syncStore[k]; });
                        cb?.(out);
                    },
                    set: (data, cb) => { Object.assign(syncStore, data); cb?.(); },
                    clear: async () => { Object.keys(syncStore).forEach(k => delete syncStore[k]); }
                },
                local: {
                    get: (keys, cb) => {
                        const res = !keys ? { ...localStore } : {};
                        if (keys) (Array.isArray(keys) ? keys : [keys]).forEach(k => { if (k in localStore) res[k] = localStore[k]; });
                        if (typeof cb === 'function') { cb(res); return undefined; }
                        return Promise.resolve(res);
                    },
                    set: (data, cb) => { Object.assign(localStore, data); cb?.(); },
                    remove: (keys, cb) => { (Array.isArray(keys) ? keys : [keys]).forEach(k => delete localStore[k]); cb?.(); },
                    clear: async () => { Object.keys(localStore).forEach(k => delete localStore[k]); }
                },
                onChanged: { addListener: () => {} }
            },
            runtime: {
                id: 'feedback-test',
                getURL: (f) => '/' + f,
                getManifest: () => ({ version: '3.9.0' }),
                onMessage: { addListener: (fn) => messageListeners.push(fn) },
                sendMessage: async () => ({ ok: true, hours: 24, nextAt: Date.now() + 3600000, settings: { enabled: false, groupName: '', minutes: 5 }, state: {} })
            },
            tabs: {
                query: (q, cb) => cb?.([{ id: 1, url: 'https://school.mos.ru/spo/teacher/study-process/journal/my/99999' }]),
                create: (opts) => createdTabs.push(opts),
                reload: () => {},
                sendMessage: async (tabId, msg) => {
                    if (msg?.action === 'collectDiagnostics') {
                        return { version: '3.9.0', route: '/spo/teacher/study-process/journal/my/:id', selectors: { table: 1 } };
                    }
                    return {};
                }
            }
        }
    };
}

function runInDom(relPath, dom, extra = {}) {
    const code = fs.readFileSync(path.join(root, relPath), 'utf8');
    const ctx = vm.createContext({
        window: dom.window,
        self: dom.window,
        document: dom.window.document,
        navigator: dom.window.navigator,
        location: dom.window.location,
        history: dom.window.history,
        console: { log: () => {}, warn: () => {}, error: () => {} },
        setTimeout: globalThis.setTimeout,
        clearTimeout: globalThis.clearTimeout,
        setInterval: () => 1,
        clearInterval: () => {},
        getComputedStyle: dom.window.getComputedStyle.bind(dom.window),
        Event: dom.window.Event,
        MouseEvent: dom.window.MouseEvent,
        KeyboardEvent: dom.window.KeyboardEvent,
        MutationObserver: dom.window.MutationObserver,
        URL: globalThis.URL,
        Blob: globalThis.Blob,
        ...extra
    });
    vm.runInContext(code, ctx);
    return ctx;
}

test('content.js: calculates SOU, copies TSV report table, and returns anonymized diagnostics', async () => {
    const dom = new JSDOM(`<!doctype html><html><head><title>ИС-21 • Информатика</title></head><body>
        <table><tbody>
            <tr><td><span title="Иванов Иван">Иванов Иван</span></td><td data-test-component="markCell-1_1_1"><span>5</span></td></tr>
            <tr><td><span title="Петров Пётр">Петров Пётр</span></td><td data-test-component="markCell-2_1_1"><span>4</span></td></tr>
        </tbody></table>
    </body></html>`, { url: 'https://school.mos.ru/spo/teacher/study-process/journal/my/123456' });
    const { window } = dom;
    const { chrome, messageListeners } = makeChromeStub();
    let copiedText = '';
    Object.defineProperty(window.navigator, 'clipboard', {
        value: { writeText: async (t) => { copiedText = t; } },
        configurable: true
    });

    runInDom('content.js', dom, { chrome, alert: () => {}, confirm: () => true });

    messageListeners.forEach(fn => fn({ action: 'buildChart' }));
    const modal = window.document.getElementById('speedmesh-chart-modal');
    assert.ok(modal);
    // (1*100 + 1*64)/2 = 82.0%
    assert.ok(modal.textContent.includes('82.0%'), 'SOU percentage must be 82.0%');

    modal.querySelector('#mesh-copy-report-table').click();
    await new Promise(r => setTimeout(r, 20));
    assert.ok(copiedText.includes('СОУ %'));
    assert.ok(copiedText.includes('82.0'));

    let diagResp = null;
    messageListeners.forEach(fn => fn({ action: 'collectDiagnostics' }, {}, (res) => { diagResp = res; }));
    assert.ok(diagResp);
    assert.equal(diagResp.route, '/spo/teacher/study-process/journal/my/:id');
    assert.equal(diagResp.selectors.table, 1);
    assert.ok(!JSON.stringify(diagResp).includes('Иванов'), 'Diagnostics must never contain student names');
});

test('popup.js: backup export/import, localhost-only Ollama validation, and anonymized issue report', async () => {
    const html = fs.readFileSync(path.join(root, 'popup.html'), 'utf8');
    const dom = new JSDOM(html, { url: 'chrome-extension://qa/popup.html' });
    const { window } = dom;
    const { chrome, syncStore, localStore, createdTabs } = makeChromeStub({
        sync: { activeTheme: 'dark' },
        local: { meshAiMemory: [{ id: 'm1', text: 'Правило' }] }
    });

    let exportedBlob = null;
    class TestURL extends globalThis.URL {
        static createObjectURL(b) { exportedBlob = b; return 'blob:test'; }
        static revokeObjectURL() {}
    }

    runInDom('popup.js', dom, {
        chrome,
        URL: TestURL,
        fetch: async () => ({ json: async () => ({ version: '3.9.0' }) }),
        confirm: () => true,
        alert: () => {}
    });
    window.document.dispatchEvent(new window.Event('DOMContentLoaded'));
    await new Promise(r => setTimeout(r, 25));

    // Export backup
    window.document.getElementById('exportSettingsBtn').click();
    await new Promise(r => setTimeout(r, 25));
    assert.ok(exportedBlob, 'Backup blob must be created');
    const backupJson = JSON.parse(await exportedBlob.text());
    assert.equal(backupJson.schema, 'speedmesh-backup-v1');
    assert.equal(backupJson.sync.activeTheme, 'dark');
    assert.equal(backupJson.local.meshAiMemory[0].text, 'Правило');

    // Reject non-localhost Ollama URL
    const ollamaEnabled = window.document.getElementById('ollamaEnabled');
    const ollamaUrl = window.document.getElementById('ollamaUrl');
    ollamaEnabled.checked = true;
    ollamaUrl.value = 'https://evil.example.com:11434';
    ollamaUrl.dispatchEvent(new window.Event('change'));
    assert.equal(localStore.meshOllamaConfig, undefined);

    // Accept localhost Ollama URL
    ollamaUrl.value = 'http://127.0.0.1:11434';
    ollamaUrl.dispatchEvent(new window.Event('change'));
    assert.equal(localStore.meshOllamaConfig.enabled, true);
    assert.equal(localStore.meshOllamaConfig.url, 'http://127.0.0.1:11434');

    // Report issue opens GitHub with anonymized route
    window.document.getElementById('reportMeshIssueBtn').click();
    await new Promise(r => setTimeout(r, 25));
    const issueTab = createdTabs.find(t => t.url.includes('issues/new'));
    assert.ok(issueTab, 'Issue tab must be opened');
    assert.ok(issueTab.url.includes('%3Aid'));
    assert.ok(!issueTab.url.includes('99999'));
});

test('absences.js: computes academic hours (н vs б), unexcused %, and highlights red zone', () => {
    const dom = new JSDOM(`<!doctype html><html><body>
        <table><tbody>
            <tr id="row-risk">
                <td><span title="Сидоров Сидор">Сидоров Сидор</span></td>
                <td data-test-component="markCell-1_1">н</td>
                <td data-test-component="markCell-1_2">н</td>
                <td data-test-component="markCell-1_3">н</td>
                <td data-test-component="markCell-1_4">б</td>
                <td data-test-component="markCell-1_5"><span>5</span></td>
            </tr>
        </tbody></table>
    </body></html>`, { url: 'https://school.mos.ru/spo/journal' });
    const { window } = dom;
    const { chrome } = makeChromeStub({ sync: { calcAttendance: true } });

    runInDom('absences.js', dom, { chrome });
    window.document.dispatchEvent(new window.Event('SpeedmeshDOMReady'));

    const row = window.document.getElementById('row-risk');
    const stats = window.MeshAbsencesStats.parseStudentRow(row);
    assert.equal(stats.n, 3);
    assert.equal(stats.sick, 1);
    assert.equal(stats.unexcusedHours, 6);
    assert.equal(stats.sickHours, 2);
    assert.equal(stats.unexcusedPct, 60);
    assert.equal(stats.isRedZone, true);

    const nameCell = row.querySelector('td:first-child');
    assert.ok(nameCell.classList.contains('mesh-absence-risk-cell'), 'Red zone name cell must be highlighted via CSS class');
    assert.equal(nameCell.dataset.absenceRiskHours, '6');
    assert.equal(row.querySelector('.mesh-absence-risk-badge'), null);
});

test('absences.js: split-table highlights left student name cell via data-row-key without touching markCell', () => {
    const dom = new JSDOM(`<!doctype html><html><body>
        <table><tbody>
            <tr data-row-key="student-42">
                <td id="left-name-cell"><span title="Петров Пётр">Петров Пётр</span></td>
            </tr>
        </tbody></table>
        <table><tbody>
            <tr data-row-key="student-42">
                <td id="first-mark-cell" data-test-component="markCell-42_1">н</td>
                <td data-test-component="markCell-42_2">н</td>
                <td data-test-component="markCell-42_3">н</td>
                <td data-test-component="markCell-42_4"><span>5</span></td>
            </tr>
        </tbody></table>
    </body></html>`, { url: 'https://school.mos.ru/spo/journal' });
    const { window } = dom;
    const { chrome } = makeChromeStub({ sync: { calcAttendance: true } });

    runInDom('absences.js', dom, { chrome });
    window.document.dispatchEvent(new window.Event('SpeedmeshDOMReady'));

    const leftNameCell = window.document.getElementById('left-name-cell');
    const firstMarkCell = window.document.getElementById('first-mark-cell');
    assert.ok(leftNameCell.classList.contains('mesh-absence-risk-cell'));
    assert.equal(leftNameCell.dataset.absenceRiskHours, '6');
    assert.equal(firstMarkCell.classList.contains('mesh-absence-risk-cell'), false);
    assert.equal(window.document.querySelector('.mesh-absence-risk-badge'), null);
});

test('task_center.js: builds valid .docx, supports HW templates, Ollama fallback, and 3-step onboarding', async () => {
    const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'https://school.mos.ru/spo/journal' });
    const { window } = dom;
    const { chrome, localStore } = makeChromeStub({
        local: {
            meshOnboardingDone: true,
            meshOllamaConfig: { enabled: true, url: 'http://localhost:11434', model: 'qwen2.5:3b' }
        }
    });

    dom.window.JSZip = JSZip;
    let ollamaReq = null;
    runInDom('task_center.js', dom, {
        chrome,
        JSZip,
        requestAnimationFrame: (cb) => setTimeout(cb, 0),
        fetch: async (url, opts) => {
            ollamaReq = { url, body: JSON.parse(opts.body) };
            return { ok: true, json: async () => ({ response: 'Ответ от локального Ollama' }) };
        }
    });

    // 1. Valid .docx archive
    const docxBlob = await window.MeshTasks.buildDocxBlob('Характеристика', 'Первая строка\nВторая строка');
    const zip = await JSZip.loadAsync(await docxBlob.arrayBuffer());
    const docXml = await zip.file('word/document.xml').async('string');
    assert.ok(docXml.includes('Характеристика'));
    assert.ok(docXml.includes('Первая строка'));
    assert.ok(docXml.includes('Вторая строка'));

    // 2. Onboarding 3 steps & save group
    window.MeshTasks.openOnboarding();
    const ob = window.document.getElementById('mesh-onboarding-modal');
    assert.ok(ob);
    ob.querySelector('#mesh-ob-next').click();
    const grp = ob.querySelector('#mesh-ob-group');
    grp.value = 'ИСП2311';
    grp.dispatchEvent(new window.Event('input'));
    ob.querySelector('#mesh-ob-next').click();
    ob.querySelector('#mesh-ob-next').click();
    assert.equal(window.document.getElementById('mesh-onboarding-modal'), null);
    assert.deepEqual(Array.from(localStore.meshChromeCuratorGroups), ['ИСП2311']);

    // 3. HW templates panel add item
    window.document.getElementById('mesh-ai-launcher').click();
    window.document.getElementById('mesh-ai-hw-tpl-btn').click();
    const tplInput = window.document.getElementById('mesh-ai-hw-tpl-input');
    tplInput.value = 'Решить задачи 1-5';
    window.document.getElementById('mesh-ai-hw-tpl-add').click();
    assert.equal(localStore.meshHwTemplates[0], 'Решить задачи 1-5');

    // 4. Ollama fallback when LanguageModel is absent
    const aiInput = window.document.getElementById('mesh-ai-pop-input');
    aiInput.value = 'Сделай короткий вывод по тексту';
    window.document.getElementById('mesh-ai-pop-form').dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
    await new Promise(r => setTimeout(r, 40));
    assert.equal(ollamaReq.url, 'http://localhost:11434/api/generate');
    assert.equal(ollamaReq.body.model, 'qwen2.5:3b');
    assert.ok(window.document.getElementById('mesh-ai-pop-reply').textContent.includes('Ответ от локального Ollama'));
});

test('ktp.js: parses Excel/Word topic lists and fills inputs with startIndex & skipFilled', () => {
    const dom = new JSDOM(`<!doctype html><html><body>
        <input id="t1" type="text" value="Уже заполнено">
        <input id="t2" type="text" value="">
        <input id="t3" type="text" value="">
    </body></html>`, { url: 'https://school.mos.ru/spo/teacher/study-process/planning' });
    const { window } = dom;
    const { chrome } = makeChromeStub();

    runInDom('ktp.js', dom, { chrome });
    const topics = window.MeshKtpImport.parseKtpTopicsText('1. Введение в ООП\n2) Классы и объекты\n\n3\tНаследование');
    assert.deepEqual(Array.from(topics), ['Введение в ООП', 'Классы и объекты', 'Наследование']);

    const res = window.MeshKtpImport.applyKtpTopicsToInputs(topics, { startIndex: 0, skipFilled: true });
    assert.equal(res.filled, 2);
    assert.equal(res.skipped, 1);
    assert.equal(window.document.getElementById('t1').value, 'Уже заполнено');
    assert.equal(window.document.getElementById('t2').value, 'Введение в ООП');
    assert.equal(window.document.getElementById('t3').value, 'Классы и объекты');
});

test('popup.js: highlights active AI engine chip green (Gemini Nano vs Ollama)', async () => {
    const html = fs.readFileSync(path.join(root, 'popup.html'), 'utf8');

    // Case 1: Gemini Nano available -> #aiChipNano active, #aiChipOllama inactive
    const domNano = new JSDOM(html, { url: 'chrome-extension://qa/popup.html' });
    domNano.window.LanguageModel = { availability: async () => 'available' };
    const stubNano = makeChromeStub({ local: { meshOllamaConfig: { enabled: true, url: 'http://localhost:11434', model: 'qwen2.5:3b' } } });
    runInDom('popup.js', domNano, {
        chrome: stubNano.chrome,
        fetch: async (url) => url.includes('/api/tags') ? { ok: true, json: async () => ({}) } : { json: async () => ({ version: '3.9.0' }) },
        confirm: () => true,
        alert: () => {}
    });
    domNano.window.document.dispatchEvent(new domNano.window.Event('DOMContentLoaded'));
    await new Promise(r => setTimeout(r, 40));
    assert.equal(domNano.window.document.getElementById('aiChipNano').classList.contains('active'), true);
    assert.equal(domNano.window.document.getElementById('aiChipOllama').classList.contains('active'), false);

    // Case 2: No Nano, Ollama responds 200 -> #aiChipOllama active, #aiChipNano inactive
    const domOllama = new JSDOM(html, { url: 'chrome-extension://qa/popup.html' });
    const stubOllama = makeChromeStub({ local: { meshOllamaConfig: { enabled: true, url: 'http://localhost:11434', model: 'qwen2.5:3b' } } });
    runInDom('popup.js', domOllama, {
        chrome: stubOllama.chrome,
        fetch: async (url) => url.includes('/api/tags') ? { ok: true, json: async () => ({}) } : { json: async () => ({ version: '3.9.0' }) },
        confirm: () => true,
        alert: () => {}
    });
    domOllama.window.document.dispatchEvent(new domOllama.window.Event('DOMContentLoaded'));
    await new Promise(r => setTimeout(r, 40));
    assert.equal(domOllama.window.document.getElementById('aiChipNano').classList.contains('active'), false);
    assert.equal(domOllama.window.document.getElementById('aiChipOllama').classList.contains('active'), true);
});

test('task_center.js: header pill highlights green with Ollama when Nano is absent', async () => {
    const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'https://school.mos.ru/spo/journal' });
    const { window } = dom;
    const { chrome } = makeChromeStub({
        local: {
            meshOnboardingDone: true,
            meshOllamaConfig: { enabled: true, url: 'http://localhost:11434', model: 'qwen2.5:3b' }
        }
    });
    runInDom('task_center.js', dom, {
        chrome,
        requestAnimationFrame: (cb) => setTimeout(cb, 0),
        fetch: async (url) => url.includes('/api/tags') ? { ok: true, json: async () => ({}) } : { ok: false }
    });

    window.document.getElementById('mesh-ai-launcher').click();
    await new Promise(r => setTimeout(r, 40));
    const pill = window.document.getElementById('mesh-ai-engine-pill');
    assert.equal(pill.textContent, 'Ollama');
    assert.equal(pill.classList.contains('is-active'), true);
});

test('sidepanel_bridge.js: characteristic & memo templates follow real structure without college header/images', () => {
    const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'https://school.mos.ru/spo/journal' });
    const { window } = dom;
    const bridgeCtx = runInDom('sidepanel_bridge.js', dom, { chrome: makeChromeStub().chrome });
    const bridge = bridgeCtx.MeshChromeBridge;
    assert.ok(bridge.DOCUMENT_TEMPLATES.characteristic_general);
    assert.ok(bridge.DOCUMENT_TEMPLATES.characteristic_sp);
    assert.ok(bridge.DOCUMENT_TEMPLATES.memo_student);
    assert.ok(bridge.DOCUMENT_TEMPLATES.memo_group);

    const sampleData = {
        title: 'МДК.01.01 • ИСП2311',
        url: 'https://school.mos.ru/spo/journal',
        students: [{ name: 'Иванов Иван', avg: '4.14', marks: ['4', '4', '5'], nCount: 2, bCount: 1 }]
    };

    const charSp = bridge.buildCharacteristicPrompt(sampleData, 'Иванов Иван', {
        purpose: 'Для Совета профилактики (СП) / администрации',
        tags: ['Активный'],
        curatorGroups: ['ИСП2311']
    });
    assert.ok(charSp.includes('без шапки'));
    assert.ok(charSp.includes('ХАРАКТЕРИСТИКА'));
    assert.ok(charSp.includes('Иванов Иван'));
    assert.ok(!/Стальмаков|Колесова|КАИТ\s*№?\s*20|КАИТ/i.test(charSp));

    const charGen = bridge.buildCharacteristicPrompt(sampleData, 'Иванов Иван', {
        purpose: 'По месту требования (общая)',
        curatorGroups: ['ИСП2311']
    });
    assert.ok(charGen.includes('Дана **Иванов Иван**'));
    assert.ok(charGen.includes('без шапки'));

    const memoGroup = bridge.buildMemoPrompt(sampleData, { curatorGroups: ['ИСП2311'] });
    assert.ok(memoGroup.includes('СЛУЖЕБНАЯ ЗАПИСКА'));
    assert.ok(memoGroup.includes('без шапки'));
    assert.ok(memoGroup.includes('ИСП2311'));
});

test('task_center.js: background sync populates knowledge and enables characteristic/memo from any MESH page', async () => {
    const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'https://school.mos.ru/spo/teacher/account/schedule' });
    const { window } = dom;
    const { chrome, localStore } = makeChromeStub({
        local: {
            meshOnboardingDone: true,
            meshChromeCuratorGroups: ['ИСП2311'],
            meshOllamaConfig: { enabled: true, url: 'http://localhost:11434', model: 'qwen2.5:3b' },
            meshChromeKnowledge: {
                journals: {
                    j1: {
                        key: 'j1',
                        title: 'МДК.01.01 • ИСП2311',
                        group: 'ИСП2311',
                        updatedAt: Date.now() - 1000,
                        students: [{ name: 'Иванов Иван', avg: '3.40', marks: ['3', '4'], nCount: 4, bCount: 0 }]
                    },
                    j2: {
                        key: 'j2',
                        title: 'ОП.05 Веб-разработка • ИСП2311',
                        group: 'ИСП2311',
                        updatedAt: Date.now(),
                        students: [{ name: 'Иванов Иван', avg: '4.20', marks: ['4', '5'], nCount: 1, bCount: 0 }]
                    },
                    j3: {
                        key: 'j3',
                        title: 'Информатика • ПК-11',
                        group: 'ПК-11',
                        updatedAt: Date.now(),
                        students: [{ name: 'Смирнова Анна', avg: '4.90', marks: ['5', '5'], nCount: 0, bCount: 0 }]
                    }
                },
                apiGroups: {}
            }
        }
    });

    let lastOllamaPrompt = '';
    const bridgeCtx = runInDom('sidepanel_bridge.js', dom, { chrome });
    window.MeshChromeBridge = bridgeCtx.MeshChromeBridge;
    window.MeshChromeBridge.fetchGroupDataFromMeshApi = async (groupName) => ({
        found: true,
        groupName,
        subjects: ['Информатика'],
        students: [
            { name: 'Иванов Иван', avg: '3.40', marks: ['3', '4'], nCount: 4, bCount: 0 },
            { name: 'Петров Пётр', avg: '4.80', marks: ['5', '5'], nCount: 0, bCount: 0 }
        ],
        todayAbsences: []
    });

    runInDom('task_center.js', dom, {
        chrome,
        requestAnimationFrame: (cb) => setTimeout(cb, 0),
        fetch: async (url, opts) => {
            if (url.includes('/api/tags')) return { ok: true, json: async () => ({}) };
            if (url.includes('/api/generate')) {
                lastOllamaPrompt = JSON.parse(opts.body).prompt;
                return { ok: true, json: async () => ({ response: 'СЛУЖЕБНАЯ ЗАПИСКА\nГотово.' }) };
            }
            return { ok: false };
        }
    });

    const synced = await window.MeshTasks.syncKnowledgeNow();
    assert.equal(synced, true);
    assert.ok(localStore.meshChromeKnowledge?.apiGroups?.['ИСП2311']);
    assert.ok(localStore.meshChromeKnowledge?.lastBgSyncAt > 0);

    // 1. Open Ask popover on /schedule -> click Служебная -> opens doc picker with search
    window.document.getElementById('mesh-ai-launcher').click();
    await new Promise(r => setTimeout(r, 40));
    const memoBtn = Array.from(window.document.querySelectorAll('#mesh-ai-quick-grid button')).find(b => b.textContent.includes('Служебная'));
    assert.ok(memoBtn);
    memoBtn.click();
    await new Promise(r => setTimeout(r, 40));

    const picker = window.document.getElementById('mesh-ai-doc-picker');
    const search = window.document.getElementById('mesh-ai-doc-search');
    const list = window.document.getElementById('mesh-ai-doc-list');
    assert.equal(picker.hidden, false);

    // Search filters students across curator and teaching journals
    search.value = 'Иванов';
    search.dispatchEvent(new window.Event('input'));
    const itemsText = Array.from(list.querySelectorAll('.mesh-ai-doc-option')).map(b => b.textContent);
    assert.ok(itemsText.some(t => t.includes('Иванов Иван')));
    assert.ok(!itemsText.some(t => t.includes('Смирнова Анна')));

    // Click student -> prompt aggregates data from ALL journals of Ivanov
    const ivanovBtn = Array.from(list.querySelectorAll('.mesh-ai-doc-option')).find(b => b.textContent.includes('Иванов Иван'));
    ivanovBtn.click();
    await new Promise(r => setTimeout(r, 50));
    assert.equal(picker.hidden, true);
    assert.ok(lastOllamaPrompt.includes('Иванов Иван'));
    assert.ok(lastOllamaPrompt.includes('МДК.01.01'));
    assert.ok(lastOllamaPrompt.includes('ОП.05 Веб-разработка'));
    assert.ok(lastOllamaPrompt.includes('СЛУЖЕБНАЯ ЗАПИСКА'));

    // 2. Characteristic for a student from a teaching group (ПК-11)
    window.document.getElementById('mesh-ai-actions-toggle').click();
    const charBtn = Array.from(window.document.querySelectorAll('#mesh-ai-quick-grid button')).find(b => b.textContent.includes('Характеристика'));
    charBtn.click();
    await new Promise(r => setTimeout(r, 40));
    search.value = 'ПК-11';
    search.dispatchEvent(new window.Event('input'));
    const smirnovaBtn = Array.from(list.querySelectorAll('.mesh-ai-doc-option')).find(b => b.textContent.includes('Смирнова Анна'));
    assert.ok(smirnovaBtn);
    smirnovaBtn.click();
    assert.equal(window.document.getElementById('mesh-ai-char-panel').hidden, false);
    window.document.getElementById('mesh-ai-char-run').click();
    await new Promise(r => setTimeout(r, 50));
    assert.ok(lastOllamaPrompt.includes('Смирнова Анна'));
    assert.ok(lastOllamaPrompt.includes('ПК-11'));
});
