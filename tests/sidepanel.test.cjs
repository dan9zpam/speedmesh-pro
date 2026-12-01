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

test('manifest configures local-only side_panel without external cloud AI host permissions', () => {
    const manifest = JSON.parse(fs.readFileSync(path.join(__dirname, '../manifest.json'), 'utf8'));
    assert.ok(manifest.permissions.includes('sidePanel'));
    assert.equal(manifest.side_panel?.default_path, 'sidepanel.html');
    assert.ok(!manifest.host_permissions.includes('https://generativelanguage.googleapis.com/*'));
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
