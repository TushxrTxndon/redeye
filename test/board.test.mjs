import { test } from 'node:test';
import assert from 'node:assert/strict';
import { renderBoard } from '../src/board.mjs';

process.env.TZ = 'Asia/Kolkata';

const SHIFT = {
  runId: 'r1',
  repo: 'acme/app',
  startedAt: '2026-12-21T16:30:00Z',
  endsAt: '2026-12-21T23:00:00Z',
  finishedAt: '2026-12-21T23:00:00Z',
  restarts: 0,
  polls: 39,
  headline: null,
  sonarProject: 'acme_app',
  baseBranch: 'main',
};
const pull = (number) => `https://github.com/acme/app/pull/${number}`;
const fix = (number) => ({ number, url: pull(number), sha: 'f'.repeat(40) });
const passed = { state: 'passed', conditions: [] };
const repair = (attempt, reasons = [], extra = {}) => ({ attempt, state: 'completed', reasons, ...extra });

const flight = (number, status, extra = {}) => ({
  id: `pr${number}-a1b2c3d4`,
  number,
  title: `Change ${number}`,
  url: pull(number),
  author: 'dev',
  status,
  verdict: 'pr-fault',
  why: `Why ${number}.`,
  failures: [],
  failedChecks: ['unit'],
  base: 'b'.repeat(40),
  repairs: [],
  fix: null,
  gate: null,
  startedAt: '2026-12-21T18:11:00Z',
  resumes: 0,
  ...extra,
});

const render = (results, shift = {}) =>
  renderBoard({ shift: { ...SHIFT, ...shift }, results, now: new Date('2026-12-21T18:40:00Z') });

/** The named section of both versions. */
function sections(board, title) {
  return [board.html.split('<h2>'), board.markdown.split('### ')].map((parts) => {
    const found = parts.find((part) => part.startsWith(title));
    assert.ok(found, title);
    return found;
  });
}

function inOrder(text, facts) {
  let from = 0;
  for (const fact of facts) {
    const at = text.indexOf(fact, from);
    assert.ok(at >= 0, `${fact} is missing or out of order`);
    from = at + fact.length;
  }
}

const cells = (row) => row.split(/(?<!\\)\|/).slice(1, -1);

test('both versions carry the same facts in the same order', () => {
  const { html, markdown } = render([
    flight(12, 'diverted', { failures: ['api > create'], repairs: [repair(1, ['Still failing: api.'])] }),
    flight(9, 'landed', { failures: ['a', 'b'], ran: 214, repairs: [repair(1)], fix: fix(57), gate: passed }),
    flight(3, 'holding', { failures: ['db'], startedAt: '2026-12-21T17:00:00Z' }),
  ]);
  const facts = [
    '3 red pull requests. 1 was never at fault.', 'Ground stop', '1 broken test on main held 1 PR',
    'Needs you', 'Review: Draft', '57 is up for review', 'Change 9', 'Decide: Tried', 'Still failing: api', 'Change 12',
    'What went wrong (1)', 'Repair 1',
    'The board', 'Change 3', 'Change 9', '23:41', 'Passed', 'Landed', '2 failures gone, 214 tests, 1 repair', pull(57),
    'Announcement', 'Good morning', 'Shift facts', '6 h 30 min', '39', 'Nothing was merged',
  ];
  inOrder(html.slice(html.indexOf('<h1>')), facts);
  inOrder(markdown, facts);
});

test('the headline is the counted one', () => {
  const cases = [
    [['landed', 'diverted'], '2 red pull requests. 1 repaired, 2 need you.'],
    [['cleared', 'holding', 'rebooked'], '3 red pull requests. 1 was never at fault.'],
    [['nonsense'], '1 red pull request. 0 repaired, 1 needs you.'],
  ];
  for (const [statuses, headline] of cases) {
    const board = render(statuses.map((status, i) => flight(i + 1, status)));
    assert.ok(board.html.includes(`<h1>${headline}</h1>`), headline);
    assert.ok(board.markdown.startsWith(`## ${headline}\n`), headline);
  }
});

test('a night of chosen pull requests says so, and any other says nothing about it', () => {
  const said = 'Redeye was told to look only at these pull requests: 7, 9.';
  for (const flights of [[], [flight(7, 'landed')]]) {
    for (const text of sections(render(flights, { only: [7, 9] }), 'The board')) assert.ok(text.includes(said));
    for (const only of [null, undefined]) assert.ok(!render(flights, { only }).markdown.includes('look only at'));
  }
});

test('a PR that flew twice is not counted as two PRs', () => {
  const board = render([flight(1, 'rebooked'), flight(1, 'landed')]);
  assert.ok(board.markdown.startsWith('## 1 red pull request. 1 repaired, 1 needs you.'));
  assert.ok(!board.markdown.includes('Good to know'), 'the older flight asks nothing of anybody');
  assert.match(sections(board, 'The board')[1], /^2 flights\./m);
});

test('the words of the model are the announcement and never the headline, and are escaped', () => {
  const board = render([], { headline: 'All <b>calm</b>' });
  assert.ok(board.html.includes('<h1>A quiet night. Nothing was red.</h1>'));
  const [html, markdown] = sections(board, 'Announcement');
  assert.ok(html.includes('The Announcer, a model') && html.includes('All &lt;b&gt;calm&lt;/b&gt;'));
  assert.ok(markdown.includes('All &lt;b>calm'));
  for (const text of sections(render([flight(1, 'diverted')], { headline: 'PR 1 is ready, all gates green.' }), 'Announcement')) {
    assert.doesNotMatch(text, /green|Announcer/);
    assert.match(text, /from the record.*Good morning\. 1 red pull request/s);
  }
});

const hostile = (text) => {
  const all = { title: text, author: text, why: text, failures: [text], failedChecks: [text], notes: [text] };
  const stuck = { repairs: [repair(1, [text])], gate: { state: 'failed', conditions: [{ metric: text, actual: text, threshold: text }] } };
  return render([flight(1, 'diverted', { ...all, ...stuck }), flight(2, 'holding', all), flight(3, 'holding', { ...all, failures: [] })], {
    headline: text, baseBranch: text,
  });
};

test('hostile text cannot add markup to the page', () => {
  const { html } = hostile(`"><img src=x onerror=alert(1)>'&amp;</style></title><script>alert(1)</script>`);
  assert.doesNotMatch(html, /<img|<script/);
  assert.equal(html.split('</style>').length, 2);
  assert.equal(html.split('</title>').length, 2);
  assert.ok(html.includes('&quot;&gt;&lt;img src=x onerror=alert(1)&gt;&#39;&amp;amp;'));
});

test('hostile text is inert in Markdown', () => {
  const { markdown } = hostile('a|b\\|c `x` [y](https://evil.example) @octocat #12 &commat;eve <b>\n# big\r\n| z | www.evil.example');
  assert.doesNotMatch(markdown, /@octocat|#12|&commat;|<b>|https:\/\/evil|www\.evil|^# big|^\| z/m);
  assert.doesNotMatch(markdown, /(?<!\\)(?:`|\[(?!PR ))/);
  const rows = markdown.split('\n').filter((line) => line.startsWith('| '));
  assert.equal(rows.length, 5);
  for (const row of rows) assert.equal(cells(row).length, 7, row);
});

test('terminal codes and direction overrides are dropped', () => {
  const { html, markdown } = render([flight(1, 'diverted', { why: '\u001B[31mred\u001B[0m \u202Eevil' })]);
  for (const text of [html, markdown]) {
    assert.ok(text.includes('red evil.'));
    assert.doesNotMatch(text, /[\u001B\u202E]/);
  }
});

test('only https URLs become links', () => {
  for (const url of ['javascript:alert(1)', 'http://github.com/x', 'data:text/html,x', '//evil.example', '', null, undefined]) {
    const { html, markdown } = render([flight(7, 'landed', { url, fix: { number: 8, url } })], { sonarProject: null });
    assert.doesNotMatch(html, /href=|javascript:/);
    assert.doesNotMatch(markdown, /\]\(|javascript:/);
    for (const text of [html, markdown]) inOrder(text, ['PR 7', 'Fix PR 8']);
  }
});

test('an https URL cannot break out of its link', () => {
  const { html, markdown } = render([flight(7, 'on-time', { url: 'https://github.com/a)|"><script>?q=)`' })]);
  assert.doesNotMatch(html, /<script/);
  assert.ok(markdown.includes('[PR 7](https://github.com/a%29%7C%22%3E%3Cscript%3E?q=%29%60)'));
});

test('an empty night is said plainly', () => {
  const board = render([]);
  assert.ok(board.markdown.startsWith('## A quiet night. Nothing was red.\n'));
  for (const title of ['Ground stop', 'Needs you', 'The board', 'What went wrong (0)']) {
    const [html, markdown] = sections(board, title);
    assert.match(html, /<(?:p|caption)>No/);
    assert.equal(markdown.trim().split('\n').length, 3);
  }
});

test('a night that never polled is not called clean', () => {
  for (const text of sections(render([], { polls: 0 }), 'What went wrong')) assert.match(text, /never polled/);
});

test('when everything was diverted, each flight has its link and its reasons', () => {
  const conditions = [
    { metric: 'new_coverage', actual: '50', threshold: '80', comparator: 'LT' },
    { metric: 'new_security_rating', actual: '3', threshold: '1', comparator: 'GT' },
  ];
  const board = render([
    flight(1, 'diverted', { why: 'It changes AGENTS.md' }),
    flight(2, 'diverted', { failures: ['t1'], repairs: [repair(1, ['Newly failing: x.']), repair(2, ['Still failing: t1.'])] }),
    flight(3, 'diverted', { repairs: [repair(1)], fix: fix(30), gate: { state: 'failed', conditions } }),
    flight(4, 'diverted', { why: null, author: null }),
  ]);
  assert.ok(board.markdown.startsWith('## 4 red pull requests. 0 repaired, 4 need you.\n'));
  for (const text of sections(board, 'Needs you')) {
    inOrder(text, [
      pull(2), 'Decide: Tried', 'Still failing: t1', 't1', '2 repairs tried', 'Still failing: t1',
      pull(1), 'Look: It changes AGENTS.md.',
      pull(3), 'new coverage is 50, the minimum is 80', 'new security rating is C, the limit is A', pull(30),
      pull(4), 'No reason was recorded.', 'unknown',
    ]);
  }
});

test('holding flights are grouped by what fails, whatever the base, biggest group first', () => {
  const holding = (number, failures, extra) => flight(number, 'holding', { failures, ...extra });
  const board = render([
    holding(1, ['x', 'y'], { base: 'c'.repeat(40) }),
    holding(2, ['x']),
    holding(3, ['x']),
    holding(4, ['x']),
    holding(5, ['y', 'x']),
    holding(6, ['x', 'y']),
    holding(7, [], { failedChecks: ['lint'] }),
  ]);
  for (const text of sections(board, 'Ground stop')) {
    inOrder(text, [
      'Commits cccccccc, bbbbbbbb', '2 broken tests on main held 3 PRs', 'x, y', 'Nobody needs to touch these 3.', pull(1), pull(5), pull(6),
      'Commit bbbbbbbb', '1 broken test on main held 3 PRs', 'x', pull(2), pull(3), pull(4),
      '1 broken check on main held 1 PR:', 'lint', 'Only the names match', 'touch this one.', pull(7),
    ]);
  }
});

test('a group of held flights gives the cause once, and names the real base branch', () => {
  const notes = ['3.8 was not found for Ubuntu 26.04', '3.9 was not found for Ubuntu 26.04'];
  const board = render([1, 2, 3].map((number) => flight(number, 'holding', { notes, why: null })), { baseBranch: 'master' });
  for (const text of sections(board, 'Ground stop')) {
    inOrder(text, ['1 broken check on master held 3 PRs:', 'unit.', 'GitHub says: 3.8 was not found for Ubuntu 26.04.', pull(1), pull(3)]);
    assert.equal(text.split('GitHub says').length, 2);
    assert.doesNotMatch(text, /on main|Only the names match/);
  }
});

test('a shift that did not note its base branch or commit does not guess them', () => {
  const board = render([flight(1, 'holding', { base: null })], { baseBranch: null });
  for (const text of sections(board, 'Ground stop')) {
    inOrder(text, ['Commit unknown', '1 broken check on the base branch held 1 PR:']);
  }
});

test('fixed flights say what was proven, and an unpublished one never lands', () => {
  const [, landed] = sections(render([
    flight(1, 'landed', { failures: ['a'], ran: 1, repairs: [repair(1), repair(2)], fix: fix(2), gate: passed }),
    flight(3, 'landed', { verdict: 'gate', repairs: [repair(1)], fix: fix(4), gate: passed }),
  ]), 'The board');
  assert.ok(landed.includes(`1 failure gone, 1 test, 2 repairs. [Fix PR 2](${pull(2)})`));
  assert.ok(landed.includes('SonarQube gate now green, 1 repair.'));
  const cleared = render([flight(1, 'cleared', { failures: ['a'], repairs: [repair(1)] })]);
  assert.ok(cleared.markdown.includes('1 failure gone, 1 repair, not published.'));
  assert.doesNotMatch(cleared.markdown, /\| Landed/);
});

const CHECKED = 'How each repair was checked';
const COMMIT = 'f'.repeat(40);
const patchOf = (path) => `diff --git a/${path} b/${path}\nindex 1111111..2222222 100644\n--- a/${path}\n+++ b/${path}\n@@ -1 +1 @@\n-old\n+new\n`;
const published = (extra = {}) => repair(1, [], {
  files: 1, lines: 2, commit: COMMIT, patch: patchOf('src/a.mjs'), secretsScan: 'clean', gate: { ...passed, sha: COMMIT }, ...extra,
});
const checked = (extra = {}, last = {}) => flight(1, 'landed', {
  fix: fix(2), repairs: [published(last)], ran: 1904, proofs: 2, stillRed: [], ci: { sha: COMMIT, alsoRedOnBase: [] }, ...extra,
});
const checksOf = (result) => sections(render([result]), CHECKED);

test('each published repair says how it was checked, after what needs a person', () => {
  const board = render([checked(), flight(3, 'cleared', { repairs: [repair(1)] })]);
  for (const text of [board.html, board.markdown]) inOrder(text, ['Needs you', CHECKED, 'Good to know', 'What went wrong']);
  for (const text of sections(board, CHECKED)) {
    inOrder(text, [
      pull(1), 'Limits: Changed 2 lines in 1 file, no tests and no settings.', 'scan: clean.',
      'Tests: 1,904 tests passed twice on the commit that was published.',
      'Review: A separate Tirion session that cannot edit called the change honest.',
      'SonarQube: Quality gate passed on ffffffff.', 'GitHub: No check is red that is green on the base.',
    ]);
    assert.doesNotMatch(text, /not checked|PR 3/);
  }
  assert.ok(!render([flight(1, 'diverted', { repairs: [repair(1)] })]).markdown.includes(CHECKED), 'nothing was published');
});

test('a check without a saved value of its own reads not checked', () => {
  const other = 'e'.repeat(40);
  const cases = [
    ['Limits', checked({}, { lines: undefined })],
    ['Secrets', checked({}, { secretsScan: undefined })],
    ['Secrets', checked({}, { secretsScan: 'not checked' })],
    ['Tests', checked({ proofs: null })],
    ['Tests', checked({ ran: null })],
    ['Tests', checked({ stillRed: undefined })],
    ['Review', checked({ status: 'diverted' })],
    ['SonarQube', checked({}, { gate: null })],
    ['SonarQube', checked({}, { gate: passed })],
    ['SonarQube', checked({}, { gate: { ...passed, sha: other } })],
    ['GitHub', checked({ ci: null })],
    ['GitHub', checked({ ci: { sha: other, alsoRedOnBase: [] } })],
  ];
  for (const [name, result] of cases) {
    for (const text of checksOf(result)) {
      assert.ok(text.includes(`${name}: not checked.`), name);
      assert.equal(text.split('not checked').length, 2, `only ${name} is not checked`);
    }
  }
});

test('a result that an older Redeye saved claims no check but the review', () => {
  for (const extra of [{}, { fix: { number: 2, url: pull(2) } }]) {
    const old = flight(1, 'landed', { fix: fix(2), repairs: [repair(1)], ran: 12, gate: passed, ...extra });
    for (const text of checksOf(old)) assert.equal(text.split('not checked').length, 6);
  }
});

test('the limits claim only what the saved patch shows', () => {
  const limits = (last) => /Limits: [^.]*\./.exec(checksOf(checked({}, last))[1])[0];
  assert.equal(limits({ patch: patchOf('test/a.test.mjs') }), 'Limits: Changed 2 lines in 1 file, with tests and no settings.');
  assert.equal(limits({ patch: patchOf('package.json') }), 'Limits: Changed 2 lines in 1 file, no tests and with settings.');
  for (const patch of ['', undefined, patchOf('src/a.mjs').slice(0, -6)]) {
    assert.equal(limits({ patch }), 'Limits: Changed 2 lines in 1 file; tests and settings: not checked.');
  }
});

test('the limits name the tests that the formatter laid out', () => {
  const laid = (paths, last) => checksOf(checked({ fix: { ...fix(2), layout: paths } }, last))[0];
  assert.ok(laid(['tests/a.py']).includes(
    'Limits: Changed 2 lines in 1 file, no tests and no settings. The project&#39;s formatter laid out tests/a.py, and nothing else in it changed.',
  ));
  assert.match(laid(['a.py', 'b.py', 'c.py']), /laid out a\.py, b\.py and 1 more file, and nothing else in them changed\./);
  assert.doesNotMatch(checksOf(checked())[0], /formatter/);
});

test('the limits name the test file that Tirion added, and do not take it for a change of the tests', () => {
  const path = 'tests/test_redeye_48.py';
  const said = `Tirion added the test file ${path}, because SonarQube asked for more coverage.`;
  const added = patchOf(path).replace('index ', 'new file mode 100644\nindex ');
  const textWith = (last) => checksOf(checked({ fix: { ...fix(2), newTest: path } }, last))[0];
  assert.ok(textWith({ patch: added }).includes(`Limits: Changed 2 lines in 1 file, no existing tests and no settings. ${said}`));
  assert.ok(textWith().includes(`Limits: Changed 2 lines in 1 file, no existing tests and no settings. ${said}`), 'an earlier attempt added it');
  assert.ok(textWith({ patch: added + patchOf('tests/a.py'), files: 2, lines: 4 }).includes('in 2 files, with existing tests and no settings.'));
  assert.ok(textWith({ patch: added.slice(0, -6) }).includes(`tests and settings: not checked. ${said}`), 'a patch that was cut');
  assert.doesNotMatch(checksOf(checked())[0], /added the test file/);
});

test('tests that are red on the base too are counted, and not all are said to have passed', () => {
  for (const text of checksOf(checked({ proofs: 1, stillRed: ['db', 'net'] }))) {
    assert.ok(text.includes('Tests: 1,904 tests ran once on the commit that was published; 2 are red on the base too, and no other test failed.'));
    assert.doesNotMatch(text, /tests passed/);
  }
});

test('a gate that did not pass is told in words', () => {
  for (const [state, word] of [['failed', 'failed'], ['timeout', 'timed out']]) {
    for (const text of checksOf(checked({ status: 'diverted' }, { gate: { state, conditions: [], sha: COMMIT } }))) {
      assert.ok(text.includes(`SonarQube: The quality gate ${word}.`), state);
    }
  }
});

test('a later repair that was not published lends nothing to the one that was', () => {
  const first = published({ refusedBy: 'Dispatcher', gate: { state: 'failed', conditions: [], sha: COMMIT } });
  const second = published({ attempt: 2, commit: 'e'.repeat(40), lines: 9, refusedBy: 'Reviewer', gate: null });
  for (const text of checksOf(checked({ status: 'diverted', repairs: [first, second], ci: null }))) {
    inOrder(text, ['Changed 2 lines', 'Tests: not checked', 'Review: not checked', 'The quality gate failed']);
  }
  const onTop = published({ attempt: 2 });
  for (const text of checksOf(checked({ repairs: [{ ...first, commit: 'e'.repeat(40) }, onTop] }))) {
    assert.ok(text.includes('Changed 2 lines in 1 file on top of an earlier repair, no tests and no settings.'));
  }
});

test('what went wrong lists setbacks, outages and restarts, even when the flight landed', () => {
  const board = render([
    flight(1, 'landed', {
      repairs: [repair(1, ['test/a.mjs: protected path']), repair(2, undefined, { state: 'unavailable' }), repair(3)],
      resumes: 2,
    }),
  ], { restarts: 1 });
  for (const text of sections(board, 'What went wrong')) {
    inOrder(text, ['Repair 1', 'protected path', 'Repair 2', 'could not reach its model', '2 times', 'Restarted 1 time ']);
    assert.doesNotMatch(text, /Repair 3/);
  }
});

test('shift facts come from what was recorded', () => {
  const runs = (...tokens) => [flight(1, 'landed', { repairs: tokens.map((used, i) => repair(i + 1, [], { tokens: used })) })];
  const facts = (results, shift) => sections(render(results, shift), 'Shift facts')[1];
  assert.match(facts(runs({ input: 1200, output: 40 }, { input: 1000, output: 2 })), /2,200 in, 42 out\n/);
  assert.match(facts(runs({ input: 1200, output: 40 }, undefined)), /1,200 in, 40 out, recorded for 1 of 2 runs/);
  assert.match(facts(runs(undefined)), /Tokens: not recorded/);
  const laid = repair(1, [], { by: 'formatter', session: null, seconds: 0, tokens: null });
  assert.match(facts([flight(1, 'landed', { repairs: [laid] })]), /Tirion repair runs: 0\n- Tokens: none\n/);
  assert.match(facts([flight(1, 'landed', { repairs: [laid, repair(2, [], { tokens: { input: 5, output: 1 } })] })]), /runs: 1\n- Tokens: 5 in, 1 out\n/);
  assert.match(facts([]), /6 h 30 min, 22:00 to 04:30 GMT\+5:30, planned until 04:30/);
  assert.match(facts([], { finishedAt: null }), /2 h 10 min so far, 22:00 to 00:10/);
  assert.match(facts([], { startedAt: null }), /On duty: not recorded/);
});

test('shift facts say what the models used, and of which limit', () => {
  const spend = [{ flight: 'pr1-a1b2c3d4', run: null, usdMicros: 3_000_000 }, { flight: null, run: null, usdMicros: 200_000 }];
  const used = (shift) => /<dt>Used by the models<\/dt><dd><p>([^<]*)/.exec(render([], shift).html)[1];
  assert.equal(used({ budget: { flightUsd: 5, nightUsd: 30 }, spend }), 'about $3.20 of $30.00, estimated at list prices');
  assert.equal(used({ budget: { flightUsd: 5, nightUsd: null }, spend }), 'about $3.20, estimated at list prices');
  assert.equal(used({}), 'not recorded', 'an older Redeye counted nothing');
});

test('a crowded night still fits a GitHub comment and says what was left out', () => {
  const long = 'name & <tag> '.repeat(60);
  const crowd = ['diverted', 'holding', 'landed'].flatMap((status, s) =>
    Array.from({ length: 100 }, (_, i) =>
      flight(s * 100 + i + 1, status, {
        title: long, why: long, failures: Array(20).fill(`${long}${i}`), repairs: [repair(1, Array(9).fill(long))], resumes: 1,
      })));
  const { html, markdown } = render(crowd, { restarts: 3 });
  assert.ok(markdown.split('\n').length < 200);
  assert.ok(markdown.length < 65_536);
  assert.match(markdown, /\d+ more in the HTML report/);
  assert.equal(html.split('<tr style').length, 301);
});

test('the page is self-contained, small and usable without colour or motion', () => {
  const { html } = render([flight(1, 'landed')]);
  assert.ok(Buffer.byteLength(html) < 60_000);
  assert.doesNotMatch(html, /<script|<link|\ssrc=|@import|url\(/);
  assert.equal(html.match(/<th scope="col">/g).length, 7);
  for (const need of ['<caption>', 'lang="en"', ':focus-visible', 'prefers-reduced-motion', '@media print', '>Landed<']) {
    assert.ok(html.includes(need), need);
  }
});

test('the light at the top is painted once, and no line crosses the letters of a tile', () => {
  const { html } = render([flight(1, 'landed')]);
  assert.match(html, /\nhtml \{ background: [^;]+ no-repeat /);
  assert.doesNotMatch(/\nbody \{[^}]*\}/.exec(html)[0], /background/);
  assert.doesNotMatch(html, /\.flap::/);
});

function luminance(hex) {
  const [r, g, b] = [1, 3, 5].map((at) => {
    const value = Number.parseInt(hex.slice(at, at + 2), 16) / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

test('every text colour meets WCAG AA on every background', () => {
  const [screen] = render([]).html.split('@media print');
  const colours = [...screen.matchAll(/--([a-z-]+): (#[\da-f]{6});/g)].filter(([, name]) => name !== 'rule');
  const isInk = ([, name]) => ['ink', 'dim', 'amber', 'tone'].includes(name);
  const inks = colours.filter(isInk);
  assert.equal(inks.length, 11);
  for (const [, , back] of colours.filter((colour) => !isInk(colour))) {
    for (const [, , ink] of inks) {
      const ratio = (luminance(ink) + 0.05) / (luminance(back) + 0.05);
      assert.ok(ratio >= 4.5, `${ink} on ${back} is ${ratio.toFixed(2)}`);
    }
  }
});
