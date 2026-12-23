import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { tellMoments } from '../nightdesk/moments.mjs';
import { isPowerOut } from '../nightdesk/places.mjs';
import { boardAt, clock, flip, inWords, lengthOf, paceFor, paceOf, span } from '../nightdesk/replay.mjs';
import { stepWords } from '../nightdesk/words.mjs';

const START = Date.parse('2026-12-21T18:00:00Z');
/** Log lines as [seconds since the start, agent, event, more]. */
const log = (...lines) => lines.map(([seconds, agent, event, data]) => ({ at: new Date(START + seconds * 1000).toISOString(), agent, event, ...data }));
const on = (flight, extra) => ({ flight, ...extra });
const statuses = (moments) => moments.map(({ status }) => status);
const last = (moments) => boardAt(moments, lengthOf(moments));

test('a row appears when its flight is booked and follows the steps to the end', () => {
  const moments = tellMoments(log(
    [0, 'tower', 'shift-start'],
    [1, 'tower', 'flight-booked', on('a', { checks: ['unit'] })],
    [2, 'tower', 'flight-booked', on('b')],
    [3, 'tower', 'flight-start', on('a', { resumes: 0 })],
    [4, 'inspector-head', 'step-done', on('a')],
    [5, 'mechanic-repair', 'step-start', on('a')],
    [6, 'inspector-proof', 'step-start', on('a')],
    [7, 'dispatcher-gate', 'step-start', on('a')],
    [8, 'tower', 'flight-done', on('a', { status: 'landed', why: 'It broke one test.' })],
  ));
  const seen = moments.map(({ cue }) => boardAt(moments, cue).rows);
  assert.deepEqual(seen.slice(0, 3).map((rows) => rows.length), [0, 1, 2]);
  assert.deepEqual(seen.slice(1).map(([row]) => row.status), [
    'Booked', 'Booked', 'Boarding', 'Inspected', 'In repair', 'Proving', 'At the gate', 'Landed',
  ]);
  assert.equal(last(moments).rows[1].status, 'Booked');
  assert.equal(last(moments).rows[0].tone, 'landed');
  assert.equal(last(moments).rows[0].since, START + 1000);
});

test('steps, events and statuses it does not know are shown by their names', () => {
  const moments = tellMoments(log(
    [0, 'surveyor', 'step-start', on('a')],
    [1, 'surveyor', 'step-done', on('a')],
    [2, 'announcer', 'constructor', on('a')],
    [3, 'tower', 'flight-done', on('a', { status: 'parked' })],
  ));
  assert.deepEqual(statuses(moments), ['surveyor', undefined, undefined, 'parked']);
  assert.match(moments[2].note, /announcer: constructor/);
  assert.equal(last(moments).rows[0].tone, 'unknown');
});

test('missing and wrong fields do not break the story', () => {
  const moments = tellMoments([
    {}, { event: 'step-start' }, { at: 'nonsense', event: 'flight-booked', flight: 7, checks: 'x' },
    { at: '2026-12-21T18:00:00Z', agent: 'tower', event: 'flight-done', flight: 7, why: { odd: true } },
    { at: '2026-12-21T17:00:00Z', agent: 'mechanic', event: 'finish', flight: 7 },
    { event: 'flight-waits', flight: 'z', error: null },
    { event: 'announced', flight: 'new' },
  ]);
  assert.equal(moments.length, 7);
  assert.ok(moments.every(({ at }) => at === START), 'the clock never runs backwards');
  assert.deepEqual(last(moments).rows.map(({ status }) => status), ['Unknown', 'Waiting', 'Unknown']);
  assert.deepEqual(tellMoments([]), []);
  assert.deepEqual(boardAt([], 0), { passed: 0, time: 0, rows: [], last: null, quiet: '' });
  assert.equal(clock(tellMoments([{ event: 'x' }])[0].at), 'unknown');
});

test('an idle stretch is crossed quickly and says how long it was', () => {
  const moments = tellMoments(log(
    [0, 'tower', 'shift-start'],
    [600, 'tower', 'heartbeat'],
    [1200, 'tower', 'heartbeat'],
    [7200, 'tower', 'shift-end'],
    [7201, 'tower', 'heartbeat'],
  ));
  assert.equal(moments.length, 3);
  assert.match(moments[1].quiet, /2 h 0 min.*2 routine polls/);
  assert.ok(moments[1].cue <= 3000);
  const half = boardAt(moments, moments[1].cue / 2);
  assert.equal(half.time, START + 3_600_000);
  assert.equal(half.quiet, moments[1].quiet);
  assert.equal(boardAt(moments, moments[1].cue).quiet, '');
  assert.equal(moments[2].quiet, '');
});

const cutAfter = (before, after, resumeAt = 14) => tellMoments(log(
  [0, 'tower', 'flight-start', on('a')], ...before, [resumeAt, 'tower', 'shift-resume'], ...after,
)).find(({ trouble }) => trouble === 'restart');

test('a restart tells only what the log shows', () => {
  const order = [[1, 'order', 'step-start', on('a')], [2, 'order', 'step-done', on('a')]];
  const open = [...order, [10, 'repair', 'step-start', on('a')]];

  const clean = cutAfter(open, [[15, 'repair', 'step-start', on('a')]]);
  assert.match(clean.note, /Power cut.*4 s.*Repair was cut off.*no finished step was repeated/);
  assert.equal(clean.loud, true);

  const repeated = cutAfter(open, [[15, 'order', 'step-start', on('a')]]);
  assert.match(repeated.note, /order, which had been finished before/);
  assert.doesNotMatch(repeated.note, /no finished step/);

  assert.match(cutAfter(order, [[15, 'repair', 'step-start', on('a')]]).note, /went on with repair, no finished step was repeated/);
  // Nothing after it, or only after the next cut: no claim.
  assert.doesNotMatch(cutAfter(open, []).note, /repeated|finished/);
  assert.doesNotMatch(cutAfter(open, [[15, 'tower', 'shift-resume'], [16, 'repair', 'step-start', on('a')]]).note, /repeated/);
  // Nobody was in the air, so it may have been stopped on purpose.
  assert.doesNotMatch(cutAfter([[1, 'tower', 'flight-waits', on('a')]], []).note, /Power cut/);
});

test('a power cut is told in one sentence: planned or not, how long, and what went on', () => {
  const lines = log(
    [0, 'tower', 'flight-start', on('a')], [1, 'mechanic-repair', 'step-start', on('a')], [10, 'tower', 'shift-resume'], [11, 'mechanic-repair', 'step-start', on('a')],
  );
  const captionOf = (kills) => tellMoments(lines, kills).find(({ caption }) => caption).caption;
  assert.match(captionOf([{ at: START + 5000, plannedAt: START + 4000 }]), /^Planned power cut: [^.]*9 s[^.]*Tirion's repair, cut off half-way, started again\.$/);
  assert.match(captionOf([]), /^Power cut, not planned as far as the record shows: [^.]*\.$/);
  assert.match(cutAfter([], []).caption, /the log does not show what went on\.$/);
  assert.match(cutAfter([[1, 'tower', 'flight-waits', on('a')]], []).caption, /^Restart.*no flight was in the air\.$/);
  assert.match(cutAfter([[1, 'order', 'step-done', on('a')]], [[15, 'order', 'step-start', on('a')]]).caption, /finished before\.$/);
});

test('every step of the crew has a name in plain words', () => {
  const source = readFileSync(new URL('../src/crew.mjs', import.meta.url), 'utf8');
  const steps = [...source.split('const DESCRIPTIONS')[1].split('};')[0].matchAll(/^ {2}'([a-z-]+)':/gm)].map(([, name]) => name);
  assert.ok(steps.length >= 15);
  for (const step of [...steps, 'navigator', 'reviewer']) assert.ok(!stepWords(step).called.includes(step) || !step.includes('-'), step);
  for (const step of steps) assert.notEqual(stepWords(step).called, step);
  assert.equal(stepWords('mechanic-repair').called, "Tirion's repair");
  assert.equal(stepWords('surveyor-map').called, 'surveyor-map');
});

test('the time a restart took is counted from the last line, a routine poll too', () => {
  assert.match(cutAfter([[9, 'tower', 'heartbeat']], []).note, /Back 5 s/);
});

test('a repair that is sent back says so', () => {
  const noteFor = (next) => tellMoments(log([0, 'tower-debrief', 'step-done', on('a', { next })]))[0].note;
  assert.match(noteFor('brief'), /refused/);
  assert.match(noteFor('order'), /refused/);
  assert.doesNotMatch(noteFor('done'), /refused/);
});

test('a row names who holds the flight: by its steps at first, then by the hand-overs', () => {
  const moments = tellMoments(log(
    [0, 'tower', 'flight-booked', on('a')],
    [1, 'inspector-head', 'step-start', on('a')],
    [2, 'inspector', 'handoff', on('a', { from: 'Inspector', to: 'Navigator', attempt: 1, what: '2 failing tests to explain.' })],
    [3, 'tower-debrief', 'step-start', on('a')],
    [4, 'inspector', 'handoff', on('a', { from: 'Inspector', to: null, what: null })],
    [5, 'surveyor', 'handoff', on('a', { from: 'Navigator', to: 'Surveyor', attempt: 1, what: 'A map.' })],
    [6, 'tower', 'flight-waits', on('a')],
    [7, 'tower', 'flight-done', on('a', { status: 'landed' })],
  ));
  const holders = moments.map(({ cue }) => boardAt(moments, cue).rows[0].holder);
  assert.deepEqual(holders, ['', 'Inspector', 'Navigator', 'Navigator', 'Navigator', 'Surveyor', 'Surveyor', '']);
  assert.equal(moments[2].note, 'Inspector to Navigator: 2 failing tests to explain.');
  assert.doesNotMatch(moments[4].note, /null|undefined/);
});

test('the words of the Announcer are told as they were taken or refused', () => {
  const noteFor = (data) => tellMoments(log([0, 'announcer', 'announced', data]))[0].note;
  assert.match(noteFor({ headline: true, handover: true }), /headline and a handover/);
  assert.match(noteFor({ headline: false, handover: false }), /nothing/);
});

test('the voice and Discord are told as they went, and a failure is trouble', () => {
  const tell = (data) => tellMoments(log([0, 'tower', 'morning-told', data]))[0];
  assert.deepEqual([tell({ voice: true, discord: true }).note, tell({ voice: true }).trouble], ['The handover was spoken. Discord was told.', undefined]);
  const { note, trouble } = tell({ voice: false, discord: false });
  assert.deepEqual([note, trouble], ['The voice did not work. Discord could not be told.', 'morning']);
});

const QUICK = { seconds: 20, hold: 1200 };
const STEP = 10;

/** What the picture shows every hundredth of a second: the cue, and the cut that keeps the field dark, if any. */
function watch(moments, pace) {
  const frames = [];
  for (let ms = 0; ms <= pace.length; ms += STEP) {
    const cue = pace.cueAt(ms);
    const { last } = boardAt(moments, cue);
    frames.push({ cue, dark: isPowerOut(moments, last, cue) ? last : null });
  }
  return frames;
}

/** Holds for every pace: it never goes back, it ends at the end, and a position leads to its time. */
function assertSound(moments, pace) {
  const frames = watch(moments, pace);
  assert.ok(frames.every(({ cue }, index) => index === 0 || cue >= frames[index - 1].cue), 'it never goes back');
  assert.deepEqual([pace.cueAt(0), pace.cueAt(pace.length), pace.timeAt(lengthOf(moments))], [0, lengthOf(moments), pace.length]);
  for (const { cue } of moments) assert.ok(Math.abs(pace.cueAt(pace.timeAt(cue)) - cue) < 0.01, `${cue}`);
  for (const cut of moments.slice(0, -1).filter(({ loud }) => loud)) {
    const time = frames.filter(({ dark }) => dark === cut).length * STEP;
    assert.ok(time >= 1200, `dark for ${time} ms`);
  }
  return frames;
}

/** A night with `cuts` power cuts, one every `every` seconds, and work for an hour. */
const nightWith = (cuts, every) => tellMoments(log(
  [0, 'tower', 'flight-start', on('a')],
  ...Array.from({ length: cuts }, (_, index) => [
    [100 + index * every, 'tower', 'shift-resume'], [101 + index * every, 'repair', 'step-start', on('a')],
  ]).flat(),
  ...Array.from({ length: 60 }, (_, index) => [100 + cuts * every + index * 60, 'repair', 'step-done', on('a')]),
));

test('the long night takes 20 seconds, and each of its three cuts is seen', () => {
  const lines = readFileSync(new URL('../runs/20261222-224152-402f.jsonl', import.meta.url), 'utf8').trim().split('\n');
  const moments = tellMoments(lines.map((line) => JSON.parse(line)));
  assert.equal(moments.filter(({ loud }) => loud).length, 3);
  const pace = paceOf(moments, QUICK);
  assert.ok(Math.abs(pace.length - 20_000) < 50);
  const frames = assertSound(moments, pace);
  // The lights come on between two cuts for long enough to see it.
  const lit = frames.map(({ dark }) => (dark ? 'x' : '.')).join('').split(/x+/);
  assert.equal(lit.length, 4);
  assert.ok(lit.every((part) => part.length * STEP >= 400), String(lit.map((part) => part.length * STEP)));
  // Most of the work was done in the first hour of eight. Neither it nor the rest may run off with the show.
  const hour = pace.timeAt(moments.find(({ at }) => at >= moments[0].at + 3_600_000).cue);
  assert.ok(hour > 5000 && hour < 12_000, `${hour}`);
});

test('a night without a cut, or with two within a minute, takes 20 seconds too', () => {
  for (const moments of [nightWith(0, 0), nightWith(2, 25)]) {
    const pace = paceOf(moments, QUICK);
    assert.ok(Math.abs(pace.length - 20_000) < 50);
    assertSound(moments, pace);
  }
});

test('with more cuts than fit the show gets longer, and no cut gets shorter', () => {
  const moments = nightWith(20, 600);
  const pace = paceOf(moments, QUICK);
  assert.ok(pace.length > 20 * 1200 && pace.length < 60_000, `${pace.length}`);
  assertSound(moments, pace);
});

test('a short night is not stretched, and one without a length has no show', () => {
  const short = tellMoments(log([0, 'tower', 'shift-start'], [1, 'tower', 'flight-booked', on('a')], [2, 'tower', 'shift-end']));
  const pace = paceOf(short, QUICK);
  assert.ok(Math.abs(pace.length - lengthOf(short)) < 1);
  assertSound(short, pace);
  for (const moments of [[], short.slice(0, 1)]) assert.deepEqual([paceOf(moments, QUICK).length, paceOf(moments, QUICK).cueAt(0)], [0, 0]);
  const cutAtTheEnd = tellMoments(log([0, 'tower', 'flight-start', on('a')], [9, 'tower', 'shift-resume']));
  assertSound(cutAtTheEnd, paceOf(cutAtTheEnd, QUICK));
});

test('every step is the pace of the moments themselves', () => {
  const moments = nightWith(1, 60);
  const pace = paceFor(moments, '0');
  assert.deepEqual([pace.length, pace.cueAt(1234), pace.timeAt(1234)], [lengthOf(moments), 1234, 1234]);
  assert.ok(Math.abs(paceFor(moments, '20').length - 20_000) < 50);
});

test('the length of a show is told in whole words', () => {
  assert.deepEqual([20_000, 60_000, 1000, 6730, 569_642].map(inWords), ['20 seconds', '1 minute', '1 second', '7 seconds', '9 minutes']);
});

test('letters flip on the way and end on the word', () => {
  assert.equal(flip('Booked', 'At the gate', 1), 'At the gate');
  assert.equal(flip('In repair', 'Landed', 1), 'Landed');
  const early = flip('Booked', 'Landed', 0.2);
  assert.notEqual(early, 'Landed');
  assert.equal(early.length, 6);
  assert.equal(flip('Landed', 'Landed', 0.2), 'Landed');
});

test('lengths of time are plain', () => {
  assert.deepEqual([4000, 59_600, 125_000, 3_600_000, 23_400_000].map(span), ['4 s', '1 min', '2 min', '1 h 0 min', '6 h 30 min']);
});
