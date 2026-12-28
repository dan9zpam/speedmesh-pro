const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');

const root = path.resolve(__dirname, '..');

function makeChromeStub(overrides = {}) {
    const syncStore = { ...(overrides.sync || {}) };
    const localStore = { ...(overrides.local || {}) };
    const messageListeners = [];
    const storageListeners = [];
    return {
        messageListeners,
        storageListeners,
        chrome: {
            storage: {
                sync: {
                    get: (keys, cb) => cb?.({ ...syncStore }),
                    set: (data, cb) => { Object.assign(syncStore, data); cb?.(); },
                    clear: async () => { Object.keys(syncStore).forEach(k => delete syncStore[k]); }
                },
                local: {
                    get: (keys, cb) => cb?.({ ...localStore }),
                    set: (data, cb) => { Object.assign(localStore, data); cb?.(); },
                    remove: (keys, cb) => {
                        (Array.isArray(keys) ? keys : [keys]).forEach(k => delete localStore[k]);
                        cb?.();
                    },
                    clear: async () => { Object.keys(localStore).forEach(k => delete localStore[k]); }
                },
                onChanged: {
                    addListener: (fn) => storageListeners.push(fn)
                }
            },
            runtime: {
                id: 'qa-stress',
                getURL: (file) => '/' + file,
                getManifest: () => ({ version: '3.9.0' }),
                onMessage: { addListener: (fn) => messageListeners.push(fn) },
                sendMessage: async (msg) => {
                    if (overrides.onSendMessage) return overrides.onSendMessage(msg);
                    return { ok: true, hours: 24, nextAt: Date.now() + 3600000, settings: { enabled: false, groupName: '', minutes: 5 }, state: {} };
                }
            },
            tabs: {
                query: (q, cb) => cb?.([]),
                create: () => {},
                reload: () => {},
                sendMessage: async () => {}
            }
        }
    };
}

function runScript(relPath, dom, extraCtx = {}) {
    const code = fs.readFileSync(path.join(root, relPath), 'utf8');
    const ctx = {
        window: dom.window,
        document: dom.window.document,
        navigator: dom.window.navigator,
        location: dom.window.location,
        history: dom.window.history,
        console: { log: () => {}, warn: () => {}, error: () => {} },
        setTimeout: globalThis.setTimeout,
        clearTimeout: globalThis.clearTimeout,
        setInterval: extraCtx.setInterval || (() => 1),
        clearInterval: extraCtx.clearInterval || (() => {}),
        getComputedStyle: dom.window.getComputedStyle.bind(dom.window),
        Event: dom.window.Event,
        MouseEvent: dom.window.MouseEvent,
        KeyboardEvent: dom.window.KeyboardEvent,
        CSS: dom.window.CSS,
        ...extraCtx
    };
    vm.runInNewContext(code, ctx);
    return ctx;
}

test('window_manager: collapse -> drag -> expand preserves position, cursor resets, drag suppresses click, narrow viewport stays >= 0', () => {
    const dom = new JSDOM('<!doctype html><html><body><div id="panel" style="position:fixed;left:300px;top:300px;width:120px;height:60px;cursor:pointer;"><span>body</span></div></body></html>', {
        url: 'https://school.mos.ru/spo/journal'
    });
    const { window } = dom;
    Object.defineProperty(window, 'innerWidth', { value: 100, configurable: true });
    Object.defineProperty(window, 'innerHeight', { value: 100, configurable: true });

    runScript('window_manager.js', dom);
    const panel = window.document.getElementById('panel');
    Object.defineProperty(panel, 'offsetWidth', { value: 200, configurable: true });
    Object.defineProperty(panel, 'offsetHeight', { value: 150, configurable: true });
    panel.getBoundingClientRect = () => ({ left: parseFloat(panel.style.left) || 300, top: parseFloat(panel.style.top) || 300, width: 120, height: 60 });

    let clicked = 0;
    panel.addEventListener('click', () => { clicked++; });

    window.makeMeshDraggable(panel, '⚙️');
    const handle = panel.lastElementChild;

    // 1. Collapse
    handle.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
    assert.equal(panel.style.width, '45px');

    // 2. Drag while collapsed on narrow viewport (should clamp to >= 0, not negative)
    panel.dispatchEvent(new window.MouseEvent('mousedown', { bubbles: true, clientX: 10, clientY: 10 }));
    window.document.dispatchEvent(new window.MouseEvent('mousemove', { bubbles: true, clientX: 40, clientY: 40 }));
    window.document.dispatchEvent(new window.MouseEvent('mouseup', { bubbles: true }));

    assert.equal(panel.style.left, '0px');
    assert.equal(panel.style.top, '0px');
    assert.equal(panel.style.cursor, 'pointer');

    // Drag must suppress the subsequent click
    panel.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
    assert.equal(clicked, 0);

    // 3. Expand -> must keep dragged position (0px, 0px), not teleport back to 300px
    handle.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
    assert.equal(panel.style.left, '0px');
    assert.equal(panel.style.top, '0px');
});

test('randomizer: special chars in data-row-key, XSS in student name, and post-drag click suppression', () => {
    const dom = new JSDOM(`<!doctype html><html><body>
        <table><tbody>
            <tr data-row-key='row"with[special]chars'><td>Иванов <img src=x onerror=alert(1)> Петр</td><td>4.55</td></tr>
        </tbody></table>
    </body></html>`, { url: 'https://school.mos.ru/spo/journal' });
    const { window } = dom;
    const { chrome } = makeChromeStub();

    runScript('randomizer.js', dom, { chrome });
    window.document.dispatchEvent(new window.Event('SpeedmeshDOMReady'));

    const btn = window.document.getElementById('mesh-randomizer-btn');
    assert.ok(btn, 'Randomizer button created');

    const td = window.document.querySelector('td');
    td.scrollIntoView = () => {};
    Object.defineProperty(td, 'innerText', { get: () => td.textContent, configurable: true });

    // Clicking right after drag must be ignored
    btn.dataset.meshDraggedAt = String(Date.now());
    btn.click();
    assert.equal(window.document.querySelectorAll('.mesh-highlight-winner').length, 0);

    // Normal click works without throwing on special rowKey and escapes HTML in name
    btn.dataset.meshDraggedAt = '0';
    btn.click();
    const textSpan = window.document.getElementById('mesh-randomizer-text');
    assert.equal(textSpan.querySelectorAll('img').length, 0, 'No injected img tag in randomizer');
    assert.ok(textSpan.textContent.includes('Иванов'), 'Student name rendered as text');
    assert.ok(window.document.querySelectorAll('.mesh-highlight-winner').length > 0);
});

test('calculator: ignores out-of-range numbers, uses live cell text, parses "5 4" as weight 2, respects scrollX', () => {
    const dom = new JSDOM(`<!doctype html><html><body>
        <table><tbody>
            <tr>
                <td data-test-component="markCell-1">5 4</td>
                <td id="avg">3.50</td>
                <td id="bad-zero">0.00</td>
                <td id="bad-high">9.99</td>
            </tr>
        </tbody></table>
    </body></html>`, { url: 'https://school.mos.ru/spo/journal' });
    const { window } = dom;
    const { chrome } = makeChromeStub();

    runScript('calculator.js', dom, { chrome });
    window.document.dispatchEvent(new window.Event('SpeedmeshDOMReady'));

    const avgCell = window.document.getElementById('avg');
    const badZero = window.document.getElementById('bad-zero');
    const badHigh = window.document.getElementById('bad-high');

    assert.equal(avgCell.dataset.calcAttached, 'true');
    assert.equal(badZero.dataset.calcAttached, undefined);
    assert.equal(badHigh.dataset.calcAttached, undefined);

    Object.defineProperty(window, 'scrollX', { value: 500, configurable: true });
    Object.defineProperty(window, 'innerWidth', { value: 800, configurable: true });
    avgCell.getBoundingClientRect = () => ({ left: 20, right: 60, top: 100, bottom: 120, width: 40, height: 20 });

    // Mutate cell text after attachListeners
    avgCell.textContent = '3.60';
    avgCell.dispatchEvent(new window.MouseEvent('mouseenter', { bubbles: true }));

    const tooltip = window.document.getElementById('mesh-grade-calculator');
    assert.ok(tooltip.textContent.includes('Учтенный вес оценок: 2'), 'Two marks "5 4" must have weight 2, not 4');
    assert.ok(tooltip.textContent.includes('До твердой "5"'), 'Must recalculate using updated 3.60, not stale 3.50');
    assert.ok(parseFloat(tooltip.style.left) >= 520, 'Tooltip left must stay >= scrollX + 20');
});

test('timer: click keeps dock, invalid custom schedule ignored, safe updateSettings, top-edge flips settings panel, Escape closes', async () => {
    let intervalFn = null;
    const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'https://school.mos.ru/spo/journal' });
    const { window } = dom;
    const { chrome, messageListeners } = makeChromeStub({
        sync: {
            timerMode: true,
            customBellsText: '99:99 - 00:00\n12:00 - 10:00\n09:00 - 09:45'
        }
    });

    runScript('timer.js', dom, {
        chrome,
        setInterval: (fn) => { intervalFn = fn; return 1; }
    });
    assert.ok(intervalFn, 'Timer interval registered');
    intervalFn();
    await new Promise(r => setTimeout(r, 120));

    const dock = window.document.getElementById('mesh-bottom-dock');
    const card = window.document.getElementById('mesh-timer-card');
    assert.equal(card.parentElement, dock);

    // Mousedown + mouseup without moving (>4px) must keep card inside dock
    card.dispatchEvent(new window.MouseEvent('mousedown', { bubbles: true, clientX: 50, clientY: 50 }));
    window.document.dispatchEvent(new window.MouseEvent('mouseup', { bubbles: true }));
    assert.equal(card.parentElement, dock);

    // updateSettings without settings field must not throw
    assert.doesNotThrow(() => messageListeners.forEach(fn => fn({ action: 'updateSettings' })));

    // Settings panel near top edge opens downward and closes on Escape
    card.getBoundingClientRect = () => ({ left: 100, top: 20, right: 200, bottom: 50, width: 100, height: 30 });
    const settingsBtn = window.document.getElementById('mesh-timer-settings-btn');
    const settingsPanel = window.document.getElementById('mesh-timer-settings-panel');
    settingsBtn.click();
    assert.equal(settingsPanel.style.display, 'flex');
    assert.equal(settingsPanel.style.top, '110%');

    window.document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    assert.equal(settingsPanel.style.display, 'none');
});

test('popup: showToast escapes HTML, renderCleanup handles missing nextAt, renderMonitor handles undefined count', async () => {
    const html = fs.readFileSync(path.join(root, 'popup.html'), 'utf8');
    const dom = new JSDOM(html, { url: 'chrome-extension://qa/popup.html' });
    const { window } = dom;

    const { chrome } = makeChromeStub({
        onSendMessage: async (msg) => {
            if (msg.action === 'getAbsenceMonitor') {
                return { ok: true, settings: { enabled: true, groupName: 'ИСП2311', minutes: 5 }, state: { checkedAt: Date.now() } };
            }
            if (msg.action === 'getCookieCleanup') {
                return { ok: true, hours: 24, deferred: false, nextAt: undefined, last: null };
            }
            return { ok: true };
        }
    });

    runScript('popup.js', dom, {
        chrome,
        fetch: async () => ({ json: async () => ({ version: '3.9.0' }) }),
        confirm: () => true,
        alert: () => {}
    });
    window.document.dispatchEvent(new window.Event('DOMContentLoaded'));
    await new Promise(r => setTimeout(r, 30));

    const monitorStatus = window.document.getElementById('absenceMonitorStatus').textContent;
    assert.ok(monitorStatus.includes('Сегодня «н»: 0.'), `Unexpected monitorStatus: ${monitorStatus}`);
    assert.ok(!monitorStatus.includes('undefined'));

    const cleanupStatus = window.document.getElementById('cookieCleanupStatus').textContent;
    assert.ok(!cleanupStatus.includes('Invalid Date'), `Unexpected Invalid Date in: ${cleanupStatus}`);

    // Trigger toast via theme select and verify textContent (no HTML injection)
    const meshTheme = window.document.getElementById('meshTheme');
    meshTheme.dispatchEvent(new window.Event('change'));
    const toast = window.document.getElementById('toast');
    assert.equal(toast.querySelectorAll('*').length, 0);
});

test('content.js buildChart: escapes HTML in student names, prevents duplicate modals, closes on Escape, handles clipboard rejection', async () => {
    const dom = new JSDOM(`<!doctype html><html><body>
        <table><tbody>
            <tr>
                <td><span title="Сидоров <img src=x onerror=alert(1)>">Сидоров</span></td>
                <td data-test-component="markCell-1"><span>5</span></td>
            </tr>
        </tbody></table>
    </body></html>`, { url: 'https://school.mos.ru/spo/journal' });
    const { window } = dom;
    const { chrome, messageListeners } = makeChromeStub();

    Object.defineProperty(window.navigator, 'clipboard', {
        value: { writeText: () => Promise.reject(new Error('Clipboard denied')) },
        configurable: true
    });

    runScript('content.js', dom, {
        chrome,
        MutationObserver: window.MutationObserver,
        alert: () => {},
        confirm: () => true
    });

    messageListeners.forEach(fn => fn({ action: 'buildChart' }));
    messageListeners.forEach(fn => fn({ action: 'buildChart' }));

    const modals = window.document.querySelectorAll('#speedmesh-chart-modal');
    assert.equal(modals.length, 1, 'Must not create duplicate chart modals');
    assert.equal(modals[0].querySelectorAll('img').length, 0, 'Student name HTML must be escaped');
    assert.ok(modals[0].textContent.includes('Сидоров <img src=x onerror=alert(1)>'));

    // Clipboard rejection must not cause unhandledRejection
    modals[0].querySelector('#mesh-copy-chart-summary').click();
    await new Promise(r => setTimeout(r, 20));
    assert.equal(modals[0].querySelector('#mesh-copy-chart-summary').innerText, '❌ Нет доступа к буферу');

    // Escape closes modal
    window.document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    assert.equal(window.document.getElementById('speedmesh-chart-modal'), null);
});

test('content.js + task_center.js: dock grade bar appears from first grade, syncs weight/delete/reset and hides on cleanup', () => {
    const dom = new JSDOM(`<!doctype html><html><body>
        <table><tbody>
            <tr><td>Иванов Иван</td><td data-test-component="markCell-1_100_200"></td><td>4.50</td></tr>
        </tbody></table>
    </body></html>`, { url: 'https://school.mos.ru/spo/journal' });
    const { window } = dom;
    const { chrome } = makeChromeStub();

    const tcCtx = vm.createContext({
        window, document: window.document, navigator: window.navigator, location: window.location, history: window.history,
        console: { log: () => {}, warn: () => {}, error: () => {} },
        setTimeout: globalThis.setTimeout, clearTimeout: globalThis.clearTimeout,
        setInterval: () => 1, clearInterval: () => {},
        getComputedStyle: window.getComputedStyle.bind(window),
        Event: window.Event, MouseEvent: window.MouseEvent, KeyboardEvent: window.KeyboardEvent,
        MutationObserver: window.MutationObserver, requestAnimationFrame: (cb) => setTimeout(cb, 0),
        chrome
    });
    vm.runInContext(fs.readFileSync(path.join(root, 'task_center.js'), 'utf8'), tcCtx);

    const contentCtx = vm.createContext({
        window, document: window.document, navigator: window.navigator, location: window.location, history: window.history,
        console: { log: () => {}, warn: () => {}, error: () => {} },
        setTimeout: globalThis.setTimeout, clearTimeout: globalThis.clearTimeout,
        setInterval: () => 1, clearInterval: () => {},
        getComputedStyle: window.getComputedStyle.bind(window),
        Event: window.Event, MouseEvent: window.MouseEvent, KeyboardEvent: window.KeyboardEvent,
        MutationObserver: window.MutationObserver, alert: () => {}, confirm: () => true,
        chrome
    });
    vm.runInContext(fs.readFileSync(path.join(root, 'content.js'), 'utf8'), contentCtx);

    const slot = window.document.getElementById('mesh-dock-quick-slot');
    const dock = window.document.getElementById('mesh-bottom-dock');
    assert.equal(slot.parentElement, dock, 'Quick slot must sit directly in #mesh-bottom-dock, outside .mesh-dock-actions');
    assert.equal(slot.hidden, true);
    assert.equal(window.document.getElementById('mesh-dock-grade-bar'), null);

    // 1. First selected grade -> dock bar appears with all controls
    vm.runInContext('drawRobotPanel(1)', contentCtx);
    const bar = window.document.getElementById('mesh-dock-grade-bar');
    assert.equal(slot.hidden, false);
    assert.equal(slot.dataset.obscured, 'false');
    assert.ok(bar);
    assert.equal(bar.querySelector('#mesh-dock-grade-count').textContent, '1');
    assert.ok(bar.querySelector('#mesh-dock-send-btn'));
    assert.ok(bar.querySelector('#mesh-dock-cp-btn'));
    assert.ok(bar.querySelector('#mesh-dock-del-btn'));
    assert.ok(bar.querySelector('#mesh-dock-reset-btn'));

    // 1b. Opening Task Center or AI popover obscures quick slot to avoid overlapping
    window.MeshTasks.open();
    assert.equal(slot.dataset.obscured, 'true');
    window.document.getElementById('mesh-task-close').click();
    assert.equal(slot.dataset.obscured, 'false');

    // 2. Weight change in dock syncs with panel weight select
    const dockWeight = bar.querySelector('#mesh-dock-weight-select');
    dockWeight.value = '1';
    dockWeight.dispatchEvent(new window.Event('change', { bubbles: true }));
    assert.equal(window.document.getElementById('mesh-global-weight').value, '1');

    // 3. Delete button switches dock bar to batch-delete mode, exit hides quick slot
    bar.querySelector('#mesh-dock-del-btn').click();
    assert.ok(window.document.getElementById('mesh-dock-del-run'));
    window.document.getElementById('mesh-dock-del-exit').click();
    assert.equal(slot.hidden, true);

    // 4. Reset / removePhantomsAndPanel hides quick slot
    vm.runInContext('drawRobotPanel(1)', contentCtx);
    assert.equal(slot.hidden, false);
    vm.runInContext('removePhantomsAndPanel()', contentCtx);
    assert.equal(slot.hidden, true);
});

test('content.js: column picker works on today date header with opaque inner tint and capture-phase child clicks', () => {
    const dom = new JSDOM(`<!doctype html><html><body>
        <table>
            <thead>
                <tr>
                    <th id="th-student">ФИО</th>
                    <th id="th-prev"><div><span>23</span></div></th>
                    <th id="th-today">
                        <div data-mesh-dark-bg="tint" style="--mesh-dark-bg: rgb(54, 44, 30);">
                            <span id="today-indicator"></span>
                            <div id="today-hw-icon"><span>ДЗ</span></div>
                            <span id="today-label">28</span>
                        </div>
                    </th>
                </tr>
            </thead>
            <tbody>
                <tr>
                    <td>Иванов Иван</td>
                    <td><div data-test-id="markCell-1_200_0" data-disabled-by="NOT_DISABLED"></div></td>
                    <td id="td-today"><div data-test-id="markCell-1_201_0" data-disabled-by="NOT_DISABLED"></div></td>
                </tr>
            </tbody>
        </table>
    </body></html>`, { url: 'https://school.mos.ru/spo/teacher/study-process/journal/my/566055' });
    const { window } = dom;
    const { chrome } = makeChromeStub();

    const mockRect = (left, width, height = 40) => () => ({
        left, top: 0, right: left + width, bottom: height, width, height, x: left, y: 0, toJSON() { return this; }
    });
    window.document.getElementById('th-student').getBoundingClientRect = mockRect(0, 200);
    window.document.getElementById('th-prev').getBoundingClientRect = mockRect(200, 24);
    const thToday = window.document.getElementById('th-today');
    thToday.getBoundingClientRect = mockRect(224, 24);
    const tdToday = window.document.getElementById('td-today');
    tdToday.getBoundingClientRect = mockRect(224, 24, 30);

    const contentCtx = vm.createContext({
        window, document: window.document, navigator: window.navigator, location: window.location, history: window.history,
        console: { log: () => {}, warn: () => {}, error: () => {} },
        setTimeout: globalThis.setTimeout, clearTimeout: globalThis.clearTimeout,
        setInterval: () => 1, clearInterval: () => {},
        getComputedStyle: window.getComputedStyle.bind(window),
        Event: window.Event, MouseEvent: window.MouseEvent, KeyboardEvent: window.KeyboardEvent,
        MutationObserver: window.MutationObserver, alert: () => {}, confirm: () => true,
        chrome
    });
    vm.runInContext(fs.readFileSync(path.join(root, 'content.js'), 'utf8'), contentCtx);
    vm.runInContext('injectMainCSS()', contentCtx);

    // 1. Check overlay CSS rules so opaque inner div (data-mesh-dark-bg="tint") cannot hide selection frame
    const injectedCss = window.document.getElementById('mesh-injected-styles')?.innerHTML || '';
    assert.match(injectedCss, /\.mesh-col-selectable::after\s*\{[^}]*position:\s*absolute\s*!important[^}]*inset:\s*0\s*!important[^}]*pointer-events:\s*none\s*!important[^}]*z-index:\s*5\s*!important/);
    assert.match(injectedCss, /\.mesh-col-selected::after\s*\{[^}]*box-shadow:\s*inset 0 0 0 3px #2ecc71\s*!important/);

    // 2. Render phantoms and start column picker
    vm.runInContext('runCoreLogic()', contentCtx);
    const startBtn = window.document.getElementById('mesh-cp-start');
    assert.ok(startBtn, 'Column picker start button must exist');
    startBtn.click();
    assert.equal(thToday.classList.contains('mesh-col-selectable'), true, 'Today header must become selectable');

    // 3. Clicking an inner child with its own click listener must toggle selection in capture phase without firing child handler
    let childClicked = false;
    const hwIcon = window.document.getElementById('today-hw-icon');
    hwIcon.addEventListener('click', () => { childClicked = true; });
    hwIcon.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));

    assert.equal(childClicked, false, 'Capture-phase picker handler must block inner child click');
    assert.equal(thToday.classList.contains('mesh-col-selected'), true, 'Today header must become selected');

    // 4. Apply selection -> today's phantom becomes active and picker classes/listeners are cleaned up
    const applyBtn = window.document.getElementById('mesh-cp-apply');
    assert.ok(applyBtn, 'Apply button must exist during column picker mode');
    applyBtn.click();

    const phantomToday = tdToday.querySelector('.mesh-phantom-grade');
    assert.ok(phantomToday, 'Phantom grade must exist in today cell');
    assert.equal(phantomToday.dataset.active, 'true', 'Today phantom must be activated after applying column');
    assert.equal(thToday.classList.contains('mesh-col-selectable'), false);
    assert.equal(thToday.classList.contains('mesh-col-selected'), false);

    // Clicking child again after apply must invoke normal child handler (listener detached)
    hwIcon.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
    assert.equal(childClicked, true, 'Child click must work normally after picker finishes');
});
