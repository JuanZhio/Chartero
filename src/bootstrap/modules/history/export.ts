export type ReadingStatusFilter = 'all' | 'unfinished' | 'almostDone' | 'finished';
export type ReadingPeriodFilter = 'all' | '7' | '30' | '365';

export interface ReadingRecordFilter {
    query: string;
    status: ReadingStatusFilter;
    period: ReadingPeriodFilter;
    tag: string;
}

export interface FilterableReadingRecord {
    title: string;
    author: string;
    progress: number;
    lastTime: number;
    tags: string[];
}

export interface ReadingExportRow {
    itemID?: number;
    title: string;
    author: string;
    totalSeconds: number;
    lastRead: string;
    progressPercent: number;
    attachmentCount: number;
    tags: string[];
}

export function filterReadingRecords<T extends FilterableReadingRecord>(
    records: T[],
    filter: ReadingRecordFilter,
    now = Date.now() / 1000,
) {
    const query = filter.query.trim().toLocaleLowerCase(),
        cutoff = filter.period == 'all' ? 0 : now - Number(filter.period) * 86400;
    return records.filter(record => {
        if (query && !`${record.title}\n${record.author}`.toLocaleLowerCase().includes(query)) return false;
        if (cutoff && record.lastTime < cutoff) return false;
        if (filter.tag && !record.tags.includes(filter.tag)) return false;
        if (filter.status == 'finished' && record.progress < 100) return false;
        if (filter.status == 'almostDone' && (record.progress < 80 || record.progress >= 100)) return false;
        if (filter.status == 'unfinished' && record.progress >= 100) return false;
        return true;
    });
}

export function serializeReadingExportJSON(
    rows: ReadingExportRow[],
    filters: ReadingRecordFilter,
    exportedAt = new Date().toISOString(),
) {
    return JSON.stringify({ exportedAt, filters, records: rows }, null, 2);
}

export function serializeReadingExportCSV(rows: ReadingExportRow[]) {
    const headers = [
        'itemID',
        'title',
        'author',
        'totalSeconds',
        'lastRead',
        'progressPercent',
        'attachmentCount',
        'tags',
    ];
    return `\uFEFF${[
        headers.join(','),
        ...rows.map(row =>
            [
                row.itemID ?? '',
                row.title,
                row.author,
                row.totalSeconds,
                row.lastRead,
                row.progressPercent,
                row.attachmentCount,
                row.tags.join('|'),
            ]
                .map(escapeCSV)
                .join(','),
        ),
    ].join('\r\n')}`;
}

function escapeCSV(value: string | number) {
    const text = String(value);
    return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}
