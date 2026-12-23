import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { buildSite } from '../nightdesk/index.mjs';
import { readNights } from '../nightdesk/nights.mjs';
import { describeNight } from '../nightdesk/report.mjs';
import { makeSampleNights, SHAPE, writeArrowShape, writeCrowd } from './fixtures/sample-nights.mjs';

const LONG_NIGHT = '20261222-224152-402f';
let root;

before(() => { root = mkdtempSync(join(tmpdir(), 'night briefing ')); });
after(() => rmSync(root, { recursive: true, force: true, maxRetries: 5 }));

const plain = (markup) => markup.replaceAll(/<[^>]*>/g, '').replaceAll(/\s+/g, ' ').trim();

/** The briefing as a reader sees it: { facts, lines: [[label, text, address]] }. */
function briefingIn(page) {
  const part = /<section class="briefing".*?<\/section>/s.exec(page)[0];
  const lines = [...part.matchAll(/<li class="(?:held|review|needs|doubt)"><a href="([^"]*)"><strong>(.*?)<\/strong> <span class="todo">(.*?)<\/span><\/a><\/li>/g)];
  assert.equal(lines.length, part.split(/<li[ >]/).length - 1, 'each line is one link, all of it');
  return { part, facts: plain(/<p class="facts">(.*?)<\/p>/s.exec(part)[1]), lines: lines.map(([, href, label, text]) => [plain(label), plain(text), href]) };
}

/** The page of one handmade night with its briefing. */
function pageOf(t, results, { shift = {}, drafts, log } = {}) {
  const runs = mkdtempSync(join(root, 'made '));
  t.after(() => rmSync(runs, { recursive: true, force: true, maxRetries: 5 }));
  writeFileSync(join(runs, 'n1-summary.json'), JSON.stringify({ shift: { polls: 1, baseBranch: 'main', ...shift }, results }));
  if (drafts) writeFileSync(join(runs, 'n1-review.json'), JSON.stringify({ by: 'Zebedee', at: '2026-12-25T08:00:00Z', drafts }));
  if (log) writeFileSync(join(runs, 'n1.jsonl'), log);
  buildSite({ runs, out: join(runs, 'site'), warn() {} });
  const page = readFileSync(join(runs, 'site', 'index.html'), 'utf8');
  return { page, ...briefingIn(page) };
}

const pull = (number) => `https://github.com/a/b/pull/${number}`;
const held = (number, extra) => ({ id: `a${number}`, number, status: 'holding', failedChecks: ['lint'], ...extra });
const landed = (number, extra) => ({ id: `a${number}`, number, status: 'landed', failures: ['lint.black > a.py'], fix: { number: number + 100, url: pull(number + 100) }, ...extra });
const diverted = (number, failures = ['a > b']) => ({ id: `a${number}`, number, status: 'diverted', failures });

const patch = 'diff --git a/a.py b/a.py\n--- a/a.py\n+++ b/a.py\n@@ -1 +1 @@\n-old\n+new\n';
const GATE = { state: 'failed', conditions: [{ metric: 'new_coverage', actual: '12.5', threshold: '80', comparator: 'LT' }] };
const SENT_BACK = { attempt: 1, refusedBy: 'Dispatcher', reasons: ['The SonarQube gate failed.'], patch, gate: GATE };
const untested = (number, extra) => landed(number, { repairs: [SENT_BACK, { attempt: 2, refusedBy: null, reasons: [], patch }], gate: { state: 'passed' }, ...extra });

test('recorded: the briefing of the long night', () => {
  const night = readNights(join(import.meta.dirname, '../runs'), () => {}).find(({ runId }) => runId === LONG_NIGHT);
  // The review comes from a person and may be there by now.
  const { facts, lines } = describeNight({ ...night, review: null }).briefing;
  assert.equal(facts, 'Eight hours in the tower. 42 red pull requests checked on $7.04 of fuel, which is model time. Nothing was merged. That part is yours.');
  assert.deepEqual(lines.map(({ number, label, text, href }) => [`${number} ${label}`, text, href]), [
    ['17 not at fault', 'One cause for all of them. Fix it once.', '#theirs'],
    ['9 repairs to review', 'Start with PR 5, which had a failing test.', 'https://github.com/TushxrTxndon/arrow-mirror/pull/32'],
    ['16 need you', 'They come down to 4 questions.', '#needs'],
    ['1 to doubt', 'The fix for PR 48 passed SonarQube, but its new code has no test of its own.', '#story'],
  ]);
});

test('the invented nights have a briefing above the picture, and all its links lead somewhere', async () => {
  const shape = writeArrowShape(join(root, 'shape'));
  const folders = [shape, writeCrowd(join(root, 'crowd')), await makeSampleNights(join(root, 'samples'))];
  for (const [index, runs] of folders.entries()) {
    const out = join(root, `site ${index}`);
    buildSite({ runs: runs ?? join(root, 'crowd'), out, warn() {} });
    const page = readFileSync(join(out, 'index.html'), 'utf8');
    const { lines } = briefingIn(page);
    assert.ok(lines.length > 0);
    assert.ok(page.indexOf('class="skip"') < page.indexOf('class="briefing"') && page.indexOf('class="briefing"') < page.indexOf('<h1>') && page.indexOf('<h1>') < page.indexOf('class="field"'));
    assert.equal(page.split('<h1>').length, 2);
    for (const [, , href] of lines.filter(([, , address]) => address.startsWith('#'))) assert.equal(page.split(` id="${href.slice(1)}"`).length, 2, href);
  }
  const { lines } = describeNight(readNights(shape)[0]).briefing;
  assert.deepEqual(lines.map(({ number }) => number), [SHAPE.held, SHAPE.repaired, SHAPE.needs]);
});

test('a quiet night has no lines, and a cost only when it is recorded', (t) => {
  const quiet = pageOf(t, []);
  assert.equal(quiet.facts, 'No red pull request checked. Nothing was merged.');
  assert.doesNotMatch(quiet.part, /<ul|<a /);
  assert.equal(pageOf(t, [], { shift: { spend: [{ usdMicros: 61_470 }] } }).facts, 'No red pull request checked. $0.06 of fuel, which is model time. Nothing was merged.');
  assert.doesNotMatch(pageOf(t, [], { shift: { spend: [{ usdMicros: 1 }, {}] } }).facts, /\$/);
});

test('a flight without a result was not checked', (t) => {
  const log = `${JSON.stringify({ at: '2026-12-21T18:00:00Z', agent: 'tower', event: 'flight-booked', flight: 'pr9-abc' })}\n`;
  assert.equal(pageOf(t, [], { log }).facts, 'No red pull request checked, 1 not finished. Nothing was merged.');
  assert.equal(pageOf(t, [held(1)], { log }).facts, '1 red pull request checked, 1 not finished. Nothing was merged.');
});

test('the hours in the tower are whole ones from the start and the end of the shift', (t) => {
  const start = Date.parse('2026-12-22T22:00:00Z');
  const told = (minutes, extra) => pageOf(t, [], { shift: { startedAt: new Date(start).toISOString(), finishedAt: new Date(start + minutes * 60_000).toISOString(), ...extra } }).facts.split(' No red')[0];
  assert.equal(told(8 * 60 + 59), 'Eight hours in the tower.');
  assert.equal(told(60), 'One hour in the tower.');
  assert.equal(told(12 * 60), 'Twelve hours in the tower.');
  assert.equal(told(13 * 60), '13 hours in the tower.');
  assert.equal(told(59.9), '59 minutes in the tower.');
  assert.equal(told(1), 'One minute in the tower.');
  const without = 'No red pull request checked. Nothing was merged.';
  for (const [minutes, extra] of [[0.5], [-60], [60, { finishedAt: null }], [60, { startedAt: undefined }], [60, { startedAt: '<b>' }]]) assert.equal(told(minutes, extra), without);
});

test('the merge is left to the reader only when there is a draft to merge', (t) => {
  const spend = [{ usdMicros: 61_470 }];
  assert.equal(pageOf(t, [landed(1)], { shift: { spend } }).facts, '1 red pull request checked on $0.06 of fuel, which is model time. Nothing was merged. That part is yours.');
  assert.equal(pageOf(t, [landed(1)]).facts, '1 red pull request checked. Nothing was merged. That part is yours.');
  assert.equal(pageOf(t, [held(1)]).facts, '1 red pull request checked. Nothing was merged.');
  const log = `${JSON.stringify({ at: '2026-12-21T18:00:00Z', agent: 'tower', event: 'flight-booked', flight: 'pr9-abc' })}\n`;
  assert.equal(pageOf(t, [held(1)], { log, shift: { spend } }).facts, '1 red pull request checked, 1 not finished. $0.06 of fuel, which is model time. Nothing was merged.');
});

test('one cause is claimed only when the record has one', (t) => {
  const told = (...results) => pageOf(t, results).lines;
  const known = { notes: ['Python is gone.'] };
  assert.deepEqual(told(held(1, known), held(2, known)), [['2 not at fault', 'One cause for all of them. Fix it once.', '#theirs']]);
  assert.deepEqual(told(held(1, known))[0].slice(0, 2), ['1 not at fault', 'The cause is not in the pull request. Fix it once.']);
  assert.equal(told(held(1), held(2))[0][1], 'The same checks were red on main too.');
  assert.equal(told(held(1, known), held(2, { notes: ['Another one.'] }))[0][1], 'They fall into 2 groups. Start with the first.');
});

test('the review starts with a failing test, otherwise with the first repair', (t) => {
  const told = (...results) => pageOf(t, results).lines[0];
  assert.deepEqual(told(landed(1), landed(2, { failures: ['a > b', 'a > c'] })), ['2 repairs to review', 'Start with PR 2, which had failing tests.', pull(102)]);
  assert.deepEqual(told(landed(1), landed(2)), ['2 repairs to review', 'Start with PR 1.', pull(101)]);
  assert.deepEqual(told(landed(1)), ['1 repair to review', 'It is for PR 1.', pull(101)]);
  assert.equal(told(landed(1, { fix: { number: 101, url: 'javascript:alert(1)' } }))[2], '#flight-a1', 'without a safe address the ticket is the place');
});

test('a single question is asked at once, and the line in the picture is not repeated', (t) => {
  assert.deepEqual(pageOf(t, [diverted(1)]).lines, [['1 needs you', 'Who is right, the new code or the old test?', '#needs']]);
  const two = pageOf(t, [diverted(1), diverted(2), diverted(3, [])]);
  assert.match(two.page, /class="subline">They come down to 2&nbsp;questions\./);
  assert.deepEqual(two.lines, [['3 need you', 'The first question: Who is right, the new code or the old test?', '#needs']]);
});

test('a fix that SonarQube wanted tested and that added no test is in doubt', (t) => {
  assert.deepEqual(pageOf(t, [untested(1)]).lines[1], ['1 to doubt', 'The fix for PR 1 passed SonarQube, but its new code has no test of its own.', '#story']);
  assert.match(pageOf(t, [untested(1, { gate: { state: 'timeout' } })]).lines[1][1], /has no test of its own, and SonarQube had asked/);
  for (const other of [landed(1), untested(1, { status: 'diverted' })]) assert.doesNotMatch(pageOf(t, [other]).part, /to doubt/);
});

test('what a person says of a draft goes before what Redeye noticed, and stands on the page once', (t) => {
  const read = (number, verdict) => ({ number, verdict, note: 'Look again' });
  const wrong = pageOf(t, [untested(1)], { drafts: [read(101, 'wrong')] });
  assert.deepEqual(wrong.lines[1], ['1 to doubt', 'The fix for PR 1 was read by a person, who calls it wrong.', '#story']);
  assert.doesNotMatch(wrong.page, /A person read the one draft/);
  assert.match(wrong.page, /<details id="review" open>/);
  const several = pageOf(t, [untested(1), landed(2), landed(3)], { drafts: [read(102, 'unsure'), read(103, 'wrong')] });
  assert.deepEqual(several.lines[1], ['3 to doubt', 'Start with the fix for PR 3. It was read by a person, who calls it wrong.', '#flight-a3']);
  assert.match(several.page, /A person read 2 of the 3 drafts/);
  assert.match(pageOf(t, [landed(1)], { drafts: [read(101, 'unsure')] }).lines[1][1], /who is not sure about it\.$/);
  assert.doesNotMatch(pageOf(t, [landed(1)], { drafts: [read(101, 'right')] }).part, /to doubt/);
});

test('the opening is one sheet: the eyes, the headline, the controller, then a panel for each line', (t) => {
  const mixed = [held(1), landed(2), diverted(3), untested(4)];
  for (const [size, results] of [[0, []], [1, [held(1)]], [4, mixed], [1, Array.from({ length: 60 }, (_, index) => held(index + 1))]]) {
    const { page, part, lines } = pageOf(t, results);
    const places = ['class="shot shot-eyes"', 'class="eyes"', 'class="logo"', 'class="kana"', 'id="eyes"', 'class="shot shot-title"', '<h1>', 'class="facts"', 'class="shot shot-girl"', 'class="controller"', 'class="greeting"', ...(size ? ['class="panels"'] : [])]
      .map((text) => part.indexOf(text));
    assert.ok(!places.includes(-1));
    assert.deepEqual(places, places.toSorted((a, b) => a - b));
    assert.equal(part.match(/<svg /g).length, 4);
    assert.equal(lines.length, size);
    assert.equal(part.match(/class="look"/g).length, 2);
    assert.equal(part.match(/class="blip"/g)?.length ?? 0, results.length * 2, 'each flight is a light in both eyes');
    assert.doesNotMatch(part, /NaN|undefined|url\(#(?!eyes-|tc-)/);
    for (const [, id] of part.matchAll(/url\(#([\w-]+)\)/g)) assert.equal(page.split(` id="${id}"`).length, 2, id);
  }
});

test('the eyes have a button that waits for its script, and each sentence of the headline is a line', (t) => {
  const { part } = pageOf(t, [held(1), landed(2)]);
  assert.match(part, /<button type="button" id="eyes" aria-pressed="false" aria-label="Shut the eyes: back to the night" hidden><\/button>/);
  assert.match(readFileSync(join(import.meta.dirname, '../nightdesk/style.css'), 'utf8'), /\n#eyes::before \{ content: "Click the eyes";/);
  assert.match(part, /<h1>(?:<span>[^<]+[.!?]<\/span> ?){2}<\/h1>/);
});

test('every lock of the hair has its own part of the ring, and five strands hang loose', (t) => {
  const { part } = pageOf(t, []);
  const hair = /<g class="hair">.*?<\/g>/s.exec(part)[0];
  const rings = [...hair.matchAll(/class="ring" fill="#4b5aa0" d="([^"]+)"/g)].map(([, d]) => d);
  assert.deepEqual([rings.length, hair.match(/fill="#ff2f4b"/g).length], [12, 12]);
  // Three corners belong to a spike, and one of them is its start.
  for (const d of rings) assert.ok([6, 9].includes(d.match(/L/g).length), 'two or three spikes');
  assert.equal(/class="strands"[^>]* d="([^"]+)"/.exec(hair)[1].match(/M/g).length, 5);
});

test('strange titles, names and branches stay text', (t) => {
  const evil = '"><script>alert(1)</script>';
  const { page, part } = pageOf(t, [held(1, { title: evil }), { ...landed(2), id: evil, number: evil, title: evil }], { shift: { baseBranch: evil } });
  assert.deepEqual(page.match(/<script.*/g), ['<script type="module" src="./gaze.mjs"></script>', '<script type="module" src="./tour.mjs"></script>']);
  assert.match(part, /red on &quot;&gt;&lt;script&gt;/);
});
