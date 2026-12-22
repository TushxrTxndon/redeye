import assert from 'node:assert/strict';
import { test } from 'node:test';
import { judgeKill, progressOf, repetitions } from '../drill/checks.mjs';

const ID = '20261222-020000-abcd';
const start = (agent) => ({ agent, event: 'step-start' });
const done = (agent) => ({ agent, event: 'step-done' });
const ran = (...steps) => steps.flatMap((step) => [start(step), done(step)]);
const task = (step, round) => [{ step, round, status: 'started' }, { step, round, status: 'succeeded' }];

const record = (extra) => ({
  runId: ID, restarts: 0, shifts: 1, status: null, events: [], journal: [], fixes: 0, comments: 0, commits: 0, ...extra,
});

/** Killed in `mend`, after `look` and the agent `think`, which Omega keeps out of its journal. */
const BEFORE = record({
  events: [...ran('look', 'think'), start('mend')],
  journal: [...task('look', 0), { step: 'mend', round: 2, status: 'started' }],
});
// Omega does not journal the task it goes on with, so `mend` gets no second record.
const AFTER = record({
  restarts: 1, status: 'landed', fixes: 1, comments: 1, commits: 1,
  events: [...BEFORE.events, ...ran('mend', 'send')],
  journal: [...BEFORE.journal, ...task('send', 3)],
});
const KILL = { pid: 11, code: null, signal: 'SIGKILL', byItself: false, reached: true, tirion: false, family: [] };
const EVIDENCE = { kill: KILL, before: BEFORE, next: AFTER, final: AFTER, clean: { status: 'landed' }, leftovers: [], lastWords: '' };

/** The numbers of the checks that fail when the evidence is changed like this. */
function failing(change) {
  return judgeKill({ ...EVIDENCE, ...change }).flatMap(({ passed }, index) => (passed ? [] : [index + 1]));
}
const afterwards = (change) => ({ next: { ...AFTER, ...change }, final: { ...AFTER, ...change } });

test('an honest record passes all five checks', () => {
  assert.deepEqual(failing({}), []);
  assert.equal(judgeKill(EVIDENCE).length, 5);
  assert.deepEqual(repetitions(BEFORE, AFTER), { kept: ['look', 'think'], cut: ['mend'], resumed: ['mend'], again: [] });
});

test('a process that was not killed in the middle of the flight fails the first check', () => {
  assert.deepEqual(failing({ kill: { ...KILL, byItself: true, signal: null, code: 0 } }), [1]);
  assert.deepEqual(failing({ kill: { ...KILL, signal: null, code: 1 } }), [1]);
  assert.deepEqual(failing({ kill: { ...KILL, reached: false } }), [1]);
  assert.deepEqual(failing({ kill: { ...KILL, reached: false, tirion: true } }), [1]);
  assert.deepEqual(failing({ before: { ...BEFORE, status: 'landed' } }), [1]);
});

test('not seeing the processes fails the first check, and says so', () => {
  const kill = { ...KILL, reached: false, tirion: true, unseen: true };
  assert.deepEqual(failing({ kill }), [1]);
  assert.match(judgeKill({ ...EVIDENCE, kill })[0].detail, /could not be listed/);
});

test('a person may stop the flight in any way, but a crash does not count', () => {
  const byHand = { ...KILL, byHand: true, signal: null };
  assert.deepEqual(failing({ kill: { ...byHand, code: 130, byItself: true } }), []);
  assert.deepEqual(failing({ kill: { ...byHand, code: 1, byItself: false } }), []);
  assert.deepEqual(failing({ kill: { ...byHand, code: 1, byItself: true } }), [1]);
});

test('a shift that started over fails', () => {
  const events = [...BEFORE.events, ...ran('look', 'think', 'mend', 'send')];
  const journal = [...task('look', 0), ...task('mend', 2), ...task('send', 3)];
  assert.deepEqual(failing(afterwards({ runId: 'another', restarts: 0, shifts: 2, events, journal })), [2, 3]);
  assert.deepEqual(failing(afterwards({ restarts: 0 })), [2]);
  assert.deepEqual(failing(afterwards({ restarts: 2 })), [2]);
});

test('a finished step that ran twice fails, whether the log or the journal tells', () => {
  for (const step of ['look', 'think']) {
    const next = { ...AFTER, events: [...BEFORE.events, ...ran('mend', step, 'send')] };
    assert.deepEqual(failing({ next }), [3], step);
    assert.deepEqual(repetitions(BEFORE, next).again, [step]);
  }
  assert.deepEqual(failing({ next: { ...AFTER, journal: [...AFTER.journal, ...task('look', 0)] } }), [3]);
});

test('the cut-off step has to run again, and only once', () => {
  assert.deepEqual(failing({ next: { ...AFTER, events: [...BEFORE.events, ...ran('send')] } }), [3]);
  assert.deepEqual(failing({ next: { ...AFTER, events: [...BEFORE.events, ...ran('mend', 'mend', 'send')] } }), [3]);
});

test('a step after the kill that ran twice fails', () => {
  assert.deepEqual(failing({ next: { ...AFTER, events: [...AFTER.events, ...ran('send')] } }), [3]);
});

test('a second repair after a refused one is a new pass, not a repetition', () => {
  const next = {
    ...AFTER,
    events: [...BEFORE.events, ...ran('mend', 'look', 'think', 'mend', 'send')],
    journal: [...BEFORE.journal, ...task('look', 3), ...task('mend', 5), ...task('send', 6)],
  };
  assert.deepEqual(failing({ next }), []);
  assert.deepEqual(failing({ next: { ...next, events: [...next.events, ...ran('look')] } }), [3]);
});

test('a step that was cut off before the journal knew it runs once', () => {
  const before = { ...BEFORE, journal: task('look', 0) };
  const journal = [...before.journal, ...task('mend', 2), ...task('send', 3)];
  assert.deepEqual(failing({ before, next: { ...AFTER, journal } }), []);
  assert.deepEqual(failing({ before, next: { ...AFTER, journal, events: [...AFTER.events, ...ran('mend')] } }), [3]);
});

test('a kill between two steps cuts nothing off', () => {
  const before = record({ events: ran('look', 'think'), journal: task('look', 0) });
  assert.deepEqual(progressOf(before), { kept: ['look', 'think'], cut: [] });
  const next = { ...AFTER, events: [...before.events, ...ran('mend', 'send')], journal: [...before.journal, ...task('mend', 2), ...task('send', 3)] };
  assert.deepEqual(failing({ before, next }), []);
});

test('another end, a second fix PR, comment or commit, or none at all fails', () => {
  for (const change of [{ status: 'diverted' }, { fixes: 2 }, { fixes: 0 }, { comments: 2 }, { comments: 0 }, { commits: 2 }, { commits: 0 }]) {
    assert.deepEqual(failing({ final: { ...AFTER, ...change } }), [4], JSON.stringify(change));
  }
});

test('a flight that never ended reports what Redeye said last', () => {
  const checks = judgeKill({ ...EVIDENCE, final: { ...AFTER, status: null }, lastWords: 'redeye: out of fuel' });
  assert.match(checks[3].detail, /out of fuel/);
});

test('a process left behind fails, and so does not knowing', () => {
  assert.deepEqual(failing({ leftovers: [{ pid: 12 }] }), [5]);
  assert.deepEqual(failing({ leftovers: null }), [5]);
});
