import assert from 'node:assert/strict';
import {
    filterReadingRecords,
    type ReadingExportRow,
    serializeReadingExportCSV,
    serializeReadingExportJSON,
} from '../src/bootstrap/modules/history/export';

const now = 2_000_000_000,
    records = [
        { title: 'Alpha, Study', author: 'Ada', progress: 100, lastTime: now - 100, tags: ['AI'] },
        { title: 'Beta', author: 'Grace', progress: 85, lastTime: now - 10 * 86400, tags: ['Math'] },
        { title: 'Gamma', author: 'Lin', progress: 20, lastTime: now - 400 * 86400, tags: ['AI'] },
    ];

assert.deepEqual(
    filterReadingRecords(records, { query: 'ada', status: 'all', period: 'all', tag: '' }, now).map(
        record => record.title,
    ),
    ['Alpha, Study'],
);
assert.deepEqual(
    filterReadingRecords(records, { query: '', status: 'almostDone', period: '30', tag: '' }, now).map(
        record => record.title,
    ),
    ['Beta'],
);
assert.deepEqual(
    filterReadingRecords(records, { query: '', status: 'all', period: 'all', tag: 'AI' }, now).map(
        record => record.title,
    ),
    ['Alpha, Study', 'Gamma'],
);

const row: ReadingExportRow = {
        itemID: 1,
        title: 'Alpha, "Study"',
        author: 'Ada',
        totalSeconds: 120,
        lastRead: '2033-05-18T03:31:40.000Z',
        progressPercent: 100,
        attachmentCount: 1,
        tags: ['AI', 'Review'],
    },
    csv = serializeReadingExportCSV([row]),
    json = JSON.parse(
        serializeReadingExportJSON(
            [row],
            { query: 'Alpha', status: 'finished', period: '30', tag: 'AI' },
            '2033-05-18T04:00:00.000Z',
        ),
    );

assert.match(csv, /"Alpha, ""Study"""/);
assert.ok(csv.startsWith('\uFEFF'), 'CSV should include a UTF-8 BOM for Chinese Excel compatibility');
assert.equal(json.records[0].title, row.title);
assert.equal(json.filters.status, 'finished');

console.log('overview data tests passed');
