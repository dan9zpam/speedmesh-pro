(function() {
    if (window.top !== window.self) return;
    if (window.__MESH_HOMEWORK_SELECTOR__) return;
    window.__MESH_HOMEWORK_SELECTOR__ = true;

    const cardSelector = '[data-test-component^="scheduleDay-"][data-test-component*="-Card-"]';
    const lessonLinkSelector = '[data-test-component="buttonToLesson"]';
    const noHomeworkSelector = '[data-test-component="LILessonInfoHomeworkOpenAbsencesCalendar"]';
    const calendarSaveSelector = '[data-test-component="LIHomeworkAbsencesSave"]';
    const createHomeworkSelector = '[data-test-component="LIHomeworkCreateHomework"]';
    const ktpConfirmSelector = '[data-test-component="LIHomeworkAlertConfirm-confirm"]';
    const openDescSelector = '[data-test-component="Footer.homework_creation"]';
    const saveHomeworkSelector = '[data-test-component="HTManagerFooterSave"]';
    const finalConfirmSelector = '[data-test-component="HTManagerFooterAlertConfirmAddingHomeTask-confirm"]';

    const SPOOF_KEY = '__mesh_spoofed_date';
    const QUEUE_KEY = 'SPEEDMESH_HW_QUEUE';
    const RESULT_KEY = 'SPEEDMESH_HW_LAST_RESULT';
    const COMMENT_KEY = 'SPEEDMESH_HW_COMMENT';
    const MODE_KEY = 'SPEEDMESH_HW_MODE';
    const DEFAULT_COMMENT = 'материал к изучению';

    const selectedPairs = new Map();
    const boundCards = new WeakSet();
    let featureEnabled = false;
    let isProcessing = false;
    let activeMode = localStorage.getItem(MODE_KEY) === 'no_hw' ? 'no_hw' : 'give';

    const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
    const monthTokens = [
        ['янв', 0], ['фев', 1], ['мар', 2], ['апр', 3], ['май', 4], ['мая', 4],
        ['июн', 5], ['июл', 6], ['авг', 7], ['сен', 8], ['окт', 9], ['ноя', 10], ['дек', 11]
    ];

    const style = document.createElement('style');
    style.textContent = `
        .mesh-homework-selectable { cursor: pointer !important; }
        .mesh-homework-selected { outline: 2px solid #10b981 !important; outline-offset: -2px; box-shadow: 0 0 14px 3px rgba(16, 185, 129, .65) !important; }
        #mesh-homework-panel button { border: 0; border-radius: 5px; padding: 7px 8px; font-weight: 600; cursor: pointer; font-size: 12px; }
        #mesh-homework-panel button:disabled { opacity: .5; cursor: default; }
        #mesh-homework-panel .mesh-hw-tabs { display: flex; gap: 4px; background: #0f172a; padding: 3px; border-radius: 6px; }
        #mesh-homework-panel .mesh-hw-tab { flex: 1; background: transparent; color: #94a3b8; padding: 5px 6px; font-size: 11px; }
        #mesh-homework-panel .mesh-hw-tab.active { background: #10b981; color: #ffffff; }
        #mesh-homework-panel input[type="text"] { width: 100%; box-sizing: border-box; padding: 6px 8px; border-radius: 5px; border: 1px solid #334155; background: #0f172a; color: #f8fafc; font-size: 12px; outline: none; }
        #mesh-homework-panel input[type="text"]:focus { border-color: #10b981; }
        #mesh-homework-panel label.mesh-hw-check { display: flex; align-items: center; gap: 6px; font-size: 11px; color: #cbd5e1; cursor: pointer; user-select: none; }
    `;
    document.head.appendChild(style);

    const panel = document.createElement('section');
    panel.id = 'mesh-homework-panel';
    panel.style.cssText = 'position:fixed; top:90px; right:20px; width:255px; max-width:calc(100vw - 32px); padding:10px; box-sizing:border-box; display:none; flex-direction:column; gap:7px; background:#1e293b; color:#f8fafc; border:1px solid #334155; border-left:3px solid #10b981; border-radius:8px; box-shadow:0 8px 24px rgba(15,23,42,.35); z-index:9999999; font:13px Inter, sans-serif;';
    panel.innerHTML = `
        <div style="font-size:14px;font-weight:bold;color:#f1f5f9">Домашние задания</div>
        <div class="mesh-hw-tabs">
            <button id="mesh-hw-tab-give" class="mesh-hw-tab" type="button">Выдать ДЗ</button>
            <button id="mesh-hw-tab-nohw" class="mesh-hw-tab" type="button">Без ДЗ</button>
        </div>
        <div id="mesh-hw-give-opts" style="display:flex;flex-direction:column;gap:5px">
            <input id="mesh-homework-comment" type="text" placeholder="Комментарий к ДЗ">
            <label class="mesh-hw-check" title="Если пара сегодня, после выдачи ДЗ дополнительно отметит «Без ДЗ» с подменой даты на вчера, чтобы домик стал зелёным">
                <input id="mesh-homework-fix-today" type="checkbox" checked>
                <span>Покрасить сегодняшний домик</span>
            </label>
        </div>
        <div id="mesh-homework-count" style="font-size:12px;color:#cbd5e1">Выбрано пар: 0</div>
        <div style="display:flex;gap:6px">
            <button id="mesh-homework-clear" type="button" style="flex:1;background:#334155;color:#e2e8f0">Сбросить</button>
            <button id="mesh-homework-apply" type="button" style="flex:2;background:#10b981;color:white" disabled>Применить</button>
        </div>
        <div id="mesh-homework-status" role="status" style="max-height:110px;overflow:auto;color:#d5dbdb;font-size:11px;line-height:1.4;white-space:pre-wrap"></div>
    `;
    document.body.appendChild(panel);

    const commentInput = panel.querySelector('#mesh-homework-comment');
    commentInput.value = localStorage.getItem(COMMENT_KEY) || DEFAULT_COMMENT;
    commentInput.addEventListener('input', () => {
        localStorage.setItem(COMMENT_KEY, commentInput.value);
    });

    function pad2(n) {
        return String(n).padStart(2, '0');
    }

    function formatIsoDate(d) {
        return `${d.year}-${pad2(d.month + 1)}-${pad2(d.day)}`;
    }

    function prevIsoDate(d) {
        const dt = new Date(Date.UTC(d.year, d.month, d.day));
        dt.setUTCDate(dt.getUTCDate() - 1);
        return `${dt.getUTCFullYear()}-${pad2(dt.getUTCMonth() + 1)}-${pad2(dt.getUTCDate())}`;
    }

    function getRealToday() {
        // ISOLATED world has un-spoofed Date!
        const now = new Date();
        return { year: now.getFullYear(), month: now.getMonth(), day: now.getDate() };
    }

    function compareDates(a, b) {
        if (a.year !== b.year) return a.year - b.year;
        if (a.month !== b.month) return a.month - b.month;
        return a.day - b.day;
    }

    function getMonthIndex(text) {
        const month = text.trim().toLowerCase();
        return monthTokens.find(([token]) => month.startsWith(token))?.[1] ?? -1;
    }

    function getLessonDate(card) {
        let ancestor = card.parentElement;
        let dateText = '';
        while (ancestor && ancestor !== document.body && !dateText) {
            const dateHeader = Array.from(ancestor.children).find(child =>
                Array.from(child.querySelectorAll('span')).some(span =>
                    /^\d{1,2}\s+[а-яё]+$/i.test(span.textContent.trim())
                )
            );
            dateText = dateHeader && Array.from(dateHeader.querySelectorAll('span'))
                .map(span => span.textContent.trim())
                .find(text => /^\d{1,2}\s+[а-яё]+$/i.test(text)) || '';
            if (!dateText) ancestor = ancestor.parentElement;
        }

        const dateMatch = dateText.match(/^(\d{1,2})\s+([а-яё]+)$/i);
        const weekText = document.querySelector('[data-test-component="scheduleHeaderPopperDateLeftOn"]')?.textContent || '';
        const weekMatch = weekText.match(/(\d{1,2})\s*-\s*(\d{1,2})\s+([а-яё]+)\s+(\d{4})/i);
        if (!dateMatch || !weekMatch) return null;

        const dateMonth = getMonthIndex(dateMatch[2]);
        const weekEndMonth = getMonthIndex(weekMatch[3]);
        if (dateMonth < 0 || weekEndMonth < 0) return null;

        let year = Number(weekMatch[4]);
        if (Number(weekMatch[1]) > Number(weekMatch[2]) && dateMonth > weekEndMonth) year--;
        return { day: Number(dateMatch[1]), month: dateMonth, year };
    }

    function getLessonTimeText(card) {
        const match = (card.textContent || '').match(/\b\d{2}:\d{2}\s*-\s*\d{2}:\d{2}\b/);
        return match ? match[0].replace(/\s+/g, '') : '';
    }

    function getCalendarRoot() {
        const nextMonth = document.querySelector('[data-test-component="LIHomeworkCalendarAbsences-NextMonth"]');
        let ancestor = nextMonth;
        while (ancestor && !ancestor.querySelector(calendarSaveSelector)) ancestor = ancestor.parentElement;
        return ancestor;
    }

    function getCalendarMonth(root) {
        const heading = root?.querySelector('header h4')?.textContent || '';
        const match = heading.match(/([а-яё]+)\s+(\d{4})/i);
        if (!match) return null;
        const month = getMonthIndex(match[1]);
        return month < 0 ? null : { month, year: Number(match[2]) };
    }

    async function setNoHomeworkDate(targetDate) {
        if (!targetDate) return 'Не удалось определить дату урока';

        const root = await waitFor(getCalendarRoot, 5000);
        if (!root) return 'Календарь дат не открылся';

        const saveButton = root.querySelector(calendarSaveSelector);
        if (!saveButton || !saveButton.disabled) return 'Календарь уже изменён; пропускаю';

        for (let attempt = 0; attempt < 24; attempt++) {
            const current = getCalendarMonth(root);
            if (!current) return 'Не удалось определить месяц календаря';
            const monthDelta = (targetDate.year - current.year) * 12 + targetDate.month - current.month;
            if (monthDelta === 0) break;

            const direction = monthDelta > 0 ? 'Next' : 'Prev';
            const monthButton = root.querySelector(`[data-test-component="LIHomeworkCalendarAbsences-${direction}Month"]`);
            if (!monthButton) return 'Не найдена кнопка смены месяца';
            monthButton.click();
            await sleep(120);
        }

        const current = getCalendarMonth(root);
        if (!current || current.month !== targetDate.month || current.year !== targetDate.year) {
            return 'Не удалось перейти к месяцу урока';
        }

        const availableDay = Array.from(root.querySelectorAll('[data-test-component="AvailableDate"]'))
            .find(element => element.textContent.trim() === String(targetDate.day));
        if (!availableDay) return 'Дата недоступна в календаре «Без ДЗ»';

        availableDay.click();
        const enabledSaveButton = await waitFor(() => {
            const currentSaveButton = root.querySelector(calendarSaveSelector);
            return currentSaveButton && !currentSaveButton.disabled ? currentSaveButton : null;
        }, 4000);
        if (!enabledSaveButton) return 'МЭШ не разрешил сохранить выбранную дату';

        enabledSaveButton.click();
        const saved = await waitFor(() => {
            const currentSaveButton = root.querySelector(calendarSaveSelector);
            return !root.isConnected || (currentSaveButton && currentSaveButton.disabled);
        }, 10000);
        if (!saved) return 'Календарь не подтвердил сохранение';
        return 'Без ДЗ сохранено';
    }

    function setReactTextareaValue(textarea, value) {
        textarea.focus();
        const proto = window.HTMLTextAreaElement.prototype;
        const descriptor = Object.getOwnPropertyDescriptor(proto, 'value');
        if (descriptor && descriptor.set) {
            descriptor.set.call(textarea, value);
        } else {
            textarea.value = value;
        }
        textarea.dispatchEvent(new Event('input', { bubbles: true }));
        textarea.dispatchEvent(new Event('change', { bubbles: true }));
        // Also trigger MAIN-world React onChange via date_spoof.js bridge
        window.postMessage({ type: 'SPEEDMESH_SET_TEXTAREA', value }, '*');
    }

    async function closeCreateFormIfOpen() {
        const closeBtn = document.querySelector('[data-test-component="HTManagerSidePage-close"], [data-test-component="HTManagerFooterClose"]');
        if (closeBtn) {
            closeBtn.click();
            await sleep(400);
        }
    }

    async function createHomeworkFromOpenModal(commentText) {
        const createBtn = await waitFor(() => {
            const btn = document.querySelector(createHomeworkSelector);
            return btn ? btn : null;
        }, 8000);

        if (!createBtn) return 'Кнопка «Создать ДЗ» не найдена';
        if (createBtn.disabled) return 'Кнопка «Создать ДЗ» недоступна (парное/прошлое)';

        createBtn.click();

        let confirmClicked = false;
        let openDescClicked = false;
        let textarea = null;

        for (let i = 0; i < 28; i++) {
            await sleep(400);
            const ktpBtn = document.querySelector(ktpConfirmSelector);
            if (ktpBtn && !confirmClicked) {
                ktpBtn.click();
                confirmClicked = true;
                continue;
            }
            const ta = document.querySelector('textarea');
            if (ta) {
                textarea = ta;
                break;
            }
            const openDescBtn = document.querySelector(openDescSelector);
            if (openDescBtn && !openDescClicked) {
                openDescBtn.click();
                openDescClicked = true;
                continue;
            }
        }

        if (!textarea) {
            await closeCreateFormIfOpen();
            return 'Не открылось поле комментария к ДЗ';
        }

        setReactTextareaValue(textarea, commentText || DEFAULT_COMMENT);

        let saveClicked = false;
        let emptyCalendar = false;
        for (let i = 0; i < 18; i++) {
            await sleep(400);
            const saveBtn = document.querySelector(saveHomeworkSelector);
            if (!saveBtn) continue;
            const disabled = saveBtn.disabled || saveBtn.getAttribute('aria-disabled') === 'true';
            if (!disabled) {
                saveBtn.click();
                saveClicked = true;
                break;
            }
            const cal = document.querySelector('[data-test-component="calendarInput"]');
            if (cal && !cal.value) emptyCalendar = true;
        }

        if (!saveClicked) {
            await closeCreateFormIfOpen();
            return emptyCalendar
                ? 'Нет будущих занятий в расписании для даты проверки'
                : 'Кнопка «Выдать задание» осталась недоступна';
        }

        for (let i = 0; i < 14; i++) {
            await sleep(400);
            const confirmBtn = document.querySelector(finalConfirmSelector);
            if (confirmBtn) {
                confirmBtn.click();
                break;
            }
        }

        await sleep(2200);
        return confirmClicked ? 'ДЗ выдано (+КТП)' : 'ДЗ выдано';
    }

    function getCourseKey(card) {
        return card.querySelector('.cdISCvPwy4Q2oujR [data-test-component="undefined-TooltipContainer"] span')
            ?.textContent.replace(/\s+/g, ' ').trim() || '';
    }

    function getDayCards(card) {
        let ancestor = card.parentElement;
        while (ancestor && ancestor !== document.body) {
            const hasDate = Array.from(ancestor.querySelectorAll('span'))
                .some(span => /^\d{1,2}\s+[а-яё]+$/i.test(span.textContent.trim()));
            const cards = Array.from(ancestor.querySelectorAll(cardSelector));
            if (hasDate && cards.length) return cards;
            ancestor = ancestor.parentElement;
        }
        return [card];
    }

    function getPairCards(card) {
        const cards = getDayCards(card);
        const index = cards.indexOf(card);
        const courseKey = getCourseKey(card);
        if (index < 0 || !courseKey) return [card];

        let segmentStart = index;
        while (segmentStart > 0 && getCourseKey(cards[segmentStart - 1]) === courseKey) segmentStart--;
        const pairStart = segmentStart + Math.floor((index - segmentStart) / 2) * 2;
        return cards.slice(pairStart, pairStart + 2).filter(item => getCourseKey(item) === courseKey);
    }

    function getPairKey(pairCards) {
        return pairCards[0]?.getAttribute('data-test-component') || '';
    }

    function togglePair(card) {
        const pairCards = getPairCards(card);
        const pairKey = getPairKey(pairCards);
        if (!pairKey) return;
        if (selectedPairs.has(pairKey)) selectedPairs.delete(pairKey);
        else selectedPairs.set(pairKey, pairCards.map(item => item.getAttribute('data-test-component')));
        syncLessonCards();
    }

    function renderModeTabs() {
        const giveTab = panel.querySelector('#mesh-hw-tab-give');
        const noHwTab = panel.querySelector('#mesh-hw-tab-nohw');
        const giveOpts = panel.querySelector('#mesh-hw-give-opts');
        const applyButton = panel.querySelector('#mesh-homework-apply');

        giveTab.classList.toggle('active', activeMode === 'give');
        noHwTab.classList.toggle('active', activeMode === 'no_hw');
        giveOpts.style.display = activeMode === 'give' ? 'flex' : 'none';
        applyButton.textContent = activeMode === 'give' ? 'Выдать ДЗ' : 'Поставить «Без ДЗ»';
    }

    function renderSelection() {
        const count = panel.querySelector('#mesh-homework-count');
        const applyButton = panel.querySelector('#mesh-homework-apply');
        const clearButton = panel.querySelector('#mesh-homework-clear');
        count.textContent = `Выбрано пар: ${selectedPairs.size}`;
        applyButton.disabled = isProcessing || !featureEnabled || selectedPairs.size === 0;
        clearButton.disabled = isProcessing || selectedPairs.size === 0;
        renderModeTabs();
    }

    function syncLessonCards() {
        const onSchedulePage = window.location.pathname.includes('/spo/teacher/account/schedule');
        const cards = onSchedulePage ? Array.from(document.querySelectorAll(cardSelector)) : [];
        const scheduleAvailable = onSchedulePage && cards.length > 0;
        panel.style.display = (featureEnabled && (scheduleAvailable || isProcessing)) ? 'flex' : 'none';
        if (!scheduleAvailable && !isProcessing) selectedPairs.clear();
        const selectedCardIds = new Set(Array.from(selectedPairs.values()).flat());

        cards.forEach(card => {
            const id = card.getAttribute('data-test-component');
            if (!id) return;
            card.classList.toggle('mesh-homework-selectable', featureEnabled);
            card.classList.toggle('mesh-homework-selected', featureEnabled && selectedCardIds.has(id));
            if (boundCards.has(card)) return;
            boundCards.add(card);
            card.addEventListener('click', event => {
                if (!featureEnabled || isProcessing) return;
                const target = event.target instanceof Element ? event.target : event.target.parentElement;
                if (!target || target.closest('#mesh-homework-panel, button, a, [data-test-component="buttonToMagazine"], [data-test-component="buttonToLesson"]')) return;
                event.preventDefault();
                event.stopPropagation();
                togglePair(card);
            }, true);
        });

        renderSelection();
    }

    function waitFor(getValue, timeoutMs) {
        const startedAt = Date.now();
        return new Promise(resolve => {
            const check = () => {
                const value = getValue();
                if (value) return resolve(value);
                if (Date.now() - startedAt >= timeoutMs) return resolve(null);
                setTimeout(check, 150);
            };
            check();
        });
    }

    async function closeLessonModal(modal) {
        const target = modal || document.querySelector('.uq3ZHq105YC0vLT3, [role="dialog"]');
        if (!target) return false;
        const closeButton = target.querySelector('[data-test-component="LIModal-Close"]');
        if (closeButton) closeButton.click();
        const isClosed = () => !target.isConnected ||
            getComputedStyle(target).display === 'none' ||
            target.getBoundingClientRect().width === 0;
        if (await waitFor(isClosed, 2500)) return true;

        target.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
        return waitFor(isClosed, 2500);
    }

    function findCardForTask(task) {
        const cards = Array.from(document.querySelectorAll(cardSelector));
        // 1. Try exact match by date + time + courseKey (most reliable across reloads)
        let match = cards.find(card => {
            const d = getLessonDate(card);
            if (!d || compareDates(d, task.date) !== 0) return false;
            if (task.timeText && getLessonTimeText(card) !== task.timeText) return false;
            if (task.courseKey && getCourseKey(card) !== task.courseKey) return false;
            return true;
        });
        if (match) return match;

        // 2. Fallback to pairKey on same date
        match = cards.find(card => {
            const d = getLessonDate(card);
            return d && compareDates(d, task.date) === 0 && card.getAttribute('data-test-component') === task.pairKey;
        });
        return match || null;
    }

    async function ensureCardVisible(task) {
        let card = findCardForTask(task);
        if (card) return card;

        // If neededSpoof is Sunday (e.g. Mon - 1 day), MESH opens the previous week -> navigate to target week
        for (let step = 0; step < 6; step++) {
            const existingCards = Array.from(document.querySelectorAll(cardSelector));
            const firstDate = existingCards.length ? getLessonDate(existingCards[0]) : null;
            if (!firstDate) break;

            const cmp = compareDates(task.date, firstDate);
            const btnSelector = cmp > 0
                ? '[data-test-component="scheduleHeaderNextWeek"]'
                : '[data-test-component="scheduleHeaderPrevWeek"]';
            const navBtn = document.querySelector(btnSelector);
            if (!navBtn || navBtn.disabled) break;

            const prevHeader = document.querySelector('[data-test-component="scheduleHeaderPopperDateLeftOn"]')?.textContent || '';
            navBtn.click();
            await waitFor(() => {
                const curHeader = document.querySelector('[data-test-component="scheduleHeaderPopperDateLeftOn"]')?.textContent || '';
                return curHeader && curHeader !== prevHeader;
            }, 6000);
            await sleep(800);

            card = findCardForTask(task);
            if (card) return card;
        }
        return null;
    }

    async function runSingleTaskOnCard(card, task, state) {
        const openLesson = card.querySelector(lessonLinkSelector);
        if (!openLesson) return 'Не найдена кнопка «К занятию»';

        openLesson.click();
        await waitFor(() =>
            document.querySelector(createHomeworkSelector) ||
            document.querySelector(noHomeworkSelector),
        8000);

        const modal = (document.querySelector(createHomeworkSelector) || document.querySelector(noHomeworkSelector))?.closest('section')
            || document.querySelector('.uq3ZHq105YC0vLT3');

        let resultText = '';

        if (task.mode === 'no_hw') {
            const absBtn = document.querySelector(noHomeworkSelector);
            if (!absBtn || absBtn.disabled) {
                await closeLessonModal(modal);
                return 'Кнопка «Без ДЗ» недоступна';
            }
            absBtn.click();
            resultText = await setNoHomeworkDate(task.date);
            await closeLessonModal(modal);
            return resultText;
        }

        // Mode: 'give'
        resultText = await createHomeworkFromOpenModal(state.comment);

        // If lesson is today and user enabled "Покрасить сегодняшний домик", also mark "Без ДЗ" while spoofed to yesterday
        if (task.isToday && state.fixTodayHouse) {
            const absBtn = await waitFor(() => {
                const b = document.querySelector(noHomeworkSelector);
                return b && !b.disabled ? b : null;
            }, 3000);
            if (absBtn) {
                absBtn.click();
                const absRes = await setNoHomeworkDate(task.date);
                resultText += ` | ${absRes}`;
            }
        }

        await closeLessonModal(modal);
        return resultText;
    }

    function restoreOriginalSpoof(originalSpoof) {
        if (originalSpoof) localStorage.setItem(SPOOF_KEY, originalSpoof);
        else localStorage.removeItem(SPOOF_KEY);
    }

    async function processQueueState(state) {
        if (!state || !Array.isArray(state.queue)) return;
        isProcessing = true;
        syncLessonCards();

        const statusEl = panel.querySelector('#mesh-homework-status');
        const total = state.queue.length;

        while (state.currentIndex < total) {
            const task = state.queue[state.currentIndex];
            const label = `${pad2(task.date.day)}.${pad2(task.date.month + 1)} ${task.timeText || ''}`.trim();
            statusEl.textContent = `Пара ${state.currentIndex + 1}/${total} (${label})...`;

            const currentSpoof = localStorage.getItem(SPOOF_KEY) || null;
            if (task.neededSpoof && currentSpoof !== task.neededSpoof) {
                if ((task.reloadCount || 0) >= 1) {
                    state.results.push(`${label}: не удалось применить подмену даты`);
                    state.currentIndex++;
                    continue;
                }
                task.reloadCount = (task.reloadCount || 0) + 1;
                sessionStorage.setItem(QUEUE_KEY, JSON.stringify(state));
                localStorage.setItem(SPOOF_KEY, task.neededSpoof);
                statusEl.textContent = `Переключаю дату на ${task.neededSpoof} для ${label}...`;
                await sleep(250);
                window.location.reload();
                return;
            }

            // Wait for schedule cards to appear
            const cardsReady = await waitFor(() => document.querySelectorAll(cardSelector).length > 0, 12000);
            if (!cardsReady) {
                state.results.push(`${label}: расписание не загрузилось`);
                state.currentIndex++;
                continue;
            }

            const card = await ensureCardVisible(task);
            if (!card) {
                state.results.push(`${label}: карточка не найдена на этой неделе`);
                state.currentIndex++;
                continue;
            }

            try {
                const res = await runSingleTaskOnCard(card, task, state);
                state.results.push(`${label}: ${res}`);
            } catch (err) {
                state.results.push(`${label}: ошибка (${err?.message || err})`);
            }

            state.currentIndex++;
            sessionStorage.setItem(QUEUE_KEY, JSON.stringify(state));
            await sleep(400);
        }

        // Queue finished: clean up and restore real date
        sessionStorage.removeItem(QUEUE_KEY);
        const hadSpoofChange = (localStorage.getItem(SPOOF_KEY) || null) !== (state.originalSpoof || null);
        restoreOriginalSpoof(state.originalSpoof || null);
        sessionStorage.setItem(RESULT_KEY, state.results.join('\n'));

        isProcessing = false;
        selectedPairs.clear();
        syncLessonCards();
        statusEl.textContent = state.results.join('\n') + '\nГотово. Обновляю расписание...';
        await sleep(800);
        if (hadSpoofChange || state.queue.length > 0) {
            window.location.reload();
        }
    }

    async function applyToSelectedLessons() {
        if (isProcessing || selectedPairs.size === 0) return;
        const selected = Array.from(selectedPairs.entries());
        const actionTitle = activeMode === 'give' ? 'выдать ДЗ' : 'отметить «Без домашнего задания»';
        if (!window.confirm(`Выполнить «${actionTitle}» для ${selected.length} пар уроков?`)) return;

        const realToday = getRealToday();
        const comment = (commentInput.value || '').trim() || DEFAULT_COMMENT;
        const fixTodayHouse = Boolean(panel.querySelector('#mesh-homework-fix-today')?.checked);

        const queue = [];
        for (const [pairKey, lessonIds] of selected) {
            const card = Array.from(document.querySelectorAll(cardSelector))
                .find(item => item.getAttribute('data-test-component') === lessonIds[0]);
            if (!card) continue;
            const date = getLessonDate(card);
            if (!date) continue;

            const cmp = compareDates(date, realToday);
            const isPastOrToday = cmp <= 0;
            const isToday = cmp === 0;
            const neededSpoof = isPastOrToday ? prevIsoDate(date) : null;

            queue.push({
                pairKey,
                date,
                timeText: getLessonTimeText(card),
                courseKey: getCourseKey(card),
                mode: activeMode,
                isToday,
                neededSpoof,
                reloadCount: 0
            });
        }

        if (queue.length === 0) {
            panel.querySelector('#mesh-homework-status').textContent = 'Не удалось определить даты выбранных пар.';
            return;
        }

        // Group tasks with the same neededSpoof together to minimize reloads
        queue.sort((a, b) => (a.neededSpoof || '').localeCompare(b.neededSpoof || ''));

        const state = {
            queue,
            comment,
            fixTodayHouse,
            originalSpoof: localStorage.getItem(SPOOF_KEY) || null,
            results: [],
            currentIndex: 0
        };

        sessionStorage.setItem(QUEUE_KEY, JSON.stringify(state));
        await processQueueState(state);
    }

    panel.querySelector('#mesh-hw-tab-give').addEventListener('click', () => {
        if (isProcessing) return;
        activeMode = 'give';
        localStorage.setItem(MODE_KEY, activeMode);
        renderSelection();
    });
    panel.querySelector('#mesh-hw-tab-nohw').addEventListener('click', () => {
        if (isProcessing) return;
        activeMode = 'no_hw';
        localStorage.setItem(MODE_KEY, activeMode);
        renderSelection();
    });
    panel.querySelector('#mesh-homework-clear').addEventListener('click', () => {
        selectedPairs.clear();
        syncLessonCards();
        panel.querySelector('#mesh-homework-status').textContent = '';
    });
    panel.querySelector('#mesh-homework-apply').addEventListener('click', applyToSelectedLessons);

    const observer = new MutationObserver(mutations => {
        if (mutations.some(mutation => !panel.contains(mutation.target))) syncLessonCards();
    });
    observer.observe(document.body, { childList: true, subtree: true });

    function resumeIfPending() {
        if (!window.location.pathname.includes('/spo/teacher/account/schedule')) return;

        const lastResult = sessionStorage.getItem(RESULT_KEY);
        if (lastResult && !sessionStorage.getItem(QUEUE_KEY)) {
            sessionStorage.removeItem(RESULT_KEY);
            panel.querySelector('#mesh-homework-status').textContent = lastResult;
        }

        const rawQueue = sessionStorage.getItem(QUEUE_KEY);
        if (rawQueue && !isProcessing) {
            try {
                const state = JSON.parse(rawQueue);
                processQueueState(state);
            } catch (e) {
                sessionStorage.removeItem(QUEUE_KEY);
            }
        }
    }

    function updateFeatureState(enabled) {
        featureEnabled = enabled;
        if (!enabled && !isProcessing) selectedPairs.clear();
        syncLessonCards();
        if (enabled) resumeIfPending();
    }

    chrome.storage.sync.get(['homeworkMode'], data => updateFeatureState(data.homeworkMode !== false));
    chrome.storage.onChanged.addListener((changes, areaName) => {
        if (areaName === 'sync' && changes.homeworkMode) {
            updateFeatureState(changes.homeworkMode.newValue === true);
        }
    });
    chrome.runtime.onMessage.addListener((req) => {
        if (req.action === 'updateSettings' && req.settings && req.settings.homeworkMode !== undefined) {
            updateFeatureState(req.settings.homeworkMode === true);
        }
    });
})();
