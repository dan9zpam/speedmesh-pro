/*
 📊 MESH Absences & Dossier (v9.0)
 */
(function() {
    console.log("📊 MESH Absences v9.0: Режим взвешенного среднего балла");

    let isEnabled = true;
    const syncSettings = () => {
        if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.sync) {
            chrome.storage.sync.get(['calcAttendance'], (data) => {
                if (data && data.calcAttendance !== undefined) isEnabled = data.calcAttendance;
                highlightAbsenceRiskRows();
            });
        }
    };
    syncSettings();

    if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.onMessage) {
        chrome.runtime.onMessage.addListener((req) => {
            if (req.action === "updateSettings") syncSettings();
        });
    }

    const tooltip = document.createElement('div');
    tooltip.id = 'mesh-student-tooltip';
    tooltip.style.cssText = `
        position: fixed; display: none; z-index: 1000001;
        background: var(--mesh-tc-glass-bg, rgba(17, 24, 39, 0.94));
        border: 1px solid var(--mesh-tc-glass-border, rgba(148, 163, 184, 0.28));
        border-left: 3px solid var(--mesh-tc-accent, #2563eb);
        border-radius: 10px; padding: 6px 10px;
        color: var(--mesh-tc-text, #f8fafc);
        font-family: -apple-system, BlinkMacSystemFont, 'SF Pro Text', system-ui, sans-serif;
        font-size: 12px; line-height: 1.35; max-width: 240px;
        box-shadow: 0 8px 22px var(--mesh-tc-shadow, rgba(0, 0, 0, 0.35));
        backdrop-filter: blur(10px); -webkit-backdrop-filter: blur(10px);
        pointer-events: none;
    `;
    document.body.appendChild(tooltip);

    function escapeHtml(value) {
        return String(value).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
    }

    function parseStudentRow(row, targetElement) {
        let stats = { 
            n: 0, 
            sick: 0, 
            weightedSum: 0, 
            weightTotal: 0, 
            count: 0,
            totalLessons: 0
        };
        
        let cells = Array.from(row.querySelectorAll('[data-test-component*="markCell"], [data-test-id*="markCell"]'));
        
        if (cells.length === 0 && targetElement) {
            const rect = targetElement.getBoundingClientRect();
            const centerY = rect.top + rect.height / 2;
            const allCells = Array.from(document.querySelectorAll('[data-test-component*="markCell"], [data-test-id*="markCell"]'));
            cells = allCells.filter(c => {
                const r = c.getBoundingClientRect();
                return Math.abs((r.top + r.height / 2) - centerY) < 20; 
            });
        }
        
        cells.forEach(cell => {
            const attr = cell.getAttribute('data-test-component') || cell.getAttribute('data-test-id') || '';
            // Пропускаем системные ячейки итогов
            if (attr.includes('_average') || attr.includes('internalMark')) return;
            stats.totalLessons++;

            let clone = cell.cloneNode(true);
            clone.querySelectorAll('.visually-hidden, [aria-hidden="true"], [style*="display: none"]').forEach(el => el.remove());
            const text = clone.textContent.trim().toLowerCase();

            // Проверка на пропуски (н) или болезнь
            if (text.includes('н')) { stats.n++; return; }
            if (['б', 'у', 'п'].some(v => text.includes(v))) { stats.sick++; return; }

            // Логика взвешенной оценки:
            // Обычно первый span - оценка, второй - коэффициент (вес)
            const spans = cell.querySelectorAll('span');
            if (spans.length >= 1) {
                const grade = parseInt((spans[0].innerText || spans[0].textContent || '').trim());
                // Если есть второй span - это вес, если нет - вес 1
                const lastSpan = spans[spans.length - 1];
                const weight = spans.length >= 2 ? parseInt((lastSpan.innerText || lastSpan.textContent || '').trim()) : 1;

                if (!isNaN(grade) && grade >= 2 && grade <= 5) {
                    const finalWeight = isNaN(weight) ? 1 : weight;
                    stats.weightedSum += (grade * finalWeight);
                    stats.weightTotal += finalWeight;
                    stats.count++;
                }
            }
        });

        const avg = stats.weightTotal > 0 
            ? (stats.weightedSum / stats.weightTotal).toFixed(2) 
            : "0.00";
        const unexcusedHours = stats.n * 2;
        const sickHours = stats.sick * 2;
        const totalHours = stats.totalLessons * 2;
        const unexcusedPct = stats.totalLessons > 0 ? Math.round((stats.n / stats.totalLessons) * 100) : 0;
        const isRedZone = (unexcusedPct >= 25 && stats.n >= 3) || unexcusedHours >= 20;

        return { ...stats, avg, unexcusedHours, sickHours, totalHours, unexcusedPct, isRedZone };
    }

    function getStudentName(row) {
        // Ищем span с атрибутом title
        const nameSpan = row.querySelector('span[title]');
        if (nameSpan) return nameSpan.getAttribute('title');

        // Иначе ищем span с текстом, игнорируя короткие цифры
        const spans = row.querySelectorAll('span');
        for (let s of spans) {
            const t = s.innerText.trim();
            if (t.length > 3 && isNaN(t)) return t;
        }
        return "Ученик";
    }

    function getStudentProfileId(row) {
        const cells = row.querySelectorAll('[data-test-component*="markCell"]');
        for (let cell of cells) {
            const attr = cell.getAttribute('data-test-component') || '';
            const match = attr.match(/markCell-(\d+)_/);
            if (match && match[1]) return match[1];
        }
        const rowAttrs = ['data-student-profile-id', 'data-student-id', 'data-profile-id'];
        for (let a of rowAttrs) {
            const val = row.getAttribute(a);
            if (val) return val;
        }
        return null;
    }

    let activeTooltipStudentId = null;

    document.addEventListener('mouseover', async (e) => {
        if (!isEnabled) return;

        const row = e.target.closest('tr, [role="row"]');
        if (!row) return;

        // Показываем тултип при наведении на имя или начало строки
        const isNameArea = e.target.closest('td:first-child') || e.target.hasAttribute('title');
        
        if (isNameArea) {
            const stats = parseStudentRow(row, e.target);
            if (stats.count === 0 && stats.n === 0 && stats.sick === 0) return;

            const name = getStudentName(row);
            const studentId = getStudentProfileId(row);
            activeTooltipStudentId = studentId;
            const visitsEnabled = !!(studentId && window.MeshVisitsAPI?.isEnabled?.());

            // Берём официальный итоговый средний балл из правой колонки, если он есть
            const lastTd = row.lastElementChild;
            const officialText = lastTd ? (lastTd.textContent || '').trim().replace(',', '.') : '';
            const officialNum = /^\d(?:[.,]\d{1,2})?$/.test(officialText) ? parseFloat(officialText) : null;
            const displayAvg = officialNum !== null ? officialNum.toFixed(2) : stats.avg;
            const avgNum = parseFloat(displayAvg);
            const avgColor = avgNum >= 4.5 ? '#10b981' : (avgNum >= 3.5 ? '#fbbf24' : '#f87171');

            tooltip.innerHTML = `
                <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;font-weight:700;">
                    <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(name)}</span>
                    <span style="color:${avgColor};flex-shrink:0;">${displayAvg}</span>
                </div>
                <div style="display:flex;flex-wrap:wrap;gap:8px;margin-top:3px;font-size:11px;color:var(--mesh-tc-muted, #9ca3af);">
                    <span>Оц: <b style="color:var(--mesh-tc-text, #f8fafc);">${stats.count}</b></span>
                    <span>Н: <b style="color:#ef4444;">${stats.n} (${stats.unexcusedHours} ч., ${stats.unexcusedPct}%)</b></span>
                    <span>Б: <b style="color:var(--mesh-tc-accent, #94a3b8);">${stats.sick} (${stats.sickHours} ч.)</b></span>
                    <span>Вес: <b style="color:var(--mesh-tc-text, #f8fafc);">${stats.weightTotal}</b></span>
                    ${visitsEnabled ? '<span id="mesh-tooltip-visits-status" style="color:#10b981;font-weight:600;">• МЭШ</span>' : ''}
                </div>
                ${stats.isRedZone ? '<div style="margin-top:4px;font-size:11px;font-weight:700;color:#f87171;">⚠️ Красная зона по пропускам</div>' : ''}
            `;

            const anchor = row.querySelector('td:first-child') || e.target;
            const rect = anchor.getBoundingClientRect();
            const left = Math.min(Math.max(8, rect.right + 10), Math.max(8, window.innerWidth - 252));
            const top = Math.max(8, Math.min(window.innerHeight - 64, rect.top));
            tooltip.style.left = left + 'px';
            tooltip.style.top = top + 'px';
            tooltip.style.display = 'block';

            // Проверяем официальные пропуски и ЕМИАС из МЭШ
            if (visitsEnabled) {
                const summary = window.MeshVisitsAPI.getStudentAttendanceSummary(studentId);
                const statusEl = document.getElementById('mesh-tooltip-visits-status');
                if (statusEl && summary) {
                    statusEl.innerText = '• ' + summary.todayStatusText;
                    statusEl.style.color = summary.todayStatusColor;
                }
            }
        }
    });

    // Обработка Shift + Клик по имени ученика для открытия модального окна истории
    document.addEventListener('click', (e) => {
        if (!e.shiftKey) return;
        const row = e.target.closest('tr, [role="row"]');
        if (!row) return;

        const isNameArea = e.target.closest('td:first-child') || e.target.hasAttribute('title');
        if (isNameArea && window.MeshVisitsAPI?.isEnabled?.()) {
            const studentId = getStudentProfileId(row);
            const name = getStudentName(row);
            if (studentId) {
                e.preventDefault();
                e.stopPropagation();
                window.MeshVisitsAPI.showStudentVisitsHistory(studentId, name);
            }
        }
    }, true);

    document.addEventListener('mouseout', (e) => {
        if (e.target.tagName === 'TD' || e.target.tagName === 'SPAN') {
            activeTooltipStudentId = null;
            tooltip.style.display = 'none';
        }
    });

    function ensureAbsenceRiskStyles() {
        if (document.getElementById('mesh-absence-risk-styles')) return;
        const style = document.createElement('style');
        style.id = 'mesh-absence-risk-styles';
        style.textContent = '.mesh-absence-risk-cell { box-shadow: inset 3px 0 0 #ef4444 !important; }';
        (document.head || document.documentElement).appendChild(style);
    }

    function isMarkCell(cell) {
        if (!cell) return false;
        const comp = cell.getAttribute('data-test-component') || '';
        const testId = cell.getAttribute('data-test-id') || '';
        if (comp.includes('markCell') || testId.includes('markCell')) return true;
        return Boolean(cell.querySelector('[data-test-component*="markCell"], [data-test-id*="markCell"]'));
    }

    function clearAbsenceRiskCell(el) {
        el.classList.remove('mesh-absence-risk-cell');
        delete el.dataset.absenceRiskHours;
        if (el.dataset.origTitle !== undefined) {
            if (el.dataset.origTitle) el.title = el.dataset.origTitle;
            else el.removeAttribute('title');
            delete el.dataset.origTitle;
        }
    }

    function highlightAbsenceRiskRows() {
        document.querySelectorAll('.mesh-absence-risk-badge').forEach(el => el.remove());
        if (!isEnabled || !location.pathname.includes('/journal')) {
            document.querySelectorAll('.mesh-absence-risk-cell').forEach(clearAbsenceRiskCell);
            return;
        }

        ensureAbsenceRiskStyles();

        const rows = Array.from(document.querySelectorAll('tr, [role="row"]')).filter(
            row => !row.closest('thead, .ant-table-thead')
        );
        const rowKeyMap = new Map();
        for (const row of rows) {
            const rowKey = row.getAttribute('data-row-key');
            if (!rowKey || rowKeyMap.has(rowKey)) continue;
            const firstCell = row.querySelector('td:first-child, [role="rowheader"]');
            if (firstCell && !isMarkCell(firstCell)) {
                rowKeyMap.set(rowKey, firstCell);
            }
        }

        const nextRiskMap = new Map();
        for (const row of rows) {
            const firstCell = row.querySelector('td:first-child, [role="rowheader"]');
            let nameCell = firstCell && !isMarkCell(firstCell) ? firstCell : null;
            if (!nameCell) {
                const rowKey = row.getAttribute('data-row-key');
                if (rowKey) nameCell = rowKeyMap.get(rowKey) || null;
            }
            if (!nameCell || isMarkCell(nameCell)) continue;
            const stats = parseStudentRow(row, nameCell);
            if (!stats.isRedZone) continue;

            nextRiskMap.set(nameCell, {
                hours: String(stats.unexcusedHours),
                title: `Неуважительные пропуски: ${stats.n} пар (${stats.unexcusedHours} ак. ч., ${stats.unexcusedPct}%)`
            });
        }

        document.querySelectorAll('.mesh-absence-risk-cell').forEach(el => {
            if (!nextRiskMap.has(el)) clearAbsenceRiskCell(el);
        });

        for (const [nameCell, info] of nextRiskMap) {
            if (nameCell.dataset.origTitle === undefined) {
                nameCell.dataset.origTitle = nameCell.getAttribute('title') || '';
            }
            if (!nameCell.classList.contains('mesh-absence-risk-cell')) {
                nameCell.classList.add('mesh-absence-risk-cell');
            }
            if (nameCell.dataset.absenceRiskHours !== info.hours) {
                nameCell.dataset.absenceRiskHours = info.hours;
            }
            if (nameCell.title !== info.title) {
                nameCell.title = info.title;
            }
        }
    }

    document.addEventListener('SpeedmeshDOMReady', highlightAbsenceRiskRows);
    window.MeshAbsencesStats = { parseStudentRow, highlightAbsenceRiskRows };
})();