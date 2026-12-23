import assert from 'node:assert/strict';
import { test } from 'node:test';
import { startPage } from '../nightdesk/player.mjs';

/** As much of an element as the player uses. Any use of innerHTML would throw. */
function element(text = '', parts = {}) {
  const listeners = {};
  let own = text;
  let children = [];
  return {
    dataset: {}, attributes: {}, hidden: false, className: '',
    get textContent() { return children.length > 0 ? children.map((child) => child.textContent).join('|') : own; },
    set textContent(value) { own = String(value); children = []; },
    get children() { return children; },
    set innerHTML(value) { throw new Error(`markup: ${value}`); },
    replaceChildren(...nodes) { own = nodes.filter((node) => typeof node === 'string').join(''); children = nodes.filter((node) => typeof node !== 'string'); },
    setAttribute(name, value) { this.attributes[name] = value; },
    removeAttribute(name) { delete this.attributes[name]; },
    querySelector: (selector) => parts[selector],
    scrollIntoView() { this.isInView = true; },
    querySelectorAll: (selector) => [parts[selector] ?? []].flat(),
    addEventListener: (name, listener) => { listeners[name] = listener; },
    fire: (name) => listeners[name](),
  };
}

const MOMENTS = [
  { at: 1_000_000, cue: 0, flight: '', note: 'Start.', quiet: '' },
  { at: 1_001_000, cue: 100, flight: 'a', status: 'Booked', tone: 'on-time', place: 'approach', holder: 'Navigator', note: '<b>one</b>', quiet: '' },
  { at: 5_000_000, cue: 1100, flight: '', note: 'Power cut.', loud: true, quiet: 'Skipping 1 h.' },
  { at: 5_001_000, cue: 2100, flight: 'a', status: 'Landed', tone: 'landed', place: 'gate', holder: '', note: 'Done.', quiet: '' },
];

/** One crop of the picture with the plane of the flight, as far as the player touches it. */
function drawing() {
  const hull = element();
  const plane = Object.assign(element('', { '.hull': hull }), { dataset: { place: 'gate' } });
  const count = Object.assign(element('1'), { dataset: { count: 'gate' } });
  const [dark, shade, extra] = [element(), element(), element()];
  const svg = Object.assign(element('', { '[data-plane]': plane, '[data-count]': count, '[data-dark]': dark, '[data-shade]': shade, '.extra': extra }), { dataset: { crop: 'wide' } });
  return { svg, plane, hull, count, dark, shade, extra };
}

function open({ still = false, hash = '', moments = MOMENTS, more = {} } = {}) {
  const field = drawing();
  const parts = { '.flap': element('Landed'), '.remark': element('Done.'), '.holder': element() };
  const row = Object.assign(element('', parts), { dataset: { flight: 'a' } });
  const ids = Object.fromEntries(['play', 'slider', 'speed', 'ticker', 'spoken', 'clock', 'controls'].map((id) => [id, element()]));
  ids.night = element(JSON.stringify({ names: [['a', 'PR 7']], ends: [['a', 'gate', 'landed']], moments }));
  ids['flight-a'] = Object.assign(element(), { tagName: 'DETAILS', open: false });
  Object.assign(ids, more);
  Object.assign(ids.slider, { step: '50' });
  ids.speed.value = '1';
  ids.controls.hidden = true;
  const details = [element(), element()];
  const caption = element();
  const frames = [];
  let time = 0;
  const document = {
    getElementById: (id) => ids[id],
    createElement: () => element(),
    querySelector: () => caption,
    querySelectorAll: (selector) => ({ 'details:not(.black-box, details details)': details, '[data-flight]': [row], '[data-crop]': [field.svg] })[selector],
  };
  const window = Object.assign(element(), {
    location: { hash },
    matchMedia: () => ({ matches: still }),
    performance: { now: () => time },
    requestAnimationFrame: (callback) => frames.push(callback),
  });
  startPage(document, window);
  /** Lets time pass, a tenth of a second a frame. */
  const pass = (ms) => {
    for (let gone = 0; gone < ms && frames.length > 0; gone += 100) {
      time += 100;
      frames.shift()(time);
    }
  };
  const seek = (value) => {
    ids.slider.value = String(value);
    ids.slider.fire('input');
  };
  return { ...ids, field, row, window, details, frames, pass, seek, flap: parts['.flap'], remark: parts['.remark'], holder: parts['.holder'] };
}

test('it starts at the end of the night, as the page does without it', () => {
  const page = open();
  assert.equal(page.controls.hidden, false);
  assert.equal(page.row.hidden, false);
  assert.equal(page.flap.textContent, 'Landed|Landed');
  page.pass(100);
  assert.equal(page.frames.length, 0, 'nothing runs while nothing moves');
});

test('play runs from the start to the end, stops there, and can be paused', () => {
  const page = open();
  page.pass(100);
  page.play.fire('click');
  assert.equal(page.play.textContent, 'Pause');
  assert.equal(page.row.hidden, true);
  page.pass(200);
  assert.equal(page.row.hidden, false);
  assert.equal(page.remark.textContent, '<b>one</b>');
  assert.equal(page.ticker.textContent, 'Skipping 1 h.');
  page.play.fire('click');
  assert.equal(page.play.textContent, 'Play');
  const { value } = page.slider;
  page.pass(1000);
  assert.equal(page.slider.value, value);
  assert.match(page.spoken.textContent, /PR 7 Booked/);

  page.speed.value = '8';
  page.play.fire('click');
  page.pass(300);
  assert.equal(page.slider.value, '2100');
  assert.equal(page.play.textContent, 'Play');
  assert.match(page.spoken.textContent, /PR 7 Landed/);
});

test('the row names who holds the flight, until nobody does', () => {
  const page = open();
  assert.equal(page.holder.textContent, '');
  page.seek(100);
  assert.match(page.holder.textContent, /Navigator/);
  page.slider.fire('change');
  assert.match(page.spoken.textContent, /PR 7 Booked.*Navigator/);
  page.seek(2100);
  assert.equal(page.holder.textContent, '');
});

test('letters flip for the eye only, and end on the word', () => {
  const page = open();
  page.pass(100);
  page.seek(100);
  const [letters, spoken] = page.flap.children;
  assert.equal(letters.attributes['aria-hidden'], 'true');
  assert.equal(spoken.textContent, 'Booked');
  page.pass(100);
  assert.notEqual(letters.textContent, 'Booked');
  page.pass(600);
  assert.equal(letters.textContent, 'Booked');
  page.pass(400); // the plane needs longer than the letters
  assert.equal(page.frames.length, 0);
});

test('with reduced motion the word changes at once', () => {
  const page = open({ still: true });
  page.seek(100);
  assert.equal(page.flap.textContent, 'Booked|Booked');
});

test('the slider reaches both ends, says the time, and shows a restart', () => {
  const page = open();
  page.seek(0);
  assert.equal(page.row.hidden, true);
  assert.match(page.slider.attributes['aria-valuetext'], /05:46:40 IST/);
  page.seek(1100);
  assert.equal(page.ticker.textContent, 'Power cut.');
  assert.equal(page.ticker.className, 'loud');
  page.seek(2075);
  assert.equal(page.slider.value, '2100');
  page.slider.fire('change');
  assert.match(page.spoken.textContent, /Done/);
});

test('a link to a flight unfolds its card, also when the page is opened with it', () => {
  assert.equal(open({ hash: '#flight-a' })['flight-a'].open, true);
  const page = open({ hash: '#play' });
  assert.equal(page['flight-a'].open, false);
  page.window.location.hash = '#flight-a';
  page.window.fire('hashchange');
  assert.equal(page['flight-a'].open, true);
});

test('a link opens a slim ticket, and the list around a card', () => {
  const rest = element();
  const ticket = Object.assign(element('', { '.rest': rest }), { tagName: 'ARTICLE' });
  open({ hash: '#ticket', more: { ticket } });
  assert.deepEqual([rest.open, ticket.isInView], [true, true]);
  const list = element();
  const card = Object.assign(element(), { tagName: 'DETAILS', parentElement: { closest: () => list } });
  open({ hash: '#card', more: { card } });
  assert.deepEqual([card.open, list.open], [true, true]);
});

test('a crowded board follows the replay, and ends as the build drew it', () => {
  const flights = Array.from({ length: 13 }, (_, index) => `f${index}`);
  const rows = flights.map((flight, index) => Object.assign(element('', { '.flap': element(), '.remark': element(), '.holder': element() }), { dataset: { flight }, hidden: index < 3 }));
  const moments = [...flights, 'f0'].map((flight, index) => ({ at: 1e9 + index, cue: index * 100, flight, status: 'Booked', tone: '', note: 'x', quiet: '' }));
  moments.push({ at: 2e9, cue: 2000, flight: '', note: 'End.', quiet: '' });
  const ids = Object.fromEntries(['play', 'slider', 'speed', 'ticker', 'spoken', 'clock', 'controls', 'board-when'].map((id) => [id, element()]));
  ids.slider.step = '50';
  ids['board-note'] = element('as built');
  ids.night = element(JSON.stringify({ names: [], ends: flights.map((flight) => [flight, 'stack', 'holding']), moments }));
  const document = { getElementById: (id) => ids[id], createElement: () => element(), querySelectorAll: (selector) => (selector === '[data-flight]' ? rows : []) };
  startPage(document, Object.assign(element(), { matchMedia: () => ({ matches: true }), performance: { now: () => 0 }, requestAnimationFrame() {} }));
  const shownAt = (cue) => {
    ids.slider.value = String(cue);
    ids.slider.fire('input');
    return rows.filter(({ hidden }) => !hidden).map(({ dataset }) => dataset.flight);
  };
  assert.deepEqual(shownAt(200), ['f0', 'f1', 'f2']);
  assert.match(ids['board-note'].textContent, /3 of 13 flights/);
  assert.deepEqual(shownAt(1200), flights.slice(3));
  assert.deepEqual(shownAt(1300), ['f0', ...flights.slice(4)], 'the one that changed again is back');
  assert.match(ids['board-note'].textContent, /10 of 13 flights, the last to change/);
  assert.deepEqual(shownAt(2000), flights.slice(3));
  assert.equal(ids['board-note'].textContent, 'as built');
});

const xOf = ({ attributes }) => Number(/translate\((-?[\d.]+)/.exec(attributes.transform)[1]);

test('the plane comes in, glides to its gate and stays there', () => {
  const { field, seek, pass, frames, play } = open();
  const home = field.plane.attributes.transform;
  assert.equal(field.dark.attributes.opacity, '0', 'the page shows the dawn until somebody plays the night');
  pass(100);
  seek(0);
  assert.ok('hidden' in field.plane.attributes);
  assert.equal(field.dark.attributes.opacity, '1');
  assert.equal(field.count.textContent, '0');
  seek(100);
  assert.ok(!('hidden' in field.plane.attributes));
  assert.equal(field.plane.dataset.place, 'approach');
  const start = xOf(field.plane);
  pass(300);
  assert.ok(xOf(field.plane) < start, 'it comes in from the right');
  pass(2000);
  assert.equal(frames.length, 0);
  play.fire('click');
  pass(5000);
  assert.equal(field.plane.attributes.transform, home);
  assert.deepEqual([field.plane.dataset.place, field.count.textContent, field.extra.attributes.opacity], ['gate', '1', '1']);
});

test('with reduced motion the plane jumps', () => {
  const { field, seek } = open({ still: true });
  const home = field.plane.attributes.transform;
  seek(100);
  const booked = field.plane.attributes.transform;
  assert.notEqual(booked, home);
  seek(2100);
  assert.equal(field.plane.attributes.transform, home);
});

test('a restart puts the lights out for a moment, and only then', () => {
  const moments = [...MOMENTS.slice(0, 3), { ...MOMENTS[3], cue: 3600 }];
  const { field, seek } = open({ moments });
  const lightsAt = (cue) => {
    seek(cue);
    return field.svg.dataset.lights;
  };
  assert.deepEqual([1050, 1100, 2000, 2600, 3000, 3600].map(lightsAt), ['on', 'out', 'out', 'out', 'on', 'on']);
});

test('the caption about a power cut stays while the field is dark', () => {
  const moments = [...MOMENTS.slice(0, 2), { ...MOMENTS[2], caption: 'All in one sentence.' }, { ...MOMENTS[3], cue: 3600, quiet: 'Skipping 2 min.' }];
  const { seek, ticker } = open({ moments });
  const saidAt = (cue) => {
    seek(cue);
    return ticker.textContent;
  };
  assert.deepEqual([1100, 2600, 3000].map(saidAt), ['All in one sentence.', 'All in one sentence.', 'Skipping 2 min.']);
});

test('one large button plays the recording, and says how long it is', async () => {
  const ids = { listen: element('Play the announcement'), recording: element(), length: element() };
  Object.assign(ids.recording, {
    paused: true, duration: Number.NaN,
    play() { this.paused = false; this.fire('play'); return Promise.resolve(); },
    pause() { this.paused = true; this.fire('pause'); },
  });
  ids.listen.hidden = true;
  startPage({ getElementById: (id) => ids[id] ?? null }, {});
  assert.deepEqual([ids.listen.hidden, ids.recording.hidden], [false, true]);
  ids.recording.duration = 65.2;
  ids.recording.fire('loadedmetadata');
  assert.match(ids.length.textContent, /1:05/);
  ids.listen.fire('click');
  assert.match(ids.listen.textContent, /Pause/);
  ids.listen.fire('click');
  assert.equal(ids.listen.textContent, 'Play the announcement');
  ids.recording.play = () => Promise.reject(new Error('no decoder'));
  ids.listen.fire('click');
  await new Promise((resolve) => { setImmediate(resolve); });
  assert.match(ids.length.textContent, /cannot play/);
});

/** The commands of a page, as far as the copy button touches them. `clipboard` is what the browser offers, if anything. */
function commands(clipboard) {
  const code = Object.assign(element('black a.py && git push'), { after(...nodes) { this.next = nodes; } });
  code.dataset.command = 'PR 6';
  const timers = [];
  const picked = [];
  const window = {
    navigator: { clipboard }, getSelection: () => ({ selectAllChildren: (node) => picked.push(node) }),
    setTimeout: (callback) => timers.push(callback), clearTimeout: (id) => { timers[id - 1] = null; },
  };
  const ids = { questions: element('', { '[data-command]': code }) };
  startPage({ getElementById: (id) => ids[id] ?? null, createElement: (tag) => Object.assign(element(), { tag }) }, window);
  const [button, status] = code.next;
  const click = async () => {
    button.fire('click');
    await new Promise((resolve) => { setImmediate(resolve); });
  };
  return { code, button, status, timers, picked, click };
}

test('a command gets a button that copies it, says so for a moment and tells a screen reader', async () => {
  const copied = [];
  const { code, button, status, timers, picked, click } = commands({ writeText: async (text) => { copied.push(text); } });
  assert.deepEqual([button.tag, button.type, button.textContent], ['button', 'button', 'Copy the command']);
  assert.equal(button.attributes['aria-label'], 'Copy the command for PR 6');
  assert.deepEqual([status.attributes.role, status.textContent, copied], ['status', '', []], 'nothing is copied without a click');
  await click();
  assert.deepEqual([copied, button.textContent, status.textContent], [[code.textContent], 'Copied', 'Copied the command for PR 6.']);
  await click();
  assert.equal(timers[0], null, 'a second click starts the moment again');
  timers[1]();
  assert.deepEqual([button.textContent, status.textContent, picked.length], ['Copy the command', '', 0]);
});

test('without the clipboard the command is selected instead', async () => {
  for (const clipboard of [undefined, { writeText: () => Promise.reject(new Error('not allowed')) }]) {
    const { code, button, status, picked, click } = commands(clipboard);
    await click();
    assert.deepEqual(picked, [code]);
    assert.equal(button.textContent, 'Selected, copy it now');
    assert.match(status.textContent, /The command for PR 6 is selected/);
  }
});

test('a link into a folded part opens every fold around it', () => {
  const box = element();
  const cases = Object.assign(element(), { parentElement: { closest: () => box } });
  const section = Object.assign(element(), { tagName: 'H2', parentElement: { closest: () => cases } });
  open({ hash: '#wrong', more: { wrong: section } });
  assert.deepEqual([cases.open, box.open, section.isInView], [true, true, true]);
});

test('printing unfolds the first level, but not the black box', () => {
  const page = open();
  page.window.fire('beforeprint');
  assert.ok(page.details.every(({ open: isOpen }) => isOpen));
});
