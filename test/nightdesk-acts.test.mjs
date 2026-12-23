import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { buildSite } from '../nightdesk/index.mjs';
import { pathAt, startPage } from '../nightdesk/player.mjs';

const LONG_NIGHT = '20261222-224152-402f';
let root;
let real; // the page of the long night
let style;

before(() => {
  root = mkdtempSync(join(tmpdir(), 'night acts '));
  const out = join(root, 'site');
  buildSite({ runs: join(import.meta.dirname, '../runs'), out, warn() {} });
  real = readFileSync(join(out, 'nights', `${LONG_NIGHT}.html`), 'utf8');
  style = readFileSync(join(out, 'style.css'), 'utf8');
});
after(() => rmSync(root, { recursive: true, force: true, maxRetries: 5 }));

function pageOf(t, results) {
  const runs = mkdtempSync(join(root, 'made '));
  t.after(() => rmSync(runs, { recursive: true, force: true, maxRetries: 5 }));
  writeFileSync(join(runs, 'n1-summary.json'), JSON.stringify({ shift: { polls: 1 }, results }));
  buildSite({ runs, out: join(runs, 'site'), warn() {} });
  return readFileSync(join(runs, 'site', 'index.html'), 'utf8');
}

/** The cards of a page, as [number, id, title, line]. */
const cardsOf = (page) => page.split('<div class="act-card">').slice(1).map((text) => {
  const [, number, id, title, line = ''] = /class="act-number">Act (\d)<\/p>\s*<h2 id="(\w+)">([^<]*)<\/h2>(?:\s*<p class="act-line">([^<]*)<\/p>)?/.exec(text);
  return [number, id, title, line];
});

const SONAR = { attempt: 1, refusedBy: 'Dispatcher', reasons: ['The SonarQube gate failed.', 'new_coverage is 12.5, the threshold is 80'] };
const MECHANIC = { attempt: 1, refusedBy: 'Mechanic', reasons: ['a.py: protected path'] };
const NOTHING = { attempt: 1, refusedBy: 'Mechanic', reasons: ['Tirion changed nothing and says: "No."'] };
const ACCEPTED = { attempt: 2, refusedBy: null, reasons: [] };
const flight = (number, status, repairs = []) => ({ id: `a${number}`, number, status, failedChecks: ['x'], repairs });

test('recorded: the acts of the long night count what the record holds', () => {
  assert.deepEqual(cardsOf(real), [
    ['2', 'theirs', 'Not their fault', '17 pilots did nothing wrong. The runway itself was closed.'],
    ['3', 'story', 'Refused at the gate', 'SonarQube refused 4 repairs, our checks 4 more. Tirion went back and tried again.'],
    ['4', 'needs', 'Morning', 'The sun is up. 4 questions are yours.'],
  ]);
});

test('one of each is told in the singular', (t) => {
  assert.deepEqual(cardsOf(pageOf(t, [flight(1, 'holding'), flight(2, 'diverted', [SONAR])])).map(([, , , line]) => line), [
    '1 pilot did nothing wrong. The runway itself was closed.', 'SonarQube refused 1 repair.', 'The sun is up. 1 question is yours.',
  ]);
});

test('what is zero has no sentence, and a night without a repair says so in one line', (t) => {
  const page = pageOf(t, []);
  assert.deepEqual(cardsOf(page), [['2', 'theirs', 'Not their fault', ''], ['3', 'repaired', 'At the gate', ''], ['4', 'needs', 'Morning', 'The sun is up.']]);
  assert.equal(page.split('No repair reached a gate during this night.').length, 2);
  assert.doesNotMatch(page, /Repaired while you slept/);
});

test('the third act is named after what happened, and its tickets are never called refused', (t) => {
  const gateOf = (...results) => {
    const page = pageOf(t, results);
    return [...cardsOf(page)[1].slice(1), page.includes('Repaired while you slept')];
  };
  assert.deepEqual(gateOf(flight(1, 'landed', [ACCEPTED])), ['repaired', 'At the gate', '1 repair reached a gate.', false]);
  assert.deepEqual(gateOf(flight(1, 'diverted', [NOTHING])), ['repaired', 'At the gate', '', false]);
  assert.deepEqual(gateOf(flight(1, 'diverted', [MECHANIC])), ['repaired', 'Refused at the gate', 'Our own checks refused 1 repair.', false]);
  // These patches are not in the record, so there is no story to show.
  assert.deepEqual(gateOf(flight(1, 'landed', [MECHANIC, ACCEPTED])), ['gate', 'Refused at the gate', 'Our own checks refused 1 repair. Tirion went back and tried again.', true]);
});

test('every act has its own eyes, drawn here, and a screen reader does not hear of them', (t) => {
  const crowd = Array.from({ length: 60 }, (_, index) => flight(index + 1, ['landed', 'holding', 'diverted'][index % 3]));
  for (const page of [real, pageOf(t, []), pageOf(t, [flight(1, 'landed')]), pageOf(t, crowd)]) {
    const eyes = page.match(/<svg class="gaze .*?<\/svg>/gs);
    assert.deepEqual(eyes.map((svg) => /gaze gaze-(\w+)" viewBox="0 0 320 130" aria-hidden="true"/.exec(svg)[1]), ['calm', 'sharp', 'happy']);
    for (const svg of eyes.slice(0, 2)) {
      assert.equal(svg.match(/class="gaze-iris"/g).length, 2);
      assert.doesNotMatch(/<clipPath.*?<\/clipPath>/s.exec(svg)[0], /<g/, 'a group in a clip path hides the eye');
    }
    assert.match(eyes[2], /gaze-blush/);
    assert.doesNotMatch(eyes[2], /gaze-iris/, 'the happy eyes are closed');
    assert.doesNotMatch(eyes.join(''), /NaN|undefined| style=|<image/);
    const ids = [...page.matchAll(/ id="([^"]+)"/g)].map(([, id]) => id);
    assert.equal(new Set(ids).size, ids.length);
  }
});

test('the flight path has a named stop for each act and waits for the script', (t) => {
  const path = /<nav class="flight-path" id="flight-path" aria-label="The four acts" hidden>.*?<\/nav>/s.exec(real)[0];
  const stops = [...path.matchAll(/<a href="#([\w-]+)" aria-label="([^"]+)">/g)].map(([, id, name]) => [id, name]);
  assert.deepEqual(stops, [['act-1', 'Act 1: The night'], ['theirs', 'Act 2: Not their fault'], ['story', 'Act 3: Refused at the gate'], ['needs', 'Act 4: Morning']]);
  for (const [id] of stops) assert.equal(real.split(` id="${id}"`).length, 2, id);
  assert.doesNotMatch(pageOf(t, []), /flight-path/, 'a night without the script has none');
  assert.match(style, /\n\.flight-path \{ display: none; \}\n@media screen and \(min-width: 76rem\) \{\n {2}\.flight-path \{ position: fixed;/);
  assert.match(style.split('@media print')[1], /\.gaze, \.flight-path \{ display: none; \}/);
});

test('the plane passes each stop when its act begins', () => {
  const points = [0, 100, 300, 400, 1000];
  assert.deepEqual([0, 50, 100, 200, 300, 400, 700, 1000, 1200].map((y) => pathAt(points, y)), [0, 0.125, 0.25, 0.375, 0.5, 0.75, 0.875, 1, 1]);
  assert.equal(pathAt(points, -20), 0, 'a page that is pulled down');
});

/** A card whose top is at `top`, as far as the script uses it. */
function cardAt(top) {
  const names = new Set();
  const classList = { add: (name) => names.add(name), replace: (from, to) => names.delete(from) && names.add(to) };
  return { names, classList, getBoundingClientRect: () => ({ top }) };
}

/** A page of 4000 with acts at 1000, 2000 and 3000 in a window of 800. */
function open({ still = false } = {}) {
  const [listeners, frames, watched] = [{}, [], new Set()];
  const plane = { style: { setProperty(name, value) { this[name] = value; } } };
  const path = { hidden: true, clientHeight: 400, querySelector: () => plane };
  const cards = [cardAt(500), cardAt(2000), cardAt(3000)];
  const window = {
    scrollY: 0, innerHeight: 800,
    matchMedia: () => ({ matches: still, addEventListener() {} }),
    addEventListener: (name, listener) => { listeners[name] = listener; },
    requestAnimationFrame: (callback) => frames.push(callback),
    IntersectionObserver: class {
      constructor(callback) { window.see = (target) => callback([{ target, isIntersecting: true }], this); }
      observe(target) { watched.add(target); }
      unobserve(target) { watched.delete(target); }
    },
  };
  const acts = [1000, 2000, 3000].map((top) => ({ getBoundingClientRect: () => ({ top: top - window.scrollY }) }));
  const document = {
    documentElement: { scrollHeight: 4000 },
    getElementById: (id) => (id === 'flight-path' ? path : null),
    querySelectorAll: (selector) => ({ '.act': acts, '.act-card': cards })[selector] ?? [],
  };
  startPage(document, window);
  const scroll = (y) => {
    window.scrollY = y;
    listeners.scroll();
    listeners.scroll();
    assert.equal(frames.length, 1, 'one frame, however often the page scrolls');
    frames.shift()();
    return plane.style.transform;
  };
  return { path, plane, cards, watched, window, frames, scroll };
}

test('the plane flies down with the page, and stands still for a reader who wants no motion', () => {
  const page = open();
  assert.equal(page.path.hidden, false);
  page.frames.shift()();
  assert.deepEqual([0, 1600, 3200].map(page.scroll), ['translateY(0px)', 'translateY(200px)', 'translateY(400px)']);
  const still = open({ still: true });
  still.frames.shift()();
  assert.deepEqual([0, 1600].map(still.scroll), ['translateY(400px)', 'translateY(400px)']);
});

test('the nose of the plane points where the reader scrolls, and a tremble does not turn it', () => {
  const page = open();
  page.frames.shift()();
  const noseAt = (y) => {
    page.scroll(y);
    return page.plane.style['--nose'];
  };
  assert.deepEqual([100, 99, 100, 100].map((y) => noseAt(y)), ['0deg', '0deg', '0deg', '0deg'], 'less than 2 px, and a stop');
  assert.deepEqual([98, 99, 98].map((y) => noseAt(y)), ['180deg', '180deg', '180deg']);
  assert.deepEqual([99, 100].map((y) => noseAt(y)), ['180deg', '0deg'], 'small steps add up');
  assert.deepEqual([3200, 3230, 3200].map((y) => noseAt(y)), ['0deg', '0deg', '0deg'], 'the page springs back at its end');
  assert.equal(page.scroll(1600), 'translateY(200px)', 'the turn does not touch the position');
  assert.match(style, /\.path-plane path \{ rotate: var\(--nose, 0deg\);/);
  assert.match(style, /@media screen and \(prefers-reduced-motion: no-preference\) \{\n {2}\.path-plane path \{ transition: rotate \.25s/);
  assert.equal(style.split('transition: rotate').length, 2, 'no transition outside of that');
});

test('a card slides in once when it is seen, and one that is in the window already stands there', () => {
  const { cards, watched, window } = open();
  assert.deepEqual(cards.map(({ names }) => [...names]), [[], ['waiting'], ['waiting']]);
  window.see(cards[1]);
  assert.deepEqual([...cards[1].names], ['arrived']);
  assert.deepEqual([...watched], [cards[2]]);
});
