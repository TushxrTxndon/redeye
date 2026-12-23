import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { buildSite } from '../nightdesk/index.mjs';
import { readNights } from '../nightdesk/nights.mjs';
import { describeNight } from '../nightdesk/report.mjs';
import { storyOf } from '../nightdesk/story.mjs';
import { SHAPE, writeArrowShape } from './fixtures/sample-nights.mjs';

const LONG_NIGHT = '20261222-224152-402f';
const MOST_WORDS = 900;
let root;
let shaped; // the night in the shape of the long one
let page; // and its page
let style;

before(() => {
  root = mkdtempSync(join(tmpdir(), 'night story '));
  const runs = writeArrowShape(join(root, 'runs'));
  [shaped] = readNights(runs).map(describeNight);
  buildSite({ runs, out: join(root, 'site') });
  page = readFileSync(join(root, 'site', 'index.html'), 'utf8');
  style = readFileSync(join(root, 'site', 'style.css'), 'utf8');
});
after(() => rmSync(root, { recursive: true, force: true, maxRetries: 5 }));

/** The page and the description of one handmade night. */
function pageOf(t, results, drafts) {
  const runs = mkdtempSync(join(root, 'made '));
  t.after(() => rmSync(runs, { recursive: true, force: true, maxRetries: 5 }));
  writeFileSync(join(runs, 'n1-summary.json'), JSON.stringify({ shift: { polls: 1 }, results }));
  if (drafts) writeFileSync(join(runs, 'n1-review.json'), JSON.stringify({ by: 'Zebedee', at: '2026-12-25T08:00:00Z', drafts }));
  buildSite({ runs, out: join(runs, 'site'), warn() {} });
  return { text: readFileSync(join(runs, 'site', 'index.html'), 'utf8'), flights: describeNight(readNights(runs, () => {})[0]).flights };
}
const sectionOf = (text, id) => text.split('<section ').find((part) => part.includes(`<h2 id="${id}"`)) ?? '';

const patchOf = (line) => `diff --git a/a.py b/a.py\n--- a/a.py\n+++ b/a.py\n@@ -1 +1 @@\n-old\n+${line}\n`;
const REFUSED = { attempt: 1, refusedBy: 'Reviewer', reasons: ['The Reviewer refused it: It cheats.'], patch: patchOf('first') };
const ACCEPTED = { attempt: 2, refusedBy: null, reasons: [], patch: patchOf('second') };
const twice = (number, extra) => ({ id: `a${number}`, number, title: `Title ${number}`, status: 'landed', failures: ['lint.black > a.py'], repairs: [REFUSED, ACCEPTED], ...extra });

// The other forms of the report. Their words have a limit of their own in test/nightdesk-ways.test.mjs.
const WAYS = /<section class="ways" id="ways".*?<\/section>/s;

/** What a reader sees before opening anything. The title of a folded part is seen, what is in it is not, and neither are the tour and its button, whose words test/nightdesk-tour.test.mjs counts. */
function seenWords(text) {
  const body = text.slice(text.indexOf('<body>')).replace(WAYS, ' ').replaceAll(/<script.*?<\/script>|<title>.*?<\/title>|<svg class="crop crop-tall".*?<\/svg>|<button type="button" class="take-tour".*?<\/button>|<div class="guide" id="guide"[^>]* hidden>.*$/gs, ' ');
  let depth = 0;
  let inSummary = false;
  const seen = body.split(/(<[^>]*>)/).filter((part) => {
    if (part.startsWith('<details')) depth += 1;
    if (part === '</details>') depth -= 1;
    if (part === '<summary>') inSummary = true;
    if (part === '</summary>') inSummary = false;
    return !part.startsWith('<') && (depth === 0 || (depth === 1 && inSummary));
  });
  return seen.join(' ').replaceAll('&nbsp;', ' ').split(/\s+/).filter((word) => /[\p{L}\p{N}]/u.test(word));
}

test('the sections come in the order of the plan, and the black box holds the rest', () => {
  const [front, box] = page.split('<details class="black-box"');
  const ids = (text) => [...text.matchAll(/<h2 id="([a-z]+)"/g)].map(([, id]) => id);
  assert.deepEqual(ids(front), ['theirs', 'story', 'repaired', 'needs', 'trust', 'handover']);
  assert.deepEqual(ids(box), ['replay', 'records', 'wrong', 'flights', 'record', 'nights']);
  assert.ok(front.includes('id="controls"'), 'the picture keeps its own controls');
  assert.match(box, /id="board".*class="log".*<\/details>\s*<p class="on-paper">.*<p class="last"><strong>Nothing was merged\.<\/strong><\/p>\s*<p class="next">Next episode: tonight\.<\/p>/s);
});

test('the page of the long night is short until somebody opens it', () => {
  const words = seenWords(page);
  assert.ok(words.length <= MOST_WORDS, `${words.length} words`);
  assert.ok(words.includes('Show') && words.includes('announcement'), 'the titles of folded parts and the last sections are counted');
});

test('the page stays that short with a recording', (t) => {
  const folder = mkdtempSync(join(root, 'spoken '));
  t.after(() => rmSync(folder, { recursive: true, force: true, maxRetries: 5 }));
  const runs = writeArrowShape(join(folder, 'runs'));
  writeFileSync(join(runs, `${shaped.runId}-handover.wav`), 'RIFF');
  buildSite({ runs, out: join(folder, 'site') });
  const text = readFileSync(join(folder, 'site', 'index.html'), 'utf8');
  assert.match(text, /<audio id="recording"/);
  // This recording has no length. A real one adds the words that say it, two at each button.
  const words = seenWords(text).length + 4;
  assert.ok(words <= MOST_WORDS, `${words} words`);
});

test('every address that led somewhere before still does, once', () => {
  const ids = ['trust', 'needs', 'questions', 'repaired', 'theirs', 'stop', 'handover', 'replay', 'board', 'records', 'wrong', 'record', 'nights'];
  for (const id of [...ids, ...shaped.flights.map(({ anchor }) => anchor)]) assert.equal(page.split(` id="${id}"`).length, 2, id);
  for (const [, target] of page.matchAll(/href="#([^"]+)"/g)) assert.equal(page.split(` id="${target}"`).length, 2, target);
});

test('each question shows its pull requests as links and holds the cases in one fold', () => {
  const needs = sectionOf(page, 'needs');
  assert.equal(needs.split('<li data-kind="').length - 1, 4);
  for (const [index, { flights }] of shaped.questions.entries()) {
    const item = needs.split('<li data-kind="')[index + 1];
    const [row, fold] = item.split('<details class="cases">');
    assert.deepEqual([...row.matchAll(/<a href="#([\w-]+)" aria-label="PR \d+">#\d+<\/a>/g)].map(([, anchor]) => anchor), flights.map(({ flight }) => flight.anchor));
    assert.match(fold, flights.length === 1 ? /^<summary>Show the pull request</ : new RegExp(`^<summary>Show the ${flights.length} pull requests<`));
    assert.equal(fold.split('<li id="flight-').length - 1, flights.length);
  }
});

test('a boarding pass is a small card, and the rest of it opens on demand', () => {
  const passes = sectionOf(page, 'repaired').split('<article ').slice(1);
  assert.equal(passes.length, SHAPE.repaired);
  for (const pass of passes) {
    const card = pass.replace(/<details class="rest">.*<\/details>(?=\s*<\/div>\s*<div class="stub">)/s, '');
    assert.match(card, /#?PR \d+.*<dt>Kind<.*<dt>Lines changed<.*<dt>Gate<.*Review the fix/s);
    assert.doesNotMatch(card, /<pre>|<details|Repair time/);
  }
});

test('what is not their fault is told once, with the numbers as links to the flights', () => {
  const theirs = page.split('<h2 id="theirs"')[1].split('<h2 ')[0];
  assert.equal(theirs.match(/aria-label="PR \d+">#\d+<\/a>/g).length, SHAPE.held);
  assert.equal(theirs.split('It was so on ').length, 2);
  assert.doesNotMatch(theirs, /<details/);
  assert.equal(sectionOf(page, 'flights').match(/<details class="card" id="flight-/g).length, SHAPE.held);
  assert.equal(sectionOf(page, 'flights').match(/class="outcome"/g).length, SHAPE.flights);
});

test('several groups share the one sentence about the night', (t) => {
  const held = (number, name) => ({ id: `a${number}`, number, status: 'holding', failedChecks: [name] });
  const { text } = pageOf(t, [held(1, 'lint'), held(2, 'unit')]);
  assert.ok(text.includes('id="stop-2"'));
  assert.equal(text.split('It was so on ').length, 2);
  assert.doesNotMatch(pageOf(t, [{ id: 'a', number: 1, status: 'turbulence' }]).text, /It was so on/);
});

test('the story is the flight that was refused first and accepted then', () => {
  const { flight, first, second } = storyOf(shaped.flights);
  assert.equal(flight.number, SHAPE.story);
  assert.match(first.reason, /It deletes the weeks that the pull request adds/);
  assert.ok(first.patch.lines.some(({ line }) => line.includes('Days are exact enough')));
  assert.ok(second.patch.lines.some(({ line }) => line.includes('if days >= 7:')));
  const story = sectionOf(page, 'story');
  assert.match(story, /Refused at the gate.*First try.*Refused.*Days are exact enough.*It deletes the weeks.*Second try.*Passed the checks.*if days &gt;= 7:/s);
  assert.doesNotMatch(story, /goes on top|Accepted/, 'the second try did not build on the first');
  assert.doesNotMatch(story, /added no test/, 'nobody had asked for tested lines');
  assert.match(story, /<\/div>\s*<\/div>\s*<p>Nobody has read this draft yet\.<\/p>/);
});

test('a night without such a flight has no story', (t) => {
  assert.equal(storyOf([]), null);
  const without = [
    twice(1, { repairs: [ACCEPTED] }), twice(2, { status: 'diverted' }), twice(3, { status: 'diverted', repairs: [REFUSED, REFUSED] }),
    twice(4, { repairs: [{ ...REFUSED, patch: '' }, ACCEPTED] }), twice(5, { repairs: [REFUSED, { ...ACCEPTED, patch: '' }] }), twice(6, { repairs: [ACCEPTED, REFUSED] }),
  ];
  const { text, flights } = pageOf(t, without);
  assert.equal(storyOf(flights), null);
  assert.doesNotMatch(text, /id="story"|class="tries"|First try/);
});

test('a flight that repaired a failing test tells the story rather than another one', (t) => {
  const { flights } = pageOf(t, [twice(1), twice(2, { failures: ['tests.a > b'] }), twice(3)]);
  assert.equal(storyOf(flights).flight.number, 2);
  assert.equal(storyOf(flights.filter(({ number }) => number !== 2)).flight.number, 1);
});

test('the tries are numbered as they were made', (t) => {
  const { text } = pageOf(t, [twice(1, { repairs: [REFUSED, { ...REFUSED, patch: patchOf('middle') }, ACCEPTED] })]);
  assert.match(sectionOf(text, 'story'), /<h3>Second try<.*middle.*<h3>Third try<.*second/s);
  assert.doesNotMatch(sectionOf(text, 'story'), /First try/);
});

test('what a linter found is not called a failed test', (t) => {
  const told = (...failures) => pageOf(t, [twice(1, { failures })]).flights[0].ticket.broken;
  assert.equal(told('lint.black > a.py'), 'What a linter found: black in a.py.');
  assert.equal(told('lint.black > a.py', 'lint.mypy > a.py'), 'Linters found 2 faults, the first: black in a.py.');
  assert.equal(told('lint.black > a.py', 'tests.a > b'), 'The test that failed: b. What a linter found: black in a.py.');
});

test('a refusal by SonarQube makes a story too, in words that fit it', (t) => {
  const repairs = [{ ...REFUSED, refusedBy: 'Dispatcher', reasons: ['The SonarQube gate failed.', 'new_coverage is 12.5, the threshold is 80'] }, ACCEPTED];
  const story = sectionOf(pageOf(t, [twice(1, { repairs })]).text, 'story');
  assert.match(story, /SonarQube refused it: 12\.5% of the new lines are tested and 80% are required\./);
  assert.match(story, /It goes on top of the try before it/);
  assert.doesNotMatch(story, /Reviewer|dishonest/);
});

const NO_TEST = /<p>SonarQube had asked for more tested lines\. This try added no test\.<\/p>/;
const gateOn = (...metrics) => ({ state: 'failed', conditions: metrics.map((metric) => ({ metric, actual: '12.5', threshold: '80', comparator: 'LT' })) });
const UNTESTED = { ...REFUSED, refusedBy: 'Dispatcher', reasons: ['The SonarQube gate failed.', 'new_coverage is 12.5, the threshold is 80'], gate: gateOn('new_coverage') };
const inFile = (path) => patchOf('second').replaceAll('a.py', path);

test('a try that added no test after SonarQube asked for tested lines says so', (t) => {
  const told = (first, last) => sectionOf(pageOf(t, [twice(1, { repairs: [first, { ...ACCEPTED, ...last }] })]).text, 'story').split('<h3>Second try')[1];
  assert.match(told(UNTESTED), NO_TEST);
  assert.match(told({ ...UNTESTED, gate: gateOn('new_violations', 'new_coverage') }), NO_TEST);
  assert.doesNotMatch(told({ ...UNTESTED, gate: gateOn('new_violations') }), NO_TEST);
  assert.doesNotMatch(told(REFUSED), NO_TEST);
  assert.doesNotMatch(told(UNTESTED, { patch: inFile('tests/test_a.py') }), NO_TEST);
  assert.doesNotMatch(told(UNTESTED, { patch: `${patchOf('second')}${inFile('test_b.py')}` }), NO_TEST);
  assert.doesNotMatch(told(UNTESTED, { patch: patchOf('x'.repeat(6000)).slice(0, 6000) }), NO_TEST, 'what was cut off can hold a test');
});

test('the story ends with what a person found in the draft', (t) => {
  const fix = { number: 101, url: 'https://github.com/a/b/pull/101' };
  const told = (drafts, extra = { fix }) => sectionOf(pageOf(t, [twice(1, extra), { id: 'b', number: 2, status: 'landed', fix: { number: 102 } }], drafts).text, 'story');
  const found = (verdict, note) => told([{ number: 101, verdict, note }]);
  assert.match(found('wrong', 'The new function has no test'), /<\/div>\s*<\/div>\s*<p>A person read this draft and calls it wrong: The new function has no test\.<\/p>/);
  assert.match(found('right', ''), /<p>A person read this draft and calls it right\.<\/p>/);
  assert.match(found('unsure', 'Is it used?'), /<p>A person read this draft and is not sure about it: Is it used\?<\/p>/);
  assert.match(found('wrong', '<script>alert(1)</script>'), /calls it wrong: &lt;script&gt;alert\(1\)&lt;\/script&gt;\.</);
  assert.doesNotMatch(found('wrong', 'x'), /Nobody has read|Zebedee/);
  assert.match(told(null), /<p>Nobody has read this draft yet\.<\/p>/);
  assert.match(told([{ number: 102, verdict: 'wrong', note: 'Another one' }]), /<p>Nobody has read this draft yet\.<\/p>/);
  assert.doesNotMatch(told(null, {}), /this draft/, 'a repair that was not published has no draft to read');
});

test('a patch in the story is only text, and neither its lines nor their length are without end', (t) => {
  const patch = `${patchOf(`</pre><script>alert(1)</script>${'x'.repeat(4000)}`)}${'@@ -9 +9 @@\n-a\n+b\n'.repeat(20)}`;
  const { text } = pageOf(t, [twice(1, { repairs: [{ ...REFUSED, patch }, { ...ACCEPTED, patch }] })]);
  const story = sectionOf(text, 'story');
  assert.doesNotMatch(story, /<script|x{200}/);
  assert.equal(story.split('&lt;/pre&gt;&lt;script&gt;').length, 3);
  assert.ok(story.match(/<span class="/g).length <= 28);
  assert.equal(story.match(/more lines in the summary of the night/g).length, 2);
});

test('recorded: the story of the long night is the repair that SonarQube sent back', () => {
  const night = readNights(join(import.meta.dirname, '../runs'), () => {}).find(({ runId }) => runId === LONG_NIGHT);
  const { flight, first } = storyOf(describeNight(night).flights);
  assert.equal(flight.number, 48);
  assert.equal(flight.ticket.isStillUntested, true);
  assert.match(first.reason, /12\.5% of the new lines are tested/);
});

test('the longest finished watch is the front page', (t) => {
  const shift = (command, startedAt, finishedAt) => ({ shift: { command, startedAt, finishedAt, polls: 1 }, results: [] });
  const frontOf = (...shifts) => {
    const runs = mkdtempSync(join(root, 'front '));
    t.after(() => rmSync(runs, { recursive: true, force: true, maxRetries: 5 }));
    shifts.forEach((summary, index) => writeFileSync(join(runs, `n${index + 1}-summary.json`), JSON.stringify(summary)));
    buildSite({ runs, out: join(runs, 'site') });
    return /raw\/(n\d)-summary/.exec(readFileSync(join(runs, 'site', 'index.html'), 'utf8'))[1];
  };
  const long = shift('watch', '2026-12-22T16:00:00Z', '2026-12-22T22:00:00Z');
  const evening = shift('watch', '2026-12-23T14:00:00Z', '2026-12-23T15:00:00Z');
  const open = shift('watch', '2026-12-24T14:00:00Z', null);
  const once = shift('once', '2026-12-20T00:00:00Z', '2026-12-21T00:00:00Z');
  assert.equal(frontOf(long, evening), 'n1');
  assert.equal(frontOf(evening, long), 'n2');
  assert.equal(frontOf(long, evening, open, once), 'n1');
  assert.equal(frontOf(once, open), 'n1', 'an open night never takes the front from a finished one');
  assert.equal(frontOf(open), 'n1');
  assert.equal(frontOf(shift('watch', undefined, '2026-12-25T00:00:00Z'), evening), 'n2', 'a length that nobody knows is not the longest');
});

test('on paper the black box stays folded and says so, and the tries stand one above the other on a phone', () => {
  assert.match(style, /details:not\(\.black-box, details details\)::details-content/);
  assert.match(style, /\.black-box:not\(\[open\]\) \+ \.on-paper \{ display: block; \}/);
  assert.match(style, /@media screen and \(max-width: 700px\) \{\s*\.tries \{ grid-template-columns: minmax\(0, 1fr\); \}/);
});
