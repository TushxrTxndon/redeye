import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { test } from 'node:test';

const read = (path) => readFileSync(new URL(`../docs/${path}`, import.meta.url), 'utf8');

test('docs/TRUST.md names only files and tests that exist', () => {
  const rows = read('TRUST.md').split('\n').filter((line) => /^\| (?!Rule|---)/.test(line));
  assert.ok(rows.length > 10);
  for (const row of rows) {
    for (const [, path] of row.matchAll(/\]\(([^)]+)\)/g)) assert.ok(existsSync(new URL(`../docs/${path}`, import.meta.url)), path);
    const [, file, title] = /\]\((\.\.\/test\/[^)]+)\): "([^"]+)"/.exec(row);
    assert.ok(read(file).includes(`'${title}'`), `${file}: ${title}`);
  }
});
