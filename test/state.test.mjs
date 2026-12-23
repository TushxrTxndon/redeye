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

test('a shift says what was started, on which branch and in which image', (t) => {
  const dir = folder(t);
  const state = createState(dir);
  const facts = ({ command, baseBranch, imageId }) => [command, baseBranch, imageId];
  state.start({ config: configOf(dir), command: 'once --pr 7', imageId: 'sha256:1', now: 0 });
  assert.deepEqual(facts(createState(dir).shift), ['once --pr 7', 'main', 'sha256:1']);
  state.resume({ imageId: 'sha256:1' });
  assert.equal(state.shift.imageId, 'sha256:1');
  state.resume({ imageId: 'sha256:2' });
  assert.equal(createState(dir).shift.imageId, null, 'no single image stands for the whole shift any more');
  state.start({ config: configOf(dir), command: 'watch', now: 0 });
  assert.deepEqual(facts(state.shift), ['watch', 'main', null]);
});

test('a shift names the only pull requests it looked at, also when the list changed on the way', (t) => {
  const dir = folder(t);
  const state = createState(dir);
  const config = configOf(dir);
  state.start({ config: { ...config, target: { ...config.target, only: [7, 9] } }, command: 'watch', now: 0 });
  state.resume();
  assert.deepEqual(createState(dir).shift.only, [7, 9]);
  state.resume({ only: [9, 11] });
  assert.deepEqual(createState(dir).shift.only, [7, 9, 11]);
  state.resume({ only: null });
  state.resume({ only: [7] });
  assert.equal(createState(dir).shift.only, null, 'for a while it looked at all of them');
});

test('what the models used outlives a restart and ends with the shift, and the newest limits count', (t) => {
  const dir = folder(t);
  const state = createState(dir);
  const [first, second] = [{ flightUsd: 5, nightUsd: 30 }, { flightUsd: 1, nightUsd: null }];
  state.start({ config: configOf(dir, { budget: first }), command: 'watch', now: 0 });
  state.shift.spend.push({ flight: 'pr7', run: null, usdMicros: 9 });
  state.save();
  const reopened = createState(dir);
  reopened.resume();
  assert.deepEqual([reopened.shift.budget, reopened.shift.spend], [first, [{ flight: 'pr7', run: null, usdMicros: 9 }]]);
  reopened.resume({ budget: second });
  assert.deepEqual(createState(dir).shift.budget, second);
  reopened.start({ config: configOf(dir), command: 'watch', now: 0 });
  assert.deepEqual(reopened.shift.spend, []);
});

test('what an older Redeye saved reads with the defaults of the newer fields', (t) => {
  const dir = folder(t);
  const flight = flightOf(7);
  const result = { status: 'landed', gate: { state: 'passed' }, repairs: [{ attempt: 1, reasons: ['x'] }] };
  const saved = { shift: { runId: 'old', finishedAt: null, restarts: 0 }, command: 'watch', flights: [{ flight, result }, { flight, result: null }], published: [] };
  writeFileSync(join(dir, 'shift.json'), JSON.stringify(saved));
  const state = createState(dir);
  state.resume({ imageId: 'sha256:1' });
  assert.deepEqual(state.shift, { runId: 'old', finishedAt: null, restarts: 1, command: null, baseBranch: null, only: null, imageId: null, budget: null, spend: [] });
  assert.deepEqual(state.results(), [{
    ...result, notes: [], ci: null, stillRed: [], proofs: null, effects: [],
    repairs: [{ attempt: 1, reasons: ['x'], refusedBy: null, commit: null, patch: '', gate: null }],
  }]);
  assert.equal(state.pending().length, 1);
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
