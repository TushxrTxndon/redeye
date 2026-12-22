import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { appendLine, readJson, writeAtomic } from '../src/files.mjs';

function tempDir(t) {
  const dir = mkdtempSync(join(tmpdir(), 'redeye-files-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

const failing = (code, times, calls) => (from, to) => {
  calls.push(to);
  if (calls.length <= times) throw Object.assign(new Error(code), { code });
  writeFileSync(to, readFileSync(from));
};

test('writeAtomic creates folders, replaces the file and leaves no temp file', (t) => {
  const path = join(tempDir(t), 'a', 'b', 'state.json');
  writeAtomic(path, 'one');
  writeAtomic(path, 'two');
  assert.equal(readFileSync(path, 'utf8'), 'two');
  assert.deepEqual(readdirSync(join(path, '..')), ['state.json']);
});

test('writeAtomic retries a busy rename on Windows', (t) => {
  for (const code of ['EPERM', 'EBUSY']) {
    const path = join(tempDir(t), 'x');
    const calls = [];
    writeAtomic(path, 'ok', { rename: failing(code, 2, calls), platform: 'win32', wait: () => {} });
    assert.equal(calls.length, 3);
    assert.equal(readFileSync(path, 'utf8'), 'ok');
  }
});

test('writeAtomic gives up, keeps the old file and removes the temp file', (t) => {
  const cases = [['win32', 'EPERM', 5], ['win32', 'EACCES', 1], ['linux', 'EPERM', 1]];
  for (const [platform, code, attempts] of cases) {
    const dir = tempDir(t);
    const path = join(dir, 'x');
    writeFileSync(path, 'old');
    const calls = [];
    const options = { rename: failing(code, Infinity, calls), platform, wait: () => {} };
    assert.throws(() => writeAtomic(path, 'new', options), { code });
    assert.equal(calls.length, attempts);
    assert.equal(readFileSync(path, 'utf8'), 'old');
    assert.deepEqual(readdirSync(dir), ['x']);
  }
});

test('readJson falls back only for a missing file', (t) => {
  const dir = tempDir(t);
  const path = join(dir, 'x.json');
  assert.equal(readJson(path, 'fallback'), 'fallback');
  writeFileSync(path, '\uFEFF{"a":1}');
  assert.deepEqual(readJson(path, null), { a: 1 });
  writeFileSync(path, '{"a":');
  assert.throws(() => readJson(path, null), (error) => error.message.includes(path));
  assert.throws(() => readJson(dir, null));
});

test('appendLine creates the folder and appends one line per call', (t) => {
  const path = join(tempDir(t), 'deep', 'x.txt');
  appendLine(path, 'a');
  appendLine(path, 'b');
  assert.equal(readFileSync(path, 'utf8'), 'a\nb\n');
});
