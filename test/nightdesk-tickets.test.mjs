import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { buildSite } from '../nightdesk/index.mjs';

// What the top of the report got to be read with more pleasure: the voice in the briefing, and the two tickets side by side.

const RUNS = join(import.meta.dirname, '../runs');
const LONG_NIGHT = '20261222-224152-402f';
let root;
let real; // the page of the long night
let style;

before(() => {
  root = mkdtempSync(join(tmpdir(), 'night tickets '));
  const out = join(root, 'site');
  buildSite({ runs: RUNS, out, warn() {} });
  real = readFileSync(join(out, 'nights', `${LONG_NIGHT}.html`), 'utf8');
  style = readFileSync(join(out, 'style.css'), 'utf8');
});
after(() => rmSync(root, { recursive: true, force: true, maxRetries: 5 }));

const plain = (markup) => markup.replaceAll(/<[^>]*>/g, ' ').replaceAll('&#39;', "'").replaceAll(/\s+/g, ' ').trim();

/** The page of one handmade night. */
function pageOf(t, results, { drafts, files = {} } = {}) {
  const runs = mkdtempSync(join(root, 'made '));
  t.after(() => rmSync(runs, { recursive: true, force: true, maxRetries: 5 }));
  writeFileSync(join(runs, 'n1-summary.json'), JSON.stringify({ shift: { polls: 1, baseBranch: 'main' }, results }));
  if (drafts) writeFileSync(join(runs, 'n1-review.json'), JSON.stringify({ by: 'Zebedee', at: '2026-12-25T08:00:00Z', drafts }));
  for (const [name, content] of Object.entries(files)) writeFileSync(join(runs, name), content);
  buildSite({ runs, out: join(runs, 'site'), warn() {} });
  return readFileSync(join(runs, 'site', 'index.html'), 'utf8');
}

const voiceOf = (page) => /<div class="voice">.*?<\/div>/s.exec(page)?.[0];

test('recorded: the briefing plays the announcement, beside a line of its own words', () => {
  const voice = voiceOf(real);
  assert.match(voice, /<a class="button" id="hear" href="#handover">Play the announcement, 34 seconds<\/a>/, 'without the script it is a link');
  assert.match(voice, /<q>This is not the pilots&#39; fault\.<\/q>/);
  const places = ['<h1>', 'Eight hours in the tower', 'class="greeting"', 'class="voice"', 'class="todo"', 'class="field"'].map((text) => real.indexOf(text));
  assert.deepEqual(places, places.toSorted((a, b) => a - b));
  assert.equal(real.split('<audio').length, 2);
  assert.match(real, /<audio [^>]*preload="none"/);
});

test('the line is quoted only when it was said, and without a recording there is no button', (t) => {
  const wav = { 'n1-handover.wav': 'RIFF' };
  const said = (text) => voiceOf(pageOf(t, [], { files: { ...wav, 'n1-handover.txt': text } }));
  assert.match(said("Good morning. This is not the pilot's fault. Bye."), /<q>This is not the pilot&#39;s fault\.<\/q>/);
  assert.doesNotMatch(said('Good morning.'), /<q>/);
  assert.match(said('Good morning.'), />Play the announcement<\/a>/, 'a length that nobody knows is not told');
  assert.doesNotMatch(voiceOf(pageOf(t, [], { files: wav })), /<q>/);
  const silent = pageOf(t, [], { files: { 'n1-handover.txt': "This is not the pilots' fault." } });
  assert.doesNotMatch(silent, /class="voice"|id="hear"|<q>/);
});

test('the button is large enough for a finger and is not printed', () => {
  assert.match(style, /\n\.voice \.button \{[^}]*min-height: 2\.75rem;/);
  assert.match(style.split('@media print')[1], /\.voice[^{]*\{ display: none; \}/);
});

/** The two tickets as a reader sees them: [{ id, words, facts, url }], or an empty list. */
function ticketsIn(page) {
  const part = /<div class="picks">.*?<p class="motto">/s.exec(page)?.[0] ?? '';
  return part.split('<div class="pass pick"').slice(1).map((ticket) => ({
    words: plain(`<div${ticket}`),
    names: [...ticket.matchAll(/<dt>(.*?)<\/dt>/g)].map(([, name]) => name),
    facts: [...ticket.matchAll(/<dd>(.*?)<\/dd>/g)].map(([, fact]) => plain(fact)),
    url: /<a class="button" href="([^"]*)"/.exec(ticket)[1],
  }));
}

test('recorded: the repair to start with and the one to doubt stand side by side', () => {
  const [trust, doubt, ...others] = ticketsIn(real);
  assert.equal(others.length, 0);
  assert.match(trust.words, /^Read this first PR 5 Had failed/);
  assert.match(doubt.words, /^Doubt this one PR 48 Had failed/);
  assert.deepEqual(trust.names, doubt.names);
  const TESTS = '1,977 tests passed twice. The repair has no test of its own.';
  assert.deepEqual(trust.facts, ['1 test, 1 linter finding', '1', 'SonarQube passed', TESTS]);
  assert.deepEqual(doubt.facts, ['3 linter findings', '2', 'SonarQube passed after 1 refusal', TESTS]);
  assert.ok(real.includes('passed</strong> after 1 refusal<'));
  assert.match(trust.words, /The test that failed passes in this draft\. Nobody has read it yet\./);
  assert.match(doubt.words, /SonarQube had asked for more tested lines, and no test was added\./);
  assert.deepEqual([trust.url, doubt.url], ['https://github.com/TushxrTxndon/arrow-mirror/pull/32', 'https://github.com/TushxrTxndon/arrow-mirror/pull/49']);
  assert.equal(real.split('A green gate is not a review.').length, 2);
  assert.ok(real.indexOf('id="repaired"') < real.indexOf('class="picks"') && real.indexOf('class="picks"') < real.indexOf('class="passes"'));
  assert.doesNotMatch(/<div class="picks">.*?<p class="motto">/s.exec(real)[0], /<pre|approved/);
});

const patch = 'diff --git a/a.py b/a.py\n--- a/a.py\n+++ b/a.py\n@@ -1 +1 @@\n-old\n+new\n';
const GATE = { state: 'failed', conditions: [{ metric: 'new_coverage', actual: '12.5', threshold: '80', comparator: 'LT' }] };
const SENT_BACK = { attempt: 1, refusedBy: 'Dispatcher', reasons: ['The SonarQube gate failed.'], patch, gate: GATE };
const landed = (number, extra) => ({
  id: `a${number}`, number, status: 'landed', failures: ['lint.black > a.py'], fix: { number: number + 100, url: `https://github.com/a/b/pull/${number + 100}` }, ...extra,
});
const untested = (number, extra) => landed(number, { repairs: [SENT_BACK, { attempt: 2, refusedBy: null, reasons: [], patch }], gate: { state: 'passed' }, ...extra });

test('there are two tickets or none', (t) => {
  assert.equal(ticketsIn(pageOf(t, [landed(1), untested(2)])).length, 2);
  for (const results of [[], [landed(1), landed(2)], [untested(1)], [{ id: 'a', number: 1, status: 'diverted' }]]) {
    assert.doesNotMatch(pageOf(t, results), /class="picks"|green gate/);
  }
  const both = [untested(1, { failures: ['a > b'] }), untested(2)];
  assert.doesNotMatch(pageOf(t, both), /class="picks"/, 'a repair in doubt is never the one to trust');
});

test('a ticket says only what the record knows', (t) => {
  const [trust] = ticketsIn(pageOf(t, [landed(1, { failures: [], failedChecks: ['x', 'y'] }), untested(2)]));
  assert.deepEqual(trust.facts, ['2 checks', 'not recorded', 'SonarQube was not asked', 'not checked']);
  assert.match(trust.words, /Nobody has read it yet\./);
  assert.doesNotMatch(trust.words, /passes in this draft/);
  const [unnamed] = ticketsIn(pageOf(t, [landed(1, { failures: [] }), untested(2)]));
  assert.equal(unnamed.facts[0], 'not recorded');
});

test('a repair without a recorded draft has a ticket that claims neither tests nor a reader', (t) => {
  const [first] = ticketsIn(pageOf(t, [landed(1, { fix: undefined }), untested(2)]));
  assert.equal(first.facts[3], 'not checked');
  assert.doesNotMatch(first.words, /read it|in this draft/);
  assert.equal(first.url, '#flight-a1');
});

test('a test of its own is told when the record names it, and several failed tests are counted', (t) => {
  const sha = 'f'.repeat(40);
  const repairs = [{ attempt: 1, refusedBy: null, reasons: [], patch: patch.replaceAll('a.py', 'tests/test_a.py'), commit: sha }];
  const told = (newTest) => ticketsIn(pageOf(t, [
    landed(1, { failures: ['a > b', 'a > c'], repairs, fix: { number: 101, url: 'https://github.com/a/b/pull/101', sha, newTest }, ran: 7, proofs: 2, stillRed: [] }), untested(2),
  ]))[0];
  assert.match(told('tests/test_a.py').facts[3], /^7 tests passed twice\. The repair has a test of its own\.$/);
  assert.match(told('tests/test_a.py').words, /The tests that failed pass in this draft\./);
  assert.doesNotMatch(told(undefined).facts[3], /of its own/, 'a changed test file need not hold a new test');
});

test('what a person said about the two drafts is on their tickets', (t) => {
  const told = (...drafts) => ticketsIn(pageOf(t, [landed(1), landed(2)], { drafts }));
  const read = (number, verdict) => ({ number, verdict, note: '' });
  const [trust, doubt] = told(read(101, 'right'), read(102, 'wrong'));
  assert.match(trust.words, /A person read it and calls it right\./);
  assert.doesNotMatch(trust.words, /Nobody/);
  assert.match(doubt.words, /A person read it and calls it wrong\./);
  assert.match(told(read(102, 'unsure'))[1].words, /A person read it and is not sure about it\./);
});

test('strange names on the tickets stay text, and a draft without a safe address leads to its boarding pass', (t) => {
  const evil = '"><script>alert(1)</script>';
  const page = pageOf(t, [landed(1, { failures: [evil], title: evil, fix: { number: evil, url: 'javascript:alert(1)' } }), untested(2, { number: evil })]);
  assert.doesNotMatch(page, /href="javascript/);
  assert.deepEqual(page.match(/<script.*/g), ['<script type="module" src="./gaze.mjs"></script>', '<script type="module" src="./tour.mjs"></script>']);
  const [trust] = ticketsIn(page);
  assert.equal(trust.url, '#flight-a1');
});

test('the tickets stand one below the other on a phone', () => {
  assert.match(style, /\n\.picks \{ display: grid; grid-template-columns: repeat\(2, minmax\(0, 1fr\)\);/);
  assert.match(style, /@media screen and \(max-width: 40rem\) \{[^@]*\.passes, \.picks \{ grid-template-columns: minmax\(0, 1fr\);/);
});
