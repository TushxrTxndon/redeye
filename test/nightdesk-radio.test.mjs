import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { airtimeOf, onAir } from '../nightdesk/airtime.mjs';
import { drawField, signsOf } from '../nightdesk/field.mjs';
import { tellMoments } from '../nightdesk/moments.mjs';
import { readNights } from '../nightdesk/nights.mjs';
import { layoutOf } from '../nightdesk/places.mjs';
import { radioLog, radioOf, sayOf } from '../nightdesk/radio.mjs';
import { paceFor } from '../nightdesk/replay.mjs';
import { describeNight } from '../nightdesk/report.mjs';

const EVENING = Date.parse('2026-12-21T18:00:00Z'); // 23:30 in India
const MORNING = Date.parse('2026-12-22T01:00:00Z'); // 06:30
const LONG_NIGHT = '20261222-224152-402f';
const WORDS = 1200;

const say = (event, context) => {
  const call = radioOf(event, context);
  return call && sayOf(call);
};
const done = (status, extra) => ({ agent: 'tower', event: 'flight-done', flight: 'pr5-a', status, ...extra });

test('the shift starts and ends with a greeting that fits the time in India', () => {
  const [start, end] = ['shift-start', 'shift-end'].map((event) => ({ agent: 'tower', event }));
  assert.deepEqual(radioOf(start, { at: EVENING }), { from: 'Tower', to: 'all', text: 'good evening. We are awake so that you need not be.' });
  assert.equal(say(end, { at: MORNING }), 'Tower to all: good morning. Nothing was merged. That part is yours.');
  assert.match(say(end, { at: Date.parse('2026-12-22T06:42:00Z') }), /^Tower to all: good afternoon\./);
  assert.match(say(end, { at: 0 }), /^Tower to all: hello\./);
});

test('a held pull request is told to hold, and Python is named only when the cause names it', () => {
  const holdFor = (cause) => say(done('holding', { flight: 'pr11-d0c1', why: `Not this pull request. The same checks are red on master: ubuntu (3.8). GitHub says: ${cause}` }));
  const named = 'Tower to PR 11: hold. Not your fault. The runway has no Python 3.8.';
  assert.equal(holdFor("The version '3.8' with architecture 'x64' was not found for Ubuntu 26.04."), named);
  assert.equal(holdFor('Python 3.8 was not found.'), named);
  const unnamed = 'Tower to PR 11: hold. Not your fault. Red without you too.';
  for (const cause of ['npm ERR! 3.8 is odd', "The version '3.8' was not found.", 'Python 3.8 is slow today.', '']) assert.equal(holdFor(cause), unnamed, cause);
  assert.equal(say(done('holding', { flight: 'pr11-d0c1' })), unnamed);
});

test('the Inspector hands over what failed twice, and claims no more than the record', () => {
  const handoff = { agent: 'inspector', event: 'handoff', flight: 'pr5-a', from: 'Inspector', to: 'Navigator', what: '2 failing tests to explain.' };
  const told = (why) => say(handoff, { result: { why } });
  assert.equal(told('a passes on the base and failed twice here.'), 'Inspector to Navigator: failed twice here, passed without it. This one is real.');
  assert.equal(told('b is new in this pull request and failed twice.'), 'Inspector to Navigator: failed twice here, not without it. This one is real.');
  assert.match(say({ ...handoff, what: '1 SonarQube finding to explain.' }), /^Inspector to Navigator: the tests pass, SonarQube does not\./);
  assert.equal(say({ ...handoff, to: 'Reviewer', what: 'A repair that passes 3 tests, to judge.' }), null);
  assert.equal(say({ ...handoff, what: null }), null);
});

test('Tirion gets a cause and a screwdriver, or only the job', () => {
  const start = { agent: 'mechanic', event: 'start', flight: 'pr5-a', attempt: 1 };
  const events = [
    { agent: 'navigator', event: 'handoff', flight: 'pr5-a', from: 'Navigator', to: 'Mechanic', what: 'Likely cause: a comma.' },
    { agent: 'navigator', event: 'handoff', flight: 'pr6-a', from: 'Navigator', to: 'Mechanic', what: 'The failure as it is, without advice.' },
    start,
  ];
  assert.equal(say(start, { events, index: 2 }), 'Navigator to Mechanic: cause found. Bring the small screwdriver.');
  assert.equal(say({ ...start, flight: 'pr6-a' }, { events, index: 2 }), 'Navigator to Mechanic: no cause found. Bring the whole toolbox.');
});

/** A step that ends in a refusal, with the second attempt under way and what the debrief decides next. */
function refusal(agent, repair, next) {
  const event = { agent, event: 'step-done', flight: 'pr5-a', next: 'debrief' };
  const events = [{ agent: 'mechanic', event: 'start', flight: 'pr5-a', attempt: 2 }, event, { agent: 'tower-debrief', event: 'step-done', flight: 'pr5-a', next }];
  return say(event, { events, index: 1, result: { repairs: [{ attempt: 1 }, { attempt: 2, ...repair }] } });
}

test('the Reviewer sends a repair round again, or refuses the last one', () => {
  const repair = { refusedBy: 'Reviewer', reasons: ['The Reviewer refused it: You deleted the feature.'] };
  assert.equal(refusal('reviewer-ruling', repair, 'brief'), 'Reviewer to Mechanic: go around. You deleted the feature.');
  assert.equal(refusal('reviewer-ruling', repair, 'done'), 'Reviewer to Mechanic: negative. You deleted the feature.');
  assert.equal(refusal('reviewer-ruling', { ...repair, reasons: [] }, 'brief'), 'Reviewer to Mechanic: go around.');
  assert.equal(refusal('reviewer-ruling', {}, 'done'), null, 'no clear answer is no refusal');
  assert.equal(say({ agent: 'reviewer-ruling', event: 'step-done', flight: 'pr5-a', next: 'push' }), null);
});

test('SonarQube says what it missed', () => {
  const refused = (conditions, state = 'failed') => refusal('dispatcher-gate', { gate: { state, conditions } }, 'done');
  const coverage = { metric: 'new_coverage', actual: '42.9', threshold: '80', comparator: 'LT' };
  assert.equal(refused([{ metric: 'new_violations', actual: '2', threshold: '0' }, coverage]), 'SonarQube to Dispatcher: negative. 42.9% tested, 80% needed.');
  assert.equal(refused([{ metric: 'new_violations', actual: '2', threshold: '0' }]), 'SonarQube to Dispatcher: negative. The new code has 2 issues and none is allowed.');
  assert.equal(refused([]), 'SonarQube to Dispatcher: negative. The gate stays red.');
  assert.equal(refused([coverage], 'timeout'), null, 'no answer is no refusal');
});

test('a landed pull request is at the gate, and each parked one hears why', () => {
  assert.equal(say(done('landed')), 'Tower to PR 5: at the gate. A person will take it from here.');
  const parked = (kind) => say(done('diverted', { flight: 'pr38-b' }), { kind });
  assert.equal(parked('disagree'), 'Tower to PR 38: parked. The author and the tests disagree.');
  const lines = ['disagree', 'untested', 'unreadable', 'layout', 'other'].map(parked);
  assert.equal(new Set(lines).size, 5);
  assert.equal(parked(undefined), parked('other'));
  for (const line of lines.slice(1)) assert.doesNotMatch(line, /disagree/);
  for (const status of ['rebooked', 'turbulence', undefined]) assert.equal(say(done(status)), null);
});

test('a planned kill is silence', () => {
  assert.equal(say({ agent: 'watchman', event: 'killed', plannedAt: 'x' }), '(silence)');
});

/** The night of one flight, cut off while Tirion repairs it. It goes on with `step`. */
const cutNight = (step, kills) => {
  const lines = [
    [0, 'tower', 'flight-start'], [1, 'mechanic-order', 'step-start'], [2, 'mechanic-order', 'step-done'], [3, 'mechanic-repair', 'step-start'],
    [20, 'tower', 'shift-resume'], ...(step ? [[21, step, 'step-start']] : []), [90, 'tower', 'heartbeat'],
  ].map(([seconds, agent, event]) => ({ at: new Date(EVENING + seconds * 1000).toISOString(), agent, event, ...(event !== 'shift-resume' && { flight: 'pr5-a' }) }));
  return tellMoments(lines, kills).find(({ trouble }) => trouble === 'restart').radio;
};
const KILLS = [{ at: EVENING + 9000, plannedAt: EVENING + 5000 }];

test('back again: the time is that since the kill, and nothing is promised that the log does not show', () => {
  assert.equal(cutNight('mechanic-repair', KILLS).line, 'Tower to all: we are back after 11 s. Nobody has to repeat anything.');
  assert.equal(cutNight('mechanic-order', KILLS).line, 'Tower to all: we are back after 11 s.', 'a finished step was repeated');
  assert.equal(cutNight(null, KILLS).line, 'Tower to all: we are back after 11 s.', 'nothing is known');
  assert.equal(cutNight('mechanic-repair', KILLS).dark, '(silence)');
  const unplanned = cutNight('mechanic-repair', []);
  assert.deepEqual([unplanned.line, unplanned.dark], ['Tower to all: we are back, 17 s after our last line. Nobody has to repeat anything.', undefined]);
});

test('strange text stays text and is cut at 90 letters', () => {
  const evil = `</script><b>\u202E\u001B[31m ${'x'.repeat(500)}`;
  const lines = [
    refusal('reviewer-ruling', { refusedBy: 'Reviewer', reasons: [evil] }, 'brief'),
    refusal('dispatcher-gate', { gate: { state: 'failed', conditions: [{ metric: evil, actual: evil, threshold: evil }] } }, 'brief'),
    say(done('landed', { flight: evil })), say(done('diverted'), { result: { number: evil } }), say(done('holding', { why: { odd: evil } })),
  ];
  for (const line of lines) {
    assert.ok([...line].length <= 90, line);
    // eslint-disable-next-line no-control-regex
    assert.doesNotMatch(line, /[\u202E\u001B]/);
  }
  assert.ok(lines[0].endsWith('…') && lines[0].includes('</script><b>'));
  const page = String(radioLog({ moments: [{ at: EVENING, radio: { line: lines[0] } }] }));
  assert.match(page, /&lt;\/script&gt;&lt;b&gt;/);
  assert.equal(radioOf({}), null);
  assert.equal(radioOf({ agent: 'toString', event: 'constructor' }), null);
});

test('the last ten lines stand in the page as text, a kill at its own time', () => {
  const lines = Array.from({ length: 12 }, (_, index) => ({ at: EVENING + index * 1000, radio: { line: `Line ${index}.` } }));
  const last = { at: EVENING + 60_000, kill: { at: EVENING + 49_000 }, radio: { line: 'Back.', dark: '(silence)' } };
  const page = String(radioLog({ moments: [...lines, {}, last] }));
  assert.equal(page.match(/<li>/g).length, 10);
  assert.match(page, /<li><time>23:30:04<\/time> Line 4\.<\/li>.*<li><time>23:30:49<\/time> \(silence\)<\/li>\s*<li><time>23:31:00<\/time> Back\.<\/li>/s);
  assert.equal(radioLog({ moments: [{}] }), false);
});

const longNight = () => readNights(fileURLToPath(new URL('../runs', import.meta.url)), () => {}).find(({ runId }) => runId === LONG_NIGHT);

test('the real long night: every kind of event that happened gets a line, and each is short', () => {
  const night = longNight();
  const { moments } = describeNight(night);
  const lines = moments.flatMap(({ radio }) => radio?.line ?? []);
  const having = (pattern) => lines.filter((line) => pattern.test(line)).length;
  const results = (status) => night.results.filter((result) => result.status === status).length;
  assert.equal(having(/^Tower to PR \d+: hold\. Not your fault\. The runway has no Python 3\.8\.$/), results('holding'));
  assert.equal(having(/^Tower to PR \d+: at the gate/), results('landed'));
  assert.equal(having(/^Tower to PR \d+: parked\./), results('diverted'));
  assert.equal(having(/The author and the tests disagree/), describeNight(night).questions.find(({ kind }) => kind === 'disagree').flights.length);
  assert.equal(having(/^Navigator to Mechanic: cause found/), night.events.filter(({ agent, event }) => agent === 'mechanic' && event === 'start').length);
  assert.equal(having(/^Inspector to Navigator: failed twice/), night.events.filter(({ agent, event, to }) => agent === 'inspector' && event === 'handoff' && to === 'Navigator').length);
  const refusedBy = (test) => night.results.flatMap(({ repairs }) => repairs).filter(test).length;
  assert.equal(having(/^SonarQube to Dispatcher: negative\. [\d.]+% tested, 80% needed\.$/), refusedBy(({ gate }) => gate?.state === 'failed'));
  assert.equal(having(/^Reviewer to Mechanic: negative\. The two lint errors/), refusedBy((repair) => repair.refusedBy === 'Reviewer'));
  assert.deepEqual(lines.filter((line) => line.includes('we are back')), [25, 20, 18].map((seconds) => `Tower to all: we are back after ${seconds} s. Nobody has to repeat anything.`));
  assert.deepEqual([lines[0], lines.at(-1)], [
    'Tower to all: good evening. We are awake so that you need not be.', 'Tower to all: good afternoon. Nothing was merged. That part is yours.',
  ]);
  assert.ok(lines.every((line) => line.length <= 90));
});

/** The lines of a show with the time each of them stays. */
function assertReadable(air, length) {
  air.forEach(({ from, until, line }, index) => {
    assert.ok(until - from >= WORDS - 0.01, `${line} stays ${until - from} ms`);
    assert.ok(index === 0 || from >= air[index - 1].until, `${line} waits for the one before it`);
    assert.ok(from <= length);
  });
}

test('in 20 seconds only the most telling lines are on the air, each for 1.2 seconds at least', () => {
  const { moments } = describeNight(longNight());
  const pace = paceFor(moments, '20');
  const air = airtimeOf(moments, pace, true);
  assertReadable(air, pace.length);
  assert.ok(air.every(({ until }) => until <= pace.length), 'and none is cut off by the end of the show');
  const having = (pattern) => air.filter(({ line }) => pattern.test(line)).length;
  assert.equal(having(/^\(silence\)$/), 3);
  assert.deepEqual([having(/: hold\./), having(/^Reviewer/)], [1, 1], 'the first hold and the one word of the Reviewer');
  assert.ok(having(/at the gate/) >= 2, JSON.stringify(air));
  assert.equal(having(/we are back|good|cause found|parked|failed twice/), 0);
  assert.ok(air.length >= 8, `${air.length}`);
});

test('with every step there is time for the others too, and the way back is told when the lights are on', () => {
  const { moments } = describeNight(longNight());
  const pace = paceFor(moments, '0');
  const air = airtimeOf(moments, pace, false);
  assertReadable(air, pace.length);
  assert.equal(air.filter(({ line }) => line.includes('we are back')).length, 3);
  assert.ok(air.some(({ line }) => line.startsWith('SonarQube to Dispatcher: negative.')), 'the quick show had no room for it');
  const [dark] = air.filter(({ line }) => line === '(silence)');
  assert.equal(onAir(air, dark.from), '(silence)');
  assert.match(onAir(air, dark.until), /we are back/);
  assert.match(onAir(air, pace.length), /Nothing was merged/);
  assert.equal(onAir([], 5), '');
  assert.equal(onAir(air, -1), '');
});

test('when two lines meet the more telling one is heard, and a cut without a plan is not called silence', () => {
  const pace = { length: 9000, timeAt: (cue) => cue };
  const at = (cue, radio, extra) => ({ cue, radio, ...extra });
  const air = airtimeOf([at(0, { line: 'landing', weight: 2 }), at(500, { line: 'refusal', weight: 3 }), at(2000, { line: 'later', weight: 2 }), at(8500, { line: 'cut short', weight: 3 })], pace, true);
  assert.deepEqual(air.map(({ line, from, until }) => [line, from, until]), [['refusal', 500, 2000], ['later', 2000, 4500]]);
  const cut = airtimeOf([at(0, { line: 'back', weight: 1 }, { loud: true }), at(2500)], pace, false);
  assert.deepEqual(cut.map(({ line, from }) => [line, from]), [['back', 1700]]);
});

test('the bubble hangs beside the tower, hidden until there is something to hear, and off the headline', () => {
  for (const size of [1, 42]) {
    const flights = Array.from({ length: size }, (_, index) => ({ id: `a${index}`, number: index + 1, title: 'x', status: 'Landed', tone: 'landed', place: 'gate', anchor: `f${index}`, pr: { text: 'PR 1' } }));
    const counts = { held: 0, repaired: size, needs: 0, red: size, flights: size };
    const crops = String(drawField({ flights, moments: [], signs: signsOf({ flights, counts, reviews: 0 }) })).split('<svg ').slice(1);
    const spots = crops.map((crop) => /<g class="radio" data-radio="1" aria-hidden="true" hidden="">.*?<foreignObject x="([\d.]+)" y="([\d.]+)" width="([\d.]+)" height="([\d.]+)"><p><\/p>/s.exec(crop).slice(1).map(Number));
    const [wide, tall] = ['wide', 'tall'].map((crop) => layoutOf(crop, flights.map(({ place }) => place)));
    const [[left, , width], [tallLeft, top, tallWidth]] = spots;
    // The headline ends at 46.75% of a wide picture, and above the sign of the stack in a tall one.
    assert.ok(left > 0.4675 * wide.width && left + width <= wide.width);
    assert.ok(top > tall.sky.y + tall.sky.height && tallLeft + tallWidth <= tall.width);
  }
});
