import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { createScrub } from '../src/scrub.mjs';
import { createState, lockState } from '../src/state.mjs';
import { configOf, flightOf } from './fixtures/fake-world.mjs';

// Takes the lock, keeps nothing of it, and lives on after the garbage is gone.
const FORGETFUL = `
  import { setImmediate as turn } from 'node:timers/promises';
  import { lockState } from ${JSON.stringify(new URL('../src/state.mjs', import.meta.url).href)};
  lockState(process.argv[1]);
  for (let round = 0; round < 5; round += 1) {
    await turn();
    gc();
  }
  console.log('collected');
  setInterval(() => {}, 1000);
`;

function folder(t) {
  const dir = mkdtempSync(join(tmpdir(), 'redeye state '));
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5 }));
  return dir;
}

test('a state folder has one owner, until it lets go', (t) => {
  const dir = join(folder(t), 'state');
  const release = lockState(dir);
  assert.throws(() => lockState(dir), /another Redeye is using/);
  release();
  const next = lockState(dir);
  release();
  assert.throws(() => lockState(dir), /another Redeye is using/, 'a second release leaves the next owner alone');
  next();
  lockState(dir)();
});

test('a lock outlives every reference to it, and ends with its process', { timeout: 30_000 }, async (t) => {
  const dir = folder(t);
  const args = ['--expose-gc', '--input-type=module', '-e', FORGETFUL, dir];
  const owner = spawn(process.execPath, args, { stdio: ['ignore', 'pipe', 'inherit'] });
  const exited = once(owner, 'exit');
  try {
    const [output] = await Promise.race([once(owner.stdout, 'data'), exited]);
    assert.match(String(output), /collected/);
    assert.throws(() => lockState(dir), /another Redeye is using/);
  } finally {
    owner.kill('SIGKILL');
    await exited;
  }
  lockState(dir)();
});

test('every kind of busy names the other Redeye', (t) => {
  const dir = folder(t);
  const exec = t.mock.method(DatabaseSync.prototype, 'exec');
  // SQLITE_BUSY, _RECOVERY, _SNAPSHOT and _TIMEOUT: the last three come from races no test can stage.
  for (const errcode of [5, 261, 517, 773]) {
    exec.mock.mockImplementationOnce(() => { throw Object.assign(new Error('database is locked'), { errcode }); });
    assert.throws(() => lockState(dir), /another Redeye is using/, `errcode ${errcode}`);
  }
  lockState(dir)();
});

test('a lock file that is no database is an error of its own', (t) => {
  const dir = folder(t);
  writeFileSync(join(dir, 'lock.db'), 'not a database, and long enough to be read as a header'.repeat(4));
  assert.throws(() => lockState(dir), /not a database/);
});

test('every change is on disk at once', (t) => {
  const dir = folder(t);
  const state = createState(dir);
  assert.equal(state.isOpen, false);
  const now = Date.parse('2026-12-21T16:30:00Z');
  state.start({ config: configOf(dir), command: 'watch', now });
  assert.match(state.shift.runId, /^20261221-163000-[0-9a-f]{4}$/);
  assert.deepEqual([state.book(flightOf(7)), state.book(flightOf(7))], [true, false]);
  state.resume();

  const reopened = createState(dir);
  assert.deepEqual([reopened.shift, reopened.command], [{ ...state.shift, restarts: 1 }, 'watch']);
  const [entry] = reopened.pending();
  reopened.finish(entry, { status: 'landed', fix: { number: 1 } });
  reopened.close(now);

  const next = createState(dir);
  assert.deepEqual([next.isOpen, next.pending().length, next.results().length], [false, 0, 1]);
  next.start({ config: configOf(dir), command: 'watch', now });
  assert.equal(next.book(flightOf(7)), false, 'its fix PR is still there');
});

test('scrub hides secrets and folders at any depth', () => {
  const scrub = createScrub({ secrets: ['s3cret-value', null, 'abc'], root: 'D:\\work\\redeye', home: '/srv/amy (x)' });
  const cause = new Error('at d:/work/redeye/src');
  assert.deepEqual(
    scrub({ a: ['key s3cret-value', { b: 'D:\\\\work\\\\redeye\\\\x' }], cause, n: 1, none: null }),
    { a: ['key ***', { b: '.\\\\x' }], cause: 'at ./src', n: 1, none: null },
  );
  assert.equal(scrub('/srv/amy (x)/f'), '~/f');
  assert.equal(scrub('C:\\Users\\bob\\a and /home/eve/b and /Users/tim'), '~\\a and ~/b and ~');
  assert.equal(scrub(`ghp_${'a'.repeat(36)} squ_${'b'.repeat(40)}`), '*** ***');
  assert.equal(scrub('abc https://github.com/acme/app/pull/1'), 'abc https://github.com/acme/app/pull/1');
});
