(function() {
    console.log("🎯 MESH Crosshair: Умный прицел v4 (Полный крестик)");

    let initIvl = setInterval(() => {
        if (document.body) {
            clearInterval(initIvl);
            initCrosshair();
        }
    }, 100);

    function initCrosshair() {
        // Горизонтальная линия
        const xLine = document.createElement('div');
        xLine.id = 'mesh-crosshair-x';
        xLine.style.cssText = 'position:fixed; top:0; left:0; background:var(--mesh-crosshair-bg, rgba(52, 152, 219, 0.14)); pointer-events:none; z-index:99; display:none; transition: transform 0.06s cubic-bezier(0.22, 1, 0.36, 1); will-change: transform; transform: translate3d(0,0,0); backface-visibility: hidden;';
        
        // Вертикальная линия
        const yLine = document.createElement('div');
        yLine.id = 'mesh-crosshair-y';
        yLine.style.cssText = 'position:fixed; top:0; left:0; background:var(--mesh-crosshair-bg, rgba(52, 152, 219, 0.14)); pointer-events:none; z-index:99; display:none; transition: transform 0.06s cubic-bezier(0.22, 1, 0.36, 1); will-change: transform; transform: translate3d(0,0,0); backface-visibility: hidden;';

        document.body.appendChild(xLine);
        document.body.appendChild(yLine);

        let activeCell = null;
        let activeTarget = null;
        let isEnabled = true;
        let isUpdating = false;
        let cachedWrapEl = null;
        let cachedWrapRect = null;
        let cachedWrapAt = 0;
        const invalidateWrapCache = () => { cachedWrapAt = 0; };
        window.addEventListener('scroll', invalidateWrapCache, { passive: true, capture: true });
        window.addEventListener('resize', invalidateWrapCache, { passive: true });

        // Синхронизация с тумблером (можно привязать к своему, сейчас привязан к autoGrader)
        chrome.storage.sync.get(['autoGrader'], (data) => {
            if (data && data.autoGrader === false) isEnabled = false;
        });
        
        chrome.runtime.onMessage.addListener((req) => {
            if (req.action === "updateSettings" && req.settings.autoGrader !== undefined) {
                isEnabled = req.settings.autoGrader !== false;
                if (!isEnabled) { xLine.style.display = 'none'; yLine.style.display = 'none'; }
            }
        });

        document.addEventListener('mousemove', (e) => {
            if (isUpdating || e.target === activeTarget) return;
            activeTarget = e.target;
            isUpdating = true;

            requestAnimationFrame(() => {
                isUpdating = false;
                
                if (!isEnabled || !window.location.href.includes('journal')) {
                    xLine.style.display = 'none';
                    yLine.style.display = 'none';
                    return;
                }

                // Ищем ячейку под курсором
                const cell = e.target.closest('td, th, [role="cell"], [role="gridcell"], .ant-table-cell');
                
                // Не рисуем, если навели на самую верхнюю шапку с датами
                if (!cell || cell.closest('thead') || cell.closest('.ant-table-thead')) {
                    xLine.style.display = 'none';
                    yLine.style.display = 'none';
                    activeCell = null;
                    return;
                }

                if (activeCell === cell) return;
                activeCell = cell;

                const rect = cell.getBoundingClientRect();

                // Кэшируем границы самой таблицы на 250мс для 60+ FPS без лишних reflow
                const tableWrapper = cell.closest('.ant-table-wrapper, .Dnevnik-grid, table') || document.querySelector('main') || document.querySelector('.ant-layout-content') || document.body;
                const now = Date.now();
                if (tableWrapper !== cachedWrapEl || (now - cachedWrapAt) > 250) {
                    cachedWrapEl = tableWrapper;
                    cachedWrapRect = tableWrapper.getBoundingClientRect();
                    cachedWrapAt = now;
                }
                const wrapRect = cachedWrapRect;

                // ГОРИЗОНТАЛЬНАЯ ЛИНИЯ (GPU translate3d)
                const xLeft = Math.max(wrapRect.left, 0);
                xLine.style.width = wrapRect.width + 'px';
                xLine.style.height = rect.height + 'px';
                xLine.style.transform = `translate3d(${xLeft}px, ${rect.top}px, 0)`;
                xLine.style.display = 'block';

                // ВЕРТИКАЛЬНАЯ ЛИНИЯ (GPU translate3d)
                const yTop = Math.max(wrapRect.top, 0);
                const visibleHeight = Math.min(wrapRect.bottom, window.innerHeight) - yTop;
                yLine.style.width = rect.width + 'px';
                yLine.style.height = visibleHeight + 'px';
                yLine.style.transform = `translate3d(${rect.left}px, ${yTop}px, 0)`;
                yLine.style.display = 'block';
            });
        }, { passive: true });

        // Прячем при уходе мыши со страницы
        document.addEventListener('mouseleave', () => {
            xLine.style.display = 'none';
            yLine.style.display = 'none';
            activeCell = null;
        });
    }
})();