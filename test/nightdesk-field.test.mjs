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
import { clock } from '../nightdesk/replay.mjs';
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

const cropsOf = (page) => page.match(/<svg class="crop .*?<\/svg>/gs);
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

/** The box of the button on a phone of `screen` pixels, with its frame, in the units of the narrow picture. */
function buttonOn(screen) {
  const css = readFileSync(join(root, 'site', 'style.css'), 'utf8');
  const narrow = css.slice(css.indexOf('@media screen and (max-width: 56.25rem)'));
  const [, right, topCqw, topRem, width, frame] = /#play \{ left: auto; right: ([\d.]+)%; top: max\(([\d.]+)cqw, ([\d.]+)rem\); width: ([\d.]+)%;[^}]*0 0 0 (\d+)px/.exec(narrow).map(Number);
  const least = Number(/#play \{[^}]*min-height: ([\d.]+)rem/.exec(css)[1]) * 16;
  assert.ok(least >= 44, 'a finger can hit it');
  const unit = 400 / screen;
  const [end, top] = [400 - right * 4, Math.max(topCqw * 4, topRem * 16 * unit)];
  return { left: end - width * 4 - frame * unit, right: end + frame * unit, top: top - frame * unit, bottom: top + (least + frame) * unit };
}

test('on a phone the button covers no sign and no plane that has arrived, with 1, 9 and 42 flights', (t) => {
  const isApart = (a, b) => a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top;
  const mixes = [['landed'], ['holding'], ['diverted'], ['landed', 'holding', 'diverted']];
  for (const size of [1, 9, 42]) {
    for (const mix of mixes) {
      const results = Array.from({ length: size }, (_, index) => ({ id: `a${index}`, number: index + 1, status: mix[index % mix.length], failedChecks: ['x'] }));
      const { page, described } = pageOf(t, results);
      const plates = [...cropsOf(page)[1].matchAll(/class="plate" x="([\d.]+)" y="([\d.]+)" width="([\d.]+)" height="([\d.]+)"/g)].map((match) => match.slice(1).map(Number));
      assert.equal(plates.length, 3);
      const layout = layoutOf('tall', described.flights.map(({ place }) => place));
      const places = ['stack', 'approach', 'gate', 'apron'];
      const spots = places.flatMap((place) => spotsAt(layout, Array.from({ length: size }, (_, index) => ({ place, index }))));
      const covered = [
        ...plates.map(([x, y, width, height]) => ({ left: x, top: y, right: x + width, bottom: y + height })),
        // The fin is 22 above the middle of a plane, the wing 15 below it.
        ...spots.map(({ x, y, scale }) => ({ left: x - 39 * scale, right: x + 39 * scale, top: y - 22 * scale, bottom: y + 15 * scale })),
      ];
      for (const screen of [360, 390, 480]) {
        const button = buttonOn(screen);
        for (const box of covered) assert.ok(isApart(button, box), `${size} ${mix} on ${screen}: ${JSON.stringify([button, box])}`);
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

const luminance = (colour) => colour.map((value) => value / 255)
  .map((value) => (value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4))
  .reduce((sum, value, index) => sum + value * [0.2126, 0.7152, 0.0722][index], 0);
const mix = (from, to, part) => from.map((value, index) => value + (to[index] - value) * part);

/** The colour and the opacity of a gradient of the picture at `part` of its way. */
function gradientOf(svg, id) {
  const [, head, body] = new RegExp(`<\\w+Gradient id="${id}"([^>]*)>(.*?)</\\w+Gradient>`, 's').exec(svg);
  const stops = [...body.matchAll(/offset="([\d.]+)%" stop-color="#(\w{6})" stop-opacity="([\d.]+)"/g)]
    .map(([, offset, hex, opacity]) => ({ at: Number(offset) / 100, colour: [...hex.match(/../g).map((pair) => Number.parseInt(pair, 16)), Number(opacity)] }));
  const colourAt = (part) => {
    const next = stops.findIndex(({ at }) => at >= part);
    if (next < 0) return stops.at(-1).colour;
    if (next === 0) return stops[0].colour;
    const [a, b] = [stops[next - 1], stops[next]];
    return mix(a.colour, b.colour, (part - a.at) / (b.at - a.at));
  };
  return { head, colourAt };
}

/** One night with `size` flights that ended in every way. */
const mixedNight = (t, size) => pageOf(t, Array.from({ length: size }, (_, index) => ({ id: `a${index}`, number: index + 1, status: ['landed', 'holding', 'diverted'][index % 3], failedChecks: ['x'] }))).page;

// Where the white text stands: [right, bottom] in the units of each crop.
const HEADLINE = { wide: [748, 270], tall: [400, 244] };

const cloudPaths = (svg) => [...svg.matchAll(/class="cloud-shadow" d="([^"]*)"/g)].map(([, d]) => d);
const boxAround = (xs, tops) => ({ left: Math.min(...xs), right: Math.max(...xs), top: Math.min(...tops) });

/** The boxes of the small clouds. Each is one closed outline of arcs, so none is higher than its highest point and one radius. */
function flatClouds(svg) {
  return cloudPaths(svg).filter((d) => d.includes('A')).map((d) => {
    assert.match(d, /^M\S+ \S+(?:A[\d.]+ [\d.]+ 0 0 1 \S+ [-\d.]+){5}Z$/, 'one shape with five lobes');
    const [startX, startY] = /^M(\S+) ([-\d.]+)/.exec(d).slice(1).map(Number);
    const arcs = [...d.matchAll(/A([\d.]+) [\d.]+ 0 0 1 (\S+) ([-\d.]+)/g)].map((match) => match.slice(1).map(Number));
    assert.equal(arcs.at(-1)[2], startY, 'its bottom is flat');
    assert.ok(new Set(arcs.map(([r]) => r)).size >= 3, 'the lobes differ');
    const box = boxAround([startX, ...arcs.map(([, x]) => x)], arcs.map(([r, , y]) => y - r));
    return { ...box, bottom: startY };
  });
}

function heapClouds(svg) {
  return cloudPaths(svg).filter((d) => !d.includes('A')).map((d) => {
    const lobes = [...d.matchAll(/M(-?[\d.]+) (-?[\d.]+)a([\d.]+)/g)].map((match) => match.slice(1).map(Number));
    return { ...boxAround(lobes.flatMap(([x, , r]) => [x, x + 2 * r]), lobes.map(([, y, r]) => y - r)), bottom: Infinity };
  });
}

test('no cloud is where planes wait in the sky, with 0, 1 and 60 flights', (t) => {
  for (const size of [0, 1, 60]) {
    cropsOf(mixedNight(t, size)).forEach((svg, index) => {
      const crop = ['wide', 'tall'][index];
      const { sky } = layoutOf(crop, Array.from({ length: size }, (_, turn) => ['gate', 'stack', 'apron'][turn % 3]));
      assert.equal(flatClouds(svg).length, crop === 'wide' ? 3 : 2);
      for (const box of [...flatClouds(svg), ...heapClouds(svg)]) {
        const isAway = box.right <= sky.x || box.left >= sky.x + sky.width || box.bottom <= sky.y || box.top >= sky.y + sky.height;
        assert.ok(isAway, `${crop} with ${size}: ${JSON.stringify(box)}`);
      }
    });
  }
});

test('the white headline can be read on the sky at dawn, and no cloud is behind it, with 0, 1 and 60 flights', (t) => {
  for (const size of [0, 1, 60]) {
    cropsOf(mixedNight(t, size)).forEach((svg, index) => {
      const crop = ['wide', 'tall'][index];
      const [right, bottom] = HEADLINE[crop];
      const [dawn, veil] = ['dawn', 'veil'].map((name) => gradientOf(svg, `${name}-${crop}`));
      const horizon = Number(/y2="([\d.]+)"/.exec(dawn.head)[1]);
      const [x, y, rx, ry] = /translate\((\S+) (\S+)\) scale\((\S+) (\S+)\)/.exec(veil.head).slice(1).map(Number);
      for (let left = 0; left <= right; left += right / 20) {
        for (let top = 0; top <= bottom; top += bottom / 20) {
          const [r, g, b, opacity] = veil.colourAt(Math.hypot((left - x) / rx, (top - y) / ry));
          const sky = mix(dawn.colourAt(top / horizon).slice(0, 3), [r, g, b], opacity);
          const contrast = 1.05 / (luminance(sky) + 0.05);
          assert.ok(contrast >= 4.5, `${crop} with ${size} at ${left}, ${top}: ${contrast}`);
        }
      }
      const clouds = [...svg.matchAll(/class="cloud-shadow" d="([^"]*)"/g)].flatMap(([, d]) => [...d.matchAll(/M(-?[\d.]+) (-?[\d.]+)a([\d.]+) ([\d.]+)/g)]);
      assert.ok(clouds.length >= 30);
      for (const box of flatClouds(svg)) assert.ok(box.left > right || box.right < 0 || box.top > bottom, `${crop} with ${size}: ${JSON.stringify(box)}`);
      for (const [lobe, ...numbers] of clouds) {
        const [start, middle, wide, high] = numbers.map(Number);
        const isAway = start > right || start + 2 * wide < 0.0375 * (crop === 'wide' ? 1600 : 400) || middle - high > bottom;
        assert.ok(isAway, `${crop} with ${size}: ${lobe}`);
      }
    });
  }
});

test('the sky has a dawn and over it a night with a red eye, which the replay fades as one', (t) => {
  for (const size of [0, 1, 60]) {
    const page = mixedNight(t, size);
    for (const svg of cropsOf(page)) {
      assert.equal(svg.match(/data-dark="1" opacity="0"/g).length, 1);
      assert.equal(svg.match(/data-shade="1" opacity="0"/g).length, 1);
      const [dawn, dark] = svg.split('data-dark="1"');
      assert.match(dawn, /class="sun".*class="cloud-shadow".*class="cloud-pink".*class="cloud-white"/s);
      assert.doesNotMatch(dawn, /class="(?:moon|star|comet|cloud-dark)"/);
      assert.equal(dark.match(/class="star"/g).length, 3, 'three sizes');
      assert.match(dark, /class="sparkle".*class="comet".*class="moon".*class="cloud-rim".*class="cloud-dark"/s);
      assert.equal(dawn.match(/cloud-shadow/g).length, dark.match(/cloud-dark/g).length, 'the same clouds by day and by night');
      assert.doesNotMatch(svg, /NaN|undefined|Infinity/);
    }
    const ids = [...page.matchAll(/ id="([^"]+)"/g)].map(([, id]) => id);
    assert.equal(new Set(ids).size, ids.length, 'no id is there twice');
    for (const [, id] of page.matchAll(/url\(#([\w-]+)\)/g)) assert.ok(ids.includes(id), id);
  }
});

test('each plane has three eyes, and the style sheet shows the one of its place', (t) => {
  const css = readFileSync(join(root, 'site', 'style.css'), 'utf8');
  for (const svg of cropsOf(mixedNight(t, 60))) {
    for (const eye of ['eye awake', 'eye asleep', 'eye happy lid']) assert.equal(svg.split(`class="${eye}"`).length, 61, eye);
  }
  assert.match(css, /\n\.plane \.asleep, \.plane \.happy \{ display: none; \}/);
  assert.match(css, /\n\.plane\[data-place="stack"\] \.asleep, \.plane\[data-place="gate"\] \.happy \{ display: inline; \}/);
  assert.match(css, /\n\.plane:is\(\[data-place="stack"\], \[data-place="gate"\]\) \.awake \{ display: none; \}/);
});

test('the questions stand in two columns, and below each other on a phone and on paper', () => {
  const css = readFileSync(join(root, 'site', 'style.css'), 'utf8');
  assert.match(css, /\n\.questions \{ display: grid; grid-template-columns: repeat\(2, minmax\(0, 1fr\)\);/);
  assert.match(css, /@media screen and \(max-width: 56\.25rem\) \{[^@]*\n {2}\.questions \{ grid-template-columns: minmax\(0, 1fr\); \}/);
  const paper = css.split('@media print')[1];
  assert.match(paper, /\n {2}\.questions \{ display: block; \}/);
  assert.match(paper, /\n {2}\.try pre \{ max-height: none; \}/, 'nothing scrolls on paper');
});

test('hostile text is only text in the picture, on the ticket and in the change', (t) => {
  const evil = '</text></svg><script>alert(1)</script>"\u202E';
  const patch = `diff --git a/a b/a\n--- a/a\n+++ b/${evil}\n@@ -1 +1,2 @@\n-${evil}\n+${evil}\n+++ not a header\n`;
  const { page } = pageOf(t, [{ id: evil, number: 7, title: evil, author: evil, status: 'landed', url: 'javascript:alert(1)', failures: [evil], repairs: [{ patch, lines: 3, seconds: 9 }], fix: { number: 8, url: 'javascript:alert(2)' } }]);
  assert.deepEqual(page.match(/<script.*/g), ['<script type="module" src="./gaze.mjs"></script>', '<script type="module" src="./tour.mjs"></script>'], 'without a log there is no player, so any other script would be theirs');
  assert.equal(page.match(/<\/svg>/g).length, 12, 'the eyes, the logo, its signs, the controller, the envelope and the sheet of the other forms, two crops, a pair of eyes for each of three acts, and the head beside the tour');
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
  assert.match(refused, /<dt>Repair time<\/dt><dd>3 min<.*<dt>Attempts<\/dt><dd>2<.*<dt>Lines changed<\/dt><dd>6</s);
  assert.match(refused, /SonarQube <strong data-word="pass">passed/);
});

test('every ticket is a small card that loses nothing', () => {
  const passes = sectionOf(crowd, 'repaired').split('<article ').slice(1);
  assert.ok(passes.every((pass) => pass.includes('<details class="rest">')));
  const [front, folded] = passes[3].split('<details class="rest">');
  assert.match(front, /PR 423<.*Sort invoices/s);
  assert.doesNotMatch(front, /<pre>|class="runs"/);
  assert.match(folded, /By sam\. Landed\..*The test that failed: sorts by due date\..*<pre>.*class="runs".*How the repair was checked.*How we know.*class="stub".*Lines changed.*SonarQube.*Review the fix/s);
});

test('a crowded board shows the ten that changed last, and the whole one is below it', (t) => {
  const replay = sectionOf(crowd, 'replay');
  const [board, whole] = replay.split('<details class="whole-board">');
  const rows = [...board.matchAll(/<tr role="row" data-flight="([^"]+)"( hidden)?>/g)];
  assert.equal(rows.length, 43);
  const shown = rows.filter(([, , hidden]) => !hidden).map(([, id]) => id);
  const lastTurn = (id) => night.moments.findLastIndex(({ flight }) => flight === id);
  const latest = night.flights.map(({ id }) => id).toSorted((a, b) => lastTurn(b) - lastTurn(a)).slice(0, 10);
  assert.deepEqual(new Set(shown), new Set(latest));
  assert.match(board, /10 of 43 flights, the last to change/);
  assert.equal(whole.split('</table>')[0].match(/<th role="rowheader"/g).length, 43);
  const held = (size) => Array.from({ length: size }, (_, index) => ({ id: `a${index}`, number: index + 1, status: 'holding', failedChecks: ['x'] }));
  assert.doesNotMatch(pageOf(t, held(12)).page, /whole-board|<tr[^>]* hidden/);
  const unlogged = pageOf(t, held(13)).page;
  assert.equal(unlogged.match(/<tr[^>]* hidden/g).length, 3);
  assert.match(unlogged, /10 of 13 flights\. The log does not tell which changed last/);
});

test('the headline counts a pull request once, and the sign, the sentence and the headline agree', (t) => {
  const landed = (number) => ({ id: `a${number}`, number, status: 'landed', fix: { number: number + 100 } });
  const diverted = (number) => ({ id: `a${number}`, number, status: 'diverted', why: 'It is odd.' });
  const told = (...results) => pageOf(t, results).described;
  const one = told(landed(1));
  assert.equal(one.headline, '1 red pull request. It is repaired, and the draft waits for your review.');
  assert.match(one.fieldText, /1 draft at the gates waits for your review/);
  assert.equal(told(landed(1), landed(2), landed(3)).headline, '3 red pull requests. All repaired, 3 drafts wait for your review.');
  assert.equal(told(diverted(1)).headline, '1 red pull request. It needs you.');
  assert.equal(told(diverted(1), diverted(2)).headline, '2 red pull requests. All need you.');
  assert.equal(told(landed(1), diverted(2)).headline, '2 red pull requests. 1 repaired, 1 needs you.');
  assert.equal(told({ id: 'a', number: 1, status: 'cleared' }).headline, '1 red pull request. It is repaired.');
  assert.equal(told({ id: 'a', number: 1, status: 'turbulence' }).headline, '1 red pull request. Nobody has to get up for it.');
  assert.equal(told({ id: 'a', number: 1, status: 'cleared' }, { id: 'b', number: 2, status: 'turbulence' }).headline, '2 red pull requests. 1 repaired.');
  assert.equal(told(...[1, 2].map((number) => ({ id: `a${number}`, number, status: 'rebooked' }))).headline, '2 red pull requests. Nobody has to get up for them.');
  const { page } = pageOf(t, [landed(1), landed(2)]);
  assert.match(cropsOf(page)[0], /aria-label="Needs you: 2 drafts to review".*data-count="apron"[^>]*>2<.*class="extra"[^>]*>drafts to review</s);
  assert.match(page, /<h1><span>2&nbsp;red pull requests\.<\/span> <span>All repaired, 2&nbsp;drafts wait/);
});

test('every time on the page is in IST, and it says so', () => {
  assert.match(sectionOf(crowd, 'replay'), /On duty from 22:00:00, until 04:30:00.*All times on this page are IST; the raw log is in UTC/s);
  assert.equal(crowd.match(/UTC/g).length, 1);
});

test('the picture in words is hidden from sight only, and the sample band has the whole width', () => {
  const css = readFileSync(join(root, 'site', 'style.css'), 'utf8');
  assert.match(css, /@media screen \{ figcaption \{[^}]*clip-path/);
  assert.doesNotMatch(css, /figcaption[^}]*display: none/);
  assert.match(css, /\.sample \{ max-width: none;/);
});

test('a pass without numbers, patch or fix PR says so', (t) => {
  const passOf = (result) => sectionOf(pageOf(t, [{ id: 'a', number: 1, status: 'cleared', ...result }]).page, 'repaired');
  const bare = passOf({ repairs: [{}] });
  assert.match(bare, /does not name what was broken.*no patch of this repair.*was not asked.*not recorded.*not recorded.*Not published/s);
  const long = `@@ -0,0 +1,900 @@\n${Array(3000).fill('+').join('\n')}`.slice(0, 6000);
  assert.match(passOf({ failedChecks: ['lint'], repairs: [{ patch: long, lines: 900 }] }), /The check that was red: lint\..*href="\.\/raw\/n1-summary\.json">The rest of the change/s);
  assert.match(passOf({ status: 'landed', gate: { state: 'failed' }, repairs: [{}] }), /data-word="fail">refused/);
});

test('flights that are not at fault stand together under their cause', () => {
  const groups = crowd.split('<section class="stop"').slice(1).map((part) => part.split('</section>')[0]);
  assert.deepEqual(groups.map((part) => part.match(/<li><a href="#flight-/g).length), [17, 5, 2, 3]);
  assert.equal(sectionOf(crowd, 'flights').match(/<details class="card" id=/g).length, 27, 'their cards are in the black box');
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
  const time = clock(restarts[0].kill.at);
  assert.ok(restarts[0].note.includes(`at ${time}`));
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
  assert.match(wrongOf({ event: 'planned', kills: [plannedAt, '<b>', 7] }, { event: 'killed', at: '2026-12-21T18:00:05Z', plannedAt }).text, /1 power cut was planned.*23:30:05\. The watchman pulled the plug as planned\. The log shows no restart/s);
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
