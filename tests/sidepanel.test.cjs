const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');

const bridge = require('../sidepanel_bridge.js');

test('anonymizeJournalData removes real student names and restoreNames recovers them without prefix collisions', () => {
    const students = Array.from({ length: 12 }, (_, i) => ({
        name: `${i + 1} Иванов_${i + 1} Тест`,
        avg: '4,2',
        marks: [5, 4],
        absences: i % 3,
        excused: 1
    }));

    const { anonymized, map } = bridge.anonymizeJournalData({
        title: 'Журнал ДУП.02 / РУ1111-26',
        url: 'https://school.mos.ru/spo/teacher/study-process/journal/my/566120',
        topics: ['Циклические алгоритмы', 'Указатели'],
        students
    });

    const prompt = bridge.buildPresetPrompt('risks', anonymized);
    assert.ok(!prompt.includes('Иванов_1'), 'real names must not leak into cloud prompt');
    assert.ok(prompt.includes('Студент_01'));
    assert.ok(prompt.includes('Студент_10'));

    const aiReply = 'Риск: Студент_1, Студент_01 и Студент_10 (а также Студент_12).';
    const restored = bridge.restoreNames(aiReply, map);
    assert.equal(
        restored,
        'Риск: Иванов_1 Тест, Иванов_1 Тест и Иванов_10 Тест (а также Иванов_12 Тест).'
    );
});

test('extractJournalFromPage parses SPO journal table with topics, weighted marks, absences and final average', () => {
    const dom = new JSDOM(`<!DOCTYPE html><html><head><title>Журнал</title></head><body>
        <h1>Журнал ДУП.02 Разработка встраиваемых модулей</h1>
        <table>
            <thead>
                <tr>
                    <th rowspan="2">Список студентов</th>
                    <th colspan="3">Циклические алгоритмы</th>
                    <th rowspan="2">Ср.</th>
                </tr>
                <tr>
                    <th>17 ЦДЗ</th>
                    <th>18 ПР</th>
                    <th>по теме ср. балл</th>
                </tr>
            </thead>
            <tbody>
                <tr>
                    <td>1 Анискин Никита</td>
                    <td>5₃</td>
                    <td>н</td>
                    <td>5,00</td>
                    <td>4,3</td>
                </tr>
                <tr>
                    <td>2 Бирюков Александр</td>
                    <td>4</td>
                    <td>б н</td>
                    <td>4,00</td>
                    <td>3,8</td>
                </tr>
            </tbody>
        </table>
    </body></html>`, { url: 'https://school.mos.ru/spo/teacher/study-process/journal/my/566120' });

    const prevDoc = global.document;
    const prevWin = global.window;
    global.document = dom.window.document;
    global.window = dom.window;
    try {
        const extracted = bridge.extractJournalFromPage();
        assert.equal(extracted.title, 'Журнал ДУП.02 Разработка встраиваемых модулей');
        assert.deepEqual(extracted.topics, ['Циклические алгоритмы']);
        assert.equal(extracted.students.length, 2);
        assert.deepEqual(extracted.students[0], {
            name: 'Анискин Никита',
            avg: '4,3',
            marks: [5],
            absences: 1,
            excused: 0
        });
        assert.deepEqual(extracted.students[1], {
            name: 'Бирюков Александр',
            avg: '3,8',
            marks: [4],
            absences: 1,
            excused: 1
        });
    } finally {
        global.document = prevDoc;
        global.window = prevWin;
        dom.window.close();
    }
});

test('manifest stays local-only without sidePanel or external cloud AI host permissions', () => {
    const manifest = JSON.parse(fs.readFileSync(path.join(__dirname, '../manifest.json'), 'utf8'));
    assert.ok(!manifest.permissions.includes('sidePanel'));
    assert.equal(manifest.side_panel, undefined);
    assert.ok(!manifest.host_permissions.includes('https://generativelanguage.googleapis.com/*'));
    for (const cs of manifest.content_scripts) {
        assert.deepEqual(cs.matches, ['*://school.mos.ru/spo', '*://school.mos.ru/spo/*']);
    }
    for (const war of manifest.web_accessible_resources) {
        assert.deepEqual(war.matches, ['*://school.mos.ru/*']);
    }
    assert.deepEqual(manifest.host_permissions, ['*://school.mos.ru/*']);
});

test('analyzeJournalData, formatCompactForNano and buildFreeQuestionPrompt enrich Nano with exact facts and student cards', () => {
    const data = {
        title: 'Журнал ДУП.02 / РУ1111-26',
        topics: ['Циклы', 'Указатели'],
        students: [
            { name: 'Анискин Никита', avg: '4,80', marks: [5, 5, 5, 4], absences: 0, excused: 0 },
            { name: 'Бирюков Александр', avg: '4,40', marks: [4, 4, 5, 5, 4], absences: 1, excused: 0 },
            { name: 'Коломиец Тимофей', avg: '2,60', marks: [2, 3, 3, 2, 3], absences: 6, excused: 0 },
            { name: 'Лебедев Сергей', avg: '4,00', marks: [4, 4], absences: 5, excused: 1 }
        ]
    };

    const stats = bridge.analyzeJournalData(data);
    assert.equal(stats.total, 4);
    assert.equal(stats.groupAvg, 3.95);
    assert.equal(stats.successPct, 75);
    assert.equal(stats.qualityPct, 75);
    assert.equal(stats.leaders.length, 1);
    assert.equal(stats.leaders[0].name, 'Анискин Никита');
    assert.equal(stats.borderline.length, 1);
    assert.equal(stats.borderline[0].name, 'Бирюков Александр');
    assert.equal(stats.borderline[0].neededFives, 1);
    assert.equal(stats.atRisk.length, 2); // Коломиец (<3.0) и Лебедев (<3 оценок)
    assert.equal(stats.highAbsences.length, 2); // Коломиец (6) и Лебедев (5)

    const compact = bridge.formatCompactForNano(data);
    assert.ok(compact.includes('Зона риска (2):'));
    assert.ok(compact.includes('Бирюков Александр (4,40, до 4.5 нужно 1×«5»)'));
    assert.ok(compact.includes('Лидеры (1): Анискин Никита'));

    const sysPrompt = bridge.buildSystemPrompt();
    assert.ok(sysPrompt.includes('MeshChrome'));
    assert.ok(sysPrompt.includes('«н»'));
    assert.ok(sysPrompt.includes('«б»'));

    const freePrompt = bridge.buildFreeQuestionPrompt('Что делать с Бирюковым?', data);
    assert.ok(freePrompt.includes('Детально по упомянутым студентам:'));
    assert.ok(freePrompt.includes('Бирюков Александр: ср. балл 4,40'));
    assert.ok(freePrompt.includes('до 4.5 нужно 1×«5»'));
});

test('snapshots, group and per-student dynamics, parent notices, grade distribution and intent detection', () => {
    const day1 = {
        title: 'Журнал ДУП.02 / РУ1111-26',
        url: 'https://school.mos.ru/spo/teacher/study-process/journal/my/566120',
        students: [
            { name: 'Анискин Никита', avg: '4,20', marks: [4, 4, 4, 5], absences: 0, excused: 0 },
            { name: 'Коломиец Тимофей', avg: '3,40', marks: [3, 4, 3, 3], absences: 2, excused: 0 }
        ]
    };
    const day2 = {
        title: 'Журнал ДУП.02 / РУ1111-26',
        url: 'https://school.mos.ru/spo/teacher/study-process/journal/my/566120',
        students: [
            { name: 'Анискин Никита', avg: '4,60', marks: [4, 4, 4, 5, 5, 5], absences: 0, excused: 0 },
            { name: 'Коломиец Тимофей', avg: '2,90', marks: [3, 4, 3, 3, 2, 2], absences: 5, excused: 0 }
        ]
    };

    const snap1 = bridge.createSnapshot(day1, Date.parse('2026-11-20T10:00:00Z'));
    const snap2 = bridge.createSnapshot(day2, Date.parse('2026-11-27T10:00:00Z'));
    let history = bridge.mergeSnapshotHistory([], snap1);
    history = bridge.mergeSnapshotHistory(history, snap2);
    assert.equal(history.length, 2);

    const dynamics = bridge.computeDynamics(day2, history);
    assert.equal(dynamics.hasBaseline, true);
    assert.equal(dynamics.improved.length, 1);
    assert.equal(dynamics.improved[0].name, 'Анискин Никита');
    assert.equal(dynamics.declined.length, 1);
    assert.equal(dynamics.declined[0].name, 'Коломиец Тимофей');
    assert.equal(dynamics.newAbsences.length, 1);
    assert.equal(dynamics.newAbsences[0].deltaAbsences, 3);

    const dist = bridge.getGradeDistribution(day2);
    assert.deepEqual(dist, { five: 1, four: 0, three: 0, two: 1, none: 0 });

    const parentPrompt = bridge.buildParentNoticePrompt(day2, 'Коломиец Тимофей', dynamics);
    assert.ok(parentPrompt.includes('уведомление для родителей студента Коломиец Тимофей'));
    assert.ok(parentPrompt.includes('прогулы н: 5'));

    assert.equal(bridge.detectIntent('Построй график успеваемости'), 'chart');
    assert.equal(bridge.detectIntent('Напиши уведомление родителям Коломийца'), 'parent');
    assert.equal(bridge.detectIntent('Покажи динамику группы'), 'dynamics');
    assert.equal(bridge.detectIntent('Сделай сводку'), 'summary');
});

test('full-page extraction on non-journal MESH pages and curator groups (0, 1, multiple)', () => {
    assert.equal(bridge.formatCuratorLine([]), 'Кураторские группы преподавателя: нет.');
    assert.equal(bridge.formatCuratorLine(['ИСП2311']), 'Кураторская группа преподавателя: ИСП2311.');
    assert.equal(
        bridge.formatCuratorLine(['ИСП2311', 'РУ1111-26', 'исп2311']),
        'Кураторские группы преподавателя (2): ИСП2311, РУ1111-26.'
    );

    const dom = new JSDOM(`<!DOCTYPE html><html><head><title>Справка МЭШ</title></head><body>
        <main>
            <h1>Работа с ведомостью по промежуточной аттестации</h1>
            <h2>Как создать ведомость</h2>
            <p>В разделе Промежуточная аттестация преподаватель СПО может создать ведомость.</p>
        </main>
    </body></html>`, { url: 'https://school.mos.ru/help/instructions/journal-spo/spo-year/certification-SPO/' });

    const prevDoc = global.document;
    const prevWin = global.window;
    global.document = dom.window.document;
    global.window = dom.window;
    try {
        const ctx = bridge.extractPageContext();
        assert.equal(ctx.pageType, 'help');
        assert.equal(ctx.students.length, 0);
        assert.deepEqual(ctx.headings, ['Работа с ведомостью по промежуточной аттестации', 'Как создать ведомость']);
        assert.ok(ctx.pageText.includes('Промежуточная аттестация'));

        const prompt = bridge.buildFreeQuestionPrompt('Как создать ведомость?', ctx, { curatorGroups: ['ИСП2311'] });
        assert.ok(prompt.includes('Кураторская группа преподавателя: ИСП2311.'));
        assert.ok(prompt.includes('Содержимое страницы:'));
    } finally {
        global.document = prevDoc;
        global.window = prevWin;
        dom.window.close();
    }
});

test('grade simulator, journal audit, batch parent notices, MAX absence summary and debtors registry', () => {
    // 1. Симулятор оценок с весами
    const student = { name: 'Бирюков Александр', avg: '4,25', marks: [4, 4, 5, 4], absences: 1, excused: 0 };
    const sim = bridge.simulateStudentGrade(
        student,
        [{ grade: 5, weight: 3 }],
        [{ grade: 4, weight: 1 }, { grade: 4, weight: 1 }, { grade: 5, weight: 1 }, { grade: 4, weight: 1 }]
    );
    assert.equal(sim.currentAvg, 4.25);
    assert.equal(sim.nextAvg, 4.57);
    assert.equal(sim.reachesFive, true);
    assert.equal(sim.projectedMark, '5');

    // 2. Аудит журнала
    const journalData = {
        title: 'ДУП.02 / РУ1111-26',
        lessonColumns: [
            { label: '17 ЦДЗ', isTopicAvg: false, isSummary: false, marksCount: 2, topicAvgFilled: false, missingHomework: false },
            { label: '19 ПР', isTopicAvg: false, isSummary: false, marksCount: 0, topicAvgFilled: false, missingHomework: false },
            { label: 'по теме ср. балл', isTopicAvg: true, isSummary: false, marksCount: 0, topicAvgFilled: false, missingHomework: false }
        ],
        students: [
            { name: 'Анискин Никита', avg: '4,80', marks: [5, 5, 5, 4], absences: 0, excused: 0 },
            { name: 'Коломиец Тимофей', avg: '2,60', marks: [2, 3], absences: 5, excused: 0 },
            { name: 'Лебедев Сергей', avg: null, marks: [], absences: 4, excused: 1 }
        ],
        todayAbsences: [
            { name: 'Коломиец Тимофей', type: 'н' },
            { name: 'Лебедев Сергей', type: 'б' }
        ]
    };
    const audit = bridge.auditJournal(journalData);
    assert.equal(audit.ready, false);
    assert.deepEqual(audit.emptyLessons, ['19 ПР']);
    assert.deepEqual(audit.emptyTopicAvgs, ['по теме ср. балл']);
    assert.deepEqual(audit.zeroMarks, ['Лебедев Сергей']);
    assert.equal(audit.underAttested.length, 1);
    assert.equal(audit.lowAvg.length, 1);
    assert.ok(bridge.formatAuditReport(audit).includes('Уроки без единой оценки (1): 19 ПР'));

    // 3. Пакетные уведомления родителям
    const notices = bridge.buildBatchParentNotices(journalData);
    assert.equal(notices.length, 2);
    assert.ok(notices[0].text.includes('ДУП.02 / РУ1111-26'));

    // 4. Сводка пропусков для MAX
    const maxSummary = bridge.buildMaxAbsenceSummary({
        dateStr: '01.12.2026',
        curatorGroups: ['ИСП2311'],
        monitorState: {
            day: '2026-12-01',
            entries: [{ name: 'Иванов Иван', subject: 'ОП.09' }]
        },
        journalData
    });
    assert.equal(maxSummary.unexcusedCount, 2);
    assert.equal(maxSummary.excusedCount, 1);
    assert.ok(maxSummary.text.includes('ИСП2311'));
    assert.ok(maxSummary.text.includes('Иванов Иван (ОП.09)'));
    assert.ok(maxSummary.text.includes('Коломиец Тимофей'));
    assert.ok(maxSummary.text.includes('По болезни (б — 1): Лебедев Сергей'));

    // 5. Реестр должников кураторской группы
    const registry = bridge.buildDebtorsRegistry({
        courseName: 'ИСП2311',
        date: '01.12.2026',
        subjects: ['ОП.09', 'ДУП.02', 'МДК.01'],
        students: [
            { name: 'Анискин Никита', overallAvg: 4.8, subjects: { 'ОП.09': 5, 'ДУП.02': 4.8, 'МДК.01': 4.6 } },
            { name: 'Коломиец Тимофей', overallAvg: 2.5, subjects: { 'ОП.09': 2.4, 'ДУП.02': 2.6, 'МДК.01': 3.2 } },
            { name: 'Лебедев Сергей', overallAvg: 2.8, subjects: { 'ОП.09': 2.8, 'ДУП.02': null, 'МДК.01': null } }
        ]
    });
    assert.equal(registry.hasData, true);
    assert.equal(registry.debtors.length, 2);
    assert.equal(registry.debtors[0].name, 'Коломиец Тимофей');
    assert.equal(registry.debtors[0].failedCount, 2);
    assert.ok(bridge.formatDebtorsReport(registry).includes('долги (2): ОП.09 (2,40); ДУП.02 (2,60)'));
});

test('cross-group query about ИСП2311 while РУ1111 tab is open excludes РУ1111 and resolves ИСП2311 from cache/API/summary', () => {
    const activeRu1111 = {
        title: 'Журнал ДУП.02 / РУ1111-26',
        url: 'https://school.mos.ru/spo/teacher/study-process/journal/my/566120',
        pageType: 'journal',
        students: [
            { name: 'Чужой Студент РУ1111', avg: '5,00', marks: [5, 5, 5], absences: 0, excused: 0 }
        ]
    };
    const ispJournal = {
        title: 'Журнал ОП.09 / ИСП2311',
        url: 'https://school.mos.ru/spo/teacher/study-process/journal/my/999001',
        pageType: 'journal',
        students: [
            { name: 'Петров ИСП2311', avg: '2,80', marks: [2, 3, 3], absences: 4, excused: 0 }
        ]
    };
    const knowledge = {
        journals: {
            'https://school.mos.ru/spo/teacher/study-process/journal/my/999001': bridge.buildKnowledgeEntry(ispJournal)
        },
        apiGroups: {}
    };
    const liveGroupData = {
        found: true,
        at: Date.now(),
        groupName: 'ИСП2311',
        subjects: ['ОП.09 Компьютерные сети', 'МДК.01.01'],
        students: ['Петров ИСП2311', 'Сидоров ИСП2311'],
        todayUnexcused: ['Петров ИСП2311'],
        todayExcused: []
    };

    const resolved = bridge.resolveContextForQuery('Что с успеваемостью и пропусками у ИСП2311?', {
        activeData: activeRu1111,
        knowledge,
        liveGroupData
    });

    assert.equal(resolved.mode, 'cross-group');
    assert.equal(resolved.requestedGroup, 'ИСП2311');
    assert.equal(resolved.foundAny, true);
    assert.ok(!resolved.contextText.includes('Чужой Студент РУ1111'), 'must never leak active РУ1111 students into ИСП2311 answer');
    assert.ok(resolved.contextText.includes('Петров ИСП2311'));
    assert.ok(resolved.contextText.includes('ОП.09 Компьютерные сети'));

    // Если данных по запрошенной группе нет — также не подставляет РУ1111
    const missing = bridge.resolveContextForQuery('Покажи сводку по ПКС999', {
        activeData: activeRu1111,
        knowledge
    });
    assert.equal(missing.mode, 'cross-group');
    assert.equal(missing.foundAny, false);
    assert.equal(missing.needsLiveFetch, true);
    assert.ok(!missing.contextText.includes('Чужой Студент РУ1111'));
    assert.ok(missing.contextText.includes('пока не найдены'));
});

test('extractJournalFromPage accurately parses real MESH SPO DOM: weighted 52, 5k, nb absences, months exclusion and rowspan headers', () => {
    const dom = new JSDOM(`<!DOCTYPE html><html><head><title>РУ131</title></head><body>
        <table>
            <thead>
                <tr>
                    <th rowspan="4">/ ДУП.01 Практическая подготовка</th>
                    <th colspan="4">Сентябрь</th>
                    <th rowspan="4">Ср.</th>
                </tr>
                <tr>
                    <th colspan="4">Развитие ИТ-инфраструктуры</th>
                </tr>
                <tr>
                    <th>2</th>
                    <th>9</th>
                    <th rowspan="2">ср. балл по теме</th>
                    <th>+</th>
                </tr>
                <tr>
                    <th>ЦДЗ</th>
                    <th>ПЗ</th>
                    <th></th>
                </tr>
            </thead>
            <tbody>
                <tr>
                    <td>1Акимов Артём</td>
                    <td><div data-test-component="markCell-1"><span>5</span><span>2</span></div></td>
                    <td><div data-test-component="markCell-2"><span>5</span><span>к</span></div></td>
                    <td>5,00</td>
                    <td>+</td>
                    <td>5,00</td>
                </tr>
                <tr>
                    <td>2Берюков Глеб</td>
                    <td><div data-test-component="markCell-3"><span>н</span><span>б</span></div></td>
                    <td><div data-test-component="markCell-4"><span>н</span></div></td>
                    <td></td>
                    <td>+</td>
                    <td>4,03</td>
                </tr>
            </tbody>
        </table>
    </body></html>`, { url: 'https://school.mos.ru/spo/teacher/study-process/journal/my/566055' });

    const prevDoc = global.document;
    const prevWin = global.window;
    global.document = dom.window.document;
    global.window = dom.window;
    try {
        const extracted = bridge.extractJournalFromPage();
        assert.equal(extracted.title, 'РУ131 / ДУП.01 Практическая подготовка');
        assert.deepEqual(extracted.topics, ['Развитие ИТ-инфраструктуры']);

        // "52" — это одна пятёрка с весом 2 (а НЕ "5" и "2"!), "5к" — одна пятёрка с весом 1
        assert.deepEqual(extracted.students[0], {
            name: 'Акимов Артём',
            avg: '5,00',
            marks: [5, 5],
            absences: 0,
            excused: 0
        });
        assert.deepEqual(extracted.studentWeights['Акимов Артём'], [
            { grade: 5, weight: 2 },
            { grade: 5, weight: 1 }
        ]);

        // "нб" — уважительный пропуск (excused: 1), "н" — прогул (absences: 1)
        assert.deepEqual(extracted.students[1], {
            name: 'Берюков Глеб',
            avg: '4,03',
            marks: [],
            absences: 1,
            excused: 1
        });

        // Колонка "+" не попадает в пустые уроки аудита
        const audit = bridge.auditJournal(extracted);
        assert.deepEqual(audit.emptyLessons, []);
    } finally {
        global.document = prevDoc;
        global.window = prevWin;
        dom.window.close();
    }
});

test('summary markdown tables, parseMarkdownBlocks, table intent, compact toggle and panel close toggle', () => {
    const data = {
        title: 'ОП.09 / ИС-21',
        students: [
            { name: 'Иванов Иван', avg: '4,80', marks: [5, 5, 5, 4], absences: 0, excused: 0 },
            { name: 'Петров Пётр', avg: '2,60', marks: [2, 3, 3], absences: 5, excused: 0 }
        ]
    };

    const md = bridge.buildSummaryMarkdownTable(data);
    assert.ok(md.includes('| Студент | Ср. балл | Оценок | Пропуски н | Статус |'));
    assert.ok(md.includes('| Петров Пётр | 2,60 | 3 | 5 | Риск |'));

    const blocks = bridge.parseMarkdownBlocks(`### Сводка по группе\n${md}\n- **Петров Пётр**: риск аттестации\n1. Вызвать на добор`);
    assert.equal(blocks[0].type, 'heading');
    assert.equal(blocks[1].type, 'table');
    assert.deepEqual(blocks[1].headers, ['Студент', 'Ср. балл', 'Оценок', 'Пропуски н', 'Статус']);
    assert.equal(blocks[1].rows.length, 2);
    assert.equal(blocks[2].type, 'ul');
    assert.equal(blocks[3].type, 'ol');

    assert.equal(bridge.detectIntent('Сделай таблицу по сводке'), 'table');
    assert.ok(bridge.buildPresetPrompt('summary', data).includes('Markdown-таблица'));

    const tc = fs.readFileSync(path.join(__dirname, '../task_center.js'), 'utf8');
    const bg = fs.readFileSync(path.join(__dirname, '../background.js'), 'utf8');
    const popupHtml = fs.readFileSync(path.join(__dirname, '../popup.html'), 'utf8');
    const popupJs = fs.readFileSync(path.join(__dirname, '../popup.js'), 'utf8');
    assert.ok(tc.includes('backdrop-filter:blur('));
    assert.ok(tc.includes('--mesh-tc-glass-bg'));
    assert.ok(!bg.includes('chrome.sidePanel'));
    assert.ok(!popupHtml.includes('btn-sidepanel'));
    assert.ok(!popupJs.includes('chrome.sidePanel'));
});

test('parseGradeCommand, matchLessonColumnsByDate and renderMarkdownInto work safely and accurately', () => {
    const journal = {
        title: 'ОП.09 / ИС-21',
        students: [
            { name: 'Иванов Иван', avg: '4,50', marks: [5, 4], absences: 0, excused: 0 },
            { name: 'Петров Пётр', avg: '3,20', marks: [3, 3], absences: 1, excused: 0 }
        ],
        lessonColumns: [
            { colIndex: 1, label: '9 ЦДЗ', month: 'Октябрь', isTopicAvg: false, isSummary: false, isActionCol: false },
            { colIndex: 2, label: '14 ПЗ', month: 'Ноябрь', isTopicAvg: false, isSummary: false, isActionCol: false },
            { colIndex: 3, label: 'ср. балл по теме', month: 'Ноябрь', isTopicAvg: true, isSummary: false, isActionCol: false }
        ]
    };

    // Без даты -> dateQuery === null (ассистент спросит дату)
    const cmdNoDate = bridge.parseGradeCommand('Поставь Иванову 5', journal);
    assert.deepEqual(cmdNoDate.entries, [{ name: 'Иванов Иван', grade: 5 }]);
    assert.equal(cmdNoDate.dateQuery, null);

    // Несколько студентов + дата
    const cmdWithDate = bridge.parseGradeCommand('Выстави Иванову 5 и Петрову 4 на 14.11', journal);
    assert.deepEqual(cmdWithDate.entries, [
        { name: 'Иванов Иван', grade: 5 },
        { name: 'Петров Пётр', grade: 4 }
    ]);
    assert.equal(cmdWithDate.dateQuery, '14.11');

    const matchedCols = bridge.matchLessonColumnsByDate(journal, '14.11');
    assert.equal(matchedCols.length, 1);
    assert.equal(matchedCols[0].colIndex, 2);

    // Всем студентам
    const cmdAll = bridge.parseGradeCommand('Поставь всем 5', journal);
    assert.equal(cmdAll.entries.length, 2);
    assert.equal(cmdAll.isAll, true);

    // Безопасный рендер Markdown (без XSS)
    const dom = new JSDOM('<!DOCTYPE html><html><body><div id="out"></div></body></html>');
    const out = dom.window.document.getElementById('out');
    bridge.renderMarkdownInto(out, '### Итоги\n\n- **Иванов**: `5,00`\n- <script>alert(1)</script>');
    assert.equal(out.querySelectorAll('h4').length, 1);
    assert.equal(out.querySelectorAll('ul > li').length, 2);
    assert.equal(out.querySelectorAll('strong').length, 1);
    assert.equal(out.querySelectorAll('code').length, 1);
    assert.equal(out.querySelectorAll('script').length, 0);
    dom.window.close();
});

test('characteristic and memo prompts use real journal stats and generic placeholders without personal data', () => {
    assert.equal(bridge.detectIntent('Сделай характеристику на Иванова'), 'characteristic');
    assert.equal(bridge.detectIntent('Напиши служебную записку по должникам'), 'memo');
    assert.equal(bridge.detectIntent('Нужна докладная заведующему'), 'memo');

    const journal = {
        title: 'ОП.05 Веб-разработка / ИС-21',
        url: 'https://school.mos.ru/spo/teacher/journal/42',
        students: [
            { name: 'Иванов Иван', avg: '4,67', marks: [5, 5, 4], absences: 0, excused: 2 },
            { name: 'Петров Пётр', avg: '2,33', marks: [2, 3, 2], absences: 6, excused: 1 }
        ]
    };

    const charPrompt = bridge.buildCharacteristicPrompt(journal, 'Иванов Иван', {
        tags: ['Активный', 'Староста', 'Участвует в мероприятиях'],
        purpose: 'Для практики',
        curatorGroups: ['ИС-21']
    });
    assert.match(charPrompt, /ХАРАКТЕРИСТИКА/);
    assert.match(charPrompt, /Иванов Иван/);
    assert.match(charPrompt, /4,67/);
    assert.match(charPrompt, /Активный, Староста, Участвует в мероприятиях/);
    assert.match(charPrompt, /Для практики/);
    assert.match(charPrompt, /\[Наименование образовательной организации\]/);
    assert.match(charPrompt, /\[И\.О\. Фамилия\]/);

    const genericCharPrompt = bridge.buildCharacteristicPrompt(journal, '', {
        tags: ['Спокойный'],
        purpose: 'Для военкомата'
    });
    assert.match(genericCharPrompt, /\[ФИО\]/);
    assert.match(genericCharPrompt, /Для военкомата/);

    const debtorsRegistry = bridge.buildDebtorsRegistry({
        courseName: 'ИС-21',
        date: '01.12.2026',
        subjects: ['ОП.05', 'МДК.01.01'],
        students: [
            { name: 'Петров Пётр', overallAvg: 2.41, subjects: { 'ОП.05': 2.33, 'МДК.01.01': 2.50 } }
        ]
    });
    const groupMemoPrompt = bridge.buildMemoPrompt(journal, {
        debtorsRegistry,
        curatorGroups: ['ИС-21']
    });
    assert.match(groupMemoPrompt, /СЛУЖЕБНАЯ ЗАПИСКА/);
    assert.match(groupMemoPrompt, /Заведующему отделением \[И\.О\. Фамилия\]/);
    assert.match(groupMemoPrompt, /Довожу до Вашего сведения/);
    assert.match(groupMemoPrompt, /Петров Пётр/);
    assert.match(groupMemoPrompt, /МДК\.01\.01/);

    const studentMemoPrompt = bridge.buildMemoPrompt(journal, {
        studentName: 'Петров Пётр',
        curatorGroups: ['ИС-21']
    });
    assert.match(studentMemoPrompt, /по студенту Петров Пётр/);
    assert.match(studentMemoPrompt, /2,33/);

    const html = fs.readFileSync(path.join(__dirname, '..', 'sidepanel.html'), 'utf8');
    assert.match(html, /id="char-toggle-btn"/);
    assert.match(html, /id="char-box"/);
    assert.match(html, /id="char-purpose"/);
    assert.match(html, /class="char-tag"/);
    assert.match(html, /id="char-generate-btn"/);
    assert.match(html, /id="memo-btn"/);
});

test('Liquid Glass bottom hub toggles without sidePanel, edits/reorders/adds custom quick actions, and runs inline tools', () => {
    const vm = require('node:vm');
    const dom = new JSDOM('<!DOCTYPE html><html><body></body></html>', { url: 'https://school.mos.ru/spo/teacher/journal/1' });
    const storageData = {
        meshMentorLastSummary: {
            courseName: 'ИС-21',
            date: '01.12.2026',
            subjects: ['ОП.05'],
            students: [{ name: 'Петров Пётр', overallAvg: 2.4, subjects: { 'ОП.05': 2.4 } }]
        }
    };
    const chromeMock = {
        storage: {
            local: {
                get(keys, cb) {
                    const out = {};
                    const list = Array.isArray(keys) ? keys : [keys];
                    for (const k of list) if (k in storageData) out[k] = storageData[k];
                    if (cb) cb(out);
                    return Promise.resolve(out);
                },
                set(obj, cb) {
                    Object.assign(storageData, obj);
                    if (cb) cb();
                    return Promise.resolve();
                }
            }
        }
    };
    const ctx = vm.createContext({
        window: dom.window,
        document: dom.window.document,
        HTMLElement: dom.window.HTMLElement,
        Event: dom.window.Event,
        Blob: dom.window.Blob,
        URL: dom.window.URL,
        navigator: dom.window.navigator,
        location: dom.window.location,
        chrome: chromeMock,
        console,
        setTimeout,
        clearTimeout
    });
    dom.window.MeshChromeBridge = Object.assign({}, bridge, {
        extractPageContext: () => ({ title: 'ОП.05 / ИС-21', url: 'https://school.mos.ru/spo/teacher/journal/1', students: [] })
    });
    ctx.window = dom.window;

    const tcCode = fs.readFileSync(path.join(__dirname, '..', 'task_center.js'), 'utf8');
    vm.runInContext(tcCode, ctx);

    const doc = dom.window.document;
    const aiLauncher = doc.getElementById('mesh-ai-launcher');
    const aiPopover = doc.getElementById('mesh-ai-popover');
    const quickGrid = doc.getElementById('mesh-ai-quick-grid');
    const editBtn = doc.getElementById('mesh-ai-edit-btn');
    const editor = doc.getElementById('mesh-ai-editor');

    assert.ok(aiLauncher && aiPopover && quickGrid);
    assert.equal(aiLauncher.textContent, 'Спросить');
    assert.match(doc.querySelector('.mesh-ai-brand').textContent, /Беседа с МЭШ/);
    assert.equal(aiPopover.hidden, true);

    // 1. Clicking MeshChrome AI opens the Liquid Glass bottom hub directly (no side panel)
    aiLauncher.click();
    assert.equal(aiPopover.hidden, false);
    assert.equal(aiLauncher.getAttribute('aria-expanded'), 'true');
    const initialBtns = Array.from(quickGrid.querySelectorAll('.mesh-ai-quick-btn')).map(b => b.textContent);
    assert.deepEqual(initialBtns, ['Кого спросить', 'На грани', 'Прогулы', 'Сводка', 'Риски', 'Родителям', 'Характеристика', 'Служебная', 'Идеи ДЗ', 'Должники']);

    // 2. Clicking a quick action hides the quick actions grid immediately and reveals 'Действия'
    const actionsToggle = doc.getElementById('mesh-ai-actions-toggle');
    assert.equal(actionsToggle.hidden, true);
    quickGrid.querySelector('[data-action-id="characteristic"]').click();
    const charPanel = doc.getElementById('mesh-ai-char-panel');
    assert.equal(charPanel.hidden, false);
    assert.equal(quickGrid.hidden, true);
    assert.equal(actionsToggle.hidden, false);
    assert.equal(charPanel.querySelectorAll('.mesh-ai-char-tag').length, 8);

    // Clicking 'Действия' brings quick actions back and hides char panel
    actionsToggle.click();
    assert.equal(quickGrid.hidden, false);
    assert.equal(actionsToggle.hidden, true);
    assert.equal(charPanel.hidden, true);

    // Clicking 'Должники' also hides quick actions immediately
    quickGrid.querySelector('[data-action-id="debtors"]').click();
    assert.equal(quickGrid.hidden, true);
    assert.equal(actionsToggle.hidden, false);

    // 3. Editor allows adding a custom button, disabling a default button, and persists to storage
    editBtn.click();
    assert.equal(editor.hidden, false);
    assert.equal(charPanel.hidden, true);

    doc.getElementById('mesh-ai-custom-label').value = 'Замечание';
    doc.getElementById('mesh-ai-custom-prompt').value = 'Напиши вежливое замечание в дневник';
    doc.getElementById('mesh-ai-custom-add').click();

    const afterAddBtns = Array.from(quickGrid.querySelectorAll('.mesh-ai-quick-btn')).map(b => b.textContent);
    assert.ok(afterAddBtns.includes('Замечание'));
    assert.ok(Array.isArray(storageData.meshAiQuickActions));
    assert.ok(storageData.meshAiQuickActions.some(a => a.kind === 'custom' && a.label === 'Замечание'));

    // Toggle first checkbox off -> hides 'Кого спросить'
    const firstCb = doc.querySelector('#mesh-ai-editor-list input[type="checkbox"]');
    firstCb.checked = false;
    firstCb.dispatchEvent(new dom.window.Event('change'));
    const afterToggleBtns = Array.from(quickGrid.querySelectorAll('.mesh-ai-quick-btn')).map(b => b.textContent);
    assert.ok(!afterToggleBtns.includes('Кого спросить'));

    // Reset restores defaults
    doc.getElementById('mesh-ai-editor-reset').click();
    const afterResetBtns = Array.from(quickGrid.querySelectorAll('.mesh-ai-quick-btn')).map(b => b.textContent);
    assert.deepEqual(afterResetBtns, ['Кого спросить', 'На грани', 'Прогулы', 'Сводка', 'Риски', 'Родителям', 'Характеристика', 'Служебная', 'Идеи ДЗ', 'Должники']);

    // 4. Second click closes the hub
    aiLauncher.click();
    assert.equal(aiPopover.hidden, true);

    // 5. Alt+K toggles the hub open, clicking outside (light-dismiss) closes it
    doc.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'k', code: 'KeyK', altKey: true, bubbles: true }));
    assert.equal(aiPopover.hidden, false);
    doc.body.dispatchEvent(new dom.window.MouseEvent('mousedown', { bubbles: true }));
    assert.equal(aiPopover.hidden, true);

    // Context line & Nano setup guide exist
    assert.ok(doc.getElementById('mesh-ai-context-line'));
    assert.ok(doc.getElementById('mesh-ai-nano-guide'));
    assert.ok(doc.getElementById('mesh-ai-pop-clear'));

    // Popup has 3 tabs and no profile presets
    const popupHtml = fs.readFileSync(path.join(__dirname, '..', 'popup.html'), 'utf8');
    assert.match(popupHtml, /data-tab="main"/);
    assert.match(popupHtml, /data-tab="appearance"/);
    assert.match(popupHtml, /data-tab="tools"/);
    assert.ok(!popupHtml.includes('data-profile='));
    assert.match(popupHtml, /id="aiMemoryList"/);
    assert.match(popupHtml, /id="aiMemoryInput"/);
    assert.match(popupHtml, /id="aiMemoryAddBtn"/);
    assert.match(popupHtml, /id="aiMemoryClearBtn"/);

    dom.window.close();
});

test('Nano few-shot calibration, memory commands, response sanitizer and deterministic journal solver work accurately', () => {
    // 1. Memory commands
    assert.deepEqual(bridge.parseMemoryCommand('Запомни: тон писем родителям мягкий'), {
        action: 'add',
        text: 'тон писем родителям мягкий'
    });
    assert.deepEqual(bridge.parseMemoryCommand('Забудь про мягкий'), {
        action: 'remove',
        query: 'про мягкий'
    });
    assert.deepEqual(bridge.parseMemoryCommand('Что ты помнишь?'), { action: 'list' });
    assert.equal(bridge.parseMemoryCommand('Кто отличники?'), null);

    // 2. Few-shot initialPrompts include memory block and 4 calibration pairs
    const prompts = bridge.buildNanoInitialPrompts(['ИС-21'], [{ text: 'Подпись: с уважением, преподаватель' }]);
    assert.equal(prompts.length, 9);
    assert.equal(prompts[0].role, 'system');
    assert.match(prompts[0].content, /ПАМЯТЬ ПРЕПОДАВАТЕЛЯ/);
    assert.match(prompts[0].content, /Подпись: с уважением, преподаватель/);
    assert.equal(prompts[1].role, 'user');
    assert.equal(prompts[2].role, 'assistant');

    // 3. Response sanitizer strips boilerplate and fixes glued markdown
    const cleaned = bridge.cleanNanoResponse('Конечно! Вот ваш ответ: Итог готов### Список- **Иванов**: 5');
    assert.ok(!cleaned.startsWith('Конечно'));
    assert.match(cleaned, /### Список/);

    // 4. Deterministic solver gives instant exact math and does not hijack generative tasks
    const journal = {
        title: 'ОП.05 / ИС-21',
        students: [
            { name: 'Иванов Иван', avg: '4,80', marks: [5, 5, 5, 4, 5], absences: 0, excused: 1 },
            { name: 'Петров Пётр', avg: '3,00', marks: [3, 3, 3], absences: 5, excused: 2 }
        ]
    };
    const stAns = bridge.tryAnswerDeterministicQuery('Что нужно Петрову до 4?', journal);
    assert.equal(stAns.matched, true);
    assert.match(stAns.answer, /Петров Пётр/);
    assert.match(stAns.answer, /3,00/);
    assert.match(stAns.answer, /До «4»/);

    const leadAns = bridge.tryAnswerDeterministicQuery('Кто отличники?', journal);
    assert.equal(leadAns.matched, true);
    assert.match(leadAns.answer, /Иванов Иван/);

    const absAns = bridge.tryAnswerDeterministicQuery('Кто прогуливает?', journal);
    assert.equal(absAns.matched, true);
    assert.match(absAns.answer, /Петров Пётр/);
    assert.ok(!absAns.answer.includes('Иванов Иван'));

    // Must not hijack generative prompt
    assert.equal(bridge.tryAnswerDeterministicQuery('Напиши характеристику на Петрова', journal), null);
});

test('cross-page student lookup resolves students from Schedule page without hallucinating schedule text', () => {
    const schedulePage = {
        title: 'Моё расписание',
        url: 'https://school.mos.ru/spo/teacher/account/schedule',
        pageType: 'schedule',
        students: [],
        pageText: '09:00 ОП.05 Веб-разработка кабинет 202. 11:00 МДК.01.01 Проектирование.'
    };
    const cachedJournal = bridge.buildKnowledgeEntry({
        title: 'ОП.05 Веб-разработка / ИС-21',
        url: 'https://school.mos.ru/spo/teacher/study-process/journal/my/101',
        pageType: 'journal',
        students: [
            { name: 'Соколов Алексей', avg: '3,67', marks: [4, 4, 3], absences: 2, excused: 1 }
        ]
    });
    const knowledge = { journals: { [cachedJournal.key]: cachedJournal }, apiGroups: {} };

    // 1. Declined surname on Schedule page finds the student in cached journal
    const found = bridge.resolveStudentAcrossKnowledge('Как дела у Соколова?', {
        activeData: schedulePage,
        knowledge
    });
    assert.equal(found.found, true);
    assert.equal(found.studentName, 'Соколов Алексей');
    assert.match(found.answer, /3,67/);
    assert.match(found.answer, /прогулы «н»: \*\*2\*\*/);
    assert.equal(found.isGenerative, false);

    // 2. 1-char typo in surname still matches
    const typoMatch = bridge.resolveStudentAcrossKnowledge('Что про Сокалова?', {
        activeData: schedulePage,
        knowledge
    });
    assert.equal(typoMatch.found, true);
    assert.equal(typoMatch.studentName, 'Соколов Алексей');

    // 3. Unknown student on Schedule page returns honest missing notice (blocks schedule hallucination)
    const missing = bridge.resolveStudentAcrossKnowledge('Что с Морозовым?', {
        activeData: schedulePage,
        knowledge
    });
    assert.equal(missing.found, false);
    assert.match(missing.answer, /Данных по «Морозовым» пока нет/);

    // 4. Normal schedule question is NOT intercepted
    const schedQ = bridge.resolveStudentAcrossKnowledge('Какие уроки у меня сегодня в расписании?', {
        activeData: schedulePage,
        knowledge
    });
    assert.equal(schedQ, null);
});

test('expanded deterministic solver (compare, <4 marks, borderline, top-N), quiz/feedback intents and follow-up resolver', () => {
    const journal = {
        title: 'ОП.05 Веб-разработка / ИС-21',
        topics: ['HTML-формы', 'CSS Grid и Flexbox', 'Асинхронный JavaScript'],
        students: [
            { name: 'Иванов Иван', avg: '4,80', marks: [5, 5, 5, 4, 5], absences: 0, excused: 0 },
            { name: 'Петров Пётр', avg: '3,40', marks: [3, 4, 3, 4, 3], absences: 3, excused: 1 },
            { name: 'Сидорова Анна', avg: '4,40', marks: [4, 5, 4, 5, 4], absences: 1, excused: 0 },
            { name: 'Кузнецов Олег', avg: '2,50', marks: [2, 3], absences: 6, excused: 0 },
            { name: 'Смирнова Ольга', avg: '', marks: [], absences: 2, excused: 0 }
        ]
    };

    // 1. Compare 2 students
    const cmp = bridge.tryAnswerDeterministicQuery('Сравни Иванова и Петрова', journal);
    assert.equal(cmp.matched, true);
    assert.match(cmp.answer, /### Сравнение студентов/);
    assert.match(cmp.answer, /\| Показатель \| Иванов Иван \| Петров Пётр \|/);
    assert.match(cmp.answer, /4,80/);
    assert.match(cmp.answer, /3,40/);
    assert.ok(!cmp.answer.includes('NaN'));

    // 2. Fewer than 4 grades
    const low = bridge.tryAnswerDeterministicQuery('У кого меньше 4 оценок?', journal);
    assert.equal(low.matched, true);
    assert.match(low.answer, /Меньше 4 оценок \(2\)/);
    assert.match(low.answer, /Смирнова Ольга.*0 из 4/);
    assert.match(low.answer, /Кузнецов Олег.*2 из 4/);
    assert.ok(!low.answer.includes('Иванов Иван'));

    // 3. Borderline students
    const border = bridge.tryAnswerDeterministicQuery('Кого можно вытянуть на 4 или 5?', journal);
    assert.equal(border.matched, true);
    assert.match(border.answer, /Пограничные студенты/);
    assert.match(border.answer, /Петров Пётр/);
    assert.match(border.answer, /Сидорова Анна/);
    assert.ok(!border.answer.includes('undefined'));
    assert.ok(!border.answer.includes('NaN'));

    // 3b. At-risk & group stats have no undefined/NaN
    const risk = bridge.tryAnswerDeterministicQuery('Кто в зоне риска?', journal);
    assert.equal(risk.matched, true);
    assert.match(risk.answer, /Кузнецов Олег/);
    const gStats = bridge.tryAnswerDeterministicQuery('Какой средний балл группы?', journal);
    assert.equal(gStats.matched, true);
    assert.ok(!gStats.answer.includes('undefined'));

    // 4. Top-N best & worst
    const topBest = bridge.tryAnswerDeterministicQuery('Топ-3 лучших', journal);
    assert.equal(topBest.matched, true);
    assert.match(topBest.answer, /Топ-3 лучших студентов/);
    assert.match(topBest.answer, /\| 1 \| Иванов Иван \|/);

    const topWorst = bridge.tryAnswerDeterministicQuery('Топ-3 худших', journal);
    assert.equal(topWorst.matched, true);
    assert.match(topWorst.answer, /Топ-3 с самым низким баллом/);
    assert.match(topWorst.answer, /\| 1 \| Кузнецов Олег \|/);

    // 5. Single-student match returns studentName for follow-up context
    const single = bridge.tryAnswerDeterministicQuery('Какой балл у Петрова?', journal);
    assert.equal(single.matched, true);
    assert.equal(single.studentName, 'Петров Пётр');

    // 6. Quiz & feedback intents + prompts
    assert.equal(bridge.detectIntent('Составь тест к паре'), 'quiz');
    assert.equal(bridge.detectIntent('Напиши комментарий к оценке Петрова'), 'feedback');
    const quizPrompt = bridge.buildPresetPrompt('quiz', journal, { compact: true });
    assert.match(quizPrompt, /ТЕМЫ ЗАНЯТИЙ/);
    assert.match(quizPrompt, /Асинхронный JavaScript/);
    assert.match(quizPrompt, /Ключ ответов/);
    const fbPrompt = bridge.buildPresetPrompt('feedback', journal, { compact: true, studentName: 'Петров Пётр' });
    assert.match(fbPrompt, /КАРТОЧКА СТУДЕНТА/);
    assert.match(fbPrompt, /Петров Пётр/);

    // 7. Follow-up resolver (pronoun + rewrite)
    const pron = bridge.resolveFollowUpQuery('Напиши ему родителям', { lastStudent: 'Петров Пётр', lastReply: '### Петров Пётр' });
    assert.deepEqual(pron, { type: 'student', resolvedStudent: 'Петров Пётр' });

    const rew = bridge.resolveFollowUpQuery('Сделай короче и мягче', { lastStudent: 'Петров Пётр', lastReply: 'Уважаемые родители...' });
    assert.equal(rew.type, 'rewrite');
    assert.match(rew.rewritePrompt, /Уважаемые родители/);
    assert.match(rew.rewritePrompt, /Сделай короче и мягче/);

    assert.equal(bridge.resolveFollowUpQuery('Кто отличники?', { lastStudent: 'Петров Пётр', lastReply: 'test' }), null);
});

test('structured schedule parser answers today/tomorrow/weekday/substitutions deterministically and Enter submits chat bubbles', () => {
    const dom = new JSDOM(`<!doctype html><html><body>
        <main>
            <div class="day-col">
                <div class="day-head"><span>03 дек</span><span>чт</span></div>
                <div class="lesson">11:00 - 11:45 ОП.05 Веб-разработка ИС-21 Замена с Иванов И.И.</div>
                <div class="lesson">13:10 - 13:55 МДК.01.01 Проектирование ИС-22 каб. 202</div>
            </div>
            <div class="day-col">
                <div class="day-head"><span>04 дек</span><span>пт</span></div>
                <div class="lesson">09:00 - 09:45 ОП.05 Веб-разработка ИС-21 каб. 105</div>
            </div>
        </main>
    </body></html>`, { url: 'https://school.mos.ru/spo/teacher/account/schedule', runScripts: 'dangerously' });

    const days = bridge.extractScheduleDaysFromPage(dom.window.document, new Date(2026, 11, 3));
    assert.equal(days.length, 2);
    assert.equal(days[0].dateLabel, '03 дек');
    assert.equal(days[0].weekday, 'чт');
    assert.equal(days[0].isToday, true);
    assert.equal(days[0].lessons.length, 2);
    assert.equal(days[1].dateLabel, '04 дек');
    assert.equal(days[1].weekday, 'пт');
    assert.equal(days[1].isToday, false);

    const pageData = { pageType: 'schedule', students: [], scheduleDays: days };
    const todayAns = bridge.tryAnswerDeterministicQuery('Какие у меня сегодня пары?', pageData);
    assert.equal(todayAns.matched, true);
    assert.match(todayAns.answer, /03 дек \(чт\) — сегодня/);
    assert.match(todayAns.answer, /11:00 - 11:45/);
    assert.ok(!todayAns.answer.includes('09:00 - 09:45'));

    const tomAns = bridge.tryAnswerDeterministicQuery('Что завтра?', pageData);
    assert.equal(tomAns.matched, true);
    assert.match(tomAns.answer, /04 дек \(пт\)/);
    assert.match(tomAns.answer, /09:00 - 09:45/);

    const subAns = bridge.tryAnswerDeterministicQuery('Какие замены на этой неделе?', pageData);
    assert.equal(subAns.matched, true);
    assert.match(subAns.answer, /Замены на этой неделе \(1\)/);
    assert.match(subAns.answer, /11:00 - 11:45/);

    // Enter key submits into multi-turn chat bubbles in task_center.js
    dom.window.chrome = {
        storage: {
            local: {
                get: (_k, cb) => cb ? cb({}) : Promise.resolve({}),
                set: () => Promise.resolve()
            }
        }
    };
    dom.window.MeshChromeBridge = bridge;
    const taskCenterSrc = fs.readFileSync(path.join(__dirname, '..', 'task_center.js'), 'utf8');
    dom.window.eval(taskCenterSrc);

    const doc = dom.window.document;
    doc.getElementById('mesh-ai-launcher').click();
    const inp = doc.getElementById('mesh-ai-pop-input');
    inp.value = 'Что ты помнишь?';
    inp.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true, cancelable: true }));

    assert.equal(inp.value, '');
    const userMsgs = doc.querySelectorAll('.mesh-ai-chat-user');
    const botMsgs = doc.querySelectorAll('.mesh-ai-chat-bot');
    assert.equal(userMsgs.length, 1);
    assert.equal(userMsgs[0].textContent, 'Что ты помнишь?');
    assert.equal(botMsgs.length, 1);
    assert.match(botMsgs[0].textContent, /Память Gemini Nano/);

    dom.window.close();
});

test('1-click deterministic buttons, upgraded memory commands, inline memory panel and rewrite chips work', async () => {
    const journalData = {
        title: 'ОП.05 / ИС-21',
        students: [
            { name: 'Иванов Иван', avg: '4,40', marks: [5, 4, 4, 4, 5], absences: 0, excused: 1 },
            { name: 'Петров Пётр', avg: '2,80', marks: [3, 3, 2], absences: 4, excused: 0 },
            { name: 'Сидоров Сидор', avg: '3,40', marks: [3, 4], absences: 1, excused: 2 }
        ]
    };

    // 1. Deterministic report builders
    const askRep = bridge.buildAskPriorityReport(journalData);
    assert.match(askRep, /Сидоров Сидор/);
    assert.match(askRep, /Петров Пётр/);
    assert.ok(!askRep.includes('Иванов Иван'));

    const bordRep = bridge.buildBorderlineReport(journalData);
    assert.match(bordRep, /Иванов Иван/);
    assert.match(bordRep, /Петров Пётр/);
    assert.match(bordRep, /Сидоров Сидор/);

    const absRep = bridge.buildAbsencesReport(journalData);
    assert.match(absRep, /Петров Пётр/);
    assert.match(absRep, /Только по болезни/);

    // 2. Upgraded memory commands, search & sanitizer
    assert.deepEqual(bridge.parseMemoryCommand('Имей в виду: Иванов на олимпиаде'), {
        action: 'add',
        text: 'Иванов на олимпиаде'
    });
    assert.deepEqual(bridge.parseMemoryCommand('Что ты помнишь про Иванова?'), {
        action: 'recall',
        query: 'Иванова'
    });
    assert.deepEqual(bridge.parseMemoryCommand('Очисти память'), { action: 'clear' });
    const hits = bridge.searchMemories([{ id: '1', text: 'Иванов на олимпиаде' }, { id: '2', text: 'Тон мягкий' }], 'Иванова');
    assert.equal(hits.length, 1);
    assert.match(bridge.cleanNanoResponse('```markdown\n### Сводка\n- Готово\n```'), /^### Сводка/);

    // 3. Inline memory panel & 1-click buttons in task_center.js
    const vm = require('node:vm');
    const dom = new JSDOM('<!DOCTYPE html><html><body></body></html>', {
        url: 'https://school.mos.ru/spo/teacher/journal/123'
    });
    const store = { meshAiMemory: [{ id: 'm1', text: 'Тон деловой', createdAt: 1 }] };
    const changeListeners = [];
    const chromeMock = {
        storage: {
            local: {
                get: (keys, cb) => {
                    const res = {};
                    (Array.isArray(keys) ? keys : [keys]).forEach(k => { if (k in store) res[k] = store[k]; });
                    if (cb) cb(res);
                    return Promise.resolve(res);
                },
                set: (obj) => { Object.assign(store, obj); return Promise.resolve(); }
            },
            onChanged: { addListener: (fn) => changeListeners.push(fn) }
        }
    };
    const origExtract = bridge.extractPageContext;
    dom.window.MeshChromeBridge = { ...bridge, extractPageContext: () => journalData };
    const ctx = vm.createContext({
        window: dom.window,
        document: dom.window.document,
        location: dom.window.location,
        chrome: chromeMock,
        console,
        setTimeout,
        clearTimeout,
        navigator: { clipboard: { writeText: () => Promise.resolve() } },
        Blob,
        URL
    });
    const taskCenterSrc = fs.readFileSync(path.join(__dirname, '..', 'task_center.js'), 'utf8');
    vm.runInContext(taskCenterSrc, ctx);

    const doc = dom.window.document;
    doc.getElementById('mesh-ai-launcher').click();

    // Memory button shows count and opens inline memory manager
    const memBtn = doc.getElementById('mesh-ai-memory-btn');
    assert.equal(memBtn.textContent, 'Память (1)');
    memBtn.click();
    assert.equal(doc.getElementById('mesh-ai-memory-panel').hidden, false);

    // Add memory inline
    doc.getElementById('mesh-ai-memory-input').value = 'Петров болел в октябре';
    doc.getElementById('mesh-ai-memory-add').click();
    assert.equal(store.meshAiMemory.length, 2);
    assert.equal(memBtn.textContent, 'Память (2)');

    // Inline edit (✎ -> change text -> ✓) overwrites entry in place
    doc.querySelector('.mesh-ai-memory-edit').click();
    const editInp = doc.querySelector('#mesh-ai-memory-list input[type="text"]');
    assert.ok(editInp);
    editInp.value = 'Тон: максимально деловой';
    doc.querySelector('.mesh-ai-memory-save').click();
    assert.equal(store.meshAiMemory.length, 2);
    assert.equal(store.meshAiMemory[0].text, 'Тон: максимально деловой');

    // Key-based overwrite via inline input
    doc.getElementById('mesh-ai-memory-input').value = 'Тон: мягкий и дружелюбный';
    doc.getElementById('mesh-ai-memory-add').click();
    assert.equal(store.meshAiMemory.length, 2);
    assert.equal(store.meshAiMemory[0].text, 'Тон: мягкий и дружелюбный');

    // 1-click "На грани" button gives instant deterministic report
    doc.querySelector('[data-action-id="borderline"]').click();
    assert.match(doc.getElementById('mesh-ai-pop-reply').textContent, /Студенты на грани/);
    // Rewrite chips stay hidden for deterministic reports
    assert.equal(doc.querySelector('.mesh-ai-rewrite-chip').hidden, true);

    // Storage change sync updates memory badge
    changeListeners.forEach(fn => fn({ meshAiMemory: { newValue: [] } }, 'local'));
    assert.equal(memBtn.textContent, 'Память');

    bridge.extractPageContext = origExtract;
    dom.window.close();
});

test('large memory (500x1000), upsertMemory overwrite, budgeted formatMemoryBlock and overwrite commands', () => {
    // 1. Capacity: 520 unique items -> keeps newest 500; text > 240 chars (up to 1000) preserved
    const bulk = Array.from({ length: 520 }, (_, i) => ({
        id: 'm_' + i,
        text: `Заметка №${i + 1}: ` + 'а'.repeat(300),
        createdAt: 1000 + i
    }));
    const norm = bridge.normalizeMemories(bulk);
    assert.equal(norm.length, 500);
    assert.ok(norm[0].text.startsWith('Заметка №21:'));
    assert.ok(norm[499].text.startsWith('Заметка №520:'));
    assert.equal(norm[0].text.length, 313);

    // 2. Key-based upsert overwrites matching prefix in place
    let res = bridge.upsertMemory([], 'Тон писем: мягкий');
    assert.equal(res.replaced, false);
    assert.equal(res.list.length, 1);

    res = bridge.upsertMemory(res.list, 'Тон писем: строгий и официальный');
    assert.equal(res.replaced, true);
    assert.equal(res.previousText, 'Тон писем: мягкий');
    assert.equal(res.list.length, 1);
    assert.equal(res.list[0].text, 'Тон писем: строгий и официальный');

    // 3. Upsert by id overwrites entry in place
    const idTarget = res.list[0].id;
    res = bridge.upsertMemory(res.list, 'Новое правило без двоеточия', { id: idTarget });
    assert.equal(res.replaced, true);
    assert.equal(res.list[0].id, idTarget);
    assert.equal(res.list[0].text, 'Новое правило без двоеточия');

    // 4. Overwrite voice/chat commands
    assert.deepEqual(bridge.parseMemoryCommand('Обнови в памяти: Тон писем: строгий'), {
        action: 'add',
        text: 'Тон писем: строгий'
    });
    assert.deepEqual(bridge.parseMemoryCommand('Перезапиши в памяти: Дедлайн: 20 декабря'), {
        action: 'add',
        text: 'Дедлайн: 20 декабря'
    });

    // 5. formatMemoryBlock enforces character/item budget while surfacing matching student notes
    const many = Array.from({ length: 120 }, (_, i) => ({
        id: 'b_' + i,
        text: `Общее правило №${i}: ` + 'x'.repeat(180),
        createdAt: 1000 + i
    }));
    many.unshift({ id: 'st_ivanov', text: 'Иванов: участвовал в хакатоне', createdAt: 500 });
    const block = bridge.formatMemoryBlock(many, { studentName: 'Иванов Иван' });
    assert.match(block, /Иванов: участвовал в хакатоне/);
    assert.ok(block.length < 3000, `expected budgeted block < 3000 chars, got ${block.length}`);
});
