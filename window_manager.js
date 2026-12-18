// ==========================================
// 🪟 MESH Window Manager (Перемещение и сворачивание UI)
// ==========================================
(function() {
    if (window._meshWindowManagerInjected) return;
    window._meshWindowManagerInjected = true;

    console.log("🪟 MESH Window Manager загружен");

    window.makeMeshDraggable = function(panel, iconHtml = "⚙️") {
        if (!panel) return;
        
        // Предотвращаем повторную инициализацию
        if (panel.dataset.dragInitialized) return;
        panel.dataset.dragInitialized = "true";

        // Добавляем стили для плавности
        panel.style.transition = 'opacity 0.3s, transform 0.3s';
        
        const DRAG_THRESHOLD = 4;
        let isCollapsed = false;
        let originalCss = '';
        let originalWidth = '';
        let originalHeight = '';
        let originalPadding = '';
        let originalCursor = panel.style.cursor || '';
        
        // Создаем кнопку/ручку для перетаскивания и сворачивания
        const handle = document.createElement('div');
        handle.innerHTML = iconHtml;
        handle.style.cssText = `
            position: absolute; top: -10px; left: -10px; width: 28px; height: 28px; 
            background: #2980b9; color: white; border-radius: 50%; cursor: grab; 
            display: flex; align-items: center; justify-content: center; font-size: 14px; 
            box-shadow: 0 4px 10px rgba(0,0,0,0.5); z-index: 10000; border: 2px solid #1e272e;
            user-select: none;
        `;
        
        // Добавляем ручку в панель
        if (getComputedStyle(panel).position === 'static') {
            panel.style.position = 'relative';
        }
        panel.appendChild(handle);

        // --- Логика Сворачивания (Клик по ручке) ---
        let didDrag = false;
        let suppressNextClick = false;
        
        panel.addEventListener('click', (e) => {
            if (suppressNextClick) {
                suppressNextClick = false;
                e.preventDefault();
                e.stopImmediatePropagation();
            }
        }, true);

        handle.addEventListener('click', (e) => {
            e.stopPropagation();
            if (didDrag) return; // Если было перетаскивание, не сворачиваем
            isCollapsed = !isCollapsed;
            
            if (isCollapsed) {
                // Сохраняем оригинальные стили
                originalCss = panel.style.cssText;
                originalWidth = panel.style.width;
                originalHeight = panel.style.height;
                originalPadding = panel.style.padding;
                
                // Скрываем всех детей кроме ручки
                Array.from(panel.children).forEach(child => {
                    if (child !== handle) {
                        child.dataset.originalDisplay = getComputedStyle(child).display;
                        child.style.display = 'none';
                    }
                });
                
                // Превращаем панель в кругляшок-иконку
                panel.style.width = '45px';
                panel.style.height = '45px';
                panel.style.padding = '0';
                panel.style.background = 'transparent';
                panel.style.border = 'none';
                panel.style.boxShadow = 'none';
                
                handle.style.top = '5px';
                handle.style.left = '5px';
                handle.style.width = '35px';
                handle.style.height = '35px';
                handle.style.fontSize = '18px';
                
            } else {
                // Сохраняем актуальную позицию перед восстановлением стилей
                const currentPosition = panel.style.position;
                const currentLeft = panel.style.left;
                const currentTop = panel.style.top;
                const currentRight = panel.style.right;
                const currentBottom = panel.style.bottom;
                const hasMoved = Boolean(currentLeft || currentTop);

                // Восстанавливаем оригинальные стили
                panel.style.cssText = originalCss;
                panel.style.width = originalWidth;
                panel.style.height = originalHeight;
                panel.style.padding = originalPadding;
                if (hasMoved) {
                    if (currentPosition) panel.style.position = currentPosition;
                    panel.style.left = currentLeft;
                    panel.style.top = currentTop;
                    panel.style.right = currentRight;
                    panel.style.bottom = currentBottom;
                }
                
                handle.style.top = '-10px';
                handle.style.left = '-10px';
                handle.style.width = '28px';
                handle.style.height = '28px';
                handle.style.fontSize = '14px';
                
                // Возвращаем детей
                Array.from(panel.children).forEach(child => {
                    if (child !== handle) {
                        child.style.display = child.dataset.originalDisplay || '';
                    }
                });
            }
        });

        // --- Логика Перетаскивания (Drag & Drop) ---
        let startX, startY, initialLeft, initialTop, activeDrag = false;
        
        function beginDrag(e, fromHandle) {
            e.preventDefault();
            activeDrag = true;
            didDrag = false;
            suppressNextClick = false;
            startX = e.clientX;
            startY = e.clientY;
            
            let rect = panel.getBoundingClientRect();
            initialLeft = rect.left;
            initialTop = rect.top;
            originalCursor = panel.style.cursor;
            
            if (fromHandle) {
                handle.style.cursor = 'grabbing';
            } else {
                panel.style.cursor = 'grabbing';
            }
            
            document.addEventListener('mousemove', onMouseMove);
            document.addEventListener('mouseup', onMouseUp);
        }

        panel.addEventListener('mousedown', (e) => {
            // Игнорируем клики по кнопкам, полям ввода и чекбоксам
            if (e.target.tagName === 'BUTTON' || e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT' || e.target.closest('button')) return;
            if (e.target === handle) return; // Ручка обрабатывается отдельно для сворачивания
            beginDrag(e, false);
        });

        // Отдельный слушатель для ручки, чтобы можно было за нее таскать тоже
        handle.addEventListener('mousedown', (e) => {
            beginDrag(e, true);
        });

        function onMouseMove(e) {
            if (!activeDrag) return;
            let dx = e.clientX - startX;
            let dy = e.clientY - startY;
            if (!didDrag && Math.hypot(dx, dy) <= DRAG_THRESHOLD) return;
            
            if (!didDrag) {
                didDrag = true;
                suppressNextClick = true;
                panel.style.bottom = 'auto';
                panel.style.right = 'auto';
                panel.style.left = initialLeft + 'px';
                panel.style.top = initialTop + 'px';
                panel.style.transform = 'none';
                panel.style.transition = 'none';
            }
            
            let newX = initialLeft + dx;
            let newY = initialTop + dy;
            
            // Ограничения экрана (безопасно для узкого viewport)
            const maxX = Math.max(0, window.innerWidth - panel.offsetWidth);
            const maxY = Math.max(0, window.innerHeight - panel.offsetHeight);
            newX = Math.max(0, Math.min(newX, maxX));
            newY = Math.max(0, Math.min(newY, maxY));

            panel.style.left = newX + 'px';
            panel.style.top = newY + 'px';
        }

        function onMouseUp() {
            activeDrag = false;
            handle.style.cursor = 'grab';
            panel.style.cursor = originalCursor;
            panel.style.transition = 'opacity 0.3s, transform 0.3s, width 0.3s, height 0.3s';
            document.removeEventListener('mousemove', onMouseMove);
            document.removeEventListener('mouseup', onMouseUp);
            if (didDrag) {
                panel.dataset.meshDraggedAt = String(Date.now());
            }
            // Даем клику шанс сработать, если мышка почти не сдвинулась
            setTimeout(() => { didDrag = false; suppressNextClick = false; }, 50);
        }
    };
})();
