// ==========================================
// 📌 MESH Sticky Average (Native CSS Sticky Engine)
// ==========================================
(function() {
    console.log("%c📌 [Sticky Average] V3.0: Native CSS Engine.", "color: #ffaa00; font-size: 16px; font-weight: bold;");

    function getInheritedBackgroundColor(el) {
        let current = el;
        while (current) {
            const bg = window.getComputedStyle(current).backgroundColor;
            if (bg && bg !== 'rgba(0, 0, 0, 0)' && bg !== 'transparent') {
                return bg;
            }
            current = current.parentElement;
        }
        return '#ffffff';
    }

    function normalizeText(text) {
        return text.toLowerCase().replace(/c/g, 'с').replace(/p/g, 'р').replace(/\s+/g, ' ').trim();
    }

    function isSummaryHeaderText(txt) {
        if (!txt) return false;
        // Промежуточные колонки "по теме ср. балл" и левая колонка студентов не должны прилипать справа
        if (txt.includes('по теме') || txt.includes('теме') || txt.includes('список') || txt.includes('студент') || txt.includes('ученик') || txt.includes('фио')) {
            return false;
        }
        const targetWords = [
            'итог', 'средн', 'оценк', 'аттест', 'балл',
            'период', 'четверт', 'триместр', 'полугоди',
            'год', 'модул', 'экзамен', 'рубеж'
        ];
        const hasSr = txt === 'ср' || txt === 'ср.' || txt.includes('ср.') || txt.includes('ср балл') || txt.includes('ср.балл');
        const isRomanPeriod = /^(?:i|ii|iii|iv|v)$/.test(txt);

        return targetWords.some(w => txt.includes(w)) || hasSr || isRomanPeriod;
    }

    function unpinInRoot(root) {
        if (root && root.dataset) delete root.dataset.meshStickySig;
        root.querySelectorAll('[data-mesh-sticky="true"]').forEach(el => {
            delete el.dataset.meshSticky;
            el.style.removeProperty('position');
            el.style.removeProperty('right');
            el.style.removeProperty('z-index');
            el.style.removeProperty('background-color');
            el.style.removeProperty('box-shadow');
        });
    }

    function isPinnedLeftCell(el) {
        if (!el) return false;
        if (el.classList && el.classList.contains('ant-table-cell-fix-left')) return true;
        const cs = window.getComputedStyle(el);
        return cs.position === 'sticky' && cs.left !== 'auto' && cs.left !== '';
    }

    function getRowCells(tr) {
        const direct = Array.from(tr.children || []).filter(
            el => el.matches && el.matches('td, [role="gridcell"], .ant-table-cell')
        );
        if (direct.length > 0) return direct;
        return Array.from(tr.querySelectorAll('td, [role="gridcell"], .ant-table-cell'));
    }

    function pinAverageColumns() {
        const allWrappers = document.querySelectorAll('.ant-table, .Dnevnik-grid, table[role="table"], table[role="grid"]');
        const wrappersToProcess = Array.from(allWrappers).filter(wrapper => {
            return !Array.from(allWrappers).some(parent => parent !== wrapper && parent.contains(wrapper));
        });

        wrappersToProcess.forEach(gridWrapper => {
            const ths = Array.from(gridWrapper.querySelectorAll('th, [role="columnheader"], .ant-table-thead .ant-table-cell'))
                .filter(th => (th.colSpan || 1) <= 1);
            if (ths.length === 0) return;

            const sig = ths.length + '|' + (ths[0].textContent || '').trim() + '|' + (ths[ths.length - 1].textContent || '').trim();
            if (gridWrapper.dataset.meshStickySig === sig && gridWrapper.querySelector('[data-mesh-sticky="true"]')) {
                return;
            }

            // Сбрасываем старые sticky-стили перед замером координат
            unpinInRoot(gridWrapper);
            gridWrapper.dataset.meshStickySig = sig;

            const thData = ths.map(th => ({
                th,
                rect: th.getBoundingClientRect(),
                text: normalizeText(th.textContent || '')
            })).filter(d => d.rect.width > 0);

            if (thData.length === 0) return;

            thData.sort((a, b) => b.rect.right - a.rect.right);

            const columns = [];
            thData.forEach(d => {
                const lastCol = columns[columns.length - 1];
                if (!lastCol || Math.abs(lastCol.rightEdge - d.rect.right) > 5) {
                    columns.push({
                        rightEdge: d.rect.right,
                        width: d.rect.width,
                        headers: [d]
                    });
                } else {
                    lastCol.headers.push(d);
                    lastCol.width = Math.min(lastCol.width, d.rect.width);
                }
            });

            // Берём только непрерывный блок итоговых/средних колонок у правого края таблицы
            const targetColumns = [];
            const gridWidth = gridWrapper.getBoundingClientRect().width;
            const maxStickyWidth = gridWidth > 0 ? gridWidth * 0.45 : Infinity;
            let plannedWidth = 0;

            for (const col of columns) {
                const colIsTarget = col.headers.some(h => isSummaryHeaderText(h.text));
                if (!colIsTarget) {
                    break;
                }
                if (col.headers.some(h => isPinnedLeftCell(h.th))) {
                    break;
                }
                if (plannedWidth + col.width > maxStickyWidth) {
                    break;
                }
                targetColumns.push(col);
                plannedWidth += col.width;
            }

            if (targetColumns.length === 0 || targetColumns.length >= columns.length) return;

            const allRows = Array.from(gridWrapper.querySelectorAll('tr, [role="row"], .Dnevnik-grid-row, .ant-table-row'));
            const bodyRows = allRows.filter(row => !row.closest('thead') && !row.closest('.ant-table-thead') && row.querySelectorAll('th').length === 0);

            let rightOffset = 0;
            targetColumns.forEach((col, index) => {
                col.headers.forEach(h => {
                    const el = h.th;
                    el.dataset.meshSticky = 'true';
                    el.style.setProperty('position', 'sticky', 'important');
                    el.style.setProperty('right', `${rightOffset}px`, 'important');
                    el.style.setProperty('z-index', '4', 'important');
                    el.style.setProperty('background-color', `var(--mesh-sticky-header-bg, ${getInheritedBackgroundColor(el)})`, 'important');
                    el.style.setProperty('box-shadow', '-5px 0 10px rgba(0,0,0,0.05)', 'important');
                });

                bodyRows.forEach(tr => {
                    const tds = getRowCells(tr);
                    // Оставляем минимум первую колонку (список студентов) нетронутой
                    if (tds.length <= targetColumns.length) return;

                    const targetTd = tds[tds.length - 1 - index];
                    if (targetTd && !isPinnedLeftCell(targetTd)) {
                        targetTd.dataset.meshSticky = 'true';
                        targetTd.style.setProperty('position', 'sticky', 'important');
                        targetTd.style.setProperty('right', `${rightOffset}px`, 'important');
                        targetTd.style.setProperty('z-index', '2', 'important');
                        targetTd.style.setProperty('background-color', `var(--mesh-sticky-bg, ${getInheritedBackgroundColor(targetTd)})`, 'important');
                    }
                });
                rightOffset += col.width;
            });
        });
    }

    // Слушаем глобальную шину событий вместо setInterval

    function unpinAverageColumns() {
        unpinInRoot(document);
    }

    chrome.runtime.onMessage.addListener((req) => {
        if (req.action === "updateSettings" && req.settings && req.settings.stickyMode !== undefined) {
            if (req.settings.stickyMode !== false) pinAverageColumns();
            else unpinAverageColumns();
        }
    });

    const SCROLL_STYLE_ID = 'mesh-journal-scroll-style';

    function ensureJournalScrollStyle() {
        if (document.getElementById(SCROLL_STYLE_ID)) return;
        const style = document.createElement('style');
        style.id = SCROLL_STYLE_ID;
        style.textContent = `
            [data-mesh-journal-scroll="1"] {
                scrollbar-width: auto !important;
                scrollbar-color: auto !important;
                overscroll-behavior-x: contain;
            }
            [data-mesh-journal-scroll="1"]::-webkit-scrollbar {
                height: 12px !important;
                width: 11px !important;
            }
            [data-mesh-journal-scroll="1"]::-webkit-scrollbar-track {
                background: rgba(148, 163, 184, 0.14) !important;
            }
            [data-mesh-journal-scroll="1"]::-webkit-scrollbar-thumb {
                background: rgba(148, 163, 184, 0.65) !important;
                border-radius: 6px !important;
            }
            [data-mesh-journal-scroll="1"]::-webkit-scrollbar-thumb:hover {
                background: rgba(148, 163, 184, 0.9) !important;
            }
        `;
        (document.head || document.documentElement).appendChild(style);
    }

    function isHorizontallyScrollable(el) {
        if (!el || el === document.documentElement || el === document.body) return false;
        if (el.scrollWidth <= el.clientWidth + 2) return false;
        const cs = window.getComputedStyle(el);
        return cs.overflowX === 'auto' || cs.overflowX === 'scroll' || el.matches('.ant-table-body, .ant-table-content, .Dnevnik-grid');
    }

    function findJournalScrollContainer(startEl) {
        if (startEl) {
            let el = startEl.nodeType === 1 ? startEl : startEl.parentElement;
            while (el && el !== document.documentElement) {
                if (isHorizontallyScrollable(el)) return el;
                el = el.parentElement;
            }
        }
        const tables = Array.from(document.querySelectorAll('table, [role="grid"], .Dnevnik-grid'));
        tables.sort((a, b) => (b.scrollWidth || 0) - (a.scrollWidth || 0));
        for (const tbl of tables) {
            let p = tbl.parentElement;
            while (p && p !== document.documentElement) {
                if (isHorizontallyScrollable(p)) return p;
                p = p.parentElement;
            }
        }
        const candidates = document.querySelectorAll('.ant-table-body, .ant-table-content, .Dnevnik-grid');
        for (const c of candidates) {
            if (c.scrollWidth > c.clientWidth + 2) return c;
        }
        return null;
    }

    function setupJournalScroll() {
        if (!window.location.href.includes('/journal')) return;
        ensureJournalScrollStyle();
        const container = findJournalScrollContainer();
        if (container && container.dataset.meshJournalScroll !== '1') {
            container.dataset.meshJournalScroll = '1';
        }
    }

    function initSticky() {
        setupJournalScroll();
        chrome.storage.sync.get(['stickyMode'], (data) => {
            if (data.stickyMode !== false) {
                pinAverageColumns();
            } else {
                unpinAverageColumns();
            }
        });
    }

    document.addEventListener('wheel', (e) => {
        if (!window.location.href.includes('/journal')) return;
        if (!e.shiftKey || Math.abs(e.deltaX) > 0 || !e.deltaY) return;
        const container = findJournalScrollContainer(e.target);
        if (!container) return;
        const maxScroll = container.scrollWidth - container.clientWidth;
        if (maxScroll <= 0) return;
        const prev = container.scrollLeft;
        const next = Math.max(0, Math.min(maxScroll, prev + e.deltaY));
        if (next !== prev) {
            container.scrollLeft = next;
            e.preventDefault();
        }
    }, { passive: false });

    document.addEventListener('SpeedmeshDOMReady', initSticky);
    setTimeout(initSticky, 2000);
})();
