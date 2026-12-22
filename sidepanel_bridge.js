// ==========================================
// 🧠 MeshChrome Bridge: извлечение контекста МЭШ + защита ФИО (ФЗ-152)
// ==========================================
(function(root, factory) {
    const api = factory();
    if (typeof module === 'object' && module.exports) {
        module.exports = api;
    } else {
        root.MeshChromeBridge = api;
    }
})(typeof globalThis !== 'undefined' ? globalThis : this, function() {
    function padIndex(n) {
        return String(n).padStart(2, '0');
    }

    function cleanName(name) {
        return String(name || '')
            .replace(/^\s*\d+\s*\.?\s*/, '')
            .replace(/\s+/g, ' ')
            .trim();
    }

    function anonymizeJournalData(raw) {
        const safe = raw && typeof raw === 'object' ? raw : {};
        const map = {};
        const students = Array.isArray(safe.students) ? safe.students : [];
        const anonymizedStudents = students.map((student, idx) => {
            const alias = `Студент_${padIndex(idx + 1)}`;
            const realName = cleanName(student?.name);
            if (realName) {
                map[alias] = realName;
            }
            return {
                name: alias,
                avg: student?.avg ?? null,
                marks: Array.isArray(student?.marks) ? student.marks.slice(0, 60) : [],
                absences: Number(student?.absences || 0),
                excused: Number(student?.excused || 0)
            };
        });

        return {
            anonymized: {
                title: String(safe.title || 'Журнал МЭШ').trim(),
                url: String(safe.url || ''),
                topics: Array.isArray(safe.topics) ? safe.topics.slice(0, 30) : [],
                students: anonymizedStudents
            },
            map
        };
    }

    function restoreNames(text, map) {
        if (!text || !map || typeof map !== 'object') return String(text || '');
        let out = String(text);
        const entries = Object.entries(map).sort((a, b) => b[0].length - a[0].length);
        for (const [alias, realName] of entries) {
            if (!alias || !realName) continue;
            // Поддерживаем точное совпадение "Студент_01" и вариант без ведущего нуля "Студент_1"
            const numMatch = alias.match(/^Студент_0*(\d+)$/);
            if (numMatch) {
                const n = numMatch[1];
                const re = new RegExp(`Студент_0*${n}(?!\\d)`, 'g');
                out = out.replace(re, realName);
            } else {
                out = out.split(alias).join(realName);
            }
        }
        return out;
    }

    function parseAvg(student) {
        if (student?.avg !== null && student?.avg !== undefined && student?.avg !== '') {
            const parsed = parseFloat(String(student.avg).replace(',', '.'));
            if (!Number.isNaN(parsed)) return parsed;
        }
        const marks = Array.isArray(student?.marks) ? student.marks.filter(n => typeof n === 'number' && !Number.isNaN(n)) : [];
        if (marks.length === 0) return null;
        return Math.round((marks.reduce((a, b) => a + b, 0) / marks.length) * 100) / 100;
    }

    function neededFivesFor(avg, count, target) {
        if (avg === null || avg >= target) return 0;
        const n = Math.max(count || 1, 1);
        const needed = Math.ceil((target * n - avg * n) / (5 - target));
        return Math.max(needed, 1);
    }

    function analyzeJournalData(data) {
        const students = Array.isArray(data?.students) ? data.students : [];
        const atRisk = [];
        const borderline = [];
        const highAbsences = [];
        const leaders = [];
        let sumAvg = 0;
        let ratedCount = 0;
        let qualityCount = 0;
        let successCount = 0;

        for (const s of students) {
            const marks = Array.isArray(s.marks) ? s.marks : [];
            const marksCount = marks.length;
            const avg = parseAvg(s);
            const absences = Number(s.absences || 0);
            const excused = Number(s.excused || 0);
            const entry = { name: s.name, avg, marksCount, absences, excused };

            if (avg !== null) {
                sumAvg += avg;
                ratedCount++;
                if (avg >= 3.0) successCount++;
                if (avg >= 4.0) qualityCount++;
            }

            if (avg === null || avg < 3.0 || marksCount < 3) {
                const reason = avg === null ? 'нет оценок' : (avg < 3.0 ? `ср. ${avg.toFixed(2)}` : `мало оценок (${marksCount})`);
                atRisk.push({ ...entry, reason });
            } else if ((avg >= 3.35 && avg < 3.55) || (avg >= 4.35 && avg < 4.55)) {
                const target = avg >= 4.0 ? 4.5 : 3.5;
                const fives = neededFivesFor(avg, marksCount, target);
                borderline.push({ ...entry, target, neededFives: fives });
            } else if (avg >= 4.5 && marksCount >= 3) {
                leaders.push(entry);
            }

            if (absences >= 4) {
                highAbsences.push(entry);
            }
        }

        atRisk.sort((a, b) => (a.avg ?? -1) - (b.avg ?? -1));
        borderline.sort((a, b) => (b.avg ?? 0) - (a.avg ?? 0));
        highAbsences.sort((a, b) => b.absences - a.absences);
        leaders.sort((a, b) => (b.avg ?? 0) - (a.avg ?? 0));

        return {
            total: students.length,
            ratedCount,
            groupAvg: ratedCount > 0 ? Math.round((sumAvg / ratedCount) * 100) / 100 : null,
            successPct: ratedCount > 0 ? Math.round((successCount / ratedCount) * 100) : 0,
            qualityPct: ratedCount > 0 ? Math.round((qualityCount / ratedCount) * 100) : 0,
            atRisk,
            borderline,
            highAbsences,
            leaders
        };
    }

    function normalizeCuratorGroups(list) {
        const out = [];
        const seen = new Set();
        const items = Array.isArray(list) ? list : String(list || '').split(/[,;\n]+/);
        for (const raw of items) {
            const val = String(raw || '').replace(/\s+/g, ' ').trim();
            if (!val) continue;
            const key = val.toLowerCase();
            if (!seen.has(key)) {
                seen.add(key);
                out.push(val);
            }
        }
        return out;
    }

    function mergeCuratorGroups(existing = [], detected = [], monitorGroup = '') {
        return normalizeCuratorGroups([
            ...(Array.isArray(existing) ? existing : []),
            ...(Array.isArray(detected) ? detected : []),
            monitorGroup
        ]);
    }

    function formatCuratorLine(curatorGroups) {
        const groups = normalizeCuratorGroups(curatorGroups);
        if (groups.length === 0) return 'Кураторские группы преподавателя: нет.';
        if (groups.length === 1) return `Кураторская группа преподавателя: ${groups[0]}.`;
        return `Кураторские группы преподавателя (${groups.length}): ${groups.join(', ')}.`;
    }

    function formatCompactForNano(data, { curatorGroups = [] } = {}) {
        const curatorLine = formatCuratorLine(curatorGroups.length ? curatorGroups : data?.curatorGroups);
        if (!data || !Array.isArray(data.students) || data.students.length === 0) {
            const lines = [
                `Страница МЭШ (${data?.pageType || 'general'}): ${data?.title || 'МЭШ'}`,
                data?.url ? `URL: ${data.url}` : null,
                curatorLine,
                data?.headings?.length ? `Разделы: ${data.headings.slice(0, 10).join(' | ')}` : null,
                data?.pageText ? `Содержимое страницы:\n${data.pageText.slice(0, 1500)}` : 'Текст страницы не извлечён.'
            ].filter(Boolean);
            return lines.join('\n');
        }
        const stats = analyzeJournalData(data);
        const fmtAvg = (v) => (v === null ? 'нет' : v.toFixed(2).replace('.', ','));
        const lines = [
            `Журнал: ${data.title}`,
            curatorLine,
            data.topics?.length ? `Темы: ${data.topics.slice(0, 12).join('; ')}` : null,
            `Группа: ${stats.total} студ., ср. балл ${fmtAvg(stats.groupAvg)}, успеваемость ${stats.successPct}%, качество ${stats.qualityPct}%.`
        ].filter(Boolean);

        if (stats.atRisk.length) {
            lines.push(`Зона риска (${stats.atRisk.length}): ` + stats.atRisk.slice(0, 10)
                .map(s => `${s.name} (${s.reason}, н:${s.absences})`).join('; '));
        } else {
            lines.push('Зона риска: нет.');
        }

        if (stats.borderline.length) {
            lines.push(`Пограничные (${stats.borderline.length}): ` + stats.borderline.slice(0, 8)
                .map(s => `${s.name} (${fmtAvg(s.avg)}, до ${s.target} нужно ${s.neededFives}×«5»)`).join('; '));
        }

        if (stats.highAbsences.length) {
            lines.push(`Много пропусков н (${stats.highAbsences.length}): ` + stats.highAbsences.slice(0, 8)
                .map(s => `${s.name} (н:${s.absences}, ср:${fmtAvg(s.avg)})`).join('; '));
        }

        if (stats.leaders.length) {
            lines.push(`Лидеры (${stats.leaders.length}): ` + stats.leaders.slice(0, 5)
                .map(s => `${s.name} (${fmtAvg(s.avg)})`).join('; '));
        }

        return lines.join('\n');
    }

    const MEMORY_MAX_ITEMS = 500;
    const MEMORY_MAX_LEN = 1000;

    function normalizeMemories(raw) {
        if (!Array.isArray(raw)) return [];
        const out = [];
        const seen = new Set();
        for (const item of raw) {
            const text = (typeof item === 'string' ? item.trim() : String(item?.text || '').trim()).slice(0, MEMORY_MAX_LEN);
            if (!text) continue;
            const key = text.toLowerCase();
            if (seen.has(key)) continue;
            seen.add(key);
            const createdAt = Number(item?.createdAt) || Date.now();
            out.push({
                id: String(item?.id || ('mem_' + (out.length + 1) + '_' + createdAt)),
                text,
                createdAt,
                updatedAt: Number(item?.updatedAt) || createdAt
            });
        }
        return out.length > MEMORY_MAX_ITEMS ? out.slice(-MEMORY_MAX_ITEMS) : out;
    }

    function extractMemoryKey(text) {
        const m = String(text || '').trim().match(/^([^:\n—\-]{2,48})\s*(?::|—|\s-\s)\s*\S/);
        return m ? m[1].replace(/\s+/g, ' ').trim().toLowerCase() : '';
    }

    function upsertMemory(memories, text, { id } = {}) {
        const list = normalizeMemories(memories).slice();
        const clean = String(text || '').trim().slice(0, MEMORY_MAX_LEN);
        if (!clean) return { list, replaced: false, previousText: '', item: null };
        const now = Date.now();

        if (id) {
            const idx = list.findIndex(m => m.id === id);
            if (idx !== -1) {
                const previousText = list[idx].text;
                const updated = { ...list[idx], text: clean, updatedAt: now };
                list[idx] = updated;
                return { list, replaced: true, previousText, item: updated };
            }
        }

        const lower = clean.toLowerCase();
        const exactIdx = list.findIndex(m => m.text.toLowerCase() === lower);
        if (exactIdx !== -1) {
            const previousText = list[exactIdx].text;
            const updated = { ...list[exactIdx], text: clean, updatedAt: now };
            list[exactIdx] = updated;
            return { list, replaced: true, previousText, item: updated };
        }

        const memKey = extractMemoryKey(clean);
        if (memKey) {
            const keyIdx = list.findIndex(m => extractMemoryKey(m.text) === memKey);
            if (keyIdx !== -1) {
                const previousText = list[keyIdx].text;
                const updated = { ...list[keyIdx], text: clean, updatedAt: now };
                list[keyIdx] = updated;
                return { list, replaced: true, previousText, item: updated };
            }
        }

        const item = {
            id: 'mem_' + now + '_' + (list.length + 1),
            text: clean,
            createdAt: now,
            updatedAt: now
        };
        list.push(item);
        const bounded = list.length > MEMORY_MAX_ITEMS ? list.slice(-MEMORY_MAX_ITEMS) : list;
        return { list: bounded, replaced: false, previousText: '', item };
    }

    function searchMemories(memories = [], query = '') {
        const list = normalizeMemories(memories);
        const q = String(query || '').toLowerCase().trim();
        if (!q) return list;
        const tokens = q.split(/\s+/).filter(t => t.length >= 2);
        return list.filter(m => {
            const ml = m.text.toLowerCase();
            if (ml.includes(q)) return true;
            if (tokens.length > 0) {
                return tokens.some(t => ml.includes(t) || (t.length >= 5 && ml.includes(t.slice(0, -1))));
            }
            return false;
        });
    }

    function formatMemoryBlock(memories = [], { query = '', studentName = '' } = {}) {
        const list = normalizeMemories(memories);
        if (list.length === 0) return '';
        const byRecency = list.slice().sort((a, b) => (b.updatedAt || b.createdAt || 0) - (a.updatedAt || a.createdAt || 0));
        const filterStr = `${studentName || ''} ${query || ''}`.trim();
        let ordered = byRecency;
        if (filterStr) {
            const matched = searchMemories(byRecency, filterStr);
            const matchedIds = new Set(matched.map(m => m.id));
            const rest = byRecency.filter(m => !matchedIds.has(m.id));
            ordered = matched.concat(rest);
        }
        const selected = [];
        let charBudget = 2600;
        for (const m of ordered) {
            if (selected.length >= 25) break;
            const line = `- ${m.text}`;
            if (selected.length > 0 && charBudget - line.length < 0) break;
            selected.push(line);
            charBudget -= line.length + 1;
        }
        return 'ПАМЯТЬ ПРЕПОДАВАТЕЛЯ (учитывай эти правила и заметки всегда):\n' + selected.join('\n');
    }

    function parseMemoryCommand(text) {
        const raw = String(text || '').trim();
        if (!raw) return null;
        if (/^(?:что ты помнишь|покажи память|моя память|список памяти|открой память|напомни[,\s]+что ты помнишь|какие правила ты помнишь)\s*\??$/i.test(raw)) {
            return { action: 'list' };
        }
        const recallMatch = raw.match(/^(?:что ты помнишь|напомни|покажи из памяти)\s+(?:про|о|об|по)\s+(.+?)[\s?]*$/i);
        if (recallMatch && recallMatch[1].trim().length >= 2) {
            return { action: 'recall', query: recallMatch[1].trim() };
        }
        if (/^(?:очисти|сотри|удали всю|сбрось)\s+память\s*$/i.test(raw)) {
            return { action: 'clear' };
        }
        const addMatch = raw.match(/^(?:запомни|сохрани в память|добавь в память|обнови в памяти|перезапиши в памяти|перезапиши|измени в памяти|имей в виду|учти|на будущее)\s*[:,.\-]?\s*(?:что\s+)?(.+)$/i);
        if (addMatch && addMatch[1].trim().length >= 2) {
            return { action: 'add', text: addMatch[1].trim().slice(0, MEMORY_MAX_LEN) };
        }
        const alwaysMatch = raw.match(/^(всегда\s+(?:пиши|отвечай|используй|добавляй|оформляй|указывай)\s+.+)$/i);
        if (alwaysMatch && alwaysMatch[1].trim().length >= 8) {
            return { action: 'add', text: alwaysMatch[1].trim().slice(0, MEMORY_MAX_LEN) };
        }
        const removeMatch = raw.match(/^(?:забудь|удали из памяти|убери из памяти|не помни)\s*[:,.\-]?\s*(?:что\s+)?(.+)$/i);
        if (removeMatch && removeMatch[1].trim().length >= 2) {
            return { action: 'remove', query: removeMatch[1].trim() };
        }
        return null;
    }

    function buildSystemPrompt(curatorGroups = [], memories = []) {
        const curatorLine = formatCuratorLine(curatorGroups);
        const memoryBlock = formatMemoryBlock(memories);
        return [
            'Ты локальный ассистент преподавателя СПО в МЭШ (MeshChrome).',
            curatorLine,
            memoryBlock,
            'Правила МЭШ: оценки 2–5; аттестация >= 3,00 (от 3 оценок); «4» от 3,50; «5» от 4,50; «н» — прогул, «б» — болезнь (не прогул).',
            'Правила ответа:',
            '1. Строго на русском, кратко, грамотно, без смайликов и без вводных фраз («Конечно», «Вот ответ»).',
            '2. Опирайся только на блок ФАКТЫ. Не выдумывай фамилии, оценки, даты или чужие группы.',
            '3. Не пересчитывай средние баллы — бери цифры из ФАКТОВ. Если данных нет — прямо напиши «нет».',
            '4. Оформляй чистым Markdown: заголовки `### `, списки `- `, таблицы `| ... |`, жирный `**...**`.'
        ].filter(Boolean).join('\n');
    }

    function buildNanoInitialPrompts(curatorGroups = [], memories = []) {
        return [
            { role: 'system', content: buildSystemPrompt(curatorGroups, memories) },
            { role: 'user', content: 'ФАКТЫ:\nГруппа: 2 студ., ср. 3,75.\nРиск: Петров (2,50, н:4).\nЛидер: Иванов (4,80).\nЗАДАЧА: краткая сводка.' },
            { role: 'assistant', content: '### Сводка\n- Средний балл: **3,75**.\n- Риск: **Петров** (**2,50**, н: **4**).\n- Лидер: **Иванов** (**4,80**).' },
            { role: 'user', content: 'ФАКТЫ:\nПетров: н:0, б:3. Сидоров: н:4, б:0.\nВОПРОС: Кто прогуливает?' },
            { role: 'assistant', content: '- **Сидоров**: **4** прогула («н»).\n- У **Петрова** только болезнь («б»: 3), прогулов нет.' },
            { role: 'user', content: 'ФАКТЫ:\nСмирнов: ср. 2,80 (оценок: 3), н: 2.\nЗАДАЧА: короткое сообщение родителям без канцелярита.' },
            { role: 'assistant', content: 'Здравствуйте! Информирую о текущей успеваемости: у студента **Смирнов** средний балл **2,80** (3 оценки) и **2** пропуска без уважительной причины. Прошу обратить внимание и поддержать подготовку к ближайшим занятиям.' },
            { role: 'user', content: 'ПАМЯТЬ ПРЕПОДАВАТЕЛЯ:\n- В конце писем подписывайся: С уважением, куратор.\nФАКТЫ:\nИванов: ср. 4,60.\nЗАДАЧА: похвали студента в 1 строку.' },
            { role: 'assistant', content: '**Иванов** показывает отличный результат — средний балл **4,60**.\n\nС уважением, куратор.' }
        ];
    }

    function cleanNanoResponse(text) {
        let s = String(text || '').replace(/\r\n/g, '\n').trim();
        if (!s) return '';
        // Снимаем внешнюю обёртку тройных кавычек, если Nano обернул Markdown-ответ в code fence
        const fenceMatch = s.match(/^```(?:markdown|md|txt)?\s*\n([\s\S]*?)\n```$/i);
        if (fenceMatch) s = fenceMatch[1].trim();
        // Убираем шаблонные вводные фразы и случайные англ. преамбулы (строго до первого знака препинания)
        s = s.replace(/^(?:(?:sure|here\s+is|certainly|of\s+course)[^.:\n!?]{0,45}[.:!\n]+\s*)+/i, '');
        s = s.replace(/^(?:(?:конечно|разумеется|хорошо|вот\s+(?:ваш\s+)?(?:ответ|сводка|анализ|текст|шаблон))[^.:\n!?]{0,45}[.:!\n]+\s*)+/i, '');
        s = s.replace(/^(?:Как\s+(?:языковая\s+модель|ИИ|нейросеть)|Я\s*[—\-]\s*(?:ИИ|искусственный\s+интеллект))[^.\n!?]*[.\n!?]+\s*/i, '');
        // Расцепляем слипшиеся заголовки и списки
        s = s.replace(/([^\n])(###\s+)/g, '$1\n\n$2');
        s = s.replace(/([.:!?])\s*(-\s+\*\*)/g, '$1\n$2');
        // Убираем лишние пустые строки
        s = s.replace(/\n{3,}/g, '\n\n').trim();
        return s;
    }

    function tryAnswerDeterministicQuery(question, data, dynamics = null) {
        const q = String(question || '').trim();
        const ql = q.toLowerCase();
        const students = Array.isArray(data?.students) ? data.students : [];
        const scheduleDays = Array.isArray(data?.scheduleDays) ? data.scheduleDays : [];
        if (!q) return null;

        // Не перехватываем генеративные/творческие задачи и правки текста, которые должен выполнять Nano
        if (/(характеристик|служеб|докладн|родител|домашн|дз|таблиц|сводк|динамик|постав|выстав|запомн|забуд|напиш|состав|придумай|тест|опросник|квиз|комментари|обратн\S*\s+связ|короче|сократи|подробнее|мягче|строже|перепиши|официальнее|проще)/i.test(ql)) {
            return null;
        }

        // 0a. Мгновенный точный ответ по расписанию (страница /schedule)
        if (scheduleDays.length > 0 && /(пар[аыу]|урок|заняти|расписан|сегодня|завтра|замен|понедельник|вторник|сред[ау]|четверг|пятниц|суббот|\b(?:пн|вт|ср|чт|пт|сб)\b)/i.test(ql)) {
            const fmtDay = (d) => {
                const head = `### ${d.dateLabel}${d.weekday ? ` (${d.weekday})` : ''}${d.isToday ? ' — сегодня' : ''}`;
                if (!d.lessons || d.lessons.length === 0) return `${head}\n- Занятий нет.`;
                return `${head}\n` + d.lessons.map(l => `- **${l.time}** — ${l.text}`).join('\n');
            };
            if (/замен/i.test(ql)) {
                const subLines = [];
                for (const d of scheduleDays) {
                    for (const l of (d.lessons || [])) {
                        if (/замен/i.test(l.text)) subLines.push(`- **${d.dateLabel} ${l.time}** — ${l.text}`);
                    }
                }
                return {
                    matched: true,
                    answer: subLines.length
                        ? `### Замены на этой неделе (${subLines.length})\n${subLines.join('\n')}`
                        : '### Замены\nЗамен в открытой неделе расписания не найдено.'
                };
            }
            if (/(вся\s+недел|на\s+недел|все\s+пары|вс[её]\s+расписан)/i.test(ql)) {
                return { matched: true, answer: scheduleDays.map(fmtDay).join('\n\n') };
            }
            const wdMap = [
                { re: /понедельник|\bпн\b/i, code: 'пн' },
                { re: /вторник|\bвт\b/i, code: 'вт' },
                { re: /сред[ауе]|\bср\b/i, code: 'ср' },
                { re: /четверг|\bчт\b/i, code: 'чт' },
                { re: /пятниц|\bпт\b/i, code: 'пт' },
                { re: /суббот|\bсб\b/i, code: 'сб' }
            ];
            for (const w of wdMap) {
                if (w.re.test(ql)) {
                    const day = scheduleDays.find(d => String(d.weekday || '').toLowerCase() === w.code);
                    if (day) return { matched: true, answer: fmtDay(day) };
                }
            }
            const todayIdx = scheduleDays.findIndex(d => d.isToday);
            if (/завтра/i.test(ql)) {
                const nextDay = todayIdx >= 0 ? scheduleDays[todayIdx + 1] : null;
                return {
                    matched: true,
                    answer: nextDay ? fmtDay(nextDay) : '### Завтра\nВ открытой неделе нет колонки на завтра.'
                };
            }
            const todayDay = todayIdx >= 0 ? scheduleDays[todayIdx] : null;
            if (todayDay) {
                return { matched: true, answer: fmtDay(todayDay) };
            }
        }

        if (students.length === 0) return null;

        const stats = analyzeJournalData(data);
        const mentioned = findMentionedStudents(q, data);

        // 0. Точное сравнение 2–4 студентов ("сравни Иванова и Петрова", "кто лучше: Иванов или Петров")
        if (mentioned.length >= 2 && /(сравни|кто\s+лучше|кто\s+хуже|отличи|разниц|\bvs\b)/i.test(ql)) {
            const cmp = mentioned.slice(0, 4);
            const fmtAvg = s => {
                const a = parseAvg(s);
                return a !== null ? a.toFixed(2).replace('.', ',') : 'нет';
            };
            const fmtNeed = s => {
                const a = parseAvg(s);
                const cnt = Array.isArray(s.marks) ? s.marks.length : 0;
                if (a === null) return 'нет оценок';
                if (a < 3.0) return `до 3: ${neededFivesFor(a, cnt, 3.0)}×«5»`;
                if (a < 3.5) return `до 4: ${neededFivesFor(a, cnt, 3.5)}×«5»`;
                if (a < 4.5) return `до 5: ${neededFivesFor(a, cnt, 4.5)}×«5»`;
                return 'порог 5 выполнен';
            };
            const header = `| Показатель | ${cmp.map(s => s.name).join(' | ')} |`;
            const sep = `| --- | ${cmp.map(() => '---').join(' | ')} |`;
            const rows = [
                `| Средний балл | ${cmp.map(s => `**${fmtAvg(s)}**`).join(' | ')} |`,
                `| Оценок | ${cmp.map(s => String(Array.isArray(s.marks) ? s.marks.length : 0)).join(' | ')} |`,
                `| Пропуски «н» | ${cmp.map(s => String(s.absences || 0)).join(' | ')} |`,
                `| Болезнь «б» | ${cmp.map(s => String(s.excused || 0)).join(' | ')} |`,
                `| До следующего порога | ${cmp.map(fmtNeed).join(' | ')} |`
            ];
            return {
                matched: true,
                answer: `### Сравнение студентов\n${header}\n${sep}\n${rows.join('\n')}`
            };
        }

        // 1. Точный расчёт по конкретному студенту ("что нужно Иванову до 5", "сколько пропусков у Петрова", "какой балл у ...")
        if (mentioned.length === 1 && /(сколько|балл|оцен|пропуск|прогул|нужно|до\s*[345]|аттестац|хватает)/i.test(ql)) {
            const st = mentioned[0];
            const avg = parseAvg(st);
            const avgStr = avg !== null ? avg.toFixed(2).replace('.', ',') : 'нет';
            const marksArr = Array.isArray(st.marks) ? st.marks : [];
            const marksStr = marksArr.length > 0 ? marksArr.join(', ') : 'нет';
            const lines = [
                `### ${st.name}`,
                `- Средний балл: **${avgStr}** (оценок: **${marksArr.length}** — ${marksStr}).`,
                `- Пропуски без уважительной причины («н»): **${st.absences || 0}**.`,
                `- Пропуски по болезни («б»): **${st.excused || 0}** (уважительные).`
            ];
            if (avg !== null) {
                const cnt = marksArr.length;
                const to3 = avg < 3.0 ? neededFivesFor(avg, cnt, 3.0) : 0;
                const to4 = avg < 3.5 ? neededFivesFor(avg, cnt, 3.5) : 0;
                const to5 = avg < 4.5 ? neededFivesFor(avg, cnt, 4.5) : 0;
                if (avg < 3.0) lines.push(`- До аттестации («3», от 3,00): нужно **${to3}** пятёрок подряд (минимум 3 оценки всего).`);
                else if (avg < 3.5) lines.push(`- До «4» (3,50): нужно **${to4}** пятёрок подряд; до «5» (4,50) — **${to5}**.`);
                else if (avg < 4.5) lines.push(`- До «5» (4,50): нужно **${to5}** пятёрок подряд.`);
                else lines.push('- Порог на **«5»** (4,50) уже выполнен.');
            } else if (marksArr.length < 3) {
                lines.push(`- Для аттестации нужно набрать минимум **${3 - marksArr.length}** оценки.`);
            }
            return { matched: true, answer: lines.join('\n'), studentName: st.name };
        }

        // 2. У кого меньше 4 оценок ("у кого меньше 4 оценок", "кому не хватает оценок", "кто без оценок")
        if (/(?:меньше\s*4|менее\s*4|мало\s+оцен|не\s+хватает\s+оцен|до\s*4\s*оцен|кому\s+нужн\S*\s+оцен|кто\s+без\s+оцен)/i.test(ql)) {
            const low = students
                .map(s => ({ s, count: Array.isArray(s.marks) ? s.marks.length : 0, avg: parseAvg(s) }))
                .filter(x => x.count < 4)
                .sort((a, b) => a.count - b.count || String(a.s.name || '').localeCompare(String(b.s.name || ''), 'ru'));
            const list = low.map(x => {
                const avgStr = x.avg !== null ? x.avg.toFixed(2).replace('.', ',') : 'нет';
                const absPart = x.s.absences ? `, прогулов «н»: ${x.s.absences}` : '';
                return `- **${x.s.name}**: **${x.count} из 4** (ср. балл: ${avgStr}${absPart})`;
            });
            return {
                matched: true,
                answer: list.length
                    ? `### Меньше 4 оценок (${list.length})\n${list.join('\n')}`
                    : '### Меньше 4 оценок\nУ всех студентов в открытом журнале уже 4 и более оценок.'
            };
        }

        // 3. Пограничные студенты ("кого можно вытянуть на 4 или 5", "кто пограничный")
        if (/(?:погранич|вытянуть|дотянуть|рядом\s+с\s*[45]|на\s+балл\s+выше|подтянуть)/i.test(ql)) {
            const list = stats.borderline.map(s => `- **${s.name}**: **${s.avg.toFixed(2).replace('.', ',')}** — до «${s.target.toFixed(2).replace('.', ',')}» нужно **${s.neededFives}** пятёрок подряд`);
            return {
                matched: true,
                answer: list.length
                    ? `### Пограничные студенты (${list.length})\n${list.join('\n')}`
                    : '### Пограничные студенты\nПограничных студентов (рядом с 3,50 или 4,50) в открытом журнале нет.'
            };
        }

        // 4. Топ-N лучших / отстающих ("топ-5 лучших", "топ-5 отстающих", "рейтинг группы")
        if (/(?:топ[\s-]*\d*|лучши[хе](?:\s+\d+)?|сильн\S*\s+студент|худши[хе](?:\s+\d+)?|слаб\S*\s+студент|антитоп|рейтинг\s+группы)/i.test(ql)) {
            const nMatch = ql.match(/\b(\d{1,2})\b/);
            const limit = nMatch ? Math.max(3, Math.min(15, Number(nMatch[1]))) : 5;
            const isWorst = /(худш|слаб|отста|снизу|антитоп)/i.test(ql);
            const ranked = students
                .map(s => ({ s, avg: parseAvg(s), count: Array.isArray(s.marks) ? s.marks.length : 0 }))
                .filter(x => x.avg !== null)
                .sort((a, b) => isWorst ? (a.avg - b.avg || b.count - a.count) : (b.avg - a.avg || b.count - a.count))
                .slice(0, limit);
            if (ranked.length === 0) {
                return { matched: true, answer: '### Рейтинг группы\nВ открытом журнале пока недостаточно оценок для расчёта рейтинга.' };
            }
            const title = isWorst ? `### Топ-${ranked.length} с самым низким баллом` : `### Топ-${ranked.length} лучших студентов`;
            const rows = ranked.map((x, idx) => `| ${idx + 1} | ${x.s.name} | **${x.avg.toFixed(2).replace('.', ',')}** | ${x.count} | ${x.s.absences || 0} |`);
            return {
                matched: true,
                answer: `${title}\n| # | Студент | Ср. балл | Оценок | Пропуски «н» |\n| --- | --- | --- | --- | --- |\n${rows.join('\n')}`
            };
        }

        // 5. Списочные вопросы по группе ("кто отличники", "кто двоечники / в зоне риска", "у кого больше всего пропусков", "средний балл группы")
        if (/(кто\s+отличник|отличники|лидеры)/i.test(ql)) {
            const list = stats.leaders.map(s => `- **${s.name}**: **${s.avg.toFixed(2).replace('.', ',')}**`);
            return {
                matched: true,
                answer: list.length
                    ? `### Отличники (${list.length})\n${list.join('\n')}`
                    : '### Отличники\nВ открытом журнале студентов со средним баллом от 4,50 пока нет.'
            };
        }
        if (/(кто\s+(?:в\s+зоне\s+риска|двоечник|не\s*аттест|отста[её]т)|зона\s+риска|двоечники)/i.test(ql)) {
            const list = stats.atRisk.map(s => `- **${s.name}**: ${s.reason || 'зона риска'}`);
            return {
                matched: true,
                answer: list.length
                    ? `### Зона риска (${list.length})\n${list.join('\n')}`
                    : '### Зона риска\nСтудентов в зоне риска аттестации нет.'
            };
        }
        if (/(кто\s+(?:прогулива|больше\s+всего\s+пропуск)|топ\s+пропуск|много\s+пропуск)/i.test(ql)) {
            const topAbs = students
                .filter(s => (s.absences || 0) > 0)
                .sort((a, b) => (b.absences || 0) - (a.absences || 0))
                .slice(0, 10);
            const list = topAbs.map(s => `- **${s.name}**: прогулов «н» — **${s.absences}**${s.excused ? ` (по болезни «б»: ${s.excused})` : ''}`);
            return {
                matched: true,
                answer: list.length
                    ? `### Пропуски без уважительной причины («н»)\n${list.join('\n')}`
                    : '### Пропуски «н»\nПрогулов («н») в открытом журнале не зафиксировано.'
            };
        }
        if (/(какой\s+средний\s+балл|средний\s+балл\s+группы|сколько\s+студентов)/i.test(ql)) {
            const avgStr = stats.groupAvg !== null ? stats.groupAvg.toFixed(2).replace('.', ',') : '—';
            return {
                matched: true,
                answer: [
                    '### Показатели группы',
                    `- Студентов в журнале: **${stats.total}**`,
                    `- Средний балл: **${avgStr}**`,
                    `- Успеваемость: **${stats.successPct}%**, качество знаний: **${stats.qualityPct}%**`,
                    `- В зоне риска: **${stats.atRisk.length}**, отличников: **${stats.leaders.length}**`
                ].join('\n')
            };
        }
        if (/(кого\s+(?:спросить|вызвать)|у\s+кого\s+мало\s+оценок)/i.test(ql) && students.length > 0) {
            return { matched: true, answer: buildAskPriorityReport(data) };
        }
        return null;
    }

    function buildAskPriorityReport(data) {
        const students = Array.isArray(data?.students) ? data.students : [];
        if (students.length === 0) {
            return '### Кого спросить\nОткройте вкладку журнала МЭШ, чтобы подобрать студентов по количеству оценок.';
        }
        const withCounts = students.map(s => ({
            name: s.name,
            count: Array.isArray(s.marks) ? s.marks.length : 0,
            avg: parseAvg(s),
            absences: Number(s.absences || 0)
        }));
        const lowCount = withCounts
            .filter(s => s.count < 4)
            .sort((a, b) => a.count - b.count || (a.avg ?? -1) - (b.avg ?? -1));
        if (lowCount.length > 0) {
            const rows = lowCount.slice(0, 12).map((s, i) => {
                const avgStr = s.avg !== null ? s.avg.toFixed(2).replace('.', ',') : '—';
                return `| ${i + 1} | ${s.name} | **${s.count}** | ${avgStr} | ${s.absences} |`;
            });
            return `### Кого спросить (меньше 4 оценок: ${lowCount.length})\n| # | Студент | Оценок | Ср. балл | «н» |\n| --- | --- | --- | --- | --- |\n${rows.join('\n')}`;
        }
        const lowestAvg = withCounts
            .slice()
            .sort((a, b) => (a.avg ?? 99) - (b.avg ?? 99) || a.count - b.count)
            .slice(0, 5);
        const rows = lowestAvg.map((s, i) => {
            const avgStr = s.avg !== null ? s.avg.toFixed(2).replace('.', ',') : '—';
            return `| ${i + 1} | ${s.name} | ${s.count} | **${avgStr}** | ${s.absences} |`;
        });
        return `### Кого спросить\nУ всех студентов от 4 оценок. Самые низкие средние баллы:\n| # | Студент | Оценок | Ср. балл | «н» |\n| --- | --- | --- | --- | --- |\n${rows.join('\n')}`;
    }

    function buildBorderlineReport(data) {
        const students = Array.isArray(data?.students) ? data.students : [];
        if (students.length === 0) {
            return '### На грани\nОткройте вкладку журнала МЭШ, чтобы увидеть пограничные баллы.';
        }
        const items = [];
        for (const s of students) {
            const avg = parseAvg(s);
            if (avg === null) continue;
            let target = null;
            if (avg >= 2.70 && avg < 3.00) target = 3.0;
            else if (avg >= 3.30 && avg < 3.50) target = 3.5;
            else if (avg >= 4.30 && avg < 4.50) target = 4.5;
            if (!target) continue;
            const count = Array.isArray(s.marks) ? s.marks.length : 0;
            const fives = neededFivesFor(avg, count, target);
            const targetMark = target === 3.0 ? '3' : (target === 3.5 ? '4' : '5');
            items.push({ name: s.name, avg, count, targetMark, fives });
        }
        items.sort((a, b) => a.fives - b.fives || b.avg - a.avg);
        if (items.length === 0) {
            return '### На грани\nПограничных студентов (2,70–2,99 / 3,30–3,49 / 4,30–4,49) в журнале нет.';
        }
        const rows = items.map(it =>
            `| ${it.name} | **${it.avg.toFixed(2).replace('.', ',')}** | На «${it.targetMark}» | **${it.fives}**×«5» |`
        );
        return `### Студенты на грани (${items.length})\n| Студент | Ср. балл | Цель | Сколько «5» нужно |\n| --- | --- | --- | --- |\n${rows.join('\n')}`;
    }

    function buildAbsencesReport(data) {
        const students = Array.isArray(data?.students) ? data.students : [];
        if (students.length === 0) {
            return '### Прогулы («н»)\nОткройте вкладку журнала МЭШ, чтобы проанализировать посещаемость.';
        }
        const unexcused = students
            .filter(s => Number(s.absences || 0) > 0)
            .sort((a, b) => Number(b.absences || 0) - Number(a.absences || 0));
        const sickOnly = students.filter(s => Number(s.absences || 0) === 0 && Number(s.excused || 0) > 0);
        if (unexcused.length === 0) {
            const note = sickOnly.length > 0 ? `\n\nБолеют («б», не прогул): ${sickOnly.map(s => `${s.name} (${s.excused})`).join(', ')}.` : '';
            return `### Прогулы («н»)\nПропусков без уважительной причины («н») не зафиксировано.${note}`;
        }
        const rows = unexcused.slice(0, 15).map((s, i) =>
            `| ${i + 1} | ${s.name} | **${s.absences}** | ${s.excused || 0} |`
        );
        const sickNote = sickOnly.length > 0
            ? `\n\nТолько по болезни («б», не прогул): ${sickOnly.length} студ.`
            : '';
        return `### Прогулы без уважительной причины («н»)\n| # | Студент | Прогулы «н» | Болезнь «б» |\n| --- | --- | --- | --- |\n${rows.join('\n')}${sickNote}`;
    }

    function buildTodayScheduleReport(data) {
        const scheduleDays = Array.isArray(data?.scheduleDays) ? data.scheduleDays : [];
        if (scheduleDays.length === 0) {
            return '### Пары сегодня\nОткройте раздел «Расписание» в МЭШ, чтобы увидеть пары на сегодня и замены.';
        }
        const today = scheduleDays.find(d => d.isToday) || scheduleDays[0];
        const head = `### ${today.dateLabel}${today.weekday ? ` (${today.weekday})` : ''}${today.isToday ? ' — сегодня' : ''}`;
        if (!today.lessons || today.lessons.length === 0) {
            return `${head}\n- Занятий нет.`;
        }
        const lessonsText = today.lessons.map(l => `- **${l.time}** — ${l.text}`).join('\n');
        const subs = today.lessons.filter(l => /замен/i.test(l.text));
        const subsNote = subs.length > 0 ? `\n\nЗамен сегодня: **${subs.length}**.` : '';
        return `${head}\n${lessonsText}${subsNote}`;
    }

    function findMentionedStudents(question, data) {
        const q = String(question || '').toLowerCase().trim();
        const students = Array.isArray(data?.students) ? data.students : [];
        if (!q || students.length === 0) return [];
        const matched = [];
        for (const s of students) {
            const parts = String(s.name || '').toLowerCase().split(/\s+/).filter(p => p.length >= 3);
            // Сравниваем по корню фамилии/имени (первые 4-5 букв для падежей: "Иванов" / "Иванову")
            const hit = parts.some(part => {
                const stem = part.length >= 5 ? part.slice(0, part.length - 1) : part;
                return q.includes(part) || (stem.length >= 4 && q.includes(stem));
            });
            if (hit) matched.push(s);
        }
        return matched.slice(0, 5);
    }

    function formatStudentCard(student) {
        const avg = parseAvg(student);
        const marks = Array.isArray(student.marks) ? student.marks : [];
        const avgStr = avg !== null ? avg.toFixed(2).replace('.', ',') : 'нет';
        const marksStr = marks.length ? marks.join(', ') : 'нет';
        const to4 = avg !== null && avg < 3.5 ? `, до 3.5 нужно ${neededFivesFor(avg, marks.length, 3.5)}×«5»` : '';
        const to5 = avg !== null && avg >= 3.5 && avg < 4.5 ? `, до 4.5 нужно ${neededFivesFor(avg, marks.length, 4.5)}×«5»` : '';
        return `- ${student.name}: ср. балл ${avgStr} (оценок: ${marks.length} [${marksStr}]${to4}${to5}), прогулы н: ${student.absences || 0}, болезнь б: ${student.excused || 0}`;
    }

    function buildFreeQuestionPrompt(question, data, { curatorGroups = [], memories = [] } = {}) {
        const compact = formatCompactForNano(data, { curatorGroups });
        const mentioned = findMentionedStudents(question, data);
        const focusedBlock = mentioned.length
            ? `\n\nДетально по упомянутым студентам:\n${mentioned.map(formatStudentCard).join('\n')}`
            : '';
        const memQuery = `${question} ${mentioned.map(m => m.name).join(' ')}`.trim();
        const matchedMems = memories.length ? searchMemories(memories, memQuery).slice(0, 5) : [];
        const memNoteBlock = matchedMems.length
            ? `\n\nЗАМЕТКИ ПРЕПОДАВАТЕЛЯ:\n${matchedMems.map(m => `- ${m.text}`).join('\n')}`
            : '';
        const noStudentsGuard = (!data?.students || data.students.length === 0)
            ? '\nВАЖНО: на этой странице НЕТ списка студентов и их оценок. Если вопрос касается человека/студента, которого нет в ФАКТАХ, НЕ выдумывай данные и не приписывай ему чужое расписание — честно скажи, что данных по нему на этой странице нет.'
            : '';
        return `ФАКТЫ:\n${compact}${focusedBlock}${memNoteBlock}\n\nВОПРОС ПРЕПОДАВАТЕЛЯ: ${question}${noStudentsGuard}\nОтветь кратко, без смайликов и строго по фактам выше.`;
    }

    function formatContextForPrompt(data) {
        if (!data || !Array.isArray(data.students) || data.students.length === 0) {
            return `Страница: ${data?.title || 'МЭШ'} (${data?.url || ''}). Таблица журнала не обнаружена.`;
        }
        const lines = [
            formatCompactForNano(data),
            '',
            'Полный список (ФИО | Ср. балл | Оценки | Пропуски н/б):'
        ];

        for (const s of data.students) {
            const marksStr = s.marks.length ? s.marks.join(',') : 'нет';
            const avgStr = s.avg !== null && s.avg !== undefined && s.avg !== '' ? String(s.avg) : '—';
            lines.push(`- ${s.name} | ср: ${avgStr} | оценки: ${marksStr} | н:${s.absences}, б:${s.excused}`);
        }
        return lines.join('\n');
    }

    function getJournalKey(url, title) {
        try {
            const u = new URL(url);
            return `${u.origin}${u.pathname}`.replace(/\/+$/, '');
        } catch {
            return String(title || 'mesh_journal').trim().toLowerCase();
        }
    }

    function createSnapshot(data, timestamp = Date.now()) {
        const stats = analyzeJournalData(data);
        const studentsMap = {};
        const students = Array.isArray(data?.students) ? data.students : [];
        for (const s of students) {
            const name = cleanName(s.name);
            if (!name) continue;
            studentsMap[name] = {
                avg: parseAvg(s),
                marksCount: Array.isArray(s.marks) ? s.marks.length : 0,
                absences: Number(s.absences || 0),
                excused: Number(s.excused || 0)
            };
        }
        return {
            at: timestamp,
            day: new Date(timestamp).toISOString().slice(0, 10),
            groupAvg: stats.groupAvg,
            qualityPct: stats.qualityPct,
            successPct: stats.successPct,
            students: studentsMap
        };
    }

    function mergeSnapshotHistory(history, snapshot, maxSnapshots = 15) {
        const list = Array.isArray(history) ? history.slice() : [];
        if (list.length > 0 && list[list.length - 1].day === snapshot.day) {
            list[list.length - 1] = snapshot;
        } else {
            list.push(snapshot);
        }
        return list.slice(-maxSnapshots);
    }

    function computeDynamics(currentData, history) {
        const list = Array.isArray(history) ? history : [];
        const currentStats = analyzeJournalData(currentData);
        const currentStudents = Array.isArray(currentData?.students) ? currentData.students : [];
        // Последний снимок в истории соответствует текущему состоянию, поэтому базой служит предпоследний
        let baseline = null;
        if (list.length >= 2) {
            baseline = list[list.length - 2];
        } else if (list.length === 1 && list[0].day !== new Date().toISOString().slice(0, 10)) {
            baseline = list[0];
        }

        const perStudent = {};
        const improved = [];
        const declined = [];
        const newAbsences = [];

        for (const s of currentStudents) {
            const name = cleanName(s.name);
            if (!name) continue;
            const currAvg = parseAvg(s);
            const currMarks = Array.isArray(s.marks) ? s.marks.length : 0;
            const currAbs = Number(s.absences || 0);
            const prev = baseline?.students?.[name] || null;
            const prevAvg = prev ? prev.avg : null;
            const deltaAvg = (currAvg !== null && prevAvg !== null) ? Math.round((currAvg - prevAvg) * 100) / 100 : null;
            const deltaMarks = prev ? currMarks - (prev.marksCount || 0) : 0;
            const deltaAbsences = prev ? currAbs - (prev.absences || 0) : 0;

            // Внутрижурнальный тренд по последним оценкам (работает даже при первом снимке!)
            const marks = Array.isArray(s.marks) ? s.marks : [];
            let recentTrend = null;
            if (marks.length >= 4) {
                const half = Math.floor(marks.length / 2);
                const firstHalf = marks.slice(0, half).reduce((a, b) => a + b, 0) / half;
                const secondHalf = marks.slice(half).reduce((a, b) => a + b, 0) / (marks.length - half);
                recentTrend = Math.round((secondHalf - firstHalf) * 100) / 100;
            }

            const item = { name, prevAvg, currAvg, deltaAvg, deltaMarks, deltaAbsences, recentTrend };
            perStudent[name] = item;

            if (deltaAvg !== null && deltaAvg >= 0.15) improved.push(item);
            else if (deltaAvg !== null && deltaAvg <= -0.15) declined.push(item);
            else if (deltaAvg === null && recentTrend !== null && recentTrend >= 0.4) improved.push(item);
            else if (deltaAvg === null && recentTrend !== null && recentTrend <= -0.4) declined.push(item);

            if (deltaAbsences >= 2) newAbsences.push(item);
        }

        improved.sort((a, b) => (b.deltaAvg ?? b.recentTrend ?? 0) - (a.deltaAvg ?? a.recentTrend ?? 0));
        declined.sort((a, b) => (a.deltaAvg ?? a.recentTrend ?? 0) - (b.deltaAvg ?? b.recentTrend ?? 0));
        newAbsences.sort((a, b) => b.deltaAbsences - a.deltaAbsences);

        const deltaGroupAvg = (currentStats.groupAvg !== null && baseline?.groupAvg !== null && baseline?.groupAvg !== undefined)
            ? Math.round((currentStats.groupAvg - baseline.groupAvg) * 100) / 100
            : null;
        const deltaQuality = (baseline && typeof baseline.qualityPct === 'number')
            ? currentStats.qualityPct - baseline.qualityPct
            : null;

        return {
            hasBaseline: !!baseline,
            baselineDay: baseline?.day || null,
            snapshotsCount: list.length,
            deltaGroupAvg,
            deltaQuality,
            improved,
            declined,
            newAbsences,
            perStudent,
            series: list.map(snap => ({ day: snap.day, groupAvg: snap.groupAvg, qualityPct: snap.qualityPct }))
        };
    }

    function getGradeDistribution(data) {
        const dist = { five: 0, four: 0, three: 0, two: 0, none: 0 };
        const students = Array.isArray(data?.students) ? data.students : [];
        for (const s of students) {
            const avg = parseAvg(s);
            if (avg === null) dist.none++;
            else if (avg >= 4.5) dist.five++;
            else if (avg >= 3.5) dist.four++;
            else if (avg >= 3.0) dist.three++;
            else dist.two++;
        }
        return dist;
    }

    function formatDynamicsForNano(dynamics, studentName = '') {
        if (!dynamics) return 'Динамика: данных пока нет.';
        const fmtDelta = (v) => (v === null || v === undefined ? 'нет базы' : `${v > 0 ? '+' : ''}${v.toFixed(2).replace('.', ',')}`);
        if (studentName) {
            const d = dynamics.perStudent?.[cleanName(studentName)];
            if (!d) return `Динамика по ${studentName}: данных нет.`;
            const parts = [];
            if (d.deltaAvg !== null) parts.push(`изменение ср. балла с ${dynamics.baselineDay}: ${fmtDelta(d.deltaAvg)}`);
            if (d.recentTrend !== null) parts.push(`тренд последних оценок: ${fmtDelta(d.recentTrend)}`);
            if (d.deltaAbsences > 0) parts.push(`новых прогулов н: +${d.deltaAbsences}`);
            return `Динамика (${d.name}): ${parts.length ? parts.join(', ') : 'стабильно (первый замер)'}.`;
        }
        const lines = [];
        if (dynamics.hasBaseline) {
            lines.push(`Динамика группы с ${dynamics.baselineDay} (снимков: ${dynamics.snapshotsCount}): ср. балл ${fmtDelta(dynamics.deltaGroupAvg)}, качество ${dynamics.deltaQuality >= 0 ? '+' : ''}${dynamics.deltaQuality}%.`);
        } else {
            lines.push(`Динамика: первый снимок (внутрижурнальный тренд по первой/второй половине оценок).`);
        }
        if (dynamics.improved.length) {
            lines.push('Выросли: ' + dynamics.improved.slice(0, 6).map(x => `${x.name} (${fmtDelta(x.deltaAvg ?? x.recentTrend)})`).join('; '));
        }
        if (dynamics.declined.length) {
            lines.push('Просели: ' + dynamics.declined.slice(0, 6).map(x => `${x.name} (${fmtDelta(x.deltaAvg ?? x.recentTrend)})`).join('; '));
        }
        if (dynamics.newAbsences.length) {
            lines.push('Рост прогулов (н): ' + dynamics.newAbsences.slice(0, 5).map(x => `${x.name} (+${x.deltaAbsences} н)`).join('; '));
        }
        return lines.join('\n');
    }

    function buildParentNoticePrompt(data, studentName, dynamics) {
        const title = data?.title || 'предмету';
        const students = Array.isArray(data?.students) ? data.students : [];
        const target = studentName
            ? students.find(s => cleanName(s.name) === cleanName(studentName))
            : null;
        if (target) {
            const card = formatStudentCard(target);
            const dyn = formatDynamicsForNano(dynamics, target.name);
            return `ФАКТЫ:\nПредмет/журнал: ${title}\n${card}\n${dyn}\n\nЗАДАЧА: напиши вежливое, деловое и конкретное уведомление для родителей студента ${target.name} (6–8 строк), которое можно сразу отправить в чат/МЭШ:\n- Укажи предмет, текущий средний балл и динамику (если есть).\n- Отдельно отметь прогулы «н» (если они > 0; болезнь «б» не называй прогулом).\n- Дай чёткую рекомендацию, что нужно сдать/исправить до аттестации.`;
        }
        const compact = formatCompactForNano(data);
        const dyn = formatDynamicsForNano(dynamics);
        return `ФАКТЫ:\n${compact}\n${dyn}\n\nЗАДАЧА: напиши 2 готовых коротких шаблона уведомлений для родителей (по 5–6 строк каждый):\n1. Для родителей студентов из зоны риска (с указанием причин и просьбой проконтролировать сдачу долгов).\n2. Для родителей пограничных студентов (поддержка: до более высокой оценки не хватает 1–2 пятёрок).`;
    }

    function buildDynamicsPrompt(data, dynamics, studentName) {
        const compact = formatCompactForNano(data);
        const dyn = formatDynamicsForNano(dynamics, studentName);
        if (studentName) {
            const target = (data?.students || []).find(s => cleanName(s.name) === cleanName(studentName));
            const card = target ? formatStudentCard(target) : '';
            return `ФАКТЫ:\nЖурнал: ${data?.title || 'МЭШ'}\n${card}\n${dyn}\n\nЗАДАЧА: разбери динамику студента ${studentName} (до 8 строк):\n1. Куда движется успеваемость (рост / спад / стабильно).\n2. Главный риск или точка роста.\n3. Одно конкретное действие преподавателю на ближайшем занятии.`;
        }
        return `ФАКТЫ:\n${compact}\n${dyn}\n\nЗАДАЧА: проанализируй динамику всей группы строго по фактам (до 12 строк):\n1. Общий тренд группы.\n2. Кто заметно вырос (кого похвалить).\n3. Кто просел или начал прогуливать (кого срочно взять на контроль).`;
    }

    function buildSummaryMarkdownTable(data, dynamics = null) {
        const students = Array.isArray(data?.students) ? data.students : [];
        if (students.length === 0) return '';
        const lines = [
            '| Студент | Ср. балл | Оценок | Пропуски н | Статус |',
            '| --- | --- | --- | --- | --- |'
        ];
        const sorted = students.slice().sort((a, b) => (parseAvg(a) ?? -1) - (parseAvg(b) ?? -1));
        for (const s of sorted) {
            const avg = parseAvg(s);
            const avgStr = avg !== null ? avg.toFixed(2).replace('.', ',') : 'н/а';
            const marksCount = Array.isArray(s.marks) ? s.marks.length : 0;
            const abs = Number(s.absences || 0);
            const dyn = dynamics?.perStudent?.[cleanName(s.name)];
            const deltaStr = (dyn && dyn.deltaAvg !== null && dyn.deltaAvg !== 0)
                ? ` (${dyn.deltaAvg > 0 ? '+' : ''}${dyn.deltaAvg.toFixed(2).replace('.', ',')})`
                : '';
            const status = avg === null || marksCount < 3 ? 'Мало оценок'
                : avg < 3.0 ? 'Риск'
                : (avg >= 3.35 && avg < 3.55) || (avg >= 4.35 && avg < 4.55) ? 'Пограничный'
                : avg >= 4.5 ? 'Отличник'
                : 'Норма';
            lines.push(`| ${s.name} | ${avgStr}${deltaStr} | ${marksCount} | ${abs} | ${status} |`);
        }
        return lines.join('\n');
    }

    function parseInlineMarkdown(text) {
        const str = String(text || '');
        const tokens = [];
        const re = /(\*\*([^*]+)\*\*|`([^`]+)`)/g;
        let lastIndex = 0;
        let match;
        while ((match = re.exec(str)) !== null) {
            if (match.index > lastIndex) {
                tokens.push({ type: 'text', value: str.slice(lastIndex, match.index) });
            }
            if (match[2] !== undefined) {
                tokens.push({ type: 'bold', value: match[2] });
            } else if (match[3] !== undefined) {
                tokens.push({ type: 'code', value: match[3] });
            }
            lastIndex = re.lastIndex;
        }
        if (lastIndex < str.length) {
            tokens.push({ type: 'text', value: str.slice(lastIndex) });
        }
        return tokens;
    }

    function parseMarkdownBlocks(text) {
        const rawLines = String(text || '').replace(/\r\n/g, '\n').split('\n');
        const blocks = [];
        let paraBuf = [];

        const flushPara = () => {
            const joined = paraBuf.join('\n').trim();
            if (joined) blocks.push({ type: 'paragraph', content: joined });
            paraBuf = [];
        };
        const splitRow = (line) => {
            const trimmed = line.trim().replace(/^\|/, '').replace(/\|$/, '');
            return trimmed.split('|').map(c => c.trim());
        };
        const isSeparatorRow = (line) => {
            const cells = splitRow(line);
            return cells.length >= 2 && cells.every(c => /^:?-{2,}:?$/.test(c));
        };

        let i = 0;
        while (i < rawLines.length) {
            const line = rawLines[i];
            const trimmed = line.trim();

            if (!trimmed) {
                flushPara();
                i++;
                continue;
            }

            // 1. Markdown-таблица
            const next = rawLines[i + 1];
            if (trimmed.includes('|') && next && next.includes('|') && isSeparatorRow(next)) {
                flushPara();
                const headers = splitRow(trimmed);
                const rows = [];
                i += 2;
                while (i < rawLines.length && rawLines[i].includes('|') && rawLines[i].trim() !== '') {
                    rows.push(splitRow(rawLines[i]));
                    i++;
                }
                blocks.push({ type: 'table', headers, rows });
                continue;
            }

            // 2. Заголовки (#, ##, ###)
            const headingMatch = trimmed.match(/^(#{1,4})\s+(.+)$/);
            if (headingMatch) {
                flushPara();
                blocks.push({ type: 'heading', level: headingMatch[1].length, content: headingMatch[2].trim() });
                i++;
                continue;
            }

            // 3. Маркированный список (- / * / •)
            if (/^[-*•]\s+/.test(trimmed)) {
                flushPara();
                const items = [];
                while (i < rawLines.length && /^[-*•]\s+/.test(rawLines[i].trim())) {
                    items.push(rawLines[i].trim().replace(/^[-*•]\s+/, ''));
                    i++;
                }
                blocks.push({ type: 'ul', items });
                continue;
            }

            // 4. Нумерованный список (1. / 1))
            if (/^\d+[.)]\s+/.test(trimmed)) {
                flushPara();
                const items = [];
                while (i < rawLines.length && /^\d+[.)]\s+/.test(rawLines[i].trim())) {
                    items.push(rawLines[i].trim().replace(/^\d+[.)]\s+/, ''));
                    i++;
                }
                blocks.push({ type: 'ol', items });
                continue;
            }

            paraBuf.push(trimmed);
            i++;
        }
        flushPara();
        return blocks;
    }

    function appendInlineTokens(el, text) {
        const doc = el.ownerDocument;
        for (const tok of parseInlineMarkdown(text)) {
            if (tok.type === 'bold') {
                const strong = doc.createElement('strong');
                strong.textContent = tok.value;
                el.appendChild(strong);
            } else if (tok.type === 'code') {
                const code = doc.createElement('code');
                code.textContent = tok.value;
                el.appendChild(code);
            } else {
                el.appendChild(doc.createTextNode(tok.value));
            }
        }
    }

    function renderMarkdownInto(container, text) {
        const doc = container.ownerDocument;
        container.dataset.rawText = String(text || '');
        container.innerHTML = '';
        const blocks = parseMarkdownBlocks(text);
        if (blocks.length === 0) {
            container.textContent = String(text || '');
            return;
        }
        for (const block of blocks) {
            if (block.type === 'heading') {
                const h = doc.createElement('h4');
                h.className = 'md-heading';
                appendInlineTokens(h, block.content);
                container.appendChild(h);
            } else if (block.type === 'paragraph') {
                const p = doc.createElement('p');
                p.className = 'md-para';
                appendInlineTokens(p, block.content);
                container.appendChild(p);
            } else if (block.type === 'ul' || block.type === 'ol') {
                const list = doc.createElement(block.type);
                list.className = 'md-list';
                for (const item of block.items) {
                    const li = doc.createElement('li');
                    appendInlineTokens(li, item);
                    list.appendChild(li);
                }
                container.appendChild(list);
            } else if (block.type === 'table') {
                const wrap = doc.createElement('div');
                wrap.className = 'md-table-wrap';
                const table = doc.createElement('table');
                table.className = 'md-table';
                const thead = doc.createElement('thead');
                const hr = doc.createElement('tr');
                for (const h of block.headers) {
                    const th = doc.createElement('th');
                    appendInlineTokens(th, h);
                    hr.appendChild(th);
                }
                thead.appendChild(hr);
                table.appendChild(thead);
                const tbody = doc.createElement('tbody');
                for (const row of block.rows) {
                    const tr = doc.createElement('tr');
                    for (let c = 0; c < block.headers.length; c++) {
                        const td = doc.createElement('td');
                        appendInlineTokens(td, row[c] !== undefined ? row[c] : '');
                        tr.appendChild(td);
                    }
                    tbody.appendChild(tr);
                }
                table.appendChild(tbody);
                wrap.appendChild(table);
                container.appendChild(wrap);
            }
        }
    }

    function parseGradeCommand(text, data) {
        const raw = String(text || '').trim();
        if (!/(?:поставь|выстави|поставьте|выставьте|проставь)/i.test(raw)) {
            return null;
        }
        const students = Array.isArray(data?.students) ? data.students : [];
        // Ищем явное указание даты ("на 14", "за 14.11", "14 ноября", "на 2 число")
        let dateQuery = null;
        const dateMatch = raw.match(/(?:на|за)\s+(\d{1,2}(?:[./]\d{1,2})?(?:\s+(?:январ|феврал|март|апрел|ма[йя]|июн|июл|август|сентябр|октябр|ноябр|декабр)[а-яё]*)?)/i)
            || raw.match(/\b(\d{1,2}[./]\d{1,2})\b/);
        if (dateMatch) {
            dateQuery = dateMatch[1].trim();
        }
        // Убираем фрагмент даты перед поиском оценки, чтобы день месяца (например "на 2" или "на 4") не перепутался с оценкой!
        const withoutDate = dateMatch ? raw.replace(dateMatch[0], ' ') : raw;

        const entries = [];
        // Случай "поставь всем 5"
        const allMatch = withoutDate.match(/всем\s+(?:оценк[уи]\s+)?([2345])\b/i);
        if (allMatch) {
            const grade = Number(allMatch[1]);
            for (const s of students) {
                entries.push({ name: s.name, grade });
            }
            return { entries, dateQuery, isAll: true };
        }

        // Разбиваем по запятым / союзу "и" для команд вида "поставь Иванову 5 и Петрову 4"
        const chunks = withoutDate.split(/(?:,|;|\s+и\s+)/i);
        for (const chunk of chunks) {
            const gradeMatch = chunk.match(/(?:^|\s)([2345])(?=\s|$|[.,!?;])/);
            if (!gradeMatch) continue;
            const grade = Number(gradeMatch[1]);
            const matched = findMentionedStudents(chunk, data);
            for (const s of matched) {
                if (!entries.some(e => e.name === s.name)) {
                    entries.push({ name: s.name, grade });
                }
            }
        }

        if (entries.length === 0) {
            // Если фамилия не сматчилась с журналом, но оценка есть — вернём команду с пустым entries для вежливого уточнения
            const fallbackGrade = withoutDate.match(/(?:^|\s)([2345])(?=\s|$|[.,!?;])/);
            if (fallbackGrade) {
                return { entries: [], dateQuery, unmatchedText: raw, fallbackGrade: Number(fallbackGrade[1]) };
            }
            return null;
        }
        return { entries, dateQuery, isAll: false };
    }

    function getAvailableLessonColumns(data) {
        const cols = Array.isArray(data?.lessonColumns) ? data.lessonColumns : [];
        return cols.filter(c => !c.isTopicAvg && !c.isSummary && !c.isActionCol && typeof c.colIndex === 'number');
    }

    function matchLessonColumnsByDate(data, dateQuery) {
        const avail = getAvailableLessonColumns(data);
        const q = String(dateQuery || '').trim().toLowerCase();
        if (!q) return [];
        const dayMatch = q.match(/^(\d{1,2})(?:[./](\d{1,2}))?/);
        const targetDay = dayMatch ? String(Number(dayMatch[1])) : null;
        const monthMap = {
            '01': 'январ', '1': 'январ', '02': 'феврал', '2': 'феврал', '03': 'март', '3': 'март',
            '04': 'апрел', '4': 'апрел', '05': 'ма', '5': 'ма', '06': 'июн', '6': 'июн',
            '07': 'июл', '7': 'июл', '08': 'август', '8': 'август', '09': 'сентябр', '9': 'сентябр',
            '10': 'октябр', '11': 'ноябр', '12': 'декабр'
        };
        let targetMonthStem = dayMatch && dayMatch[2] ? monthMap[dayMatch[2]] : null;
        if (!targetMonthStem) {
            const mWord = q.match(/(январ|феврал|март|апрел|ма[йя]|июн|июл|август|сентябр|октябр|ноябр|декабр)/i);
            if (mWord) targetMonthStem = mWord[1].toLowerCase().slice(0, 4);
        }

        const matched = avail.filter(c => {
            const lbl = String(c.label || '').toLowerCase();
            const month = String(c.month || '').toLowerCase();
            if (targetDay) {
                const dayHit = new RegExp(`(?:^|\\D)0?${targetDay}(?:\\D|$)`).test(lbl);
                if (!dayHit) return false;
                if (targetMonthStem && month && !month.includes(targetMonthStem)) return false;
                return true;
            }
            return lbl.includes(q) || (month && `${lbl} ${month}`.includes(q));
        });
        return matched;
    }

    // Самодостаточная функция для chrome.scripting.executeScript: выставляет оценки через API МЭШ СПО
    async function submitGradesOnPage(requests) {
        if (!Array.isArray(requests) || requests.length === 0) {
            return { okCount: 0, failCount: 0, results: [], error: 'Список оценок пуст' };
        }
        const getCookie = name => {
            const m = document.cookie.match(new RegExp('(?:^|; )' + name + '=([^;]*)'));
            return m ? decodeURIComponent(m[1]) : '';
        };
        let stored = {};
        try { stored = JSON.parse(sessionStorage.getItem('MESH_AUTH_HEADERS') || sessionStorage.getItem('MESH_KTP_HEADERS') || '{}'); } catch {}
        const aupd = (stored.Authorization || stored.authorization || '').replace(/^Bearer\s+/i, '') || getCookie('aupd_token');
        const profileId = stored['Profile-Id'] || stored['profile-id'] || getCookie('profile_id') || localStorage.getItem('MES_API_PROFILE_ID') || '';
        if (!aupd || !profileId) {
            return { okCount: 0, failCount: requests.length, results: [], error: 'Нет авторизации МЭШ. Обновите страницу журнала.' };
        }

        const rows = Array.from(document.querySelectorAll('tbody tr')).filter(tr => tr.querySelectorAll('td').length >= 2);
        const rowByName = new Map();
        for (const tr of rows) {
            const cells = Array.from(tr.children).filter(el => el.tagName === 'TD' || el.tagName === 'TH');
            if (cells.length < 2) continue;
            const clean = (cells[0].textContent || '').replace(/\s+/g, ' ').trim().replace(/^\d+\s*\.?\s*/, '').trim().toLowerCase();
            if (clean) rowByName.set(clean, cells);
        }

        const gsIds = [50365, 35133, 40166];
        const results = [];
        let okCount = 0;
        let failCount = 0;
        let fatalStop = false;

        for (const req of requests) {
            if (fatalStop) {
                failCount++;
                results.push({ name: req.name, grade: req.grade, ok: false, error: 'Остановлено после ошибки сервера' });
                continue;
            }
            const cells = rowByName.get(String(req.name || '').trim().toLowerCase());
            const td = cells ? cells[req.colIndex] : null;
            const markNode = td ? (td.hasAttribute('data-test-component') || td.hasAttribute('data-test-id') ? td : td.querySelector('[data-test-component*="markCell"], [data-test-id*="markCell"]')) : null;
            const attr = markNode?.getAttribute('data-test-component') || markNode?.getAttribute('data-test-id') || '';
            const parts = attr.replace('markCell-', '').split('_');
            const studentId = parseInt(parts[0], 10);
            const lessonId = parseInt(parts[1], 10);
            const domCfId = parts[2] && parts[2] !== 'null' && parts[2] !== 'undefined' ? parseInt(parts[2], 10) : null;

            if (!studentId || !lessonId) {
                failCount++;
                results.push({ name: req.name, grade: req.grade, ok: false, error: 'Ячейка урока заблокирована или не найдена' });
                continue;
            }

            let posted = false;
            let lastErr = '';
            const cfCandidates = domCfId ? [domCfId, null] : [null];
            for (const cf of cfCandidates) {
                if (posted || fatalStop) break;
                for (const gs of gsIds) {
                    const headers = new Headers();
                    headers.set('Accept', 'application/json');
                    headers.set('Content-Type', 'application/json');
                    headers.set('Authorization', `Bearer ${aupd}`);
                    headers.set('Profile-Id', String(profileId));
                    headers.set('x-mes-subsystem', 'journalw');
                    const payload = {
                        comment: '',
                        is_exam: false,
                        is_criterion: false,
                        is_point: false,
                        point_date: '',
                        schedule_lesson_id: lessonId,
                        student_profile_id: studentId,
                        teacher_id: parseInt(profileId, 10),
                        control_form_id: cf,
                        weight: Number(req.weight || 1),
                        theme_frame_integration_id: null,
                        course_lesson_topic_id: null,
                        grade_origins: [{ grade_origin: String(req.grade), grade_system_id: gs }],
                        grade_system_type: false
                    };
                    try {
                        const res = await fetch('https://school.mos.ru/api/profeducation/core/teacher/v1/marks', {
                            method: 'POST',
                            headers,
                            credentials: 'include',
                            body: JSON.stringify(payload),
                            signal: AbortSignal.timeout(20000)
                        });
                        if (res.ok) {
                            posted = true;
                            break;
                        }
                        lastErr = `HTTP ${res.status}`;
                        if (res.status === 401 || res.status === 403 || res.status === 429 || res.status >= 500) {
                            fatalStop = true;
                            break;
                        }
                    } catch (err) {
                        lastErr = err?.message || 'Ошибка сети';
                        fatalStop = true;
                        break;
                    }
                }
            }
            if (posted) {
                okCount++;
                results.push({ name: req.name, grade: req.grade, ok: true });
            } else {
                failCount++;
                results.push({ name: req.name, grade: req.grade, ok: false, error: lastErr || 'Не удалось выставить' });
            }
        }
        return { okCount, failCount, results };
    }

    // Самодостаточная функция для безопасной вставки текста ДЗ в открытую форму МЭШ
    function fillHomeworkFieldOnPage(homeworkText) {
        const text = String(homeworkText || '').trim();
        if (!text) return { ok: false, error: 'Пустой текст ДЗ' };
        const isVisible = (el) => {
            if (!el || el.closest('[id^="mesh-"], [id^="speedmesh-"]')) return false;
            const r = el.getBoundingClientRect();
            return r.width > 40 && r.height > 20;
        };
        const selectors = [
            '[role="dialog"] textarea',
            '.ant-modal textarea',
            '.ant-drawer textarea',
            'textarea[placeholder*="задан" i]',
            'textarea[placeholder*="комментар" i]',
            'textarea[placeholder*="описан" i]',
            'textarea',
            '[role="dialog"] [contenteditable="true"]',
            '[contenteditable="true"]'
        ];
        let target = null;
        for (const sel of selectors) {
            const candidates = Array.from(document.querySelectorAll(sel)).filter(isVisible);
            if (candidates.length > 0) {
                target = candidates[0];
                break;
            }
        }
        if (!target) {
            return { ok: false, error: 'Откройте окно выдачи ДЗ в МЭШ (текст скопирован в буфер обмена).' };
        }
        target.focus();
        if (target.isContentEditable) {
            target.textContent = text;
            target.dispatchEvent(new Event('input', { bubbles: true }));
            target.dispatchEvent(new Event('change', { bubbles: true }));
        } else {
            const proto = target.tagName === 'TEXTAREA' ? window.HTMLTextAreaElement.prototype : window.HTMLInputElement.prototype;
            const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
            if (setter) setter.call(target, text);
            else target.value = text;
            target.dispatchEvent(new Event('input', { bubbles: true }));
            target.dispatchEvent(new Event('change', { bubbles: true }));
        }
        return { ok: true };
    }

    const DOCUMENT_TEMPLATES = {
        characteristic_general: [
            'ХАРАКТЕРИСТИКА',
            'Дана [ФИО], [дата рождения] г.р., обучающемуся на [курс] курсе очной формы обучения по специальности [код и наименование специальности] (группа [Группа]) с [год] года.',
            'За время обучения зарекомендовал себя как студент, осваивающий учебный план [уровень освоения]. Средний балл по результатам текущей успеваемости на [дата] составляет [средний балл], [наличие/отсутствие задолженностей]. Пропущено [часы] академических часов ([причины пропусков]).',
            'Принимает участие в [конференциях / олимпиадах / проектах]. Владеет [профессиональными навыками].',
            'В коллективе поддерживает ровные отношения с однокурсниками, с преподавателями общается корректно. Поддерживается связь с законными представителями. Дисциплинарных взысканий [не имеет / перечень].',
            'Характеристика выдана для представления [назначение].',
            'Куратор группы [Группа] — _____________ / [И.О. Фамилия] /',
            'Заведующий отделением — _____________ / [И.О. Фамилия] /',
            'Дата: [дата] г.'
        ].join('\n\n'),
        characteristic_sp: [
            'ХАРАКТЕРИСТИКА',
            '[ФИО], [дата рождения] г.р., проживающий по адресу: [адрес]. Зачислен с [дата] по программе ППССЗ по специальности [код и наименование специальности], форма обучения очная.',
            'Учебная мотивация и посещаемость: [описание успеваемости, пропусков без уважительной причины и опозданий].',
            'Список дисциплин с риском неаттестации: [перечень предметов или «задолженностей нет»].',
            'Профилактическая работа: [проведённые беседы с обучающимся и законными представителями, сроки исправления].',
            'Заведующий отделением — _____________ / [И.О. Фамилия] /',
            'Куратор группы [Группа] — _____________ / [И.О. Фамилия] /',
            'Дата: [дата] г.'
        ].join('\n\n'),
        memo_student: [
            'Кому: Заведующему отделением [И.О. Фамилия]',
            'От: преподавателя (куратора) [И.О. Фамилия]',
            '',
            'СЛУЖЕБНАЯ ЗАПИСКА',
            'Довожу до Вашего сведения, что студент группы [Группа] [ФИО] по состоянию на [дата] г. [суть ситуации: пропуски «н» в ак. часах / отсутствие оправдательных документов / академические задолженности].',
            'Принятые меры: [личная беседа, уведомление законных представителей, назначенные сроки].',
            '[дата] г.   _____________ / [И.О. Фамилия] /'
        ].join('\n'),
        memo_group: [
            'Кому: Заведующему отделением [И.О. Фамилия]',
            'От: преподавателя (куратора) [И.О. Фамилия]',
            '',
            'СЛУЖЕБНАЯ ЗАПИСКА',
            'Я, [И.О. Фамилия], куратор группы [Группа], информирую Вас о состоянии посещаемости и успеваемости студентов на [дата] г.',
            'Список студентов (причины / задолженности):',
            '- [ФИО] — [причина / ак. часы / средний балл]',
            'Принятые меры и предложения: [текст].',
            '[дата] г.   _____________ / [И.О. Фамилия] /'
        ].join('\n')
    };

    function buildCharacteristicPrompt(data, studentName, { tags = [], purpose = 'Для администрации / СП', dynamics = null, curatorGroups = [] } = {}) {
        const todayRu = new Date().toLocaleDateString('ru-RU');
        const students = Array.isArray(data?.students) ? data.students : [];
        const target = studentName
            ? students.find(s => cleanName(s.name) === cleanName(studentName))
            : null;
        const groupName = normalizeCuratorGroups(curatorGroups)[0]
            || extractGroupMentions(`${data?.title || ''} ${data?.url || ''}`)[0]?.raw
            || '[Группа]';
        const tagsStr = Array.isArray(tags) && tags.length > 0 ? tags.join(', ') : 'нейтральный профиль (без доп. тегов)';
        const isSp = /(?:^|\s)(?:сп|совет\s+профилактик|администрац)/i.test(String(purpose || ''));

        if (!target) {
            return `ФАКТЫ:\nЖурнал: ${data?.title || 'МЭШ'}\nГруппа: ${groupName}\nНазначение: ${purpose}\nОтмеченные качества: ${tagsStr}\n\nЗАДАЧА: составь универсальный деловой шаблон характеристики на обучающегося СПО (для ${purpose}) строго без шапки, реквизитов и картинки/логотипа колледжа — начинай сразу с заголовка **ХАРАКТЕРИСТИКА**, используя плейсхолдеры [ФИО], [дата рождения], [специальность], [И.О. Фамилия] и дату ${todayRu} г.`;
        }

        const avg = parseAvg(target);
        const level = avg === null ? 'недостаточно оценок для оценки уровня'
            : avg >= 4.5 ? 'высокий'
            : avg >= 3.5 ? 'хороший'
            : avg >= 3.0 ? 'удовлетворительный'
            : 'низкий';
        const card = formatStudentCard(target);
        const dyn = dynamics ? formatDynamicsForNano(dynamics, target.name) : '';

        const structure = isSp ? [
            'ЗАДАЧА: составь официальную характеристику на Совет профилактики / для администрации строго без шапки, реквизитов и картинки/логотипа колледжа (начинай сразу с заголовка, неизвестные реквизиты оставляй в квадратных скобках):',
            '1. Заголовок: **ХАРАКТЕРИСТИКА**',
            `   **${target.name}**, [дата рождения] г.р., проживающий по адресу: [адрес]. Зачислен в [Наименование образовательной организации] с [дата] по программе ППССЗ по специальности [код и наименование специальности], группа ${groupName}, форма обучения очная.`,
            '2. Учебная мотивация и поведение на занятиях: органично раскрой отмеченные теги поведения в деловом педагогическом стиле.',
            '3. Пропуски и опоздания: укажи неуважительные пропуски «н» и академические часы строго из ФАКТОВ (пропуски по болезни «б» не называй прогулами).',
            '4. Список предметов с риском неаттестации (н/я, «2»): перечисли строго из ФАКТОВ (если долгов нет, так и укажи).',
            '5. Профилактическая работа: беседы с обучающимся и законными представителями, назначенные сроки исправления ([уточнить даты]).',
            `6. Подписи: Заведующий отделением — _____________ / [И.О. Фамилия] /; Куратор группы ${groupName} — _____________ / [И.О. Фамилия] /; дата: ${todayRu} г.`
        ] : [
            'ЗАДАЧА: составь официальную деловую характеристику на обучающегося СПО строго без шапки, реквизитов и картинки/логотипа колледжа (начинай сразу с заголовка, неизвестные реквизиты оставляй в квадратных скобках):',
            '1. Заголовок: **ХАРАКТЕРИСТИКА**',
            `   Дана **${target.name}**, [дата рождения] г.р., обучающемуся в [Наименование образовательной организации] на [курс] курсе очной формы обучения по специальности [код и наименование специальности] (группа ${groupName}) с [год] года.`,
            `2. Успеваемость и посещаемость: уровень освоения учебного плана (${level}), средний балл по результатам текущей успеваемости на ${todayRu} г., наличие/отсутствие «2» и задолженностей, академические часы пропусков (уважительные «б» vs неуважительные «н») строго из ФАКТОВ.`,
            '3. Активность и навыки: участие в проектах, олимпиадах и мероприятиях, профессиональные навыки (на основе тегов).',
            '4. Поведение и связь с родителями: отношения с однокурсниками и преподавателями, поддержание связи с законными представителями, дисциплинарные взыскания.',
            `5. Назначение: Характеристика выдана для представления (${purpose}).`,
            `6. Подписи: Куратор группы ${groupName} — _____________ / [И.О. Фамилия] /; Заведующий отделением — _____________ / [И.О. Фамилия] /; дата: ${todayRu} г.`
        ];

        return [
            'ФАКТЫ:',
            `Дисциплина/журнал: ${data?.title || 'МЭШ'}`,
            `Группа: ${groupName}`,
            `Назначение характеристики: ${purpose}`,
            `Отмеченные теги поведения: ${tagsStr}`,
            `Уровень успеваемости: ${level}`,
            card,
            dyn,
            '',
            ...structure
        ].filter(Boolean).join('\n');
    }

    function buildMemoPrompt(data, { studentName = '', dynamics = null, debtorsRegistry = null, curatorGroups = [] } = {}) {
        const todayRu = new Date().toLocaleDateString('ru-RU');
        const groupName = normalizeCuratorGroups(curatorGroups)[0]
            || extractGroupMentions(`${data?.title || ''} ${data?.url || ''}`)[0]?.raw
            || debtorsRegistry?.courseName
            || '[Группа]';
        const students = Array.isArray(data?.students) ? data.students : [];
        const target = studentName
            ? students.find(s => cleanName(s.name) === cleanName(studentName))
            : null;

        let factsBlock = '';
        if (target) {
            factsBlock = [
                `Дисциплина/журнал: ${data?.title || 'МЭШ'}`,
                `Группа: ${groupName}`,
                formatStudentCard(target),
                dynamics ? formatDynamicsForNano(dynamics, target.name) : ''
            ].filter(Boolean).join('\n');
        } else {
            const parts = [formatCompactForNano(data, { curatorGroups })];
            if (dynamics) parts.push(formatDynamicsForNano(dynamics));
            if (debtorsRegistry?.hasData) parts.push(formatDebtorsReport(debtorsRegistry));
            factsBlock = parts.join('\n\n');
        }

        const structure = target ? [
            `ЗАДАЧА: составь персональную служебную записку по студенту ${target.name} (группа ${groupName}) строго без шапки и картинки/логотипа колледжа (без выдуманных фамилий и дат; неизвестные ФИО оставь в квадратных скобках):`,
            '1. Адресат:',
            '   Кому: Заведующему отделением [И.О. Фамилия]',
            '   От: преподавателя (куратора) [И.О. Фамилия]',
            '2. Заголовок: **СЛУЖЕБНАЯ ЗАПИСКА**',
            `3. Основная часть: «Довожу до Вашего сведения, что студент группы ${groupName} ${target.name} по состоянию на ${todayRu} г. ...» — опиши конкретные факты о пропусках «н» (в ак. часах), отсутствии подтверждающих документов и задолженностях/среднем балле по дисциплине «${data?.title || 'МЭШ'}» строго из ФАКТОВ (болезнь «б» не включай в прогулы).`,
            '4. Принятые меры: личная беседа, связь с законными представителями ([уточнить при необходимости]).',
            `5. Дата и подпись: ${todayRu} г.   _____________ / [И.О. Фамилия] /`
        ] : [
            `ЗАДАЧА: составь групповую служебную записку по группе ${groupName} строго без шапки и картинки/логотипа колледжа (без выдуманных фамилий и дат; неизвестные ФИО оставь в квадратных скобках):`,
            '1. Адресат:',
            '   Кому: Заведующему отделением [И.О. Фамилия]',
            '   От: преподавателя (куратора) [И.О. Фамилия]',
            '2. Заголовок: **СЛУЖЕБНАЯ ЗАПИСКА**',
            `3. Основная часть: «Довожу до Вашего сведения (как куратор группы ${groupName}), что по состоянию на ${todayRu} г. ...» — сводка по присутствию/пропускам и чёткий список студентов из зоны риска / с долгами / с прогулами «н» (укажи причины: «н» — без уважительной причины, «б» — больничный, [по заявлению]) и средними баллами строго из ФАКТОВ.`,
            '4. Принятые меры и предложение: информирование законных представителей, назначение сроков сдачи, рассмотрение на комиссии.',
            `5. Дата и подпись: ${todayRu} г.   _____________ / [И.О. Фамилия] /`
        ];

        return [
            'ФАКТЫ:',
            factsBlock,
            '',
            ...structure
        ].join('\n');
    }

    function resolveFollowUpQuery(question, { lastStudent = '', lastReply = '' } = {}) {
        const q = String(question || '').trim();
        if (!q) return null;
        const ql = q.toLowerCase();

        // 1. Уточнение / редактура последнего ответа ("сделай короче", "перепиши мягче", "официальнее")
        const isRewrite = q.length <= 160 &&
            /(?:^|\s)(?:короче|сократи|уменьш|подробнее|разверни|мягче|добрее|строже|ж[её]стче|перепиши|переформулируй|официальнее|деловее|проще|добавь\s+в\s+текст|убери\s+из\s+текста)(?=\s|[.,!?]|$)/i.test(ql);
        if (isRewrite && String(lastReply || '').trim()) {
            const prev = String(lastReply).trim().slice(0, 2000);
            return {
                type: 'rewrite',
                rewritePrompt: [
                    'ИСХОДНЫЙ ТЕКСТ:',
                    prev,
                    '',
                    `ПРАВКА ПРЕПОДАВАТЕЛЯ: ${q}`,
                    'Перепиши текст с учётом правки. Сохрани все факты, фамилии и цифры без изменений. Без вступлений и смайликов.'
                ].join('\n')
            };
        }

        // 2. Ссылка местоимением на последнего обсуждавшегося студента ("напиши ему родителям", "сделай характеристику на него")
        const hasPronoun = /(?:^|\s)(?:ему|ей|его|её|него|неё|нему|ней|этого\s+студента|этому\s+студенту|об\s+этом\s+студенте)(?=\s|[.,!?]|$)/i.test(ql);
        if (hasPronoun && String(lastStudent || '').trim()) {
            return {
                type: 'student',
                resolvedStudent: String(lastStudent).trim()
            };
        }

        return null;
    }

    function detectIntent(text) {
        const q = String(text || '').toLowerCase();
        if (/(характеристик)/i.test(q)) return 'characteristic';
        if (/(служебк|служебн|докладн)/i.test(q)) return 'memo';
        if (/(таблиц)/i.test(q)) return 'table';
        if (/(график|диаграмм|визуализ|чарт)/i.test(q)) return 'chart';
        if (/(родител|уведомлен|маме|папе)/i.test(q)) return 'parent';
        if (/(динамик|прогресс|тренд|вырос|просел|изменен)/i.test(q)) return 'dynamics';
        if (/(тест|вопрос\S*\s+(?:к\s+)?(?:паре|уроку|зач[её]т|экзамен)|контрольн\S*\s+вопрос|опросник|квиз)/i.test(q)) return 'quiz';
        if (/(комментари\S*\s+к\s+оценк|обратн\S*\s+связ|похвал\S*\s+студент|замечани\S*\s+студент)/i.test(q)) return 'feedback';
        if (/(сводк|отч[её]т|итоги группы)/i.test(q)) return 'summary';
        if (/(риск|неаттест|двоечник|долг)/i.test(q)) return 'risks';
        if (/(домашн|дз|практическ|задани)/i.test(q)) return 'homework';
        return 'free';
    }

    function buildPresetPrompt(presetId, data, { compact = true, dynamics = null, studentName = '', curatorGroups = [], debtorsRegistry = null, memories = [] } = {}) {
        const ctx = compact ? formatCompactForNano(data, { curatorGroups }) : formatContextForPrompt(data);
        const dynBlock = dynamics ? `\n${formatDynamicsForNano(dynamics, studentName)}` : '';
        const matchedMems = (studentName && memories.length) ? searchMemories(memories, studentName).slice(0, 5) : [];
        const memNoteBlock = matchedMems.length
            ? `\nЗАМЕТКИ ПРЕПОДАВАТЕЛЯ ПО СТУДЕНТУ:\n${matchedMems.map(m => `- ${m.text}`).join('\n')}`
            : '';
        switch (presetId) {
            case 'risks':
                return `ФАКТЫ:\n${ctx}${dynBlock}\n\nЗАДАЧА: составь чёткий план по рискам аттестации строго по шаблону:\n1. Срочно добрать оценки (список из «Зона риска» + причина).\n2. Кого вытянуть на балл выше (список из «Пограничные» + сколько «5» нужно).\n3. Прогулы (только из «Много пропусков н», не путать с болезнью «б»).`;
            case 'summary':
                if (!data?.students?.length) {
                    return `ФАКТЫ:\n${ctx}\n\nЗАДАЧА: сделай краткую выжимку открытой страницы МЭШ (до 10 строк):\n1. О чём эта страница / документ.\n2. Ключевые пункты, сроки или требования.\n3. Что важно сделать преподавателю.`;
                }
                return `ФАКТЫ:\n${ctx}${dynBlock}\n\nЗАДАЧА: сделай краткую сводку по группе строго по шаблону:\n1. Сначала Markdown-таблица из 2 столбцов (| Показатель | Значение |): Студентов, Средний балл, Успеваемость %, Качество %, В зоне риска, Пограничных.\n2. Затем короткая Markdown-таблица по студентам, требующим внимания (| Студент | Причина / Балл | Действие |) — до 8 строк из ФАКТОВ.\n3. Внизу 3 конкретных шага преподавателю на ближайшую неделю.`;
            case 'table': {
                const baseTable = buildSummaryMarkdownTable(data, dynamics);
                return `ФАКТЫ:\n${ctx}${dynBlock}\n\nГОТОВАЯ ТАБЛИЦА ПО ГРУППЕ:\n${baseTable}\n\nЗАДАЧА: выведи аккуратную Markdown-таблицу по сводке (сохрани точные цифры и фамилии из таблицы выше) и добавь внизу 2–3 строки кратких выводов по рискам и лидерам.`;
            }
            case 'homework':
                return `ФАКТЫ:\n${ctx}\n\nЗАДАЧА: придумай 2 практических/домашних задания по темам этого журнала строго по шаблону:\n- Вариант 1 (базовый, на «3–4»): формулировка + ожидаемый результат.\n- Вариант 2 (повышенный, на «5»): формулировка + ожидаемый результат.\n- Критерии оценки (кратко на «3», «4», «5»).`;
            case 'quiz': {
                const topicsList = Array.isArray(data?.topics) && data.topics.length > 0
                    ? data.topics.slice(-6).map((t, i) => `${i + 1}. ${t}`).join('\n')
                    : '';
                const topicBlock = topicsList ? `\nТЕМЫ ЗАНЯТИЙ:\n${topicsList}` : '';
                return `ФАКТЫ:\n${ctx}${topicBlock}\n\nЗАДАЧА: составь короткий проверочный тест/опрос к паре по темам выше строго по шаблону (без смайликов):\n### Вопросы\n1–3. Три базовых вопроса (короткий ответ или выбор).\n4–5. Два практических / прикладных вопроса.\n### Ключ ответов\nКраткие правильные ответы по пунктам 1–5.\n### Критерии\n«5» — 5/5, «4» — 4/5, «3» — 3/5.`;
            }
            case 'feedback': {
                const target = studentName && Array.isArray(data?.students)
                    ? data.students.find(s => s.name === studentName)
                    : null;
                const card = target ? `\nКАРТОЧКА СТУДЕНТА:\n${formatStudentCard(target)}` : '';
                return `ФАКТЫ:\n${ctx}${card}${memNoteBlock}\n\nЗАДАЧА: напиши короткий (1–2 предложения) конструктивный комментарий к оценке в МЭШ${target ? ` для студента ${target.name}` : ''}. Тон: доброжелательный и деловой, с конкретной рекомендацией, без канцелярита и смайликов.`;
            }
            case 'curator':
                return `ФАКТЫ:\n${ctx}${dynBlock}\n\nЗАДАЧА: напиши готовое короткое сообщение куратору группы (до 10 строк), которое можно сразу скопировать в чат:\n- Краткое приветствие и название предмета/группы.\n- Список студентов из зоны риска и с частыми «н» (строго из ФАКТОВ).\n- Конкретная просьба связаться с ними / родителями до аттестации.`;
            case 'parent':
                return buildParentNoticePrompt(data, studentName, dynamics) + memNoteBlock;
            case 'dynamics':
                return buildDynamicsPrompt(data, dynamics, studentName) + memNoteBlock;
            case 'characteristic':
                return buildCharacteristicPrompt(data, studentName, { dynamics, curatorGroups }) + memNoteBlock;
            case 'memo':
                return buildMemoPrompt(data, { studentName, dynamics, debtorsRegistry, curatorGroups }) + memNoteBlock;
            default:
                return `ФАКТЫ:\n${ctx}${dynBlock}${memNoteBlock}`;
        }
    }

    function simulateStudentGrade(student, addedMarks = [], weightedMarks = null) {
        const added = Array.isArray(addedMarks) ? addedMarks : [];
        let baseSum = 0;
        let baseWeight = 0;
        if (Array.isArray(weightedMarks) && weightedMarks.length > 0) {
            for (const item of weightedMarks) {
                const g = Number(item?.grade);
                const w = Math.max(1, Math.min(5, Number(item?.weight || 1)));
                if (g >= 2 && g <= 5) {
                    baseSum += g * w;
                    baseWeight += w;
                }
            }
        } else {
            const marks = Array.isArray(student?.marks) ? student.marks : [];
            const avg = parseAvg(student);
            if (avg !== null && marks.length > 0) {
                baseWeight = marks.length;
                baseSum = avg * baseWeight;
            } else if (marks.length > 0) {
                for (const m of marks) {
                    if (m >= 2 && m <= 5) {
                        baseSum += m;
                        baseWeight += 1;
                    }
                }
            }
        }

        const currentAvg = baseWeight > 0 ? Math.round((baseSum / baseWeight) * 100) / 100 : null;
        let simSum = baseSum;
        let simWeight = baseWeight;
        for (const item of added) {
            const g = Number(item?.grade);
            const w = Math.max(1, Math.min(5, Number(item?.weight || 1)));
            if (g >= 2 && g <= 5) {
                simSum += g * w;
                simWeight += w;
            }
        }
        const nextAvg = simWeight > 0 ? Math.round((simSum / simWeight) * 100) / 100 : null;
        const delta = (currentAvg !== null && nextAvg !== null)
            ? Math.round((nextAvg - currentAvg) * 100) / 100
            : null;
        const projectedMark = nextAvg === null ? 'н/а'
            : nextAvg >= 4.5 ? '5'
            : nextAvg >= 3.5 ? '4'
            : nextAvg >= 3.0 ? '3'
            : '2';

        return {
            currentAvg,
            nextAvg,
            delta,
            baseWeight,
            simWeight,
            projectedMark,
            passesAttestation: nextAvg !== null && nextAvg >= 3.0,
            reachesFour: nextAvg !== null && nextAvg >= 3.5,
            reachesFive: nextAvg !== null && nextAvg >= 4.5
        };
    }

    function auditJournal(data) {
        const students = Array.isArray(data?.students) ? data.students : [];
        const cols = Array.isArray(data?.lessonColumns) ? data.lessonColumns : [];
        const emptyLessons = cols.filter(c => !c.isTopicAvg && !c.isSummary && c.marksCount === 0).map(c => c.label);
        const emptyTopicAvgs = cols.filter(c => c.isTopicAvg && !c.topicAvgFilled).map(c => c.label);
        const noHomeworkCols = cols.filter(c => c.missingHomework).map(c => c.label);
        const zeroMarks = [];
        const underAttested = [];
        const lowAvg = [];

        for (const s of students) {
            const count = Array.isArray(s.marks) ? s.marks.length : 0;
            const avg = parseAvg(s);
            if (count === 0) zeroMarks.push(s.name);
            else if (count < 3) underAttested.push(`${s.name} (${count} оц.)`);
            if (avg !== null && avg < 3.0) lowAvg.push(`${s.name} (${avg.toFixed(2).replace('.', ',')})`);
        }

        const issuesCount = emptyLessons.length + emptyTopicAvgs.length + zeroMarks.length + underAttested.length + lowAvg.length + noHomeworkCols.length;
        return {
            title: data?.title || 'Журнал МЭШ',
            totalStudents: students.length,
            emptyLessons,
            emptyTopicAvgs,
            noHomeworkCols,
            zeroMarks,
            underAttested,
            lowAvg,
            issuesCount,
            ready: issuesCount === 0
        };
    }

    function formatAuditReport(audit) {
        if (!audit) return 'Нет данных для аудита.';
        const lines = [`Аудит журнала: ${audit.title}`];
        if (audit.ready) {
            lines.push('Статус: нарушений не обнаружено, журнал готов к аттестации.');
            return lines.join('\n');
        }
        if (audit.emptyLessons.length) {
            lines.push(`Уроки без единой оценки (${audit.emptyLessons.length}): ${audit.emptyLessons.slice(0, 10).join(', ')}`);
        }
        if (audit.emptyTopicAvgs.length) {
            lines.push(`Темы без среднего балла (${audit.emptyTopicAvgs.length}): ${audit.emptyTopicAvgs.slice(0, 8).join(', ')}`);
        }
        if (audit.noHomeworkCols.length) {
            lines.push(`Уроки без отметки ДЗ (${audit.noHomeworkCols.length}): ${audit.noHomeworkCols.slice(0, 8).join(', ')}`);
        }
        if (audit.zeroMarks.length) {
            lines.push(`Нет оценок вообще (${audit.zeroMarks.length}): ${audit.zeroMarks.join(', ')}`);
        }
        if (audit.underAttested.length) {
            lines.push(`Меньше 3 оценок (${audit.underAttested.length}): ${audit.underAttested.join(', ')}`);
        }
        if (audit.lowAvg.length) {
            lines.push(`Средний балл ниже 3,00 (${audit.lowAvg.length}): ${audit.lowAvg.join(', ')}`);
        }
        return lines.join('\n');
    }

    function buildBatchParentNotices(data, dynamics = null) {
        const stats = analyzeJournalData(data);
        const title = data?.title || 'дисциплине';
        const studentsMap = new Map((data?.students || []).map(s => [cleanName(s.name), s]));
        const targets = stats.atRisk.slice();
        // Добавляем студентов с большим числом прогулов, даже если балл >= 3.0
        for (const h of stats.highAbsences) {
            if (!targets.some(t => cleanName(t.name) === cleanName(h.name))) {
                targets.push({ ...h, reason: `прогулы н: ${h.absences}` });
            }
        }

        return targets.map(item => {
            const full = studentsMap.get(cleanName(item.name)) || item;
            const avg = parseAvg(full);
            const avgStr = avg !== null ? avg.toFixed(2).replace('.', ',') : 'нет оценок';
            const marksCount = Array.isArray(full.marks) ? full.marks.length : (item.marksCount || 0);
            const abs = Number(full.absences || 0);
            const dyn = dynamics?.perStudent?.[cleanName(item.name)];
            const dynPart = (dyn && dyn.deltaAvg !== null && dyn.deltaAvg !== 0)
                ? ` Динамика среднего балла: ${dyn.deltaAvg > 0 ? '+' : ''}${dyn.deltaAvg.toFixed(2).replace('.', ',')}.`
                : '';
            const absPart = abs > 0 ? ` Пропусков без уважительной причины (н): ${abs}.` : '';
            const actionPart = avg === null || marksCount < 3
                ? 'Для аттестации необходимо минимум 3 оценки — прошу проконтролировать сдачу работ на ближайших занятиях.'
                : avg < 3.0
                    ? `Текущий балл ниже проходного (3,00). Прошу проконтролировать выполнение и сдачу задолженностей до аттестации.`
                    : 'Прошу обратить внимание на посещаемость занятий.';
            const text = [
                `Здравствуйте! Сообщаю об успеваемости студента ${item.name} по дисциплине «${title}».`,
                `Текущий средний балл: ${avgStr} (оценок: ${marksCount}).${dynPart}${absPart}`,
                actionPart
            ].join('\n');
            return { name: item.name, reason: item.reason, text };
        });
    }

    function buildMaxAbsenceSummary({ dateStr = '', curatorGroups = [], monitorState = null, journalData = null } = {}) {
        const groups = normalizeCuratorGroups(curatorGroups);
        const day = dateStr || monitorState?.day || new Date().toLocaleDateString('ru-RU');
        const unexcused = new Map();
        const excused = new Set();

        // 1. Из фонового монитора пропусков кураторской группы
        if (Array.isArray(monitorState?.entries)) {
            for (const e of monitorState.entries) {
                const name = cleanName(e.name);
                if (!name) continue;
                const subj = e.subject || e.lesson || '';
                if (!unexcused.has(name)) unexcused.set(name, new Set());
                if (subj) unexcused.get(name).add(subj);
            }
        }

        // 2. Из открытого журнала (отметки за сегодняшний день, если есть)
        if (Array.isArray(journalData?.todayAbsences)) {
            for (const item of journalData.todayAbsences) {
                const name = cleanName(item.name);
                if (!name) continue;
                if (item.type === 'б') {
                    excused.add(name);
                } else if (item.type === 'н') {
                    if (!unexcused.has(name)) unexcused.set(name, new Set());
                }
            }
        }

        const headerGroup = groups.length > 0 ? ` (${groups.join(', ')})` : (monitorState?.groupName ? ` (${monitorState.groupName})` : '');
        const lines = [`Сводка посещаемости за ${day}${headerGroup}:`];

        if (unexcused.size > 0) {
            lines.push(`Отсутствуют без уважительной причины (н — ${unexcused.size}):`);
            let i = 1;
            for (const [name, subjects] of unexcused.entries()) {
                const subjStr = subjects.size > 0 ? ` (${Array.from(subjects).slice(0, 3).join(', ')})` : '';
                lines.push(`${i++}. ${name}${subjStr}`);
            }
        } else {
            lines.push('Пропусков без уважительной причины (н): не зафиксировано.');
        }

        if (excused.size > 0) {
            lines.push(`По болезни (б — ${excused.size}): ${Array.from(excused).join(', ')}.`);
        }

        return {
            unexcusedCount: unexcused.size,
            excusedCount: excused.size,
            text: lines.join('\n')
        };
    }

    function buildDebtorsRegistry(summary) {
        if (!summary || !Array.isArray(summary.students) || summary.students.length === 0) {
            return { hasData: false, courseName: '', date: '', totalSubjects: 0, debtors: [] };
        }
        const subjects = Array.isArray(summary.subjects) ? summary.subjects : [];
        const debtors = [];
        for (const s of summary.students) {
            const subMap = s.subjects || {};
            const failedSubjects = [];
            const missingSubjects = [];
            for (const subj of subjects) {
                const val = subMap[subj];
                if (val === undefined || val === null) {
                    missingSubjects.push(subj);
                } else if (Number(val) < 3.0) {
                    failedSubjects.push(`${subj} (${Number(val).toFixed(2).replace('.', ',')})`);
                }
            }
            if (failedSubjects.length > 0 || (missingSubjects.length > 0 && missingSubjects.length >= Math.ceil(subjects.length * 0.5))) {
                debtors.push({
                    name: s.name,
                    overallAvg: s.overallAvg,
                    failedCount: failedSubjects.length,
                    failedSubjects,
                    missingCount: missingSubjects.length,
                    missingSubjects
                });
            }
        }
        debtors.sort((a, b) => (b.failedCount - a.failedCount) || (b.missingCount - a.missingCount) || a.name.localeCompare(b.name, 'ru'));
        return {
            hasData: true,
            courseName: summary.courseName || 'Группа',
            date: summary.date || '',
            totalSubjects: subjects.length,
            debtors
        };
    }

    function formatDebtorsReport(registry) {
        if (!registry?.hasData) {
            return 'Сводка по всем предметам группы ещё не собрана. Открой раздел «Журналы группы» в МЭШ и нажми сбор сводной ведомости — данные автоматически появятся здесь.';
        }
        const lines = [
            `Реестр должников: ${registry.courseName}${registry.date ? ` (от ${registry.date})` : ''}`,
            `Всего дисциплин в сводке: ${registry.totalSubjects}. Проблемных студентов: ${registry.debtors.length}.`
        ];
        if (registry.debtors.length === 0) {
            lines.push('Задолженностей по предметам нет.');
            return lines.join('\n');
        }
        registry.debtors.slice(0, 20).forEach((d, idx) => {
            const parts = [];
            if (d.failedSubjects.length) parts.push(`долги (${d.failedCount}): ${d.failedSubjects.join('; ')}`);
            if (d.missingCount > 0) parts.push(`нет оценок по ${d.missingCount} предм.`);
            lines.push(`${idx + 1}. ${d.name} — ${parts.join(' | ')}`);
        });
        return lines.join('\n');
    }

    // Самодостаточная функция для chrome.scripting.executeScript (без внешних замыканий!)
    function extractScheduleDaysFromPage(doc = (typeof document !== 'undefined' ? document : null), nowDate = new Date()) {
        if (!doc?.body) return [];
        const monthsShort = ['янв', 'фев', 'мар', 'апр', 'май', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек'];
        const todayDay = String(nowDate.getDate()).padStart(2, '0');
        const todayMon = monthsShort[nowDate.getMonth()] || '';
        const todayKey = `${todayDay} ${todayMon}`;

        const dateRe = /^(\d{2})\s+(янв|фев|мар|апр|ма[йя]|июн|июл|авг|сен|окт|ноя|дек)$/i;
        const seenDates = new Set();
        const days = [];

        const nodes = Array.from(doc.querySelectorAll('div, span, p, th, h2, h3, h4'));
        for (const el of nodes) {
            if (el.children.length > 0) continue;
            const raw = (el.textContent || '').trim();
            const m = raw.match(dateRe);
            if (!m) continue;
            const dateLabel = `${m[1]} ${m[2].toLowerCase().replace('мая', 'май')}`;
            if (seenDates.has(dateLabel)) continue;
            seenDates.add(dateLabel);

            // Поднимаемся до контейнера дня (содержит дату, день недели и карточки уроков со временем HH:MM - HH:MM)
            let col = el.parentElement;
            let bestCol = col;
            for (let depth = 0; depth < 4 && col; depth++) {
                const txt = (col.textContent || '').replace(/\s+/g, ' ').trim();
                const otherDates = (txt.match(/\b\d{2}\s+(?:янв|фев|мар|апр|ма[йя]|июн|июл|авг|сен|окт|ноя|дек)/gi) || []).length;
                if (otherDates > 1) break;
                bestCol = col;
                col = col.parentElement;
            }
            const colText = (bestCol?.textContent || '').replace(/\s+/g, ' ').trim();
            const wdMatch = colText.slice(0, 30).match(/(пн|вт|ср|чт|пт|сб|вс)/i);
            const weekday = wdMatch ? wdMatch[1].toLowerCase() : '';

            const timeRe = /(\d{2}:\d{2}\s*-\s*\d{2}:\d{2})/g;
            const matches = [];
            let tm;
            while ((tm = timeRe.exec(colText)) !== null) {
                matches.push({ time: tm[1].replace(/\s+/g, ' '), index: tm.index, len: tm[0].length });
            }
            const lessons = [];
            for (let i = 0; i < matches.length; i++) {
                const start = matches[i].index + matches[i].len;
                const end = i + 1 < matches.length ? matches[i + 1].index : colText.length;
                const body = colText.slice(start, end)
                    .replace(/К журналу|К занятию|Домашнее задание|Редактировать/gi, ' ')
                    .replace(/\s+/g, ' ')
                    .trim()
                    .slice(0, 180);
                if (body) lessons.push({ time: matches[i].time, text: body });
            }

            days.push({
                dateLabel,
                weekday,
                isToday: dateLabel === todayKey,
                lessons
            });
        }
        return days;
    }

    function extractJournalFromPage() {
        const href = window.location.href || '';
        const titleEl = document.querySelector('h1, h2, [class*="journal"] [class*="title"], [class*="Header"] h1');
        const firstCorner = document.querySelector('thead tr th');
        const cornerText = (firstCorner?.textContent || '').replace(/\s+/g, ' ').trim();
        let title = (titleEl?.textContent || '').replace(/\s+/g, ' ').trim();
        if (!title) {
            const docTitle = (document.title || 'МЭШ').replace(/\s+/g, ' ').trim();
            if (cornerText && cornerText.length > 2 && !/^список/i.test(cornerText)) {
                title = `${docTitle} ${cornerText}`.replace(/\s+/g, ' ').trim();
            } else {
                title = docTitle;
            }
        }

        const MONTHS_RE = /^(?:январ|феврал|март|апрел|ма[йя]|июн|июл|август|сентябр|октябр|ноябр|декабр)[а-яё]*$/i;
        const topics = [];
        document.querySelectorAll('thead th[colspan]').forEach(th => {
            const txt = (th.textContent || '').replace(/\s+/g, ' ').trim();
            if (txt && txt.length > 1 && !MONTHS_RE.test(txt) && !topics.includes(txt)) {
                topics.push(txt);
            }
        });

        // Строим точную карту колонок thead с учётом rowSpan и colSpan
        const colHeadersMap = [];
        const headerRows = Array.from(document.querySelectorAll('thead tr'));
        const grid = [];
        headerRows.forEach((tr, rIdx) => {
            if (!grid[rIdx]) grid[rIdx] = [];
            let cIdx = 0;
            Array.from(tr.children).forEach(th => {
                while (grid[rIdx][cIdx]) cIdx++;
                const rs = Math.max(1, th.rowSpan || 1);
                const cs = Math.max(1, th.colSpan || 1);
                const txt = (th.textContent || '').replace(/\s+/g, ' ').trim();
                const isToday = /today|current/i.test(String(th.className || ''));
                for (let r = 0; r < rs; r++) {
                    if (!grid[rIdx + r]) grid[rIdx + r] = [];
                    for (let c = 0; c < cs; c++) {
                        grid[rIdx + r][cIdx + c] = { txt, cs, rs, isToday };
                    }
                }
                cIdx += cs;
            });
        });
        const totalCols = grid.reduce((max, row) => Math.max(max, row.length), 0);
        for (let c = 1; c < totalCols; c++) {
            const parts = [];
            let month = '';
            let isToday = false;
            for (let r = 0; r < grid.length; r++) {
                const cell = grid[r]?.[c];
                if (!cell) continue;
                if (cell.isToday) isToday = true;
                if (cell.cs > 1 && MONTHS_RE.test(cell.txt)) {
                    month = cell.txt;
                }
                if (cell.cs === 1 && cell.txt && !parts.includes(cell.txt)) {
                    parts.push(cell.txt);
                }
            }
            const label = parts.join(' ').trim() || `Колонка ${c}`;
            const lower = label.toLowerCase();
            const isTopicAvg = lower.includes('по теме') || (lower.includes('теме') && lower.includes('балл')) || lower.includes('ср. балл');
            const isSummary = !isTopicAvg && (lower === 'ср.' || lower === 'ср' || lower.includes('итог') || lower.includes('аттест'));
            colHeadersMap.push({ colIndex: c, label, month, isToday, isTopicAvg, isSummary, marksCount: 0, topicAvgFilled: false, missingHomework: false, isActionCol: false });
        }

        const students = [];
        const studentWeights = {};
        const todayAbsences = [];
        const subscriptMap = { '₁': 1, '₂': 2, '₃': 3, '₄': 4, '₅': 5, '₆': 6, '₇': 7, '₈': 8, '₉': 9 };

        function parseMarkCellTokens(cellEl) {
            const foundMarks = [];
            let cellAbs = 0;
            let cellExc = 0;
            const markNodes = Array.from(cellEl.querySelectorAll('[data-test-component*="markCell"], [data-test-id*="markCell"]'));
            const units = markNodes.length > 0 ? markNodes : [cellEl];

            for (const unit of units) {
                const clone = unit.cloneNode(true);
                clone.querySelectorAll('.visually-hidden, [aria-hidden="true"], [style*="display: none"]').forEach(el => el.remove());
                const raw = (clone.textContent || '').replace(/\s+/g, ' ').trim();
                if (!raw || raw === '+' || raw === '-' || raw === '—') continue;

                const lower = raw.toLowerCase();
                // В МЭШ СПО "нб" / "ну" / "б" — уважительный пропуск (болезнь/причина), одиночное "н" — прогул
                if (/^н[буп]$/.test(lower) || /(?:^|\s)н[буп](?=\s|$)/.test(lower) || /(?:^|\s)б(?=\s|$)/.test(lower)) {
                    cellExc++;
                    // Если в ячейке одновременно и "б", и отдельное "н" (например "б н")
                    const withoutExc = lower.replace(/н[буп]/g, '').replace(/(?:^|\s)б(?=\s|$)/g, ' ');
                    if (/(?:^|\s)н(?=\s|$)/.test(withoutExc)) cellAbs++;
                    continue;
                }
                if (/^н$/.test(lower) || /(?:^|\s)н(?=\s|$)/.test(lower)) {
                    cellAbs++;
                    continue;
                }

                // Парсим оценки с весами: "52" -> оценка 5 вес 2, "5₃" -> оценка 5 вес 3, "5к" -> оценка 5 вес 1, "5 4" -> 5(1) и 4(1)
                const normalized = raw.replace(/[₁₂₃₄₅₆₇₈₉]/g, ch => String(subscriptMap[ch] || ''));
                const tokens = normalized.split(/\s+/);
                for (const tok of tokens) {
                    const cleaned = tok.replace(/[кК.,]/g, '');
                    const m = cleaned.match(/^([2345])([1-9])?$/);
                    if (m) {
                        foundMarks.push({
                            grade: Number(m[1]),
                            weight: m[2] ? Number(m[2]) : 1
                        });
                    }
                }
            }
            return { foundMarks, cellAbs, cellExc };
        }

        const rows = Array.from(document.querySelectorAll('tbody tr')).filter(tr => tr.querySelectorAll('td').length >= 2);
        for (const tr of rows) {
            const cells = Array.from(tr.children).filter(el => el.tagName === 'TD' || el.tagName === 'TH');
            if (cells.length < 2) continue;

            const rawName = (cells[0].textContent || '').replace(/\s+/g, ' ').trim();
            const name = rawName.replace(/^\d+\s*\.?\s*/, '').trim();
            if (!name || name.length < 3 || /^список/i.test(name)) continue;

            const marks = [];
            const weighted = [];
            let absences = 0;
            let excused = 0;
            let avg = null;

            for (let i = 1; i < cells.length; i++) {
                const txt = (cells[i].textContent || '').replace(/\s+/g, ' ').trim();
                const colMeta = colHeadersMap[i - 1] || null;
                const cellIsToday = colMeta?.isToday || /today|current/i.test(String(cells[i].className || ''));
                if (!txt) continue;
                if (txt === '+') {
                    if (colMeta) colMeta.isActionCol = true;
                    continue;
                }

                // Последняя колонка обычно итоговый средний балл (4,3 или 4,03)
                if (i === cells.length - 1 && /^\d[.,]\d{1,2}$/.test(txt)) {
                    avg = txt.replace('.', ',');
                    continue;
                }
                // Промежуточные средние баллы "5,00" пропускаем при сборе сырых оценок
                if (/^\d[.,]\d{2}$/.test(txt)) {
                    if (colMeta && colMeta.isTopicAvg) colMeta.topicAvgFilled = true;
                    continue;
                }

                const parsed = parseMarkCellTokens(cells[i]);
                if (parsed.cellAbs > 0) {
                    absences += parsed.cellAbs;
                    if (cellIsToday) todayAbsences.push({ name, type: 'н' });
                }
                if (parsed.cellExc > 0) {
                    excused += parsed.cellExc;
                    if (cellIsToday) todayAbsences.push({ name, type: 'б' });
                }
                if (parsed.foundMarks.length > 0) {
                    for (const item of parsed.foundMarks) {
                        marks.push(item.grade);
                        weighted.push(item);
                    }
                    if (colMeta) colMeta.marksCount++;
                }
            }

            students.push({ name, avg, marks, absences, excused });
            studentWeights[name] = weighted;
        }

        // Заголовки разделов страницы (для общения на любой вкладке МЭШ)
        const headings = [];
        document.querySelectorAll('h1, h2, h3').forEach(h => {
            if (h.closest('[id^="mesh-"], [id^="speedmesh-"]')) return;
            const txt = (h.textContent || '').replace(/\s+/g, ' ').trim();
            if (txt && txt.length >= 2 && !headings.includes(txt) && headings.length < 15) {
                headings.push(txt);
            }
        });

        // Извлечение очищенного текста страницы (для расписания, справки, КТП, CRM и др.)
        let pageText = '';
        if (students.length === 0 && document.body) {
            const mainRoot = document.querySelector('main, article, [role="main"], .instruction-container, .ant-layout-content') || document.body;
            const clone = mainRoot.cloneNode(true);
            clone.querySelectorAll('script, style, noscript, svg, [id^="mesh-"], [id^="speedmesh-"], nav, aside').forEach(el => el.remove());
            pageText = (clone.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 1800);
        }

        // Автопоиск кураторских групп на странице (если открыт раздел руководства группой / кураторства)
        const detectedCuratorGroups = [];
        const bodyAllText = (document.body?.textContent || '');
        const isCuratorPage = /руководство группой|куратор|журналы группы|студенты и законные|сводные ведомости/i.test(bodyAllText) &&
            /group|curator|mentor|class|contingent|students|reports/i.test(href);
        if (isCuratorPage) {
            const groupRe = /\b[А-ЯЁ]{2,5}[-]?\d{2,4}(?:-\d{2})?\b/g;
            const matches = bodyAllText.match(groupRe) || [];
            for (const m of matches) {
                if (!/^(?:ДУП|МДК|ОП|УП|ПП|ФГОС|СПО|МЭШ|ЦДЗ)/i.test(m) && !detectedCuratorGroups.includes(m)) {
                    detectedCuratorGroups.push(m);
                    if (detectedCuratorGroups.length >= 6) break;
                }
            }
        }

        let pageType = 'general';
        if (students.length > 0) pageType = 'journal';
        else if (/\/schedule/i.test(href)) pageType = 'schedule';
        else if (/\/homework/i.test(href)) pageType = 'homework';
        else if (/\/planning|\/ktp/i.test(href)) pageType = 'ktp';
        else if (/\/help\//i.test(href)) pageType = 'help';
        else if (/\/mcrpo\/crm/i.test(href)) pageType = 'crm';
        else if (isCuratorPage) pageType = 'curator';

        const scheduleDays = pageType === 'schedule' ? extractScheduleDaysFromPage() : [];

        return {
            title,
            url: href,
            pageType,
            topics,
            students,
            studentWeights,
            lessonColumns: colHeadersMap.filter(c => !/^список/i.test(c.label) && !c.isActionCol),
            todayAbsences,
            headings,
            pageText,
            scheduleDays,
            detectedCuratorGroups
        };
    }

    function normalizeGroupToken(value) {
        return String(value || '').toUpperCase().replace(/[\s._-]/g, '');
    }

    function extractGroupMentions(text) {
        const str = String(text || '').toUpperCase();
        const matches = str.match(/[А-ЯЁA-Z]{2,5}[-]?\d{2,4}(?:-\d{2})?/g) || [];
        const out = [];
        const seen = new Set();
        for (const raw of matches) {
            if (/^(?:ДУП|МДК|ОП|УП|ПП|ФГОС|СПО|МЭШ|ЦДЗ|HTTP|HTML|JSON|CSV|PDF)/i.test(raw)) continue;
            const norm = normalizeGroupToken(raw);
            if (!seen.has(norm)) {
                seen.add(norm);
                out.push({ raw, norm, base: normalizeGroupToken(raw.split('-')[0]) });
            }
        }
        return out;
    }

    function groupTokensMatch(a, b) {
        const na = normalizeGroupToken(a);
        const nb = normalizeGroupToken(b);
        if (!na || !nb) return false;
        if (na === nb) return true;
        const ba = normalizeGroupToken(String(a || '').split(/[-./]/)[0]);
        const bb = normalizeGroupToken(String(b || '').split(/[-./]/)[0]);
        return (ba && bb && ba === bb) || na.startsWith(nb) || nb.startsWith(na);
    }

    function levenshtein1(a, b) {
        if (a === b) return 0;
        const la = a.length, lb = b.length;
        if (Math.abs(la - lb) > 1) return 2;
        let i = 0, j = 0, edits = 0;
        while (i < la && j < lb) {
            if (a[i] === b[j]) { i++; j++; continue; }
            edits++;
            if (edits > 1) return 2;
            if (la > lb) i++;
            else if (lb > la) j++;
            else { i++; j++; }
        }
        if (i < la || j < lb) edits++;
        return edits;
    }

    function matchStudentNameInQuery(question, fullName) {
        const ql = String(question || '').toLowerCase().replace(/ё/g, 'е');
        const cleaned = cleanName(fullName).toLowerCase().replace(/ё/g, 'е');
        if (!ql || !cleaned) return false;
        const surname = cleaned.split(/\s+/)[0] || '';
        if (surname.length < 3) return false;
        const stem = surname.length >= 6 ? surname.slice(0, -2) : (surname.length >= 4 ? surname.slice(0, -1) : surname);
        if (ql.includes(stem)) return true;
        // Допуск 1 опечатки в фамилии длиной от 5 символов
        if (stem.length >= 5) {
            const words = ql.match(/[а-яa-z-]{4,}/g) || [];
            for (const w of words) {
                const wStem = w.length >= 6 ? w.slice(0, -2) : (w.length >= 4 ? w.slice(0, -1) : w);
                if (wStem.length >= 4 && (levenshtein1(wStem, stem) <= 1 || levenshtein1(w.slice(0, stem.length), stem) <= 1)) {
                    return true;
                }
            }
        }
        return false;
    }

    function extractSuspectedPersonQuery(question, activeData) {
        const q = String(question || '').trim();
        if (!q) return null;
        const pageLower = `${activeData?.title || ''} ${activeData?.pageText || ''}`.toLowerCase().replace(/ё/g, 'е');
        const stopWords = new Set([
            'расписание', 'расписании', 'расписанию', 'журнал', 'журнале', 'журналу', 'группу', 'группе', 'группы', 'группа',
            'студента', 'студентов', 'студенте', 'студенту', 'ученика', 'учеников', 'урок', 'уроки', 'уроков', 'пару', 'пары', 'пар',
            'сегодня', 'завтра', 'вчера', 'неделю', 'неделе', 'месяц', 'четверть', 'семестр', 'аттестацию', 'аттестации',
            'оценки', 'оценок', 'оценку', 'пропуски', 'пропусков', 'прогулы', 'долги', 'должников', 'сводку', 'таблицу',
            'задание', 'задания', 'домашнее', 'домашние', 'кабинет', 'кабинете', 'замену', 'замены', 'предмет', 'предметы',
            'тему', 'темы', 'план', 'планирование', 'справку', 'работу', 'практику', 'экзамен', 'зачет', 'меня', 'него', 'нее', 'них', 'всем', 'всех'
        ]);
        const patterns = [
            /(?:про|у|для|по|на|о|об|студент[ауе]?|ученик[ауе]?|дела\s+у|оценк\S*\s+у|пропуск\S*\s+у|что\s+с)\s+([А-ЯЁа-яё-]{4,24})/gi
        ];
        for (const re of patterns) {
            let m;
            while ((m = re.exec(q)) !== null) {
                const cand = m[1].trim();
                const norm = cand.toLowerCase().replace(/ё/g, 'е');
                if (stopWords.has(norm)) continue;
                if (extractGroupMentions(cand).length > 0) continue;
                const stem = norm.length >= 6 ? norm.slice(0, -2) : norm.slice(0, -1);
                if (pageLower.includes(stem)) continue;
                return cand;
            }
        }
        return null;
    }

    function resolveStudentAcrossKnowledge(question, { activeData = null, knowledge = null, mentorSummary = null, monitorState = null } = {}) {
        // Если на текущей странице открыт журнал и студент найден прямо в нём — обрабатывает активный контекст
        if (activeData?.students?.length > 0 && findMentionedStudents(question, activeData).length > 0) {
            return null;
        }

        const matchedJournals = [];
        const matchedNameSet = new Set();

        // 1. Поиск по всем кэшированным журналам
        const journals = Object.values(knowledge?.journals || {}).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
        for (const j of journals) {
            for (const st of (j.students || [])) {
                if (matchStudentNameInQuery(question, st.name)) {
                    matchedNameSet.add(st.name);
                    matchedJournals.push({
                        title: j.title || 'Журнал',
                        group: (j.groups || [])[0] || '',
                        student: st
                    });
                }
            }
        }

        // 2. Поиск по сводной ведомости куратора (mentorSummary)
        let matchedSummary = null;
        if (mentorSummary && Array.isArray(mentorSummary.students)) {
            const st = mentorSummary.students.find(s => matchStudentNameInQuery(question, s.name));
            if (st) {
                matchedNameSet.add(st.name);
                matchedSummary = { courseName: mentorSummary.courseName || '', date: mentorSummary.date || '', student: st };
            }
        }

        // 3. Поиск по сегодняшним пропускам (monitorState)
        const matchedAbsences = [];
        if (monitorState && Array.isArray(monitorState.entries)) {
            for (const entry of monitorState.entries) {
                if (matchStudentNameInQuery(question, entry.name)) {
                    matchedNameSet.add(entry.name);
                    matchedAbsences.push(entry);
                }
            }
        }

        // 4. Поиск по кэшу API групп
        const matchedApiGroups = [];
        for (const apiG of Object.values(knowledge?.apiGroups || {})) {
            if (!apiG?.found || !Array.isArray(apiG.students)) continue;
            const foundName = apiG.students.find(n => matchStudentNameInQuery(question, n));
            if (foundName) {
                matchedNameSet.add(foundName);
                const todayN = (apiG.todayUnexcused || []).some(n => cleanName(n) === cleanName(foundName));
                const todayB = (apiG.todayExcused || []).some(n => cleanName(n) === cleanName(foundName));
                matchedApiGroups.push({ groupName: apiG.groupName || '', name: foundName, todayN, todayB });
            }
        }

        const primaryName = [...matchedNameSet][0] || '';
        if (primaryName) {
            const lines = [`### ${primaryName}`];
            if (matchedSummary) {
                const st = matchedSummary.student;
                const ov = st.overallAvg !== null && st.overallAvg !== undefined ? Number(st.overallAvg).toFixed(2).replace('.', ',') : '—';
                lines.push(`- Группа **${matchedSummary.courseName || 'кураторская'}** (сводка от ${matchedSummary.date || 'последней загрузки'}): общий средний балл **${ov}**.`);
                const subjEntries = Object.entries(st.subjects || {});
                const debts = subjEntries.filter(([, v]) => v !== null && v < 3.0).map(([k, v]) => `${k} (${Number(v).toFixed(2).replace('.', ',')})`);
                if (debts.length) lines.push(`- Задолженности (< 3,00): ${debts.join('; ')}.`);
            }
            for (const mj of matchedJournals.slice(0, 6)) {
                const st = mj.student;
                const avg = parseAvg(st);
                const avgStr = avg !== null ? avg.toFixed(2).replace('.', ',') : 'нет';
                const marksStr = Array.isArray(st.marks) && st.marks.length ? st.marks.join(', ') : 'нет';
                lines.push(`- **${mj.title}**: ср. балл **${avgStr}** (оценки: ${marksStr}), прогулы «н»: **${st.absences || 0}**, болезнь «б»: **${st.excused || 0}**.`);
            }
            if (matchedAbsences.length > 0) {
                lines.push(`- Пропуски «н» сегодня (${monitorState.day || 'сегодня'}): ${matchedAbsences.map(a => a.subject || 'урок').join(', ')}.`);
            }
            for (const ag of matchedApiGroups) {
                const status = ag.todayN ? 'отсутствует без уважительной причины («н»)' : ag.todayB ? 'отсутствует по болезни («б»)' : 'пропусков за сегодня не отмечено';
                lines.push(`- Состав группы **${ag.groupName}**: сегодня ${status}.`);
            }
            const answer = lines.join('\n');
            const isGenerative = /(характеристик|служеб|докладн|родител|напиш|состав|письм|сообщени)/i.test(question);
            return {
                found: true,
                studentName: primaryName,
                isGenerative,
                contextText: answer,
                answer
            };
        }

        // Не найдено в базе; если открыта не страница журнала (например, Расписание) и в вопросе упоминается фамилия/студент — блокируем галлюцинацию
        if (!activeData?.students?.length) {
            const suspected = extractSuspectedPersonQuery(question, activeData);
            if (suspected) {
                return {
                    found: false,
                    missingStudentQuery: suspected,
                    answer: [
                        `### Данных по «${suspected}» пока нет`,
                        'На открытой странице нет списка студентов, а в локальной памяти журналов совпадений не найдено.',
                        '- Откройте журнал нужной группы один раз — данные сохранятся локально автоматически.',
                        '- Либо укажите название группы в вопросе (например: *«Что с группой ИС-21?»*).'
                    ].join('\n')
                };
            }
        }
        return null;
    }

    function buildKnowledgeEntry(data, timestamp = Date.now()) {
        if (!data) return null;
        const key = getJournalKey(data.url, data.title);
        const groupMentions = extractGroupMentions(`${data.title || ''} ${data.url || ''}`);
        return {
            key,
            title: data.title || 'МЭШ',
            url: data.url || '',
            pageType: data.pageType || 'general',
            groups: groupMentions.map(g => g.raw),
            updatedAt: timestamp,
            studentsCount: Array.isArray(data.students) ? data.students.length : 0,
            students: Array.isArray(data.students) ? data.students.slice(0, 60) : [],
            topics: Array.isArray(data.topics) ? data.topics.slice(0, 20) : [],
            compact: formatCompactForNano(data)
        };
    }

    function resolveContextForQuery(question, { activeData = null, knowledge = null, mentorSummary = null, monitorState = null, liveGroupData = null, curatorGroups = [] } = {}) {
        const mentionedGroups = extractGroupMentions(question);
        const activeGroupMentions = activeData ? extractGroupMentions(`${activeData.title || ''} ${activeData.url || ''}`) : [];

        // Проверяем, спрашивает ли пользователь про ДРУГУЮ группу (не ту, что открыта на вкладке)
        const requestedGroup = mentionedGroups.length > 0 ? mentionedGroups[0] : null;
        const matchesActive = !requestedGroup || activeGroupMentions.some(ag => groupTokensMatch(ag.raw, requestedGroup.raw));

        if (!requestedGroup || matchesActive) {
            return {
                mode: 'active',
                requestedGroup: requestedGroup?.raw || null,
                needsLiveFetch: false,
                contextText: formatCompactForNano(activeData, { curatorGroups }),
                matchedData: activeData
            };
        }

        // Пользователь спрашивает про НЕоткрытую группу (отличную от текущей вкладки)
        const targetRaw = requestedGroup.raw;
        const parts = [`Запрошена группа: ${targetRaw} (открытая вкладка относится к другой группе — её данные исключены).`];
        let foundAny = false;
        let matchedStudentsData = null;

        // 1. Проверяем сводную ведомость из mentor_journals.js
        if (mentorSummary && groupTokensMatch(mentorSummary.courseName, targetRaw)) {
            foundAny = true;
            const reg = buildDebtorsRegistry(mentorSummary);
            parts.push(formatDebtorsReport(reg));
            if (Array.isArray(mentorSummary.students) && mentorSummary.students.length > 0) {
                const avgList = mentorSummary.students
                    .filter(s => s.overallAvg !== null && s.overallAvg !== undefined)
                    .map(s => s.overallAvg);
                const mean = avgList.length ? (avgList.reduce((a, b) => a + b, 0) / avgList.length).toFixed(2).replace('.', ',') : '—';
                parts.push(`Сводка по всем предметам ${mentorSummary.courseName}: студентов ${mentorSummary.students.length}, общий ср. балл ${mean}.`);
            }
        }

        // 2. Проверяем кэш ранее открытых журналов этой группы
        const cachedJournals = Object.values(knowledge?.journals || {})
            .filter(j => (j.groups || []).some(g => groupTokensMatch(g, targetRaw)) || groupTokensMatch(j.title, targetRaw))
            .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
        if (cachedJournals.length > 0) {
            foundAny = true;
            matchedStudentsData = cachedJournals[0];
            cachedJournals.slice(0, 3).forEach(j => {
                parts.push(`[Кэш журнала] ${j.compact}`);
            });
        }

        // 3. Проверяем кэш или свежие данные из API МЭШ (неоткрытая страница)
        const apiData = liveGroupData || (knowledge?.apiGroups || {})[requestedGroup.norm] || (knowledge?.apiGroups || {})[requestedGroup.base] || null;
        if (apiData && apiData.found) {
            foundAny = true;
            parts.push(`[Данные из API МЭШ по группе ${apiData.groupName || targetRaw}]:`);
            if (Array.isArray(apiData.subjects) && apiData.subjects.length) {
                parts.push(`Дисциплины (${apiData.subjects.length}): ${apiData.subjects.slice(0, 12).join('; ')}`);
            }
            if (Array.isArray(apiData.students) && apiData.students.length) {
                parts.push(`Состав группы (${apiData.students.length} студ.): ${apiData.students.slice(0, 35).join(', ')}`);
            }
            if (Array.isArray(apiData.todayUnexcused)) {
                parts.push(apiData.todayUnexcused.length > 0
                    ? `Сегодня отсутствуют без уважительной причины (н — ${apiData.todayUnexcused.length}): ${apiData.todayUnexcused.join(', ')}`
                    : 'Сегодня пропусков «н» по API МЭШ не зафиксировано.');
            }
            if (Array.isArray(apiData.todayExcused) && apiData.todayExcused.length > 0) {
                parts.push(`Сегодня по уважительной причине / болезни (${apiData.todayExcused.length}): ${apiData.todayExcused.join(', ')}`);
            }
        }

        // 4. Проверяем фоновый монитор пропусков
        if (monitorState && groupTokensMatch(monitorState.groupName, targetRaw)) {
            foundAny = true;
            const summary = buildMaxAbsenceSummary({ curatorGroups: [targetRaw], monitorState });
            parts.push(summary.text);
        }

        // 5. Если в вопросе упомянут конкретный студент этой группы, добавляем его карточку
        if (matchedStudentsData) {
            const mentioned = findMentionedStudents(question, matchedStudentsData);
            if (mentioned.length > 0) {
                parts.push('Детально по упомянутым студентам:\n' + mentioned.map(formatStudentCard).join('\n'));
            }
        }

        if (!foundAny) {
            parts.push(`Данные по группе ${targetRaw} пока не найдены ни в локальном кэше, ни в API МЭШ. Открой любой журнал ${targetRaw} или запусти сбор сводной ведомости в разделе «Журналы группы».`);
        }

        return {
            mode: 'cross-group',
            requestedGroup: targetRaw,
            needsLiveFetch: !liveGroupData && (!apiData || (Date.now() - (apiData.at || 0)) > 15 * 60 * 1000),
            foundAny,
            contextText: parts.join('\n\n'),
            matchedData: matchedStudentsData
        };
    }

    // Самодостаточная функция для chrome.scripting.executeScript: тихо подтягивает данные неоткрытой группы из API МЭШ
    async function fetchGroupDataFromMeshApi(groupName) {
        const API = 'https://school.mos.ru/api/profeducation/';
        const normalize = v => String(v || '').toUpperCase().replace(/[\s._-]/g, '');
        const listOf = v => Array.isArray(v) ? v : (v?.items ?? v?.payload ?? v?.data ?? []);
        const target = normalize(groupName);
        if (!target) return { found: false, error: 'Пустое название группы' };

        const stored = JSON.parse(sessionStorage.getItem('MESH_AUTH_HEADERS') || sessionStorage.getItem('MESH_KTP_HEADERS') || '{}');
        const headers = new Headers({ Accept: 'application/json', 'x-mes-subsystem': 'journalw' });
        for (const [k, v] of Object.entries(stored)) {
            if (['authorization', 'profile-id', 'aid', 'x-mes-hostid', 'x-mes-roleid', 'x-mes-role'].includes(k.toLowerCase())) {
                headers.set(k, v);
            }
        }
        const getCookie = name => {
            const m = document.cookie.match(new RegExp('(?:^|; )' + name + '=([^;]*)'));
            return m ? decodeURIComponent(m[1]) : '';
        };
        if (!headers.has('authorization') && getCookie('aupd_token')) {
            headers.set('authorization', 'Bearer ' + getCookie('aupd_token'));
        }
        if (!headers.has('profile-id')) {
            headers.set('profile-id', getCookie('profile_id') || localStorage.getItem('MES_API_PROFILE_ID') || '');
        }
        const year = headers.get('aid') || getCookie('aid') || localStorage.getItem('MES_API_YEAR_ID') || '';
        if (!headers.has('authorization') || !headers.get('profile-id')) {
            return { found: false, error: 'Нет токена авторизации МЭШ в текущей вкладке' };
        }

        const signal = AbortSignal.timeout(15000);
        async function apiGet(path, params) {
            const url = new URL(API + path);
            if (params) url.search = new URLSearchParams(params);
            const res = await fetch(url, { headers, signal, cache: 'no-store', credentials: 'include' });
            if (!res.ok) throw new Error(`HTTP ${res.status}`);
            return listOf(await res.json());
        }

        let allGroups = [];
        try { allGroups = listOf(JSON.parse(sessionStorage.getItem('MESH_MENTOR_GROUPS') || '[]')); } catch {}
        if (allGroups.length === 0 && year) {
            try { allGroups = await apiGet('plan/teacher/v1/groups', { academic_year_id: year }); } catch {}
        }

        const matchesGroup = g => {
            const names = [g.class_unit_name, g.short_name, g.name];
            return names.some(n => {
                const nn = normalize(n);
                const base = normalize(String(n || '').split(/[-./\s]/)[0]);
                return nn === target || base === target || nn.includes(target);
            });
        };

        const seed = allGroups.find(g => matchesGroup(g) && (g.class_unit_ids?.length || g.class_unit_id));
        if (!seed) {
            return { found: false, groupName, error: `Группа ${groupName} не найдена в списке групп МЭШ` };
        }

        const classId = String(seed.class_unit_ids?.[0] || seed.class_unit_id);
        const effYear = String(seed.academic_year_id || year);
        const groups = effYear ? await apiGet('plan/teacher/v1/groups', { academic_year_id: effYear, class_unit_ids: classId }).catch(() => []) : [];
        const subjects = [...new Set(groups.map(g => g.subject_name || g.name).filter(Boolean))];
        const groupIds = [...new Set(groups.map(g => g.id).filter(Boolean))];

        const roster = effYear
            ? await apiGet('core/teacher/v1/student_profiles', { academic_year_id: effYear, class_unit_ids: classId, with_deleted: 'false', with_archived_groups: 'false', per_page: '200', page: '1' }).catch(() => [])
            : [];
        const studentMap = new Map(roster.map(s => [
            String(s.id),
            [s.last_name, s.first_name, s.middle_name].filter(Boolean).join(' ') || s.short_name || s.name || `Студент ${s.id}`
        ]));

        const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Moscow', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
        const dateRu = day.split('-').reverse().join('.');
        const todayUnexcused = new Set();
        const todayExcused = new Set();
        if (groupIds.length && effYear) {
            const att = await apiGet('core/teacher/v1/attendances', {
                group_ids: groupIds.join(','),
                class_level_id: String(seed.class_level_id || ''),
                academic_year_id: effYear,
                start_at: dateRu,
                stop_at: dateRu,
                per_page: '500',
                page: '1'
            }).catch(() => []);
            for (const row of att) {
                const name = studentMap.get(String(row.student_profile_id));
                if (!name) continue;
                if (Number(row.absence_reason_id) === 2) todayUnexcused.add(name);
                else todayExcused.add(name);
            }
        }

        return {
            found: true,
            at: Date.now(),
            groupName: seed.class_unit_name || seed.short_name || groupName,
            classId,
            subjects,
            students: [...studentMap.values()].sort((a, b) => a.localeCompare(b, 'ru')),
            todayUnexcused: [...todayUnexcused],
            todayExcused: [...todayExcused]
        };
    }

    return {
        anonymizeJournalData,
        restoreNames,
        analyzeJournalData,
        neededFivesFor,
        normalizeCuratorGroups,
        mergeCuratorGroups,
        formatCuratorLine,
        formatCompactForNano,
        normalizeMemories,
        upsertMemory,
        searchMemories,
        formatMemoryBlock,
        parseMemoryCommand,
        buildSystemPrompt,
        buildNanoInitialPrompts,
        cleanNanoResponse,
        tryAnswerDeterministicQuery,
        buildAskPriorityReport,
        buildBorderlineReport,
        buildAbsencesReport,
        buildTodayScheduleReport,
        resolveFollowUpQuery,
        findMentionedStudents,
        formatStudentCard,
        buildFreeQuestionPrompt,
        formatContextForPrompt,
        buildPresetPrompt,
        getJournalKey,
        createSnapshot,
        mergeSnapshotHistory,
        computeDynamics,
        getGradeDistribution,
        formatDynamicsForNano,
        buildParentNoticePrompt,
        buildDynamicsPrompt,
        buildCharacteristicPrompt,
        buildMemoPrompt,
        DOCUMENT_TEMPLATES,
        buildSummaryMarkdownTable,
        parseInlineMarkdown,
        parseMarkdownBlocks,
        renderMarkdownInto,
        parseGradeCommand,
        getAvailableLessonColumns,
        matchLessonColumnsByDate,
        submitGradesOnPage,
        fillHomeworkFieldOnPage,
        detectIntent,
        simulateStudentGrade,
        auditJournal,
        formatAuditReport,
        buildBatchParentNotices,
        buildMaxAbsenceSummary,
        buildDebtorsRegistry,
        formatDebtorsReport,
        normalizeGroupToken,
        extractGroupMentions,
        groupTokensMatch,
        buildKnowledgeEntry,
        matchStudentNameInQuery,
        resolveStudentAcrossKnowledge,
        resolveContextForQuery,
        fetchGroupDataFromMeshApi,
        extractScheduleDaysFromPage,
        extractJournalFromPage,
        extractPageContext: extractJournalFromPage
    };
});
