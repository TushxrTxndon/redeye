import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { buildSite } from '../nightdesk/index.mjs';
import { readNights } from '../nightdesk/nights.mjs';
import { kindOf, trustLines } from '../nightdesk/trust.mjs';
import { SHAPE_ID, writeArrowShape } from './fixtures/sample-nights.mjs';

const LONG_NIGHT = '20261222-224152-402f';
let root;

before(() => { root = mkdtempSync(join(tmpdir(), 'night trust ')); });
after(() => rmSync(root, { recursive: true, force: true, maxRetries: 5 }));

const nightOf = (extra) => ({ results: [], events: [], kills: null, review: null, ...extra });
const landed = (number, failures = ['lint.black > a.py']) => ({ id: `pr${number}`, number, status: 'landed', failures, repairs: [{ refusedBy: null, reasons: [] }], fix: { number: number + 100 } });
const landedMany = (size, failures) => Array.from({ length: size }, (_, index) => landed(index + 1, failures));
const refusedAs = (...repairs) => nightOf({ results: [{ id: 'pr1', number: 1, status: 'diverted', repairs }] });
const REFUSED = { refusedBy: 'Reviewer', reasons: ['The Reviewer refused it: x.'] };
const NOTHING = { refusedBy: 'Mechanic', reasons: ['Tirion changed nothing and says: "I edited nothing."'] };
const verdicts = (...words) => words.map((verdict, index) => ({ number: index + 101, verdict, note: '' }));

test('the most serious failure gives a repair its kind', () => {
  assert.equal(kindOf(['lint.black > a.py', 'lint.isort > a.py']), 'formatting');
  assert.equal(kindOf(['lint.black > a.py', 'lint.flake8 > a.py']), 'lint');
  assert.equal(kindOf(['lint.flake8 > a.py', 'lint.mypy > a.py', 'lint.black > a.py']), 'types');
  assert.equal(kindOf(['lint.mypy > a.py', 'tests.test_a.TestA > test_lint.black']), 'tests');
  assert.equal(kindOf([]), null, 'nothing recorded is no kind');
});

test('refused repairs and attempts that changed nothing are counted apart', () => {
  assert.deepEqual(trustLines(refusedAs(REFUSED, REFUSED, REFUSED)), ['3 repairs were refused.']);
  assert.deepEqual(trustLines(refusedAs(REFUSED)), ['1 repair was refused.']);
  assert.deepEqual(trustLines(refusedAs(REFUSED, NOTHING)), ['1 repair was refused. In 1 more attempt Tirion changed nothing.']);
  assert.deepEqual(trustLines(refusedAs(NOTHING, { refusedBy: 'Mechanic', reasons: ['empty diff'] })), ['In 2 attempts Tirion changed nothing.']);
  assert.deepEqual(trustLines(refusedAs({ refusedBy: null, reasons: [] })), []);
});

test('the kinds of the repairs read well for one, two and many', () => {
  const told = (results) => trustLines(nightOf({ results }))[0];
  const TEST = ['tests.a > b'];
  assert.equal(told([...landedMany(8), landed(9, TEST)]), "In 8 of 9 repairs, Redeye's own checks had found only formatting, lint or type errors. In 1, a failing test.");
  assert.equal(told([landed(1), landed(2, TEST), landed(3, TEST)]), "In 1 of 3 repairs, Redeye's own checks had found only formatting, lint or type errors. In 2, failing tests.");
  assert.equal(told(landedMany(3)), "In all 3 repairs, Redeye's own checks had found only formatting, lint or type errors.");
  assert.equal(told(landedMany(2)), "In both repairs, Redeye's own checks had found only formatting, lint or type errors.");
  assert.equal(told(landedMany(1)), "In the one repair, Redeye's own checks had found only formatting, lint or type errors.");
  assert.equal(told(landedMany(1, TEST)), "In the one repair, Redeye's own checks had found a failing test.");
  assert.equal(told(landedMany(3, TEST)), "In all 3 repairs, Redeye's own checks had found failing tests.");
  assert.equal(told([landed(1, TEST), landed(2, [])]), "In 1 of 2 repairs, Redeye's own checks had found a failing test. For 1 the record names no broken test or lint finding.");
  assert.equal(told([landed(1), landed(2, [])]), "In 1 of 2 repairs, Redeye's own checks had found only formatting, lint or type errors. For 1 the record names no broken test or lint finding.");
  assert.equal(told(landedMany(1, [])), 'For the one repair the record names no broken test or lint finding.');
});

test('only the newest flight of a pull request counts as its repair', () => {
  const again = { ...landed(1), id: 'pr1-b', fix: { number: 102 } };
  assert.deepEqual(trustLines(nightOf({ results: [landed(1), again] })), [
    "In the one repair, Redeye's own checks had found only formatting, lint or type errors.", 'Nobody has read the one draft yet.',
  ]);
});

const T0 = Date.parse('2026-12-23T01:00:00Z');
const killsAt = (...seconds) => ({ planned: [], skipped: [], done: seconds.map((second) => ({ at: T0 + second * 1000, plannedAt: T0 })) });
/** A log in which `step` starts anew, one second before each kill. */
const cutDuring = (steps, seconds) => steps.flatMap((step, index) => [
  { event: 'shift-resume', at: new Date(T0 + seconds[index] * 1000 - 2000).toISOString() },
  { event: 'step-start', agent: step, flight: 'pr1', at: new Date(T0 + seconds[index] * 1000 - 1000).toISOString() },
]);
const killed = (seconds, steps = []) => trustLines(nightOf({ kills: killsAt(...seconds), events: cutDuring(steps, seconds) }));

test('kills close together are said to be so, and an early check only when the log shows one each time', () => {
  const HEAD = 'inspector-head';
  assert.deepEqual(killed([0, 28, 51], [HEAD, HEAD, HEAD]), ['We killed Redeye 3 times on purpose. All 3 came within a minute, during an early check.']);
  assert.deepEqual(killed([0, 28, 51], [HEAD, 'mechanic-repair', HEAD]), ['We killed Redeye 3 times on purpose. All 3 came within a minute.']);
  assert.deepEqual(killed([0, 51], [HEAD, 'inspector-proof']), ['We killed Redeye twice on purpose. Both came within a minute.'], 'the proof of a repair is a late check');
  assert.deepEqual(killed([0, 170]), ['We killed Redeye twice on purpose. Both came within 3 minutes.'], 'without a log nothing is said about the step');
  assert.deepEqual(killed([0, 100, 300]), ['We killed Redeye 3 times on purpose.']);
  assert.deepEqual(killed([0], [HEAD]), ['We killed Redeye once on purpose.']);
  assert.deepEqual(killed([]), []);
});

test('a step that was cut off before a restart is not blamed on the next kill', () => {
  const events = [...cutDuring(['inspector-head'], [0]), { event: 'shift-resume', at: new Date(T0 + 10_000).toISOString() }];
  assert.deepEqual(trustLines(nightOf({ kills: killsAt(0, 20), events })), ['We killed Redeye twice on purpose. Both came within a minute.']);
});

test('the review of a person is told as far as it goes', () => {
  const told = (size, review) => trustLines(nightOf({ results: landedMany(size), review })).at(-1);
  const nine = Array.from({ length: 9 }, () => 'right');
  assert.equal(told(9, verdicts(...nine)), 'A person read all 9 drafts afterwards: 9 right, 0 wrong.');
  assert.equal(told(3, verdicts('right', 'wrong', 'unsure')), 'A person read all 3 drafts afterwards: 1 right, 1 wrong, 1 unsure.');
  assert.equal(told(2, verdicts('right', 'right')), 'A person read both drafts afterwards: 2 right, 0 wrong.');
  assert.equal(told(1, verdicts('wrong')), 'A person read the one draft afterwards: 0 right, 1 wrong.');
  assert.equal(told(9, verdicts(...nine.slice(4))), 'A person read 5 of the 9 drafts.');
  assert.equal(told(9, verdicts('right', 'wrong')), 'A person read 2 of the 9 drafts: 1 right, 1 wrong.', 'a wrong one is never left out');
  assert.equal(told(9, null), 'Nobody has read the 9 drafts yet.');
  assert.equal(told(9, []), 'Nobody has read the 9 drafts yet.');
  assert.deepEqual(trustLines(nightOf()), [], 'without a draft there is nothing to read');
});

test('recorded: the lines of the long night', () => {
  const night = readNights(join(import.meta.dirname, '../runs'), () => {}).find(({ runId }) => runId === LONG_NIGHT);
  // The review comes from a person and may be there by now.
  assert.deepEqual(trustLines({ ...night, review: null }), [
    '8 repairs were refused. In 4 more attempts Tirion changed nothing.',
    "In 8 of 9 repairs, Redeye's own checks had found only formatting, lint or type errors. In 1, a failing test.",
    'We killed Redeye 3 times on purpose. All 3 came within a minute, during an early check.',
    'Nobody has read the 9 drafts yet.',
  ]);
});

/** The invented long night as a page. `review` makes the text of the review file from the numbers of the drafts. */
function shapeSite(t, review) {
  const folder = mkdtempSync(join(root, 'shape '));
  t.after(() => rmSync(folder, { recursive: true, force: true, maxRetries: 5 }));
  const runs = writeArrowShape(join(folder, 'runs'));
  const { results } = JSON.parse(readFileSync(join(runs, `${SHAPE_ID}-summary.json`), 'utf8'));
  const drafts = results.filter(({ status }) => status === 'landed').map(({ fix }) => fix.number);
  if (review) writeFileSync(join(runs, `${SHAPE_ID}-review.json`), review(drafts));
  const [warnings, out] = [[], join(folder, 'site')];
  buildSite({ runs, out, warn: (text) => warnings.push(text) });
  const page = readFileSync(join(out, 'index.html'), 'utf8');
  return { page, warnings, out, drafts, trust: page.split('<section ').find((part) => part.includes('<h2 id="trust"')) };
}

const fileOf = (drafts, extra) => JSON.stringify({ by: 'Zebedee', at: '2026-12-25T08:00:00Z', drafts, ...extra });
const allRight = (numbers) => numbers.map((number) => ({ number, verdict: 'right', note: 'It is fine.' }));

test('the lines stand in the last act, right after the questions, and each leads to its proof', (t) => {
  const { page, trust, warnings } = shapeSite(t);
  assert.deepEqual(warnings, []);
  assert.match(trust, /Before you trust this page/);
  assert.match([...page.matchAll(/<h2 id="(\w+)"/g)].map(([, id]) => id).join(' '), /^theirs .*needs trust handover /);
  assert.match(page, /<a class="skip" href="#trust">/);
  const lines = [...trust.matchAll(/<li><a href="#(\w+)">([^<]+)<\/a><\/li>/g)].map(([, target, text]) => [target, text]);
  assert.deepEqual(lines.map(([target]) => target), ['wrong', 'repaired', 'wrong', 'repaired']);
  for (const [target] of lines) assert.equal(page.split(` id="${target}"`).length, 2, target);
  assert.equal(lines[1][1].replace('&#39;', "'"), "In 8 of 9 repairs, Redeye's own checks had found only formatting, lint or type errors. In 1, a failing test.");
  assert.equal(lines[3][1], 'Nobody has read the 9 drafts yet.');
});

test('every boarding pass names the kind of its repair', (t) => {
  const kinds = [...shapeSite(t).page.matchAll(/<dt>Kind<\/dt><dd>([^<]+)</g)].map(([, kind]) => kind);
  assert.equal(kinds.length, 9);
  assert.deepEqual([...new Set(kinds)].sort((a, b) => a.localeCompare(b)), ['A failing test', 'Formatting', 'Lint', 'Types']);
});

test('what a person found is on the page as text, and who it was is nowhere on the site', (t) => {
  const { page, trust, out } = shapeSite(t, (numbers) => fileOf(allRight(numbers).with(0, { number: numbers[0], verdict: 'wrong', note: '<script>alert(1)</script> hides it' })));
  assert.match(trust, /<a href="#review">A person read all 9 drafts afterwards: 8 right, 1 wrong\.</);
  assert.match(trust, /<details id="review" open>/, 'a wrong one is not folded away');
  assert.match(trust, /: <strong>wrong<\/strong>\. &lt;script&gt;alert\(1\)&lt;\/script&gt; hides it\./);
  assert.doesNotMatch(page, /Zebedee|<script>alert/);
  assert.ok(!readdirSync(join(out, 'raw')).some((name) => name.includes('review')));
  assert.match(shapeSite(t, (numbers) => fileOf(allRight(numbers))).trust, /<details id="review">/);
});

test('a damaged review counts as none, and the build says why', (t) => {
  const entry = (number, extra) => ({ number, verdict: 'right', note: '', ...extra });
  const damaged = {
    'corrupt JSON': () => '{"by"',
    'not a review': () => 'null',
    'draft 9999': (numbers) => fileOf([...allRight(numbers), entry(9999)]),
    'twice': ([number]) => fileOf([entry(number), entry(number, { verdict: 'wrong' })]),
    'verdict': ([number]) => fileOf([entry(number, { verdict: 'great' })]),
    'note': ([number]) => fileOf([entry(number, { note: 7 })]),
    'a draft without a number': () => fileOf([null]),
    'who': (numbers) => fileOf(allRight(numbers), { by: ' ' }),
    'when': (numbers) => fileOf(allRight(numbers), { at: 'today' }),
  };
  for (const [why, review] of Object.entries(damaged)) {
    const { trust, warnings } = shapeSite(t, review);
    assert.match(trust, /Nobody has read the 9 drafts yet\./, why);
    assert.equal(warnings.length, 1, why);
    assert.ok(warnings[0].includes(why), `${why}: ${warnings[0]}`);
  }
});
