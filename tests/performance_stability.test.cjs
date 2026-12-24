const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');

function makeChromeStub(syncData = {}) {
    return {
        storage: {
            sync: { get: (_keys, cb) => cb?.({ ...syncData }), set: (_d, cb) => cb?.() },
            local: { get: (_keys, cb) => cb?.({}), set: (_d, cb) => cb?.() },
            onChanged: { addListener: () => {} }
        },
        runtime: {
            getURL: file => 'chrome-extension://test/' + file,
            getManifest: () => ({ version: '3.9.0' }),
            onMessage: { addListener: () => {} },
            sendMessage: async () => ({ ok: true })
        }
    };
}

test('absences.js: highlightAbsenceRiskRows resolves split-table rows in O(N) via diffing without redundant mutations', (t) => {
    const dom = new JSDOM(`<!doctype html><html><body>
        <table><tbody>
            <tr data-row-key="k1"><td id="name-1" title="Студент Иванов"><span title="Иванов И.">Иванов И.</span></td></tr>
        </tbody></table>
        <table><tbody>
            <tr data-row-key="k1" id="marks-row">
                <td data-test-component="markCell-1_1">н</td>
                <td data-test-component="markCell-1_2">н</td>
                <td data-test-component="markCell-1_3">н</td>
                <td data-test-component="markCell-1_4"><span>5</span></td>
            </tr>
        </tbody></table>
    </body></html>`, { url: 'https://school.mos.ru/spo/journal', runScripts: 'outside-only' });
    const w = dom.window;
    t.after(() => w.close());
    w.chrome = makeChromeStub({ calcAttendance: true });
    w.eval(fs.readFileSync(path.join(__dirname, '../absences.js'), 'utf8'));

    w.document.dispatchEvent(new w.Event('SpeedmeshDOMReady'));
    const nameCell = w.document.getElementById('name-1');
    assert.equal(nameCell.classList.contains('mesh-absence-risk-cell'), true);
    assert.equal(nameCell.dataset.absenceRiskHours, '6');

    // Re-running on unchanged DOM must keep class without clearing/toggling
    const origRemove = nameCell.classList.remove.bind(nameCell.classList);
    let removeCalls = 0;
    nameCell.classList.remove = (...args) => { removeCalls++; return origRemove(...args); };
    w.MeshAbsencesStats.highlightAbsenceRiskRows();
    assert.equal(removeCalls, 0);
    assert.equal(nameCell.classList.contains('mesh-absence-risk-cell'), true);

    // Changing marks so student leaves red zone removes highlight and restores original title
    w.document.querySelectorAll('#marks-row td').forEach(td => { td.textContent = '5'; });
    w.MeshAbsencesStats.highlightAbsenceRiskRows();
    assert.equal(nameCell.classList.contains('mesh-absence-risk-cell'), false);
    assert.equal(nameCell.dataset.absenceRiskHours, undefined);
    assert.equal(nameCell.title, 'Студент Иванов');
});

test('content.js: colorizeAverageGrades fast-path skips non-average cells and cleans up when value changes', (t) => {
    const dom = new JSDOM(`<!doctype html><html><body>
        <table>
            <thead><tr><td id="date-th">3.11</td></tr></thead>
            <tbody>
                <tr>
                    <td id="name-td">Иванов Иван</td>
                    <td id="empty-td"></td>
                    <td id="avg-td"><div><span>4,75</span></div></td>
                </tr>
            </tbody>
        </table>
    </body></html>`, { url: 'https://school.mos.ru/spo/journal', runScripts: 'outside-only' });
    const w = dom.window;
    t.after(() => w.close());
    w.HTMLElement.prototype.scrollIntoView = () => {};
    w.chrome = makeChromeStub({ highlightGrades: true, autoGrader: true });
    w.eval(fs.readFileSync(path.join(__dirname, '../content.js'), 'utf8'));

    const avgTd = w.document.getElementById('avg-td');
    const emptyTd = w.document.getElementById('empty-td');
    const dateTh = w.document.getElementById('date-th');
    w.eval('colorizeAverageGrades()');
    assert.equal(avgTd.dataset.meshColored, '4,75');
    assert.equal(emptyTd.dataset.meshColored, undefined);
    assert.equal(dateTh.dataset.meshColored, undefined);

    avgTd.querySelector('span').textContent = '5';
    w.eval('colorizeAverageGrades()');
    assert.equal(avgTd.dataset.meshColored, undefined);
    assert.equal(avgTd.style.getPropertyValue('--mesh-avg-color'), '');
});

test('themes.js: skips SVG elements and sub-paths during adaptive dark theme scan', async (t) => {
    const dom = new JSDOM(`<!doctype html><html><body>
        <div id="card" style="background: rgb(255, 255, 255); color: rgb(20, 20, 20);">
            <svg id="icon" width="24" height="24"><g id="g1"><path id="p1" d="M0 0h10v10z" fill="#111"/></g></svg>
            <span id="lbl" style="color: rgb(20, 20, 20);">Текст</span>
        </div>
    </body></html>`, { url: 'https://school.mos.ru/spo/journal', runScripts: 'outside-only' });
    const w = dom.window;
    t.after(() => w.close());
    w.chrome = makeChromeStub({ activeTheme: 'dark' });
    w.eval(fs.readFileSync(path.join(__dirname, '../themes.js'), 'utf8'));
    await new Promise(r => setTimeout(r, 30));

    assert.equal(w.document.getElementById('card').getAttribute('data-mesh-dark-bg'), 'surface');
    assert.equal(w.document.getElementById('icon').hasAttribute('data-mesh-dark-bg'), false);
    assert.equal(w.document.getElementById('g1').hasAttribute('data-mesh-dark-text'), false);
    assert.equal(w.document.getElementById('p1').hasAttribute('data-mesh-dark-text'), false);
});

test('task_center.js: Ask window does not pull cached group student dropdown on /schedule page', async (t) => {
    const dom = new JSDOM('<!doctype html><html><body></body></html>', {
        url: 'https://school.mos.ru/spo/teacher/account/schedule',
        runScripts: 'outside-only'
    });
    const w = dom.window;
    t.after(() => w.close());
    w.HTMLElement.prototype.scrollIntoView = () => {};
    const localData = {
        meshChromeKnowledge: {
            journals: {
                j1: {
                    key: 'j1',
                    title: 'ИС-21',
                    group: 'ИС-21',
                    students: [{ name: 'Иванов Иван', avg: '4.50' }],
                    updatedAt: Date.now()
                }
            }
        }
    };
    w.chrome = {
        storage: {
            sync: { get: (_k, cb) => cb?.({}) },
            local: {
                get: (_k, cb) => cb?.(localData),
                set: (_d, cb) => cb?.()
            },
            onChanged: { addListener: () => {} }
        },
        runtime: { getURL: f => f, onMessage: { addListener: () => {} } }
    };
    w.MeshChromeBridge = {
        extractPageContext: () => ({ title: 'Расписание', url: w.location.href, students: [] }),
        detectIntent: () => 'free',
        mergeCuratorGroups: () => [],
        extractGroupMentions: () => []
    };

    w.eval(fs.readFileSync(path.join(__dirname, '../task_center.js'), 'utf8'));
    w.document.querySelector('#mesh-ai-launcher').click();
    await new Promise(r => setTimeout(r, 20));

    const select = w.document.querySelector('#mesh-ai-student');
    if (select) {
        assert.equal(select.hidden, true);
        assert.equal(select.options.length, 1);
    }
    const ctxText = w.document.querySelector('#mesh-ai-context-text')?.textContent || '';
    assert.ok(ctxText.includes('Расписание'));
});
