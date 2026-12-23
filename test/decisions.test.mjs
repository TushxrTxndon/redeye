import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { decide, explainRefusal, groundStops, handoverOf, isTrueOf, needsYou, plainly } from '../src/decisions.mjs';

const OLD_TIP = 'b'.repeat(40);
const NEW_TIP = 'd'.repeat(40);
const missing = (version) => `The version '${version}' with architecture 'x64' was not found for Ubuntu 26.04.`;

const result = (number, extra = {}) => ({
  number, status: 'holding', failures: [], failedChecks: ['Python 3.8', 'Python 3.9'], base: OLD_TIP,
  notes: [missing('3.8'), missing('3.9')], ...extra,
});

/** The same tests for the small night below and for the recorded one. `load` runs inside each, so a lost file fails only those. */
function tellsOneCause(name, load) {
  test(`${name}: 22 pull requests held by one cause are one ground stop`, () => {
    const [stop, ...others] = groundStops(load());
    assert.equal(others.length, 0);
    assert.equal(stop.flights.length, 22);
    assert.match(stop.cause, /not found for Ubuntu 26\.04/);
  });

  test(`${name}: the group holds when the base branch moves during the night`, () => {
    const moved = load().map((flight, i) => (i % 2 ? { ...flight, base: NEW_TIP } : flight));
    assert.equal(groundStops(moved).length, 1);
  });

  test(`${name}: a held pull request without a note still belongs to a group, with no cause`, () => {
    assert.equal(groundStops(load().map((flight) => ({ ...flight, notes: [] })))[0].cause, null);
  });
}

tellsOneCause('sample', () => [
  ...Array.from({ length: 22 }, (_, i) => result(i + 1)),
  ...['diverted', 'turbulence', 'landed', 'cleared', 'rebooked'].map((status, i) => result(i + 23, { status })),
]);
tellsOneCause('recorded', () => JSON.parse(readFileSync(new URL('fixtures/arrow-night.json', import.meta.url), 'utf8')).results);

test('a ground stop names the checks, the pull requests and every base it was seen on', () => {
  assert.deepEqual(groundStops([result(4), result(9, { base: NEW_TIP }), result(5)]), [{
    cause: missing('3.8'), noun: 'check', names: ['Python 3.8', 'Python 3.9'], flights: [4, 9, 5], bases: [OLD_TIP, NEW_TIP],
  }]);
});

test('the order of names and notes does not split a group, and a pull request that flew twice counts once', () => {
  const turned = { failedChecks: ['Python 3.9', 'Python 3.8'], notes: [missing('3.9'), missing('3.8')] };
  const stops = groundStops([result(1), result(2, turned), result(2, { base: NEW_TIP })]);
  assert.deepEqual(stops.map(({ flights }) => flights), [[1, 2]]);
});

test('other names or another cause are another ground stop, and the biggest comes first', () => {
  const stops = groundStops([
    result(1, { failedChecks: ['lint'] }), result(2, { notes: ['No space left on device'] }), result(3, { notes: [] }), result(4), result(5),
  ]);
  assert.deepEqual(stops.map(({ flights }) => flights), [[4, 5], [1], [2], [3]]);
  assert.deepEqual(stops.map(({ cause }) => cause), [missing('3.8'), missing('3.8'), 'No space left on device', null]);
});

test('tests that fail on the base are named as tests, not as the checks they turned red', () => {
  const [stop] = groundStops([result(1, { failures: ['db > connects'], notes: [] })]);
  assert.deepEqual([stop.noun, stop.names, stop.cause], ['test', ['db > connects'], null]);
});

test('a result that an older Redeye saved, without notes or a base, is still counted', () => {
  assert.deepEqual(groundStops([{ number: 1, status: 'holding' }]), [{ cause: null, noun: 'check', names: [], flights: [1], bases: [] }]);
});

test('a night without a held pull request has no ground stop', () => {
  assert.deepEqual(groundStops([]), []);
  assert.deepEqual(groundStops([result(1, { status: 'landed' })]), []);
});

const url = (number) => `https://github.com/acme/app/pull/${number}`;
const flight = (number, status, extra = {}) => ({ id: `pr${number}-a`, number, status, url: url(number), why: '', repairs: [], ...extra });
const PATCH = 'diff --git a/src/add.mjs b/src/add.mjs\n--- a/src/add.mjs\n+++ b/src/add.mjs\n@@ -1 +1 @@\n-a - b\n+a + b\n';
const repair = (extra = {}) => ({ attempt: 1, state: 'completed', files: 1, lines: 2, reasons: [], refusedBy: null, patch: PATCH, ...extra });
const LANDED = { ran: 214, repairs: [repair()], gate: { state: 'passed', conditions: [] }, fix: { number: 57, url: url(57) } };
const night = (results, shift = {}) => decide({ shift: { polls: 3, ...shift }, results });
const lineOf = (...args) => night([flight(...args)]).actions[0].line;

test('recorded: the headline says that most were never at fault, and five need a person', () => {
  const { headline, stops, actions, counts } = decide(JSON.parse(readFileSync(new URL('fixtures/arrow-night.json', import.meta.url), 'utf8')));
  assert.equal(headline, '27 red pull requests. 22 were never at fault.');
  assert.deepEqual([stops.length, counts.red, counts.held, counts.needs], [1, 27, 22, 5]);
  assert.deepEqual(actions.map(({ label, number }) => [label, number]), [1, 2, 3, 4, 5].map((number) => ['Look', number]));
  assert.equal(actions[0].line, 'It broke 2 tests. Repairs were switched off, so nothing was tried.');
  assert.equal(actions[0].url, 'https://github.com/TushxrTxndon/arrow-mirror/pull/1');
});

test('the headline counts pull requests, and a landed draft still needs a person', () => {
  const cases = [
    [[], 'A quiet night. Nothing was red.'],
    [['cleared', 'cleared', 'diverted'], '3 red pull requests. 2 repaired, 1 needs you.'],
    [['cleared', 'landed', 'turbulence'], '3 red pull requests. 2 repaired, 1 needs you.'],
    [['landed'], '1 red pull request. 1 repaired, 1 needs you.'],
    [['rebooked', 'turbulence'], '2 red pull requests. 0 repaired, 0 need you.'],
    [['holding'], '1 red pull request. 1 was never at fault.'],
  ];
  for (const [statuses, headline] of cases) assert.equal(night(statuses.map((status, i) => flight(i + 1, status))).headline, headline);
  assert.equal(night([], { polls: 0 }).headline, 'Redeye could not see GitHub last night.');
  assert.equal(night([], { finishedAt: null }).headline, 'The night is not over. No flight has ended yet.');
});

test('only the newest commit of a pull request gets an action', () => {
  const { actions, counts, headline } = night([flight(1, 'rebooked'), flight(2, 'holding'), flight(1, 'landed', LANDED), flight(2, 'diverted', { why: 'x' })]);
  assert.deepEqual(actions.map(({ label, number }) => [label, number]), [['Review', 1], ['Look', 2]]);
  assert.deepEqual([counts.flights, counts.red, counts.held], [4, 2, 0]);
  assert.match(headline, /^2 red/);
});

test('a landed draft tells what changed, how much, and both checks', () => {
  const { label, line, url: address } = night([flight(1, 'landed', LANDED)]).actions[0];
  assert.deepEqual([label, address], ['Review', url(57)]);
  assert.equal(line, 'Draft #57 is up for review: 2 changed lines in src/add.mjs. Tests passed (214 ran). SonarQube gate passed.');
  assert.match(lineOf(1, 'landed'), /size not recorded\. Tests not checked\. SonarQube gate not checked\.$/);
  assert.match(lineOf(1, 'landed', { ...LANDED, stillRed: ['db'] }), /Tests passed, except 1 that is red on the base too\./);
  assert.match(lineOf(1, 'landed', { ...LANDED, fix: { ...LANDED.fix, layout: ['tests/a.py'] } }), /src\/add\.mjs\. The project's formatter laid out tests\/a\.py, and nothing else in it changed\. Tests passed/);
  // After a red gate the second attempt goes on top of the first, so the draft holds both.
  const twice = [repair({ refusedBy: 'Dispatcher', reasons: ['The SonarQube gate failed.'], lines: 5 }), repair({ patch: PATCH.replaceAll('add', 'sub') })];
  assert.match(lineOf(1, 'landed', { ...LANDED, repairs: twice }), /7 changed lines in src\/add\.mjs, src\/sub\.mjs\./);
});

test('a landed draft without a new test says so when SonarQube had refused a try for its coverage', () => {
  const CHECK = 'SonarQube refused an earlier try for too little coverage, and this one passed without a new test. Check that the changed lines are tested.';
  const gateOn = (metric, state = 'failed') => ({ state, conditions: [{ metric, actual: '60.0', threshold: '80' }] });
  const lineAfter = (gate, fix = LANDED.fix) => lineOf(1, 'landed', { ...LANDED, fix, repairs: [repair({ refusedBy: 'Dispatcher', gate }), repair()] });
  assert.ok(lineAfter(gateOn('new_coverage')).endsWith(` SonarQube gate passed. ${CHECK}`));
  assert.ok(!lineAfter(gateOn('new_coverage'), { ...LANDED.fix, newTest: 'tests/a.py' }).includes(CHECK));
  for (const gate of [gateOn('new_violations'), gateOn('new_coverage', 'passed'), null, { state: 'failed' }, { state: 'failed', conditions: [null] }]) {
    assert.ok(!lineAfter(gate).includes(CHECK));
  }
});

test('a refused repair tells the shortcut and the rule that stopped it', () => {
  const refused = (reasons, refusedBy = 'Mechanic') => ({ repairs: [repair({ refusedBy, reasons })], why: 'It broke. No repair was good enough.' });
  const [action] = night([flight(1, 'diverted', refused(['test/add.test.mjs: protected path']))]).actions;
  assert.equal(action.label, 'Decide');
  assert.equal(action.line, 'Tried to edit the test test/add.test.mjs. Stopped: no repair may touch tests, CI, lock files, package settings or keys.');
  const cases = [
    [['package.json: protected path'], /^Tried to edit package\.json\./],
    [['src/a.mjs: silences a checker'], /^Tried to silence a checker in src\/a\.mjs\./],
    [['src/a.mjs: deleted file'], /^Tried to delete src\/a\.mjs\./],
    [['a, b: 300 changed lines, limit is 120'], /too big to review\. Stopped: 300 changed lines, limit is 120\.$/],
    [['Still failing: adds.'], /tests do not prove\. Stopped: Still failing: adds\.$/, 'Inspector'],
    [['The Reviewer refused it: it special-cases the test.'], /special-cases the test\.$/, 'Reviewer'],
    [['The SonarQube gate failed.', 'new_coverage is 50, the threshold is 80'], /new_coverage is 50, the threshold is 80\.$/, 'Dispatcher'],
    [['Something new.'], /^Tried a repair\. Stopped: Something new\.$/, null],
  ];
  for (const [reasons, expected, refusedBy] of cases) assert.match(lineOf(1, 'diverted', refused(reasons, refusedBy)), expected);
  assert.doesNotMatch(explainRefusal({}).rule, /undefined/);
});

test('a silenced checker is told the same from an old night and from a new one that names the piece', () => {
  const tell = (...reasons) => explainRefusal({ reasons, refusedBy: 'Mechanic' });
  const named = (path, piece) => `${path}: silences a checker with "${piece}". Leave that out, also when the lines around it have it.`;
  const told = { tried: 'to silence a checker in a.py', rule: 'a warning has to be repaired, not hidden' };
  assert.deepEqual(tell('a.py: silences a checker'), told);
  for (const piece of ['# pragma: no cover', '# noqa: E501', 'it.skip(adds)', '# noqa a: deleted file', '# noqa 9 changed lines, limit is 1']) {
    assert.deepEqual(tell(named('a.py', piece)), told, piece);
  }
  for (const path of ['a: b.py', 'x'.repeat(270), named('a.py', '# noqa')]) {
    assert.deepEqual(tell(named(path, '# type: ignore')), tell(`${path}: silences a checker`), path);
  }
  assert.deepEqual(tell(named('a.py', '# noqa'), 'b.py: symlink'), told);
});

test('a change that lacked tests before the repair too is told in whole sentences', () => {
  const reason = "SonarQube wants 80% of the new lines tested. The author's change had 42.9% before the repair too. It needs a test, and Redeye may not write one.";
  const { label, line } = night([flight(1, 'diverted', { repairs: [repair({ refusedBy: 'Dispatcher', reasons: [reason] })] })]).actions[0];
  assert.deepEqual([label, line], ['Decide', `Tried a repair that SonarQube did not let through. Stopped: ${reason}`]);
});

test('a repair that changed nothing is told as that, with the words of Tirion or without', () => {
  const lineFor = (reasons) => lineOf(1, 'diverted', { repairs: [repair({ files: 0, lines: 0, patch: '', refusedBy: 'Mechanic', reasons })] });
  assert.equal(lineFor(['Tirion changed nothing and says: "The old test asks for the opposite."']), 'Tirion changed nothing. It says: "The old test asks for the opposite."');
  assert.equal(lineFor(['Tirion changed nothing and says: "No idea"']), 'Tirion changed nothing. It says: "No idea".');
  assert.equal(lineFor(['empty diff']), 'Tirion changed nothing. The record does not say why.');
  // src/repairs.mjs keeps up to 400 characters of what Tirion said.
  const long = `${'x'.repeat(399)}.`;
  assert.equal(lineFor([`Tirion changed nothing and says: "${long}"`]), `Tirion changed nothing. It says: "${long}"`);
});

test('the Reviewer is called what it is, a separate review', () => {
  const refusal = { repairs: [repair({ refusedBy: 'Reviewer', reasons: ['The Reviewer refused it: it special-cases the test.'] })] };
  assert.match(lineOf(1, 'diverted', refusal), /^Tried a repair that a separate review called dishonest\. Stopped: /);
});

test('the other endings say no more than what is known', () => {
  assert.equal(night([flight(1, 'turbulence')]).actions[0].label, 'Watch');
  assert.match(lineOf(1, 'turbulence'), /two runs of the same commit differed/);
  assert.doesNotMatch(lineOf(1, 'turbulence'), /flaky/);
  const { label, line } = night([flight(1, 'cleared', { ran: 3, repairs: [repair()] })]).actions[0];
  assert.equal(label, 'Local only');
  assert.match(line, /not published.*No SonarQube gate ran\./);
  assert.doesNotMatch(line, /landed/i);
  assert.match(lineOf(1, 'rebooked', { why: 'The author pushed a new commit.' }), /^The author pushed again/);
  assert.match(lineOf(1, 'rebooked', { why: 'The author pushed a new commit or closed the PR.' }), /or closed it/);
  assert.equal(lineOf(1, 'diverted', { why: null }), 'No reason was recorded.');
  assert.match(lineOf(1, 'parked', { why: 'Fog.' }), /"parked".*Fog\./);
});

test('what needs a person comes first, and nobody has to touch a held pull request', () => {
  const { actions } = night([
    flight(1, 'rebooked'), flight(2, 'cleared'), flight(3, 'turbulence'), flight(4, 'diverted'), flight(5, 'holding'), flight(6, 'landed', LANDED),
  ]);
  assert.deepEqual(actions.map(({ label }) => label), ['Review', 'Look', 'Watch', 'Local only', 'Moved on']);
  assert.deepEqual(actions.filter(needsYou).map(({ number }) => number), [6, 4]);
});

test('a damaged record is told, not thrown', () => {
  for (const extra of [{ repairs: null }, { repairs: [null, 7, {}] }, { repairs: 'x', failures: 7, gate: 'x', fix: 'y', why: 7 }, { repairs: [{ patch: 7, reasons: 'x' }] }]) {
    for (const status of ['landed', 'cleared', 'diverted', 'holding', null]) assert.doesNotMatch(JSON.stringify(night([flight(1, status, extra)])), /undefined|NaN/);
  }
});

test('the sentences of the judge are put plainly, and the base only in the past', () => {
  assert.equal(plainly('1 of 2 stable failures did not fail on the base.'), 'It broke 1 test.');
  assert.equal(plainly('All 2 stable failures also failed on the base.'), '2 tests failed, with this change and without it.');
  assert.equal(plainly('The same checks are red on main: a.'), 'The same checks were red on main: a.');
});

test('the handover is written from the decisions', () => {
  const text = handoverOf(night([...Array.from({ length: 22 }, (_, i) => result(i + 1)), flight(30, 'diverted', { why: 'x' })]));
  assert.equal(text, [
    'Good morning. 23 red pull requests. 22 were never at fault. 22 flights are held on the ground.',
    `GitHub said: ${missing('3.8')} This is not the pilots' fault. Waiting for you: PR 30.`,
  ].join(' '));
  assert.match(handoverOf(night([result(1, { notes: [] })])), /1 flight is held on the ground\. The same checks were red without it\./);
  assert.match(handoverOf(night([flight(1, 'turbulence')])), /Nobody has to get up for this\.$/);
  assert.equal(handoverOf(night([], { polls: 0 })), 'Good morning. Redeye could not see GitHub last night.');
  assert.match(handoverOf(night(Array.from({ length: 9 }, (_, i) => flight(i + 1, 'diverted')))), /PR 5 and 4 more\.$/);
});

test('a text may not claim what the night does not show', () => {
  const { counts: diverted } = night([flight(1, 'diverted')]);
  const { counts: cleared } = night([flight(1, 'cleared')]);
  const { counts: landed } = night([flight(1, 'landed', LANDED)]);
  const text = '1 draft is ready for review, all gates green.';
  assert.deepEqual([diverted, cleared, landed].map((counts) => isTrueOf(text, counts)), [false, false, true]);
  for (const counts of [diverted, landed]) {
    for (const lie of ['PR 1 was merged.', 'It is Approved.']) assert.equal(isTrueOf(lie, counts), false, lie);
  }
  for (const lie of ['PR 1 is repaired.', 'Fixed.', 'Ready.', 'SonarQube passed.', 'The gate was cleared.']) assert.equal(isTrueOf(lie, diverted), false, lie);
  assert.equal(isTrueOf('PR 1 is repaired.', cleared), true);
  assert.equal(isTrueOf('PR 1 needs you.', diverted), true);
});
