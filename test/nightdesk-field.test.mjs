import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { readPatch, shortPatch } from '../nightdesk/diff.mjs';
import { buildSite } from '../nightdesk/index.mjs';
import { tellMoments } from '../nightdesk/moments.mjs';
import { readNights } from '../nightdesk/nights.mjs';
import { layoutOf, PLANE, planesAt, spotsAt } from '../nightdesk/places.mjs';
import { describeNight } from '../nightdesk/report.mjs';
import { wavSeconds } from '../nightdesk/voice.mjs';
import { CROWD_ID, writeCrowd } from './fixtures/sample-nights.mjs';

let root;
let crowd; // the page of the crowded night
let night; // and what it is made from
let summary;

before(() => {
  root = mkdtempSync(join(tmpdir(), 'night field '));
  const runs = writeCrowd(join(root, 'runs'));
  buildSite({ runs, out: join(root, 'site') });
  crowd = readFileSync(join(root, 'site', 'index.html'), 'utf8');
  summary = JSON.parse(readFileSync(join(runs, `${CROWD_ID}-summary.json`), 'utf8'));
  night = describeNight(readNights(runs)[0]);
});
after(() => rmSync(root, { recursive: true, force: true, maxRetries: 5 }));

/** The page and the description of one handmade night. */
function pageOf(t, results, { log = '', shift = {}, files = {} } = {}) {
  const runs = mkdtempSync(join(root, 'made '));
  t.after(() => rmSync(runs, { recursive: true, force: true, maxRetries: 5 }));
  writeFileSync(join(runs, 'n1-summary.json'), JSON.stringify({ shift: { polls: 1, ...shift }, results }));
  writeFileSync(join(runs, 'n1.jsonl'), log);
  for (const [name, text] of Object.entries(files)) writeFileSync(join(runs, name), text);
  const warnings = [];
  buildSite({ runs, out: join(runs, 'site'), warn: (text) => warnings.push(text) });
  return { page: readFileSync(join(runs, 'site', 'index.html'), 'utf8'), described: describeNight(readNights(runs, () => {})[0]), warnings };
}

const cropsOf = (page) => page.match(/<svg .*?<\/svg>/gs);
const planesOf = (svg) => [...svg.matchAll(/<a class="plane" data-plane="\d+" data-place="(\w+)" href="#([\w-]+)"/g)].map(([, place, anchor]) => ({ place, anchor }));
const sectionOf = (page, id) => page.split('<section ').find((part) => part.includes(`<h2 id="${id}"`)) ?? '';

/** No plane may cover another one, or leave the picture. */
function assertApart(layout, spots, about) {
  const shown = spots.filter(Boolean);
  shown.forEach((a, index) => {
    assert.ok(a.x - (PLANE.width / 2) * a.scale >= -1 && a.x + (PLANE.width / 2) * a.scale <= layout.width + 1, `${about}: ${a.x} is on the picture`);
    assert.ok(a.y > 0 && a.y < layout.height, about);
    for (const b of shown.slice(index + 1)) {
      const isApart = Math.abs(a.x - b.x) >= 0.94 * PLANE.width * Math.min(a.scale, b.scale) || Math.abs(a.y - b.y) >= 0.9 * PLANE.height * Math.min(a.scale, b.scale);
      assert.ok(isApart, `${about}: ${JSON.stringify([a, b])}`);
    }
  });
}

test('each flight has one plane in each crop, at the place of its verdict, and it leads to its card', () => {
  const crops = cropsOf(crowd);
  assert.equal(crops.length, 2);
  const placeOf = { landed: 'gate', holding: 'stack', turbulence: 'stack', diverted: 'apron' };
  const wanted = summary.results.map(({ id, status }) => `flight-${id} ${placeOf[status]}`).sort((a, b) => a.localeCompare(b));
  for (const crop of crops) {
    const planes = planesOf(crop);
    assert.deepEqual(planes.map(({ anchor, place }) => `${anchor} ${place}`).sort((a, b) => a.localeCompare(b)), wanted);
    for (const { anchor } of planes) assert.equal(crowd.split(` id="${anchor}"`).length, 2, anchor);
  }
  assert.match(crops[0], /aria-label="Repaired 8".*aria-label="Not at fault 24, and 3 undecided".*aria-label="Needs you 8, and 8 drafts to review"/s);
  assert.match(crowd, /<figcaption id="field-text">.*8 planes at the gates.*27 planes circling.*24 of them not at fault.*8 planes on the near apron/);
  assert.match(crowd, /<meta property="og:title" content="Sample: 43 red pull requests\. 24 were never at fault\.">/);
  assert.match(crowd, /<meta property="og:description" content="[^"]*Repaired: 8\. Not at fault: 24 and 3 undecided\. Needs you: 8 /);
});

test('a status that is new here and an unfinished flight stand where a person looks', (t) => {
  const { page } = pageOf(t, [{ id: 'a', number: 1, status: 'parked' }, { id: 'b', number: 2, status: 'cleared' }, { id: 'c', number: 3, status: 'rebooked' }, { id: '?', number: '<b>', status: null }]);
  assert.deepEqual(planesOf(cropsOf(page)[0]).map(({ place }) => place), ['apron', 'gate', 'stack', 'apron']);
  assert.match(cropsOf(page)[0], />\?<\/text>/, 'no number is made up');
});

test('from 1 to 60 planes no two stand on one spot, wherever they all are', () => {
  for (const size of [1, 2, 7, 20, 45, 60]) {
    for (const crop of ['wide', 'tall']) {
      for (const place of ['gate', 'stack', 'apron']) {
        const layout = layoutOf(crop, Array(size).fill(place));
        assertApart(layout, spotsAt(layout, Array.from({ length: size }, (_, index) => ({ place, index }))), `${size} ${place} ${crop}`);
      }
    }
  }
});

test('with 45 planes the numbers stay large enough on the narrowest screen of each crop', () => {
  // [crop, the narrowest screen that shows it, its width in the picture]
  for (const [crop, screen, width] of [['wide', 900, 1600], ['tall', 360, 400]]) {
    for (const place of ['gate', 'stack', 'apron']) {
      const layout = layoutOf(crop, Array(45).fill(place));
      const [{ scale }] = spotsAt(layout, Array.from({ length: 45 }, (_, index) => ({ place, index })));
      assert.ok((20 * scale * screen) / width >= 11, `${crop} ${place}: ${(20 * scale * screen) / width} px`);
    }
  }
});

test('no two planes meet at any moment of a crowded night, and the last one is what the build drew', () => {
  const { moments, flights } = night;
  const ends = flights.map(({ id, place, tone }) => [id, place, tone]);
  const layouts = ['wide', 'tall'].map((crop) => layoutOf(crop, ends.map(([, place]) => place)));
  const seen = new Set();
  for (const { cue } of moments) {
    const planes = planesAt(moments, cue, ends);
    for (const plane of planes) if (plane) seen.add(plane.place);
    for (const layout of layouts) assertApart(layout, spotsAt(layout, planes), `${layout.crop} at ${cue}`);
  }
  assert.deepEqual([...seen].sort((a, b) => a.localeCompare(b)), ['approach', 'apron', 'gate', 'stack', 'work']);
  assert.equal(planesAt(moments, 0, ends).filter(Boolean).length, 0);
  assert.equal(planesAt(moments, moments.at(-1).cue, ends).filter(Boolean).length, 43);
});

test('several planes that are worked on keep their distance on the runway', () => {
  const layout = layoutOf('wide', Array(6).fill('gate'));
  const spots = spotsAt(layout, [0.5, 0.5, 1, 0, 0.99, 0.01].map((part) => ({ place: 'work', part })));
  assertApart(layout, spots, 'runway');
  assert.ok(spots[2].x < spots[0].x && spots[0].x < spots[3].x, 'the one that is nearly done is nearest to the tower');
});

test('hostile text is only text in the picture, on the ticket and in the change', (t) => {
  const evil = '</text></svg><script>alert(1)</script>"\u202E';
  const patch = `diff --git a/a b/a\n--- a/a\n+++ b/${evil}\n@@ -1 +1,2 @@\n-${evil}\n+${evil}\n+++ not a header\n`;
  const { page } = pageOf(t, [{ id: evil, number: 7, title: evil, author: evil, status: 'landed', url: 'javascript:alert(1)', failures: [evil], repairs: [{ patch, lines: 3, seconds: 9 }], fix: { number: 8, url: 'javascript:alert(2)' } }]);
  assert.doesNotMatch(page, /<script/, 'without a log there is no player, so any script would be theirs');
  assert.equal(page.match(/<\/svg>/g).length, 2);
  assert.doesNotMatch(page, /href="javascript|\u202E|Review the fix/);
  const ticket = sectionOf(page, 'repaired');
  assert.ok(ticket.includes('<span class="removed">-&lt;/text&gt;&lt;/svg&gt;&lt;script&gt;alert(1)&lt;/script&gt;&quot;[U+202E]</span>'));
  assert.ok(ticket.includes('<span class="added">+++ not a header</span>'));
  assert.match(crowd, /PR 470: &lt;\/text&gt;&lt;\/svg&gt;&lt;script&gt;alert\(1\)/);
});

test('content of a change is never taken for a header', () => {
  const patch = 'diff --git a/x b/x\nindex 1..2 100644\n--- a/x\n+++ b/x\n@@ -1,2 +1 @@\n--- old\n-@@ -9 +9 @@\n+new\n\\ No newline at end of file\n@@ odd';
  assert.deepEqual(readPatch(patch).map(({ kind }) => kind), ['header', 'header', 'header', 'file', 'place', 'removed', 'removed', 'added', 'same', 'place']);
  assert.deepEqual(shortPatch(patch).lines[0], { kind: 'file', line: 'x' });
  const { lines, rest } = shortPatch(`${patch.split('\n').slice(0, 4).join('\n')}\n@@ -0,0 +1,30 @@\n${Array(30).fill('+a').join('\n')}`);
  assert.deepEqual([lines.length, rest], [14, 18]);
});

test('the invented announcement is not passed off as the words of a model', () => {
  assert.match(sectionOf(crowd, 'handover'), /sample announcement.*does not say who wrote this/s);
});

test('a boarding pass has the change, the numbers of its repairs and one button', () => {
  const passes = sectionOf(crowd, 'repaired').split('<article ').slice(1);
  assert.equal(passes.length, 8);
  for (const pass of passes) assert.equal(pass.match(/class="button"/g).length, 1);
  const passFor = (number) => passes.find((pass) => pass.includes(`id="flight-pr${number}-`));
  assert.match(passFor(415), /<a href="https:\/\/github\.com\/example\/invented\/pull\/615">5 more lines in Fix PR 615<\/a>/);
  assert.match(passFor(412), /base <strong>passed.*PR <strong>failed.*again <strong>failed.*repaired <strong>passed/s);
  const refused = passFor(423);
  assert.match(refused, /Repair 1 had to go around\..*new_coverage/s);
  assert.match(refused, /<dt>Lines changed<\/dt><dd>6<.*<dt>Repair time<\/dt><dd>3 min<.*<dt>Attempts<\/dt><dd>2</s);
  assert.match(refused, /SonarQube <strong data-word="pass">passed/);
});

test('a pass without numbers, patch or fix PR says so', (t) => {
  const passOf = (result) => sectionOf(pageOf(t, [{ id: 'a', number: 1, status: 'cleared', ...result }]).page, 'repaired');
  const bare = passOf({ repairs: [{}] });
  assert.match(bare, /does not name what was broken.*no patch of this repair.*was not asked.*not recorded.*not recorded.*Not published/s);
  const long = `@@ -0,0 +1,900 @@\n${Array(3000).fill('+').join('\n')}`.slice(0, 6000);
  assert.match(passOf({ failedChecks: ['lint'], repairs: [{ patch: long, lines: 900 }] }), /Red when it came in: lint\..*href="\.\/raw\/n1-summary\.json">The rest of the change/s);
  assert.match(passOf({ status: 'landed', gate: { state: 'failed' }, repairs: [{}] }), /data-word="fail">refused/);
});

test('flights that are not at fault stand together under their cause', () => {
  const groups = crowd.split('<section class="stop"').slice(1).map((part) => part.split('</section>')[0]);
  assert.deepEqual(groups.map((part) => part.match(/<details class="card" id=/g).length), [17, 5, 2, 3]);
  assert.match(groups[0], /GitHub said:.*&#39;3\.8&#39;/s);
  assert.match(groups[1], /The record has no cause/);
});

test('every superlative is in the record and leads to its flight', () => {
  const landed = summary.results.filter(({ status }) => status === 'landed');
  const linesOf = ({ repairs }) => repairs.reduce((sum, { lines }) => sum + lines, 0);
  const secondsOf = ({ repairs }) => repairs.reduce((sum, { seconds }) => sum + seconds, 0);
  const least = (valueOf) => landed.toSorted((a, b) => valueOf(a) - valueOf(b))[0].id;
  const told = Object.fromEntries(night.records.map(({ title, flight, value }) => [title, `${flight.id} ${value}`]));
  assert.equal(told['Smallest repair'], `${least(linesOf)} 2 lines`);
  assert.equal(told['Fastest repair'], `${least(secondsOf)} 15 s`);
  assert.equal(told['Most go-arounds'], `${summary.results.find(({ repairs }) => repairs.length === 2).id} 2 attempts`);
  assert.match(told['Widest trouble'], /17 flights$/);
  assert.equal(night.records.length, 5);
  assert.equal(sectionOf(crowd, 'records').match(/<a href="#flight-/g).length, 5);
});

test('nothing is compared with itself, and a tie has no winner', (t) => {
  const repaired = (number, lines, seconds) => ({ id: `a${number}`, number, status: 'landed', repairs: [{ lines, seconds }] });
  const titles = (results, extra) => pageOf(t, results, extra).described.records.map(({ title }) => title);
  assert.deepEqual(titles([repaired(1, 2, 3), repaired(2, 4, 5)]), []);
  assert.deepEqual(titles([repaired(1, 2, 9), repaired(2, 2, 5), repaired(3, 4, 6)]), ['Fastest repair']);
  const at = (minute, event, flight) => JSON.stringify({ at: new Date(minute * 60_000 + 1e12).toISOString(), agent: 'tower', event, flight });
  const log = [
    at(0, 'flight-booked', 'a1'), at(0, 'flight-booked', 'a2'), at(0, 'flight-booked', 'a3'), at(1, 'flight-start', 'a1'), at(9, 'shift-resume'), at(10, 'flight-start', 'a2'), at(30, 'flight-start', 'a3'),
    at(32, 'shift-resume'),
  ].join('\n');
  const { described } = pageOf(t, [repaired(1), repaired(2), repaired(3)], { log });
  assert.deepEqual(described.records.map(({ title, value, flight }) => [title, value, flight.id]), [['Longest wait', '30 min', 'a3'], ['Shortest power cut', '2 min', 'a1']]);
});

test('a night without repairs says so and gives no prizes', (t) => {
  const { page } = pageOf(t, [{ id: 'a', number: 1, status: 'diverted', why: 'It is odd.' }]);
  assert.match(sectionOf(page, 'repaired'), /No repair reached a gate/);
  assert.doesNotMatch(page, /class="pass"|id="records"/);
  assert.match(cropsOf(page)[0], /aria-label="Repaired 0"/);
  const { page: empty } = pageOf(t, []);
  assert.match(empty, /<figcaption id="field-text">[^<]*no plane at the gates/);
  assert.equal(cropsOf(empty).length, 2);
});

test('a planned kill is told as planned, with its times, and another one is not', () => {
  const restarts = night.moments.filter(({ trouble }) => trouble === 'restart');
  assert.deepEqual(restarts.map(({ note }) => note.startsWith('Planned power cut.')), [true, true, false]);
  const time = new Date(restarts[0].kill.at).toISOString().slice(11, 19);
  assert.ok(restarts[0].note.includes(`at ${time} UTC`));
  for (const id of ['replay', 'wrong']) assert.match(sectionOf(crowd, id), new RegExp(`2 power cuts were planned.*pulled the plug at ${time} and`, 's'));
  assert.match(sectionOf(crowd, 'record'), /-watchman\.jsonl">The diary of the watchman/);
  assert.doesNotMatch(tellMoments([{ at: '2026-12-21T18:00:00Z', event: 'shift-resume' }])[0].note, /Planned/);
});

test('the diary of the watchman is believed only as far as it goes', (t) => {
  const wrongOf = (...lines) => {
    const { page, warnings } = pageOf(t, [], { files: { 'n1-watchman.jsonl': lines.map((line) => (typeof line === 'string' ? line : JSON.stringify(line))).join('\n') + '\n' } });
    return { text: sectionOf(page, 'wrong'), warnings };
  };
  const plannedAt = '2026-12-21T18:00:00.000Z';
  assert.match(wrongOf({ event: 'planned', kills: [plannedAt, '<b>', 7] }, { event: 'killed', at: '2026-12-21T18:00:05Z', plannedAt }).text, /1 power cut was planned.*18:00:05 UTC\. The watchman pulled the plug as planned\. The log shows no restart/s);
  assert.match(wrongOf({ event: 'skipped', kills: 2, why: '<i>too late</i>' }).text, /did not pull the plug\. 2 planned cuts did not happen: &lt;i&gt;too late/);
  assert.match(wrongOf({ event: 'planned', kills: [plannedAt] }, { event: 'skipped', plannedAt, why: 'no step was running any more' }).text, /1 planned cut did not happen: no step/);
  assert.doesNotMatch(wrongOf({ event: 'started' }, { event: 'killed', at: 'x' }).text, /watchman/);
  const damaged = wrongOf('{"a"', '{}');
  assert.doesNotMatch(damaged.text, /watchman/);
  assert.equal(damaged.warnings.length, 1);
});

test('two flights whose ids look the same still have a card each', (t) => {
  const { page } = pageOf(t, [{ id: 'a/b', number: 1, status: 'landed' }, { id: 'a b', number: 2, status: 'holding', failedChecks: ['x'] }]);
  for (const id of ['flight-a-b', 'flight-a-b--2']) assert.equal(page.split(` id="${id}"`).length, 2, id);
});

test('the length of a recording is read from the file, and never guessed', (t) => {
  const wav = Buffer.alloc(44 + 16_000);
  wav.write('RIFF', 0, 'latin1');
  wav.write('WAVEfmt ', 8, 'latin1');
  wav.writeUInt32LE(16, 16);
  wav.writeUInt32LE(8000, 28);
  wav.write('data', 36, 'latin1');
  wav.writeUInt32LE(16_000, 40);
  assert.equal(wavSeconds(wav), 2);
  assert.equal(wavSeconds(Buffer.from('RIFF')), null);
  assert.match(pageOf(t, [], { files: { 'n1-handover.wav': wav } }).page, /<button type="button" id="listen" hidden>.*Length 0:02/s);
});
