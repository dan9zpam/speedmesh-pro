const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');

const source = fs.readFileSync(path.join(__dirname, '../sticky_avg.js'), 'utf8');

function mockRect(el, left, width) {
    el.getBoundingClientRect = () => ({
        left,
        right: left + width,
        top: 0,
        bottom: 32,
        width,
        height: 32
    });
}

function runStickyEnv(html, setupRects, initialStickyMode = true) {
    const dom = new JSDOM(`<!DOCTYPE html><html><body>${html}</body></html>`, {
        url: 'https://school.mos.ru/spo/teacher/study-process/journal/my/566120'
    });
    const { window } = dom;
    const messageListeners = [];

    setupRects(window.document);

    const chrome = {
        storage: {
            sync: {
                get: (keys, cb) => cb({ stickyMode: initialStickyMode })
            }
        },
        runtime: {
            onMessage: {
                addListener: (fn) => messageListeners.push(fn)
            }
        }
    };

    vm.runInNewContext(source, {
        window,
        document: window.document,
        chrome,
        console,
        setTimeout: (fn) => fn()
    });

    return {
        dom,
        document: window.document,
        dispatchReady: () => window.document.dispatchEvent(new window.Event('SpeedmeshDOMReady')),
        sendMessage: (msg) => messageListeners.forEach(fn => fn(msg))
    };
}

test('SPO journal pins only rightmost summary column and ignores per-topic average columns', () => {
    const html = `
        <table role="grid" id="journal">
            <thead>
                <tr>
                    <th rowspan="2" id="th-student" class="ant-table-cell-fix-left">Список студентов</th>
                    <th colspan="3" id="th-topic-1">Циклические алгоритмы</th>
                    <th colspan="3" id="th-topic-2">Разработка модулей</th>
                    <th colspan="3" id="th-topic-3">Широтно-импульсная модуляция</th>
                    <th rowspan="2" id="th-final-avg">Ср.</th>
                </tr>
                <tr>
                    <th id="th-l1">17 ЦДЗ</th>
                    <th id="th-l2">17 ЦДЗ</th>
                    <th id="th-t1-avg">по теме ср. балл</th>
                    <th id="th-l3">22 ЦДЗ</th>
                    <th id="th-l4">22 ЦДЗ</th>
                    <th id="th-t2-avg">по теме ср. балл</th>
                    <th id="th-l5">8 УО</th>
                    <th id="th-l6">8 УО</th>
                    <th id="th-t3-avg">по теме ср. балл</th>
                </tr>
            </thead>
            <tbody>
                <tr id="row-1">
                    <td id="td-student" class="ant-table-cell-fix-left">1 Анискин Никита</td>
                    <td id="td-1">5</td>
                    <td id="td-2">5</td>
                    <td id="td-t1-avg">5,00</td>
                    <td id="td-3">5</td>
                    <td id="td-4"></td>
                    <td id="td-t2-avg">5,00</td>
                    <td id="td-5">5</td>
                    <td id="td-6"></td>
                    <td id="td-t3-avg">5,00</td>
                    <td id="td-final-avg">4,3</td>
                </tr>
            </tbody>
        </table>
    `;

    const env = runStickyEnv(html, (doc) => {
        mockRect(doc.getElementById('journal'), 0, 900);
        mockRect(doc.getElementById('th-student'), 0, 200);
        mockRect(doc.getElementById('th-topic-1'), 200, 180);
        mockRect(doc.getElementById('th-topic-2'), 380, 180);
        mockRect(doc.getElementById('th-topic-3'), 560, 180);

        mockRect(doc.getElementById('th-l1'), 200, 50);
        mockRect(doc.getElementById('th-l2'), 250, 50);
        mockRect(doc.getElementById('th-t1-avg'), 300, 80);

        mockRect(doc.getElementById('th-l3'), 380, 50);
        mockRect(doc.getElementById('th-l4'), 430, 50);
        mockRect(doc.getElementById('th-t2-avg'), 480, 80);

        mockRect(doc.getElementById('th-l5'), 560, 50);
        mockRect(doc.getElementById('th-l6'), 610, 50);
        mockRect(doc.getElementById('th-t3-avg'), 660, 80);

        mockRect(doc.getElementById('th-final-avg'), 740, 60);
    });

    const { document } = env;

    // Только крайняя правая колонка "Ср." приклеена
    assert.equal(document.getElementById('th-final-avg').dataset.meshSticky, 'true');
    assert.equal(document.getElementById('th-final-avg').style.right, '0px');
    assert.equal(document.getElementById('th-final-avg').style.zIndex, '4');

    assert.equal(document.getElementById('td-final-avg').dataset.meshSticky, 'true');
    assert.equal(document.getElementById('td-final-avg').style.right, '0px');
    assert.equal(document.getElementById('td-final-avg').style.zIndex, '2');

    // Ни одна промежуточная "по теме ср. балл" и колонка студентов не приклеены
    for (const id of ['th-t1-avg', 'th-t2-avg', 'th-t3-avg', 'td-t1-avg', 'td-t2-avg', 'td-t3-avg', 'td-student', 'th-student', 'td-5', 'td-6']) {
        assert.equal(document.getElementById(id).dataset.meshSticky, undefined, `${id} should not be sticky`);
    }

    // Повторный пересчёт на SpeedmeshDOMReady сохраняет корректное состояние
    env.dispatchReady();
    assert.equal(document.querySelectorAll('[data-mesh-sticky="true"]').length, 2);

    // Выключение stickyMode очищает стили
    env.sendMessage({ action: 'updateSettings', settings: { stickyMode: false } });
    assert.equal(document.querySelectorAll('[data-mesh-sticky="true"]').length, 0);
    assert.equal(document.getElementById('td-final-avg').style.position, '');

    env.dom.window.close();
});

test('pins contiguous rightmost summary columns and ignores plain dates or latin letters in titles', () => {
    const html = `
        <table role="grid" id="journal">
            <thead>
                <tr>
                    <th id="th-student">Список</th>
                    <th id="th-date">17</th>
                    <th id="th-latin">Visual Studio</th>
                    <th id="th-sr">Ср.</th>
                    <th id="th-period">II</th>
                    <th id="th-final">Итог</th>
                </tr>
            </thead>
            <tbody>
                <tr>
                    <td id="td-student">Иванов</td>
                    <td id="td-date">5</td>
                    <td id="td-latin">4</td>
                    <td id="td-sr">4,5</td>
                    <td id="td-period">5</td>
                    <td id="td-final">5</td>
                </tr>
            </tbody>
        </table>
    `;

    const env = runStickyEnv(html, (doc) => {
        mockRect(doc.getElementById('journal'), 0, 1000);
        mockRect(doc.getElementById('th-student'), 0, 200);
        mockRect(doc.getElementById('th-date'), 200, 50);
        mockRect(doc.getElementById('th-latin'), 250, 100);
        mockRect(doc.getElementById('th-sr'), 350, 50);
        mockRect(doc.getElementById('th-period'), 400, 50);
        mockRect(doc.getElementById('th-final'), 450, 60);
    });

    const { document } = env;

    assert.equal(document.getElementById('td-final').dataset.meshSticky, 'true');
    assert.equal(document.getElementById('td-final').style.right, '0px');

    assert.equal(document.getElementById('td-period').dataset.meshSticky, 'true');
    assert.equal(document.getElementById('td-period').style.right, '60px');

    assert.equal(document.getElementById('td-sr').dataset.meshSticky, 'true');
    assert.equal(document.getElementById('td-sr').style.right, '110px');

    assert.equal(document.getElementById('td-latin').dataset.meshSticky, undefined);
    assert.equal(document.getElementById('td-date').dataset.meshSticky, undefined);
    assert.equal(document.getElementById('td-student').dataset.meshSticky, undefined);

    env.dom.window.close();
});

test('Shift+Wheel scrolls overflowing journal table horizontally without hijacking vertical or trackpad scroll', () => {
    const html = `
        <div id="scroll-box" class="ant-table-content" style="overflow-x: auto; width: 400px;">
            <table role="grid" id="journal">
                <tbody><tr><td id="cell">5</td></tr></tbody>
            </table>
        </div>
    `;
    const env = runStickyEnv(html, (doc) => {
        const box = doc.getElementById('scroll-box');
        Object.defineProperty(box, 'scrollWidth', { value: 1200, configurable: true });
        Object.defineProperty(box, 'clientWidth', { value: 400, configurable: true });
        box.scrollLeft = 100;
    });

    const box = env.document.getElementById('scroll-box');
    const cell = env.document.getElementById('cell');

    // 1. Shift+Wheel (deltaY=120, deltaX=0) scrolls horizontally and prevents default
    const shiftWheel = new env.dom.window.WheelEvent('wheel', {
        deltaY: 120, deltaX: 0, shiftKey: true, bubbles: true, cancelable: true
    });
    const notCancelled = cell.dispatchEvent(shiftWheel);
    assert.equal(box.scrollLeft, 220);
    assert.equal(notCancelled, false);

    // 2. Normal vertical wheel (shiftKey=false) does NOT touch scrollLeft or cancel
    const vertWheel = new env.dom.window.WheelEvent('wheel', {
        deltaY: 120, deltaX: 0, shiftKey: false, bubbles: true, cancelable: true
    });
    const vertNotCancelled = cell.dispatchEvent(vertWheel);
    assert.equal(box.scrollLeft, 220);
    assert.equal(vertNotCancelled, true);

    // 3. Trackpad horizontal scroll (deltaX!=0) is left native
    const trackpadWheel = new env.dom.window.WheelEvent('wheel', {
        deltaY: 10, deltaX: 50, shiftKey: true, bubbles: true, cancelable: true
    });
    const tpNotCancelled = cell.dispatchEvent(trackpadWheel);
    assert.equal(box.scrollLeft, 220);
    assert.equal(tpNotCancelled, true);

    env.dom.window.close();
});

test('plain MESH SPO journal table gets gray classic scrollbar override without floating red bar and caches sticky signature', () => {
    const html = `
        <div id="mesh-scroll-box" class="mzcMnRAIAq9de9L3lG6M" style="overflow-x: auto; width: 600px;">
            <table id="plain-journal">
                <thead><tr><th id="th-1">1</th><th id="th-2">Ср.</th></tr></thead>
                <tbody><tr><td id="td-1">5</td><td id="td-2">5,00</td></tr></tbody>
            </table>
        </div>
    `;
    let rectCalls = 0;
    const env = runStickyEnv(html, (doc) => {
        const box = doc.getElementById('mesh-scroll-box');
        Object.defineProperty(box, 'scrollWidth', { value: 1800, configurable: true });
        Object.defineProperty(box, 'clientWidth', { value: 600, configurable: true });
        mockRect(box, 320, 600);
        box.scrollLeft = 0;
        const th1 = doc.getElementById('th-1');
        const th2 = doc.getElementById('th-2');
        th1.getBoundingClientRect = () => { rectCalls++; return { left: 0, right: 50, top: 0, bottom: 32, width: 50, height: 32 }; };
        th2.getBoundingClientRect = () => { rectCalls++; return { left: 50, right: 100, top: 0, bottom: 32, width: 50, height: 32 }; };
        mockRect(doc.getElementById('plain-journal'), 0, 600);
    });

    const box = env.document.getElementById('mesh-scroll-box');
    const styleEl = env.document.getElementById('mesh-journal-scroll-style');

    assert.equal(box.dataset.meshJournalScroll, '1');
    assert.ok(styleEl && styleEl.textContent.includes('scrollbar-width: auto !important'));
    assert.ok(styleEl.textContent.includes('scrollbar-color: auto !important'));
    assert.ok(styleEl.textContent.includes('rgba(148, 163, 184, 0.65)'));
    assert.equal(env.document.getElementById('mesh-journal-hbar'), null);

    // Sticky signature cache skips redundant getBoundingClientRect loops on repeated SpeedmeshDOMReady
    const callsAfterInit = rectCalls;
    env.dispatchReady();
    assert.equal(rectCalls, callsAfterInit);

    env.dom.window.close();
});
