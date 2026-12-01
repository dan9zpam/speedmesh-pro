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

    function buildSystemPrompt(curatorGroups = []) {
        const curatorLine = formatCuratorLine(curatorGroups);
        return [
            'Ты — встроенный локальный ассистент преподавателя СПО (колледжа) в браузере MeshChrome (МЭШ).',
            curatorLine,
            '',
            'Знание предметной области МЭШ СПО:',
            '- Ты работаешь с любыми страницами МЭШ: электронный журнал, расписание, КТП, домашние задания, справка, формы и CRM МЦРПО, сводные ведомости.',
            '- В журнале оценки от 2 до 5. Проходной балл аттестации >= 3,00; порог «4» — 3,50; порог «5» — 4,50; минимум 3 оценки для аттестации.',
            '- «н» — пропуск без уважительной причины (прогул); «б» — пропуск по болезни (уважительный, НЕ называй его прогулом).',
            '- ЦДЗ — цифровое ДЗ, ПР — практическая работа, УО — устный опрос.',
            '- Если у преподавателя указаны кураторские группы, учитывай это в сообщениях и сводках; если кураторских групп нет — не приписывай кураторство.',
            '',
            'Строгие правила точности (самопроверка перед ответом):',
            '1. Отвечай ТОЛЬКО на русском языке, без смайликов, без вводных фраз («Конечно!», «Вот анализ:») и без канцелярита.',
            '2. Опирайся строго на блок ФАКТЫ (таблицу журнала или содержимое открытой страницы). НЕ выдумывай фамилии, оценки, даты, пункты инструкций или поля форм.',
            '3. НЕ пересчитывай средние баллы заново — бери готовые цифры из ФАКТОВ.',
            '4. Если открыта не страница журнала (справка, расписание, форма), отвечай по тексту и разделам страницы; не пиши «журнал не найден», если вопрос касается самой страницы.',
            '5. Если в какой-то категории данных нет — прямо напиши «нет».',
            '6. Формат: короткие нумерованные списки и конкретные шаги (до 15 строк), сразу готовые к работе.'
        ].join('\n');
    }

    function findMentionedStudents(question, data) {
        const q = String(question || '').toLowerCase().trim();
        const students = Array.isArray(data?.students) ? data.students : [];
        if (!q || students.length === 0) return [];
        const matched = [];
        for (const s of students) {
            const parts = String(s.name || '').toLowerCase().split(/\s+/).filter(p => p.length >= 3);
            // Сравниваем по корню фамилии/имени (первые 4-5 букв для падежей: "Коломиец" / "Коломийцу")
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

    function buildFreeQuestionPrompt(question, data, { curatorGroups = [] } = {}) {
        const compact = formatCompactForNano(data, { curatorGroups });
        const mentioned = findMentionedStudents(question, data);
        const focusedBlock = mentioned.length
            ? `\n\nДетально по упомянутым студентам:\n${mentioned.map(formatStudentCard).join('\n')}`
            : '';
        return `ФАКТЫ:\n${compact}${focusedBlock}\n\nВОПРОС ПРЕПОДАВАТЕЛЯ: ${question}\nОтветь кратко, без смайликов и строго по фактам выше.`;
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

    function detectIntent(text) {
        const q = String(text || '').toLowerCase();
        if (/(график|диаграмм|визуализ|чарт)/i.test(q)) return 'chart';
        if (/(родител|уведомлен|маме|папе)/i.test(q)) return 'parent';
        if (/(динамик|прогресс|тренд|вырос|просел|изменен)/i.test(q)) return 'dynamics';
        if (/(сводк|отч[её]т|итоги группы)/i.test(q)) return 'summary';
        if (/(риск|неаттест|двоечник|долг)/i.test(q)) return 'risks';
        if (/(домашн|дз|практическ|задани)/i.test(q)) return 'homework';
        return 'free';
    }

    function buildPresetPrompt(presetId, data, { compact = true, dynamics = null, studentName = '', curatorGroups = [] } = {}) {
        const ctx = compact ? formatCompactForNano(data, { curatorGroups }) : formatContextForPrompt(data);
        const dynBlock = dynamics ? `\n${formatDynamicsForNano(dynamics, studentName)}` : '';
        switch (presetId) {
            case 'risks':
                return `ФАКТЫ:\n${ctx}${dynBlock}\n\nЗАДАЧА: составь чёткий план по рискам аттестации строго по шаблону:\n1. Срочно добрать оценки (список из «Зона риска» + причина).\n2. Кого вытянуть на балл выше (список из «Пограничные» + сколько «5» нужно).\n3. Прогулы (только из «Много пропусков н», не путать с болезнью «б»).`;
            case 'summary':
                if (!data?.students?.length) {
                    return `ФАКТЫ:\n${ctx}\n\nЗАДАЧА: сделай краткую выжимку открытой страницы МЭШ (до 10 строк):\n1. О чём эта страница / документ.\n2. Ключевые пункты, сроки или требования.\n3. Что важно сделать преподавателю.`;
                }
                return `ФАКТЫ:\n${ctx}${dynBlock}\n\nЗАДАЧА: краткая сводка по группе строго по шаблону:\n1. Показатели группы (ср. балл, успеваемость %, качество %, динамика).\n2. Лидеры и кому нужна поддержка.\n3. 3 конкретных шага преподавателю на ближайшую неделю.`;
            case 'homework':
                return `ФАКТЫ:\n${ctx}\n\nЗАДАЧА: придумай 2 практических/домашних задания по темам этого журнала строго по шаблону:\n- Вариант 1 (базовый, на «3–4»): формулировка + ожидаемый результат.\n- Вариант 2 (повышенный, на «5»): формулировка + ожидаемый результат.\n- Критерии оценки (кратко на «3», «4», «5»).`;
            case 'curator':
                return `ФАКТЫ:\n${ctx}${dynBlock}\n\nЗАДАЧА: напиши готовое короткое сообщение куратору группы (до 10 строк), которое можно сразу скопировать в чат:\n- Краткое приветствие и название предмета/группы.\n- Список студентов из зоны риска и с частыми «н» (строго из ФАКТОВ).\n- Конкретная просьба связаться с ними / родителями до аттестации.`;
            case 'parent':
                return buildParentNoticePrompt(data, studentName, dynamics);
            case 'dynamics':
                return buildDynamicsPrompt(data, dynamics, studentName);
            default:
                return `ФАКТЫ:\n${ctx}${dynBlock}`;
        }
    }

    // Самодостаточная функция для chrome.scripting.executeScript (без внешних замыканий!)
    function extractJournalFromPage() {
        const href = window.location.href || '';
        const titleEl = document.querySelector('h1, h2, [class*="journal"] [class*="title"], [class*="Header"] h1');
        const title = (titleEl?.textContent || document.title || 'МЭШ').replace(/\s+/g, ' ').trim();

        const topics = [];
        document.querySelectorAll('thead th[colspan]').forEach(th => {
            const txt = (th.textContent || '').replace(/\s+/g, ' ').trim();
            if (txt && txt.length > 1 && !topics.includes(txt)) {
                topics.push(txt);
            }
        });

        const students = [];
        const rows = Array.from(document.querySelectorAll('tbody tr')).filter(tr => tr.querySelectorAll('td').length >= 2);
        for (const tr of rows) {
            const cells = Array.from(tr.children).filter(el => el.tagName === 'TD' || el.tagName === 'TH');
            if (cells.length < 2) continue;

            const rawName = (cells[0].textContent || '').replace(/\s+/g, ' ').trim();
            const name = rawName.replace(/^\d+\s*\.?\s*/, '').trim();
            if (!name || name.length < 3 || /^список/i.test(name)) continue;

            const marks = [];
            let absences = 0;
            let excused = 0;
            let avg = null;

            for (let i = 1; i < cells.length; i++) {
                const txt = (cells[i].textContent || '').replace(/\s+/g, ' ').trim();
                if (!txt) continue;

                // Последняя колонка обычно итоговый средний балл (4,3 или 4.35)
                if (i === cells.length - 1 && /^\d[.,]\d{1,2}$/.test(txt)) {
                    avg = txt.replace('.', ',');
                    continue;
                }
                // Промежуточные средние баллы "5,00" пропускаем при сборе сырых оценок
                if (/^\d[.,]\d{2}$/.test(txt)) continue;

                const lower = txt.toLowerCase();
                const nMatches = lower.match(/(?:^|\s)н(?=\s|$)/g);
                if (nMatches) absences += nMatches.length;
                const bMatches = lower.match(/(?:^|\s)б(?=\s|$)/g);
                if (bMatches) excused += bMatches.length;

                const normalized = txt.replace(/[₁₂₃₄₅₆₇₈₉]/g, '');
                const gradeMatches = normalized.match(/\b[2345]\b/g);
                if (gradeMatches) {
                    for (const g of gradeMatches) marks.push(Number(g));
                }
            }

            students.push({ name, avg, marks, absences, excused });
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

        return {
            title,
            url: href,
            pageType,
            topics,
            students,
            headings,
            pageText,
            detectedCuratorGroups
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
        buildSystemPrompt,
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
        detectIntent,
        extractJournalFromPage,
        extractPageContext: extractJournalFromPage
    };
});
