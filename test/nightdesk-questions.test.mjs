import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { buildSite } from '../nightdesk/index.mjs';
import { readNights } from '../nightdesk/nights.mjs';
import { questionsOf, sublineOf } from '../nightdesk/questions.mjs';
import { describeNight } from '../nightdesk/report.mjs';
import { SHAPE, writeArrowShape } from './fixtures/sample-nights.mjs';

const repo = 'TushxrTxndon/arrow-mirror';
let root;
let shaped; // the night in the shape of the long one, as its files have it
let page; // and its page

before(() => {
  root = mkdtempSync(join(tmpdir(), 'night questions '));
  const runs = writeArrowShape(join(root, 'runs'));
  [shaped] = readNights(runs);
  buildSite({ runs, out: join(root, 'site') });
  page = readFileSync(join(root, 'site', 'index.html'), 'utf8');
});
after(() => rmSync(root, { recursive: true, force: true, maxRetries: 5 }));

const flight = (extra) => ({ id: 'pr6-a', number: 6, status: 'diverted', verdict: 'pr-fault', url: `https://github.com/${repo}/pull/6`, failures: [], repairs: [], ...extra });
const ask = (extra, where = { repo }) => questionsOf([flight(extra)], where)[0];
const asked = (extra, where) => {
  const { kind, flights: [{ also, paths, command, said }] } = ask(extra, where);
  return { kind, also, paths, command, said };
};
const withPath = (path, extra) => asked({ failures: [`lint.black > ${path}`], ...extra });
const refusedAt = (conditions, extra) => ({ refusedBy: 'Dispatcher', reasons: ['The SonarQube gate failed.'], gate: { state: 'failed', conditions }, ...extra });
const coverage = (actual, threshold = '80') => ({ metric: 'new_coverage', actual, threshold, comparator: 'LT' });

/** The page and the description of one handmade night. */
function pageOf(t, results, shift = {}) {
  const runs = mkdtempSync(join(root, 'made '));
  t.after(() => rmSync(runs, { recursive: true, force: true, maxRetries: 5 }));
  writeFileSync(join(runs, 'n1-summary.json'), JSON.stringify({ shift: { polls: 1, repo, ...shift }, results }));
  writeFileSync(join(runs, 'n1.jsonl'), '');
  buildSite({ runs, out: join(runs, 'site') });
  return { page: readFileSync(join(runs, 'site', 'index.html'), 'utf8'), described: describeNight(readNights(runs)[0]) };
}
const needsOf = (text) => text.split('<section ').find((part) => part.includes('<h2 id="needs"'));

test('sixteen cases come down to four questions, the biggest first', () => {
  const { layout, disagree, untested, unreadable } = { layout: SHAPE.kinds.format, disagree: SHAPE.kinds.judgement, untested: SHAPE.kinds.coverage, unreadable: SHAPE.kinds.unreadable };
  const questions = questionsOf(shaped.results, { repo: shaped.shift.repo });
  assert.deepEqual(questions.map(({ kind, flights }) => [kind, flights.length]), [['layout', layout], ['disagree', disagree], ['untested', untested], ['unreadable', unreadable]]);
  const numbers = questions.flatMap(({ flights }) => flights.map(({ number }) => number));
  assert.equal(new Set(numbers).size, SHAPE.needs, 'each one is asked once');
  assert.equal(sublineOf(describeNight(shaped).counts, questions), '9 repaired. The other 16 come down to 4 questions.');
  const having = (number) => questions.flatMap(({ kind, flights }) => flights.map((found) => ({ kind, ...found }))).find((found) => found.number === number);
  assert.deepEqual(having(SHAPE.formatAndLint).also, ['flake8 in tests/test_ranges.py']);
  assert.deepEqual([having(SHAPE.judgementAndFormat).kind, having(SHAPE.judgementAndFormat).also], ['disagree', ['black in tests/test_shift.py']]);
});

test('the command formats the test files, with the tools that complained and no other', () => {
  const begin = `gh pr checkout 6 --repo ${repo} && `;
  const end = ' && git commit -am "Format the tests" && git push';
  assert.equal(withPath('tests/test_formatter.py').command, `${begin}black tests/test_formatter.py${end}`);
  assert.equal(asked({ failures: ['lint.isort > tests/test_formatter.py'] }).command, `${begin}isort tests/test_formatter.py${end}`);
  const several = asked({ failures: ['lint.black > tests/test_a.py', 'lint.black > test_b.py', 'lint.isort > test_b.py', 'lint.black > src/c.py', 'lint.flake8 > test_b.py'] });
  assert.equal(several.command, `${begin}isort test_b.py && black tests/test_a.py test_b.py${end}`);
  assert.deepEqual([several.paths, several.also], [['tests/test_a.py', 'test_b.py'], ['black in src/c.py', 'flake8 in test_b.py']]);
  const mixed = asked({ failures: ['lint.black > tests/test_arrow.py', 'lint.flake8 > tests/test_arrow.py'] });
  assert.deepEqual([mixed.kind, mixed.also], ['layout', ['flake8 in tests/test_arrow.py']]);
});

test('a name that a shell could read as more than a name gives no command, only the names', (t) => {
  const odd = ['tests/x.py; rm -rf ~', 'tests/$(id).py', 'tests/`id`.py', 'tests/a b.py', "tests/a'.py", 'tests/a\n.py', 'tests/a.py\n', 'tests/../../test_x.py', 'tests/é.py', '--config=evil/tests/x.py'];
  for (const path of odd) {
    const { kind, command, paths } = withPath(path);
    assert.deepEqual([kind, command, paths], ['layout', null, [path]], JSON.stringify(path));
  }
  assert.equal(withPath('--config=evil.py').command, null, 'not a test file either');
  assert.equal(asked({ failures: ['lint.black > tests/a.py', 'lint.black > tests/b c.py'] }).command, null, 'one bad path is enough');
  const needs = needsOf(pageOf(t, [flight({ failures: ['lint.black > tests/<b>.py; rm -rf ~'] })]).page);
  assert.match(needs, /tests\/&lt;b&gt;\.py; rm -rf ~/);
  assert.doesNotMatch(needs, /<code|<b>|gh pr checkout/);
});

test('no command for a fork, or when nobody knows whose pull request it is', () => {
  const path = 'tests/test_x.py';
  assert.ok(withPath(path).command);
  for (const extra of [{ isCrossRepository: true }, { url: undefined }, { url: 'https://github.com/evil/arrow/pull/6' }, { url: `https://github.com/${repo}/pull/7` }, { number: '6; id' }, { number: 0 }]) {
    assert.equal(withPath(path, extra).command, null, JSON.stringify(extra));
  }
  for (const where of [undefined, null, '', 'arrow', 'a/b; id', 'a/b/c', 7]) {
    const failures = [`lint.black > ${path}`];
    assert.equal(asked({ failures, url: `https://github.com/${where}/pull/6` }, { repo: where }).command, null, String(where));
  }
});

test('the first rule that fits decides', () => {
  const tests = ['tests.test_a > one'];
  const repairs = [refusedAt([coverage('60.0')])];
  assert.equal(ask({ failures: tests, repairs }).kind, 'untested');
  assert.equal(ask({ verdict: 'cannot-run', failures: tests }).kind, 'unreadable');
  assert.equal(ask({ failures: ['lint.black > tests/a.py', ...tests] }).kind, 'disagree');
  assert.equal(ask({ failures: ['lint.black > src/a.py'] }).kind, 'other');
  assert.equal(ask({ failures: ['lint.flake8 > tests/a.py'] }).kind, 'other');
  assert.equal(ask({ failures: ['lint.odd'] }).kind, 'other');
  assert.equal(questionsOf([{}], {})[0].kind, 'other');
  assert.equal(ask({ repairs: [refusedAt([{ metric: 'new_security_rating', actual: '3', threshold: '1' }])] }).kind, 'other');
  // The gate of a later repair takes the place of the one before it.
  assert.equal(ask({ repairs: [...repairs, refusedAt([{ metric: 'new_security_rating', actual: '3', threshold: '1' }])] }).kind, 'other');
  assert.equal(ask({ repairs: [null, { gate: 'x' }, { gate: { state: 'failed' } }] }).kind, 'other');
});

test('only the newest flight of a pull request is asked about, and only when it needs an answer', () => {
  const others = ['landed', 'cleared', 'holding', 'turbulence', 'rebooked'].map((status, index) => flight({ id: `x${index}`, number: 20 + index, status }));
  assert.deepEqual(questionsOf(others, { repo }), []);
  const again = questionsOf([flight({ failures: ['a > b'] }), flight({ id: 'pr6-b', failures: ['lint.black > tests/a.py'] })], { repo });
  assert.deepEqual(again.map(({ kind, flights }) => [kind, flights.length]), [['layout', 1]]);
});

test('a missing test is told with the share and the limit of the saved gate', () => {
  const told = (repairs, extra) => asked({ repairs, ...extra });
  assert.equal(told([refusedAt([coverage('42.9')])]).said, '42.9% tested, 80% needed.');
  assert.equal(told([refusedAt([coverage('79.999')])]).said, '79.999% tested, 80% needed.', 'a missed limit never looks met');
  assert.equal(told([refusedAt([coverage(undefined)])]).said, 'The tested share is not recorded, 80% needed.');
  assert.equal(told([refusedAt([coverage('10', '<b>')])]).said, '10% tested, the limit is not recorded.');
  // Only the record says whether the author's own change had been refused as well.
  const before = '42.9% tested, 80% needed. SonarQube was red before the repair too.';
  assert.equal(told([refusedAt([coverage('42.9')])], { verdict: 'gate' }).said, before);
  assert.equal(told([refusedAt([coverage('42.9')])], { failedChecks: ['lint', 'SonarCloud Code Analysis'] }).said, before);
  // The Reviewer refused the last repair, but the one before it was short of tests.
  const reviewed = told([refusedAt([coverage('75.0'), { metric: 'new_bugs', actual: '1', threshold: '0', comparator: 'GT' }]), { refusedBy: 'Reviewer', reasons: ['x'], gate: null }]);
  assert.deepEqual([reviewed.kind, reviewed.said], ['untested', '75% tested, 80% needed.']);
  assert.deepEqual(reviewed.also, ['the new code has 1 bug and none is allowed', 'the Reviewer refused the last repair']);
});

test('code that cannot be read is told with its line and its message', () => {
  const told = (why) => asked({ verdict: 'cannot-run', why }).said;
  const why = 'The head run could not be used: no junit file (exit 4:  utcnow\n    from arrow.arrow import Arrow\nE     File "/deps/work/arrow/arrow.py", line 215\nE       ^^^\nE   IndentationError: expected an indented block after function definition on line 213).';
  assert.equal(told(why), 'File "arrow/arrow.py", line 215: IndentationError: expected an indented block after function definition on line 213.');
  assert.equal(told('x\nE   ValueError: f(1)'), 'ValueError: f(1).');
  assert.equal(told('The head run could not be used: npm ci failed.'), '');
  assert.equal(told(undefined), '');
});

test('the line under the headline reads well for every night', () => {
  const told = (counts, ...sizes) => sublineOf({ red: 0, held: 0, repaired: 0, ...counts }, sizes.map((size) => ({ flights: Array(size).fill({}) })));
  assert.equal(told({ red: 42, held: 17, repaired: 9 }, 7, 5, 3, 1), '9 repaired. The other 16 come down to 4 questions.');
  assert.equal(told({ red: 4, held: 2, repaired: 1 }, 1), '1 repaired. The other one comes down to 1 question.');
  assert.equal(told({ red: 20, held: 17 }, 3), 'The other 3 come down to 1 question.');
  assert.equal(told({ red: 1 }, 1), 'It comes down to 1 question.');
  assert.equal(told({ red: 5 }, 4, 1), 'They come down to 2 questions.');
  // Three of these were never decided, so eight are not "the others".
  assert.equal(told({ red: 43, held: 24, repaired: 8 }, 8), '8 repaired. 8 need you and come down to 1 question.');
  assert.equal(told({ red: 3 }, 1), '1 needs you and comes down to 1 question.');
  assert.equal(told({ red: 17, held: 17 }), 'Nobody has to get up.');
  assert.equal(told({ red: 18, held: 17, repaired: 1 }), '1 repaired. Nobody has to get up.');
});

test('the line stands under the headline, and is left out where it would say nothing new', (t) => {
  assert.match(page, /<div class="masthead">\s*<p>[\w.-]+\/[\w.-]+, <time[^>]*>[^<]*<\/time><\/p>\s*<p class="subline">9&nbsp;repaired\. The other 16&nbsp;come down to 4&nbsp;questions\.<\/p><\/div>/);
  const held = { id: 'a', number: 1, status: 'holding', failedChecks: ['x'] };
  assert.equal(pageOf(t, [held]).described.subline, 'Nobody has to get up.');
  assert.equal(pageOf(t, [flight()]).described.subline, 'It comes down to 1 question.');
  const flaky = pageOf(t, [{ id: 'a', number: 1, status: 'turbulence' }]);
  assert.match(flaky.described.headline, /Nobody has to get up/);
  assert.doesNotMatch(flaky.page, /class="subline"/);
  // Nothing was red because nobody could look.
  assert.equal(pageOf(t, [], { polls: 0 }).described.subline, '');
});

test('the page asks each question once, and every pull request opens to how we know', () => {
  const needs = needsOf(page);
  assert.match(needs, /<h2 id="needs">Morning<\/h2>\s*<p class="act-line">The sun is up\. 4 questions are yours\.</);
  const kinds = [...needs.matchAll(/<li data-kind="(\w+)">/g)].map(([, kind]) => kind);
  assert.deepEqual(kinds, ['layout', 'disagree', 'untested', 'unreadable']);
  const cases = needs.split('<li id="flight-').slice(1);
  assert.equal(cases.length, SHAPE.needs);
  for (const text of cases) assert.equal(text.match(/<summary>How we know</g).length, 1);
  assert.equal(needs.match(/<code class="command" data-command="PR \d+">gh pr checkout \d+ --repo example\/invented &amp;&amp; /g).length, SHAPE.kinds.format);
  assert.ok(needs.includes('git commit -am &quot;Format the tests&quot; &amp;&amp; git push</code>'));
  const caseOf = (number) => cases.find((text) => text.startsWith(`pr${number}-`)).split('<details')[0];
  assert.match(caseOf(SHAPE.formatAndLint), /PR 135<\/a>: Compare ranges with a tolerance.*Also: flake8 in tests\/test_ranges\.py\./s);
  assert.match(caseOf(SHAPE.uncoveredBefore), /57\.1% tested, 80% needed\. SonarQube was red before the repair too\./);
  assert.match(caseOf(132), /line 215: IndentationError: expected an indented block/);
  assert.match(caseOf(120), /The test that failed: test_floor_week\./);
  // Without the script there is no button that would do nothing.
  assert.doesNotMatch(needs, /<button/);
});

test('a command brings the script to a night without a log', (t) => {
  const failures = ['lint.black > tests/test_x.py'];
  assert.match(pageOf(t, [flight({ failures })]).page, /<script type="module" src="\.\/player\.mjs"/);
  const runs = mkdtempSync(join(root, 'bare '));
  writeFileSync(join(runs, 'n1-summary.json'), JSON.stringify({ shift: { repo }, results: [flight({ failures })] }));
  buildSite({ runs, out: join(runs, 'site') });
  assert.match(readFileSync(join(runs, 'site', 'index.html'), 'utf8'), /<script type="module" src="\.\/player\.mjs"/);
  assert.deepEqual(pageOf(t, [flight({ failures: ['a > b'] })]).page.match(/<script.*/g), ['<script type="module" src="./gaze.mjs"></script>', '<script type="module" src="./tour.mjs"></script>']);
});
