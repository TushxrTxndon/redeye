import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createLog, readEvents } from '../src/log.mjs';

function setup(t, options = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'redeye-log-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const make = () => createLog({ dir, runId: 'r1', now: () => 0, ...options });
  const jsonl = join(dir, 'r1.jsonl');
  const plain = () => readFileSync(join(dir, 'r1.log'), 'utf8');
  return { make, jsonl, plain };
}

const AT = '1970-01-01T00:00:00.000Z';

test('each call writes one event and one readable line', (t) => {
  const { make, jsonl, plain } = setup(t);
  const log = make();
  log('tower', 'start');
  log('checker', 'run', { ran: 3, failed: ['a b'], skip: undefined });
  assert.deepEqual(readEvents(jsonl), [
    { at: AT, runId: 'r1', agent: 'tower', event: 'start' },
    { at: AT, runId: 'r1', agent: 'checker', event: 'run', ran: 3, failed: ['a b'] },
  ]);
  assert.equal(plain(), `[${AT}] tower start\n[${AT}] checker run ran=3 failed=["a b"]\n`);
});

test('echo prints the readable line only when set', (t) => {
  const printed = t.mock.method(console, 'log', () => {});
  setup(t).make()('tower', 'quiet');
  assert.equal(printed.mock.callCount(), 0);
  setup(t, { echo: true }).make()('tower', 'loud');
  assert.deepEqual(printed.mock.calls[0].arguments, [`[${AT}] tower loud`]);
});

test('newlines never split a readable line', (t) => {
  const { make, jsonl, plain } = setup(t);
  make()('mechanic', 'out\nput', { text: 'a\r\nb\u2028c', error: new Error('bad\nthing'), 'k\ny': 1 });
  assert.equal(plain().split(/\r\n|[\r\n\u2028\u2029]/).length, 2);
  const [event] = readEvents(jsonl);
  assert.equal(event.text, 'a\r\nb\u2028c');
  assert.match(event.error, /bad\nthing/);
});

test('keys are masked in both files, wherever they appear', (t) => {
  const tail = 'A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8';
  const secrets = [
    'ghp_', 'gho_', 'ghu_', 'ghs_', 'ghr_', 'github_pat_', 'sqp_', 'squ_', 'sqa_',
    'sk-ant-api03-', 'sk-', 'sk-proj-', 'AIza',
  ].map((prefix) => prefix + tail);
  const { make, jsonl, plain } = setup(t);
  make()('tower', secrets[0], {
    text: `line\n${secrets.join('\n')}`,
    url: `https://x-access-token:${secrets[3]}@github.com`,
    nested: { list: secrets, [secrets[1]]: `TOKEN_${secrets[6]}` },
    error: new Error(secrets[2]),
    harmless: 'task-runner-for-the-whole-suite',
  });
  for (const text of [readFileSync(jsonl, 'utf8'), plain()]) {
    assert.ok(!text.includes(tail));
    assert.ok(text.includes('task-runner-for-the-whole-suite'));
  }
});

test('readEvents ignores a torn last line but not a corrupt one elsewhere', (t) => {
  const { jsonl } = setup(t);
  writeFileSync(jsonl, '{"a":1}\n{"b":');
  assert.deepEqual(readEvents(jsonl), [{ a: 1 }]);
  writeFileSync(jsonl, '{"a":1}\n{"b":2}');
  assert.deepEqual(readEvents(jsonl), [{ a: 1 }, { b: 2 }]);
  for (const text of ['{"a":\n{"b":2}\n', '{"a":1}\n{"b":\n']) {
    writeFileSync(jsonl, text);
    assert.throws(() => readEvents(jsonl), (error) => error.message.includes(jsonl));
  }
});

test('a restart after a torn write keeps the log readable', (t) => {
  for (const [left, kept] of [['{"a":"é"}\n{"b":', 1], ['{"a":1}\n{"b":2}', 2]]) {
    const { make, jsonl } = setup(t);
    writeFileSync(jsonl, left);
    make()('tower', 'restart');
    const events = readEvents(jsonl);
    assert.equal(events.length, kept + 1);
    assert.equal(events.at(-1).event, 'restart');
  }
});
