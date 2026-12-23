import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { buildSite } from '../nightdesk/index.mjs';
import { frameFor, scrollFor, startTour } from '../nightdesk/tour.mjs';

let root;
before(() => { root = mkdtempSync(join(tmpdir(), 'night tour ')); });
after(() => rmSync(root, { recursive: true, force: true, maxRetries: 5 }));

// The stops, as the build writes them

function pageOf(t, results, files = {}) {
  const runs = mkdtempSync(join(root, 'made '));
  t.after(() => rmSync(runs, { recursive: true, force: true, maxRetries: 5 }));
  writeFileSync(join(runs, 'n1-summary.json'), JSON.stringify({ shift: { polls: 1, baseBranch: 'main' }, results }));
  for (const [name, text] of Object.entries(files)) writeFileSync(join(runs, name), text);
  buildSite({ runs, out: join(runs, 'site'), warn() {} });
  assert.ok(existsSync(join(runs, 'site', 'tour.mjs')));
  return readFileSync(join(runs, 'site', 'index.html'), 'utf8');
}

const plain = (markup) => markup.replaceAll(/<[^>]*>/g, ' ').replaceAll(/\s+/g, ' ').trim();
const tourOf = (page) => /<ol id="tour" hidden>(.*?)<\/ol>/s.exec(page)[1];
const stopsOf = (page) => tourOf(page).split('<li ').slice(1).map((item) => ({
  target: /data-target="([^"]*)"/.exec(item)[1], isReplay: item.includes(' data-replay'), title: /class="guide-title">(.*?)<\/p>/.exec(item)[1],
  text: plain(/<\/p>\s*<p>(.*?)<\/p>/s.exec(item)[1]), links: [...item.matchAll(/href="([^"]*)"/g)].map(([, href]) => href),
}));

const patch = 'diff --git a/a.py b/a.py\n--- a/a.py\n+++ b/a.py\n@@ -1 +1 @@\n-old\n+new\n';
const held = (number, extra) => ({ id: `a${number}`, number, status: 'holding', failedChecks: ['lint'], ...extra });
const diverted = (number) => ({ id: `a${number}`, number, status: 'diverted', failures: ['a > b'] });
const landed = (number, refusedBy) => ({
  id: `a${number}`, number, status: 'landed', failures: ['a > b'], fix: { number: number + 100, url: `https://github.com/a/b/pull/${number + 100}` },
  repairs: [{ attempt: 1, refusedBy, reasons: ['The SonarQube gate failed.'], patch }, { attempt: 2, refusedBy: null, reasons: [], patch }],
});
const LOG = `${JSON.stringify({ at: '2026-12-21T18:00:00Z', agent: 'tower', event: 'flight-booked', flight: 'a1' })}\n`;

test('the five stops are counted from the record', (t) => {
  const blackbox = JSON.stringify({ runId: 'n1', checkedAt: '2026-12-23T02:40:00.000Z', requests: { github: 25, sonar: 2 }, counts: { confirmed: 14, contradicted: 1, 'not checked': 2 } });
  const page = pageOf(t, [held(1, { notes: ['Python is gone.'] }), diverted(2), landed(3, 'Dispatcher')], { 'n1.jsonl': LOG, 'n1-blackbox.json': blackbox });
  const stops = stopsOf(page);
  assert.deepEqual(stops.map(({ target, title }) => [target, title]), [
    ['.stage', '3 red pull requests'], ['#stop', 'Not their fault'], ['#story', 'Refused at the gate'], ['#needs', 'Your turn'], ['#record', 'Do not take our word for it'],
  ]);
  assert.deepEqual(stops.map(({ isReplay }) => isReplay), [true, false, false, false, false]);
  assert.match(stops[0].text, /A sleeping one is not at fault\. A smiling one is repaired\. One that is wide awake needs a person\./);
  assert.equal(stops[1].text, '1 pull request was red for a reason from outside. GitHub said: Python is gone.');
  assert.equal(stops[2].text, 'SonarQube refused the first try for PR 3. Tirion tried again, and that try passed the checks.');
  assert.deepEqual(stops[2].links, ['https://github.com/a/b/pull/103']);
  assert.equal(stops[3].text, '1 question and 1 draft wait for a person. The first question: Who is right, the new code or the old test?');
  assert.match(stops[4].text, /^Checked against GitHub and SonarQube: 14 confirmed, 1 contradicted, 2 not checked\. Pull the plug yourself: npm run drill$/);
  assert.equal(stops[4].links[0], './raw/n1.jsonl');
  for (const { target } of stops.slice(1)) assert.equal(page.split(` id="${target.slice(1)}"`).length, 2, target);
  assert.match(page, /class="stage"/);
});

test('a stop without its section is left out, with 0, 1 and 60 pull requests', (t) => {
  const targets = (results) => stopsOf(pageOf(t, results)).map(({ target }) => target);
  assert.deepEqual(targets([]), ['.stage', '#record']);
  assert.deepEqual(targets([held(1)]), ['.stage', '#stop', '#record']);
  assert.deepEqual(targets([diverted(1)]), ['.stage', '#needs', '#record']);
  const many = Array.from({ length: 60 }, (_, index) => held(index + 1));
  assert.deepEqual(targets(many), ['.stage', '#stop', '#record']);
  assert.equal(stopsOf(pageOf(t, many))[0].title, '60 red pull requests');
  const [airport, proof] = stopsOf(pageOf(t, []));
  assert.deepEqual([airport.title, airport.isReplay], ['No red pull requests', false]);
  assert.deepEqual(proof.links, ['./raw/n1-summary.json'], 'without a log and a check nothing is claimed about them');
  assert.match(proof.text, /^Every number here is counted from the record\./);
});

test('the tour claims no more than the record does', (t) => {
  const [airport] = stopsOf(pageOf(t, [held(1), { id: 'a2', number: 2, status: 'turbulence', verdict: 'flaky' }]));
  assert.match(airport.text, /A sleeping one is not at fault, or nobody could tell\./);
  const [, cause] = stopsOf(pageOf(t, [held(1)]));
  assert.match(cause.text, /The same checks were red on main too\.$/);
  const [, story, turn] = stopsOf(pageOf(t, [landed(3, 'Reviewer')]));
  assert.match(story.text, /^Redeye refused/, 'only its own gate is called SonarQube');
  assert.equal(turn.text, '1 draft waits for a person. Redeye never merges or approves.');
});

test('strange text stays text in the tour', (t) => {
  const evil = '</li></ol><script>alert(1)</script>';
  const page = pageOf(t, [held(1, { notes: [evil] }), { ...landed(3, 'Dispatcher'), number: evil, fix: { number: 4, url: 'javascript:alert(1)' } }]);
  assert.deepEqual(page.match(/<script.*/g), ['<script type="module" src="./gaze.mjs"></script>', '<script type="module" src="./tour.mjs"></script>']);
  assert.ok(tourOf(page).includes('&lt;/li&gt;&lt;/ol&gt;&lt;script&gt;'));
  assert.deepEqual(stopsOf(page).find(({ target }) => target === '#story').links, []);
});

test('without the script nothing of the tour is shown, and its words are few', (t) => {
  const page = pageOf(t, [held(1), diverted(2), landed(3, 'Dispatcher')]);
  assert.match(page, /<button type="button" class="take-tour" id="take-tour" hidden>Take the 90 second tour<\/button>/);
  assert.match(page, /<div id="tour-frame" hidden>/);
  assert.match(page, /<div class="guide" id="guide" role="dialog" aria-label="Guided tour" tabindex="-1" hidden>/);
  assert.ok(plain(tourOf(page)).split(' ').length <= 170);
  assert.doesNotMatch(tourOf(page), /\u2014/);
});

test('the button of the tour stands in the opening, beside the one of the announcement when there is one', (t) => {
  const voiceOf = (page) => /<div class="shot shot-girl">.*?<div class="(?:voice|tour-only)">(.*?)<\/div><\/div>/s.exec(page)[1];
  assert.match(voiceOf(pageOf(t, [held(1)])), /^<button type="button" class="take-tour"[^>]*>[^<]*<\/button>$/);
  assert.match(voiceOf(pageOf(t, [held(1)], { 'n1-handover.wav': 'RIFF' })), /^<a class="button" id="hear".*<button type="button" class="take-tour"[^>]*>[^<]*<\/button>$/s);
});

test('the head beside the bubble has ids of its own', (t) => {
  const page = pageOf(t, []);
  const ids = [...page.matchAll(/ id="([^"]+)"/g)].map(([, id]) => id);
  assert.equal(new Set(ids).size, ids.length);
  const [head] = /<svg class="guide-face".*?<\/svg>/s.exec(page);
  assert.doesNotMatch(head, /["# ]tc-/);
  for (const [, id] of head.matchAll(/url\(#([\w-]+)\)/g)) assert.ok(ids.includes(id), id);
});

test('the bubble is low on every screen and is not printed', () => {
  const style = readFileSync(new URL('../nightdesk/style.css', import.meta.url), 'utf8');
  assert.match(style, /\n\.guide \{ position: fixed;[^}]*max-height: calc\(40svh - \.75rem\)/);
  assert.match(style, /\n {2}\.guide \{ bottom: \.5rem;[^}]*max-height: calc\(40svh - \.5rem\)/);
  assert.match(style.split('@media print')[1], /\.take-tour, #tour-frame, \.guide \{ display: none; \}/);
});

// The script

test('the frame ends above the bubble and inside the window', () => {
  const view = { width: 360, floor: 400 };
  assert.deepEqual(frameFor({ left: 50, top: 100, right: 250, bottom: 200 }, view), { left: 40, top: 90, width: 220, height: 120 });
  assert.deepEqual(frameFor({ left: 0, top: -50, right: 360, bottom: 900 }, view), { left: 6, top: 6, width: 348, height: 384 });
  for (const [top, bottom] of [[-300, -100], [500, 900]]) assert.equal(frameFor({ left: 0, top, right: 360, bottom }, view).height, 0, 'out of sight');
});

test('a small place comes to the middle and a tall one to the top', () => {
  const view = { scrollY: 1000, floor: 436 };
  assert.equal(scrollFor({ top: 500, bottom: 600 }, view), 1334);
  assert.equal(scrollFor({ top: 500, bottom: 2000 }, view), 1484);
  assert.equal(scrollFor({ top: -990, bottom: 0 }, view), 0);
});

const IDS = ['take-tour', 'guide', 'tour', 'tour-frame', 'tour-step', 'tour-back', 'tour-next', 'tour-end', 'play'];

/** The page as far as the tour uses it. `missing` are the targets that the page does not have. */
function open({ hash = '', still = false, playing = 'false', missing = [], targets = ['.stage', '#stop', '#record'] } = {}) {
  const document = { activeElement: null, listeners: {} };
  const listen = (listeners) => (name, listener) => { listeners[name] = listener; };
  const element = (extra = {}) => {
    const listeners = {};
    const made = {
      dataset: {}, style: {}, hidden: true, disabled: false, addEventListener: listen(listeners), closest: () => null, clicks: 0,
      focus() { document.activeElement = made; },
      click() { made.clicks += 1; listeners.click?.(); },
      getBoundingClientRect: () => ({ left: 0, top: 500, right: 300, bottom: 600 }),
      ...extra,
    };
    return made;
  };
  const ids = Object.fromEntries(IDS.map((id) => [id, element()]));
  ids.guide.getBoundingClientRect = () => ({ left: 0, top: 700, right: 360, bottom: 900 });
  ids.tour.children = targets.map((target, index) => element({ dataset: { target, ...(index === 0 && { replay: '' }) } }));
  Object.assign(ids.play, { hidden: false, dataset: { playing } });
  const fold = { open: false, parentElement: null };
  const places = { '.stage': element(), '#stop': element(), '#record': element({ closest: (selector) => (selector === 'details' ? fold : null) }) };
  const classes = new Set();
  Object.assign(document, {
    getElementById: (id) => ids[id], querySelector: (target) => (missing.includes(target) ? null : places[target]),
    documentElement: { clientWidth: 360 }, body: { classList: { add: (name) => classes.add(name), remove: (name) => classes.delete(name) } },
    addEventListener: listen(document.listeners),
  });
  const timers = [];
  const pass = () => { while (timers.length > 0) timers.shift()(); };
  ids.guide.contains = (part) => part === ids.guide;
  const window = {
    setTimeout: (callback) => timers.push(callback), listeners: {}, scrolls: [], scrollY: 0, location: { hash, pathname: '/page', search: '?a' }, matchMedia: () => ({ matches: still }),
    scrollTo: (to) => window.scrolls.push(to), history: { replaceState: (_, __, address) => { window.address = address; } },
  };
  window.addEventListener = listen(window.listeners);
  startTour(document, window);
  /** Returns whether the page took the key for itself. */
  const press = (key, extra = {}) => {
    let isTaken = false;
    document.listeners.keydown({ key, target: element(), preventDefault() { isTaken = true; }, ...extra });
    return isTaken;
  };
  const shown = () => ids.tour.children.filter(({ hidden }) => !hidden).map(({ dataset }) => dataset.target);
  return { ids, document, window, press, shown, fold, classes, pass };
}

test('the button starts the tour at the first stop, with the replay and the focus on the bubble', () => {
  const { ids, document, window, shown, classes, pass } = open({ playing: 'true' });
  assert.deepEqual([ids['take-tour'].hidden, ids.guide.hidden], [false, true]);
  ids['take-tour'].click();
  assert.equal(ids.play.clicks, 0, 'the click has not reached the window yet, where it ends the show of the page');
  ids.play.dataset.playing = 'false';
  pass();
  assert.deepEqual([ids.guide.hidden, ids.tour.hidden, ids['tour-frame'].hidden], [false, false, false]);
  assert.deepEqual([shown(), ids['tour-step'].textContent, ids.play.clicks], [['.stage'], '1 of 3', 1]);
  assert.equal(document.activeElement, ids.guide);
  assert.equal(window.scrolls.at(-1).behavior, 'smooth');
  assert.ok(classes.has('on-tour'));
  assert.deepEqual([ids['tour-back'].disabled, ids['tour-next'].disabled], [true, false]);
});

test('the buttons and the arrow keys go forth and back, and the ends hold', () => {
  const { ids, document, press, shown, fold } = open();
  assert.equal(press('ArrowRight'), false, 'before the tour the keys belong to the page');
  ids['take-tour'].click();
  press('ArrowLeft');
  assert.deepEqual(shown(), ['.stage']);
  ids['tour-next'].click();
  assert.deepEqual([shown(), fold.open], [['#stop'], false]);
  document.activeElement = ids['tour-next'];
  assert.equal(press('ArrowRight'), true);
  assert.deepEqual([shown(), ids['tour-step'].textContent, fold.open], [['#record'], '3 of 3', true]);
  assert.equal(ids['tour-next'].disabled, true);
  assert.equal(document.activeElement, ids.guide, 'the focus is not lost with the button');
  press('ArrowRight');
  assert.deepEqual(shown(), ['#record']);
  ids['tour-back'].click();
  assert.deepEqual(shown(), ['#stop']);
});

test('keys with a meaning of their own are left alone, but Escape always ends the tour', () => {
  const { ids, document, press, shown } = open();
  ids['take-tour'].click();
  const slider = { closest: () => slider };
  assert.equal(press('ArrowRight', { target: slider }), false);
  assert.equal(press('ArrowLeft', { altKey: true }), false);
  assert.equal(press('a'), false);
  assert.deepEqual(shown(), ['.stage']);
  press('Escape', { target: slider });
  assert.deepEqual([ids.guide.hidden, ids.tour.hidden, ids['tour-frame'].hidden], [true, true, true]);
  assert.equal(document.activeElement, ids['take-tour']);
});

test('the address starts the tour, and the end takes it out of the address', () => {
  const { ids, window, classes } = open({ hash: '#tour' });
  assert.equal(ids.guide.hidden, false);
  ids['tour-end'].click();
  assert.deepEqual([ids.guide.hidden, window.address, classes.size], [true, '/page?a', 0]);
  const loading = open({ hash: '#tour' });
  loading.document.activeElement = null;
  loading.window.listeners.load();
  loading.pass();
  assert.equal(loading.document.activeElement, loading.ids.guide, 'the browser took the focus away while it loaded the page');
  const later = open();
  later.window.location.hash = '#tour';
  later.window.listeners.hashchange();
  assert.equal(later.ids.guide.hidden, false);
});

test('a stop whose place is not on the page is not counted', () => {
  const { ids, shown, press } = open({ hash: '#tour', missing: ['#stop'] });
  assert.equal(ids['tour-step'].textContent, '1 of 2');
  press('ArrowRight');
  assert.deepEqual([shown(), ids['tour-step'].textContent], [['#record'], '2 of 2']);
});

test('with reduced motion nothing plays or glides, and a running replay is not stopped', () => {
  const still = open({ hash: '#tour', still: true });
  still.pass();
  assert.deepEqual([still.ids.play.clicks, still.window.scrolls.at(-1).behavior], [0, 'instant']);
  const running = open({ hash: '#tour', playing: 'true' });
  running.pass();
  assert.equal(running.ids.play.clicks, 0);
});
