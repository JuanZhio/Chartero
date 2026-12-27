import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

function getJSONPaths(value: unknown, prefix = ''): string[] {
    if (!value || typeof value != 'object' || Array.isArray(value)) return [prefix];
    return Object.entries(value).flatMap(([key, child]) =>
        getJSONPaths(child, prefix ? `${prefix}.${key}` : key),
    );
}

function getFTLKeys(file: string) {
    return fs
        .readFileSync(file, 'utf8')
        .split(/\r?\n/)
        .flatMap(line => line.match(/^([A-Za-z][A-Za-z0-9_-]*)\s*=/)?.[1] ?? [])
        .sort();
}

const localeRoot = path.resolve('addon/locale'),
    zh = JSON.parse(fs.readFileSync(path.join(localeRoot, 'zh-CN/chartero.json'), 'utf8')),
    enText = fs.readFileSync(path.join(localeRoot, 'en-US/chartero.json'), 'utf8'),
    en = JSON.parse(enText);

assert.deepEqual(
    getJSONPaths(zh).sort(),
    getJSONPaths(en).sort(),
    'The source Chinese and English locale schemas must match',
);
assert.doesNotMatch(enText, /[\u4e00-\u9fff]/, 'English locale must not contain Chinese fallback text');

const locales = ['en-US', 'it-IT', 'ja-JP', 'zh-CN'],
    referenceFTLKeys = getFTLKeys(path.join(localeRoot, 'en-US/prefs.ftl'));
for (const locale of locales)
    assert.deepEqual(
        getFTLKeys(path.join(localeRoot, locale, 'prefs.ftl')),
        referenceFTLKeys,
        `${locale} preference locale keys must match en-US`,
    );

console.log('locale tests passed');
