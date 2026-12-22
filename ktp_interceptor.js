(function() {
    if (window.__KTP_INTERCEPTOR_HOOKED__) return;
    window.__KTP_INTERCEPTOR_HOOKED__ = true;

    let ktpIds = new Set();
    let ktpDetails = {};
    let stolenHeaders = {}; // Хранилище для украденных заголовков

    function saveData() {
        try { 
            window.sessionStorage.setItem('MESH_KTP_IDS', JSON.stringify(Array.from(ktpIds))); 
            window.sessionStorage.setItem('MESH_KTP_DETAILS', JSON.stringify(ktpDetails));
            // Сохраняем идеальный слепок заголовков
            if (Object.keys(stolenHeaders).length > 0) {
                window.sessionStorage.setItem('MESH_KTP_HEADERS', JSON.stringify(stolenHeaders));
            }
        } catch(e) {}
    }

    function pickMetaText(val) {
        if (val === null || val === undefined) return '';
        if (typeof val === 'string' || typeof val === 'number') return String(val).trim();
        if (typeof val === 'object' && typeof val.name === 'string') return val.name.trim();
        return '';
    }

    function scanKtp(data) {
        try {
            let list = Array.isArray(data) ? data : (data.items || data.data);
            if (!Array.isArray(list)) return;
            ktpIds = new Set();
            ktpDetails = {};
            list.forEach(item => {
                if (item && item.id) {
                    ktpIds.add(item.id);
                    const meta = {};
                    const name = pickMetaText(item.name || item.title);
                    const discipline = pickMetaText(item.discipline_name || item.subject_name || item.subject || item.discipline);
                    const group = Array.isArray(item.groups)
                        ? item.groups.map(pickMetaText).filter(Boolean).join(', ')
                        : pickMetaText(item.group_name || item.group);
                    const specialty = pickMetaText(item.specialty_name || item.specialty || item.profession_name);
                    const course = pickMetaText(item.course_number ?? item.course);
                    if (name) meta.name = name;
                    if (discipline) meta.discipline = discipline;
                    if (group) meta.group = group;
                    if (specialty) meta.specialty = specialty;
                    if (course) meta.course = course;
                    if (Object.keys(meta).length > 0) ktpDetails[item.id] = meta;
                }
            });
            saveData();
        } catch(e) {}
    }

    const _origFetch = window.fetch;
    window.fetch = async function(...args) {
        const reqUrl = typeof args[0] === 'string' ? args[0] : (args[0]?.url || '');
        const options = args[1] || {};

        // 1. ВОРУЕМ ЗАГОЛОВКИ (Только те, где есть авторизация)
        if (reqUrl.includes('/api/') && options.headers) {
            try {
                let h = options.headers;
                let tempHeaders = {};
                // Обработка разных форматов Headers
                if (typeof h.entries === 'function') {
                    for (let [k, v] of h.entries()) tempHeaders[k] = v;
                } else {
                    tempHeaders = { ...h };
                }
                
                // Проверяем, есть ли там токен и системные ключи
                if (tempHeaders['Authorization'] || tempHeaders['authorization']) {
                    stolenHeaders = { ...tempHeaders };
                    saveData();
                }
            } catch(e) {}
        }

        const res = await _origFetch.apply(this, args);
        
        // 2. ВОРУЕМ ID ПРОГРАММ
        try {
            if (reqUrl.includes('/api/profeducation/plan/teacher/v1/calendar_plans') && !reqUrl.includes('finish') && !reqUrl.includes('recalc')) {
                res.clone().json().then(data => scanKtp(data)).catch(()=>{});
            }
        } catch(e) {}
        return res;
    };

    console.log("🕵️ Шпион КТП запущен (Кража ID и Headers активна).");
})();