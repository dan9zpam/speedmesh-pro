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

    function formatCompactForNano(data) {
        if (!data || !Array.isArray(data.students) || data.students.length === 0) {
            return `Страница: ${data?.title || 'МЭШ'}. Таблица журнала не найдена.`;
        }
        const stats = analyzeJournalData(data);
        const fmtAvg = (v) => (v === null ? 'нет' : v.toFixed(2).replace('.', ','));
        const lines = [
            `Журнал: ${data.title}`,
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

    function buildSystemPrompt() {
        return [
            'Ты — встроенный локальный ассистент преподавателя СПО (колледжа) в браузере MeshChrome (МЭШ).',
            '',
            'Знание предметной области МЭШ СПО:',
            '- Оценки от 2 до 5. Проходной балл аттестации >= 3,00; порог «4» — 3,50; порог «5» — 4,50; минимум 3 оценки для аттестации.',
            '- «н» — пропуск без уважительной причины (прогул); «б» — пропуск по болезни (уважительный, НЕ называй его прогулом).',
            '- ЦДЗ — цифровое ДЗ, ПР — практическая работа, УО — устный опрос.',
            '',
            'Строгие правила ответа:',
            '1. Отвечай ТОЛЬКО на русском языке.',
            '2. Опирайся строго на блок ФАКТЫ. НЕ выдумывай фамилии, оценки, даты или темы, которых нет во входных данных.',
            '3. НЕ пересчитывай средние баллы заново — бери готовые цифры из ФАКТОВ.',
            '4. Если в какой-то категории студентов нет — напиши «нет», не заполняй пункт догадками.',
            '5. Пиши кратко, по делу, структурированными списками (до 15 строк), без вводных фраз («Конечно!», «Вот анализ:») и без канцелярита.'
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

    function buildFreeQuestionPrompt(question, data) {
        const compact = formatCompactForNano(data);
        const mentioned = findMentionedStudents(question, data);
        const focusedBlock = mentioned.length
            ? `\n\nДетально по упомянутым студентам:\n${mentioned.map(formatStudentCard).join('\n')}`
            : '';
        return `ФАКТЫ:\n${compact}${focusedBlock}\n\nВОПРОС ПРЕПОДАВАТЕЛЯ: ${question}\nОтветь кратко и точно по фактам выше.`;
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

    function buildPresetPrompt(presetId, data, { compact = true } = {}) {
        const ctx = compact ? formatCompactForNano(data) : formatContextForPrompt(data);
        switch (presetId) {
            case 'risks':
                return `ФАКТЫ:\n${ctx}\n\nЗАДАЧА: составь чёткий план по рискам аттестации строго по шаблону:\n1. Срочно добрать оценки (список из «Зона риска» + причина).\n2. Кого вытянуть на балл выше (список из «Пограничные» + сколько «5» нужно).\n3. Прогулы (только из «Много пропусков н», не путать с болезнью «б»).`;
            case 'summary':
                return `ФАКТЫ:\n${ctx}\n\nЗАДАЧА: краткая сводка по группе строго по шаблону:\n1. Показатели группы (ср. балл, успеваемость %, качество %).\n2. Лидеры и кому нужна поддержка.\n3. 3 конкретных шага преподавателю на ближайшую неделю.`;
            case 'homework':
                return `ФАКТЫ:\n${ctx}\n\nЗАДАЧА: придумай 2 практических/домашних задания по темам этого журнала строго по шаблону:\n- Вариант 1 (базовый, на «3–4»): формулировка + ожидаемый результат.\n- Вариант 2 (повышенный, на «5»): формулировка + ожидаемый результат.\n- Критерии оценки (кратко на «3», «4», «5»).`;
            case 'curator':
                return `ФАКТЫ:\n${ctx}\n\nЗАДАЧА: напиши готовое короткое сообщение куратору группы (до 10 строк), которое можно сразу скопировать в чат:\n- Краткое приветствие и название предмета/группы.\n- Список студентов из зоны риска и с частыми «н» (строго из ФАКТОВ).\n- Конкретная просьба связаться с ними / родителями до аттестации.`;
            default:
                return `ФАКТЫ:\n${ctx}`;
        }
    }

    // Самодостаточная функция для chrome.scripting.executeScript (без внешних замыканий!)
    function extractJournalFromPage() {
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

        return {
            title,
            url: window.location.href,
            topics,
            students
        };
    }

    return {
        anonymizeJournalData,
        restoreNames,
        analyzeJournalData,
        neededFivesFor,
        formatCompactForNano,
        buildSystemPrompt,
        findMentionedStudents,
        formatStudentCard,
        buildFreeQuestionPrompt,
        formatContextForPrompt,
        buildPresetPrompt,
        extractJournalFromPage
    };
});
