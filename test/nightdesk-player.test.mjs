import assert from 'node:assert/strict';
import { test } from 'node:test';
import { controls, playButton } from '../nightdesk/board.mjs';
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
    fire: (name, event = {}) => listeners[name]?.({ type: name, ...event }),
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

/** `browser` is what the window can do beyond the bare minimum, such as telling when the picture is visible. */
function open({ still = false, hash = '', moments = MOMENTS, more = {}, speed = '0', hidden = false, browser = {} } = {}) {
  const field = drawing();
  const parts = { '.flap': element('Landed'), '.remark': element('Done.'), '.holder': element() };
  const row = Object.assign(element('', parts), { dataset: { flight: 'a' } });
  const ids = Object.fromEntries(['play', 'slider', 'speed', 'ticker', 'spoken', 'clock', 'controls'].map((id) => [id, element()]));
  ids.night = element(JSON.stringify({ names: [['a', 'PR 7']], ends: [['a', 'gate', 'landed']], moments }));
  ids['flight-a'] = Object.assign(element(), { tagName: 'DETAILS', open: false });
  Object.assign(ids, more);
  Object.assign(ids.slider, { step: '50' });
  ids.speed.value = speed;
  ids.controls.hidden = true;
  ids.play.hidden = true;
  const details = [element(), element()];
  const words = element();
  const bubble = element('', { p: words });
  bubble.attributes.hidden = '';
  const caption = element();
  const frames = [];
  let time = 0;
  const motion = Object.assign(element(), { matches: still });
  const document = {
    hidden, addEventListener: caption.addEventListener, fire: caption.fire,
    getElementById: (id) => ids[id],
    createElement: () => element(),
    querySelector: () => caption,
    querySelectorAll: (selector) => ({ 'details:not(.black-box, details details)': details, '[data-flight]': [row], '[data-crop]': [field.svg], '[data-radio]': [bubble] })[selector],
  };
  const window = Object.assign(element(), {
    location: { hash },
    matchMedia: () => motion,
    performance: { now: () => time },
    requestAnimationFrame: (callback) => frames.push(callback),
    ...browser,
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
  const heard = () => ('hidden' in bubble.attributes ? '' : words.textContent);
  return { ...ids, heard, field, row, window, document, motion, details, frames, pass, seek, flap: parts['.flap'], remark: parts['.remark'], holder: parts['.holder'] };
}

test('it starts at the end of the night, as the page does without it', () => {
  const page = open();
  assert.deepEqual([page.controls.hidden, page.play.hidden], [false, false]);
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

  page.play.fire('click');
  page.pass(1900);
  assert.equal(page.slider.value, '2100');
  assert.equal(page.play.textContent, 'The night in 2 seconds', 'the button says how long it takes from the start');
  assert.match(page.spoken.textContent, /PR 7 Landed/);
  page.play.fire('click');
  assert.deepEqual([page.slider.value, page.play.textContent], ['0', 'Pause']);
});

/** An hour with a flight that changes every minute and a power cut in the middle: 60 steps. */
const HOUR = Array.from({ length: 61 }, (_, index) => ({
  at: 1e9 + index * 60_000, cue: index * 2500, flight: 'a', status: `Step ${index}`, tone: '', place: 'work', holder: '', note: `Note ${index}.`, quiet: '',
  ...(index === 30 && { flight: '', loud: true, caption: 'Power cut.' }),
}));
const HOUR_ENDS = String(HOUR.at(-1).cue);

test('the whole night passes in 20 seconds, and the speed can change on the way', () => {
  const page = open({ moments: HOUR, speed: '20' });
  assert.equal(page.play.textContent, 'The night in 20 seconds');
  page.play.fire('click');
  page.pass(5000);
  const at = Number(page.slider.value);
  assert.ok(at > 30_000 && at < 45_000, `${at}`);
  page.speed.value = '0';
  page.speed.fire('change');
  assert.equal(Number(page.slider.value), at, 'the picture stays where it is');
  page.pass(1000);
  assert.equal(Math.round(Number(page.slider.value) - at), 1000);
  page.speed.value = '20';
  page.speed.fire('change');
  page.pass(14_000);
  assert.notEqual(page.slider.value, HOUR_ENDS);
  page.pass(2000);
  assert.equal(page.slider.value, HOUR_ENDS);
  page.speed.value = '60';
  page.speed.fire('change');
  assert.deepEqual([page.slider.value, page.play.textContent], [HOUR_ENDS, 'The night in 1 minute']);
});

test('the slider moves the quick show to where it is dragged', () => {
  const page = open({ moments: HOUR, speed: '20' });
  page.seek(100_000);
  assert.equal(page.play.textContent, 'Play', 'it goes on from here');
  page.play.fire('click');
  page.pass(100);
  const at = Number(page.slider.value);
  assert.ok(at > 100_000 && at < 102_000, `${at}`);
  page.seek(50_000);
  page.pass(100);
  assert.ok(Number(page.slider.value) < 52_000, 'it plays on from the new place');
});

test('a pause in the dark goes on in the dark, and no longer than it has to', () => {
  const page = open({ moments: HOUR, speed: '20' });
  const darkFor = (most) => {
    let time = 0;
    for (; page.field.svg.dataset.lights === 'out' && time < most; time += 100) page.pass(100);
    return time;
  };
  page.play.fire('click');
  while (page.field.svg.dataset.lights !== 'out') page.pass(100);
  assert.deepEqual([page.ticker.textContent, page.ticker.className], ['Power cut.', 'loud quick']);
  const before = darkFor(600);
  page.play.fire('click');
  page.pass(3000);
  assert.equal(page.field.svg.dataset.lights, 'out');
  page.play.fire('click');
  const whole = before + darkFor(5000);
  assert.ok(whole >= 1100 && whole <= 1500, `${whole}`);
});

test('the words under the quick show can be read, and do not push the page around', () => {
  const page = open({ moments: HOUR, speed: '20' });
  page.play.fire('click');
  const said = [];
  for (let time = 0; time < 5000; time += 100) {
    page.pass(100);
    if (said.at(-1) !== page.ticker.textContent) said.push(page.ticker.textContent);
  }
  assert.ok(said.length >= 4 && said.length <= 9, `${said.length} texts in 5 seconds`);
  assert.equal(page.ticker.className, 'quick');
  page.pass(16_000);
  assert.deepEqual([page.ticker.textContent, page.ticker.className], ['PR 7: Note 60.', '']);
});

/** A page that has just been opened. `look` tells it that the picture is visible, or not. */
function visit(options = {}) {
  const seen = {};
  class IntersectionObserver {
    constructor(callback) { seen.tell = callback; }
    observe(target) { seen.target = target; }
    disconnect() { seen.isOver = true; }
  }
  const page = open({ moments: HOUR, speed: '20', ...options, browser: { IntersectionObserver, ...options.browser } });
  const look = (isIntersecting = true) => seen.tell?.([{ isIntersecting }]);
  return { ...page, seen, look };
}

const isAtEnd = ({ slider }) => slider.value === HOUR_ENDS;

test('the night plays once by itself when the picture is visible', () => {
  const page = visit();
  page.look(false);
  page.pass(1000);
  assert.ok(isAtEnd(page), 'it waits for the picture');
  page.look();
  assert.deepEqual([page.slider.value, page.play.textContent], ['0', 'Stop']);
  page.pass(10_000);
  assert.ok(!isAtEnd(page));
  page.pass(11_000);
  assert.ok(isAtEnd(page));
  assert.equal(page.play.textContent, 'The night in 20 seconds');
  assert.equal(page.spoken.textContent, '', 'nobody asked for it, so nothing is read out');
  page.look();
  assert.ok(isAtEnd(page), 'once is enough');
  page.play.fire('click');
  assert.equal(page.play.textContent, 'Pause');
  page.window.fire('scroll');
  assert.ok(!isAtEnd(page), 'a show that the reader has started is not stopped by scrolling');
});

test('it does not start by itself where nobody wants or sees it', () => {
  const cases = {
    'reduced motion': { still: true }, 'a link into the page': { hash: '#wrong' }, 'a hidden tab': { hidden: true },
    'further down': { browser: { scrollY: 300 } }, 'nothing to show': { moments: HOUR.slice(0, 1) },
    'a browser that cannot tell': { browser: { IntersectionObserver: undefined } },
  };
  for (const [name, options] of Object.entries(cases)) {
    const page = visit(options);
    page.look();
    assert.notEqual(page.play.textContent, 'Stop', name);
    assert.equal(page.seen.target, undefined, name);
  }
  assert.deepEqual([visit({ moments: HOUR.slice(0, 1) }).play.hidden, visit({ moments: HOUR.slice(0, 1) }).controls.hidden], [true, true]);
});

test('whatever the visitor does ends it at once, and shows the end of the night', () => {
  const ways = {
    click: ({ window }) => window.fire('click'),
    touch: ({ window }) => window.fire('pointerdown'),
    key: ({ window, play }) => window.fire('keydown', { key: 'Tab', target: play }),
    scroll: ({ window }) => window.fire('scroll'),
    print: ({ window }) => window.fire('beforeprint'),
    'another tab': ({ document }) => { document.hidden = true; document.fire('visibilitychange'); },
    'less motion': ({ motion }) => { motion.matches = true; motion.fire('change'); },
    speed: ({ speed }) => speed.fire('change'),
  };
  for (const [name, act] of Object.entries(ways)) {
    const running = visit();
    const home = running.field.plane.attributes.transform;
    running.look();
    running.pass(5000);
    act(running);
    assert.ok(isAtEnd(running), name);
    assert.equal(running.play.textContent, 'The night in 20 seconds', name);
    assert.equal(running.field.plane.attributes.transform, home, `${name}: nothing is still on its way`);
    running.pass(2000);
    assert.equal(running.frames.length, 0, name);
    const waiting = visit();
    act(waiting);
    waiting.look();
    assert.ok(isAtEnd(waiting), `${name}, before it began`);
  }
});

test('a press on the button stops the show and does not start it again', () => {
  for (const press of ['pointerdown', 'keydown']) {
    const page = visit();
    page.look();
    page.pass(3000);
    page.window.fire(press, { key: 'Enter', target: page.play });
    page.play.fire('click');
    page.window.fire('click', { target: page.play });
    assert.ok(isAtEnd(page), press);
    assert.equal(page.play.textContent, 'The night in 20 seconds');
    page.play.fire('click');
    assert.deepEqual([page.slider.value, page.play.textContent], ['0', 'Pause']);
  }
});

test('the slider can be taken out of the show', () => {
  const page = visit();
  page.look();
  page.pass(3000);
  page.seek(50_000);
  page.pass(3000);
  assert.deepEqual([page.slider.value, page.play.textContent], ['50000', 'Play']);
});

test('the page has one button on the picture, and only speeds that make the night shorter', () => {
  const optionsOf = (moments) => [...String(controls({ moments })).matchAll(/<option value="(\d+)"( selected)?>([^<]+)</g)].map(([, value, chosen, name]) => `${value} ${name}${chosen ?? ''}`);
  assert.deepEqual(optionsOf(HOUR), ['20 20 seconds selected', '60 1 minute', '0 Every step']);
  assert.deepEqual(optionsOf(HOUR.slice(0, 13)), ['20 20 seconds selected', '0 Every step']);
  assert.deepEqual(optionsOf(MOMENTS), ['0 Every step selected']);
  assert.match(String(playButton({ moments: HOUR })), /<button type="button" id="play" hidden>The night in 20 seconds<\/button>/);
  assert.match(String(playButton({ moments: MOMENTS })), />The night in 2 seconds</);
  assert.deepEqual([playButton({ moments: [] }), controls({ moments: [] })], [false, false]);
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

/** The two buttons of a recording and its player. The one in the briefing is a link until the script has started. */
function listening(name = 'Play the announcement, 34 seconds') {
  const ids = { listen: element('Play the announcement'), recording: element(), length: element('Length 0:34'), hear: element(name) };
  Object.assign(ids.hear, { id: 'hear', className: 'button', replaceWith(node) { ids.hear = node; } });
  Object.assign(ids.recording, {
    paused: true, duration: Number.NaN, plays: 0,
    load() { this.paused = true; },
    play() { this.plays += 1; this.paused = false; this.fire('play'); return Promise.resolve(); },
    pause() { this.paused = true; this.fire('pause'); },
  });
  const made = [];
  startPage({ getElementById: (id) => ids[id] ?? null, createElement: (tag) => { made.push(tag); return element(); } }, {});
  return { ids, made, names: () => [ids.hear.textContent, ids.listen.textContent] };
}
const settled = () => new Promise((resolve) => { setImmediate(resolve); });
const AT_REST = ['Play the announcement, 34 seconds', 'Play the announcement'];
const PLAYING = ['Pause the announcement', 'Pause the announcement'];

test('the link in the briefing becomes a button for the same recording, and nothing plays before a click', () => {
  const { ids, made, names } = listening();
  assert.deepEqual(made, ['button'], 'there is no second player');
  assert.deepEqual([ids.hear.type, ids.hear.id, ids.hear.className], ['button', 'hear', 'button']);
  assert.deepEqual(names(), AT_REST);
  assert.equal(ids.recording.plays, 0);
});

test('both buttons always show the same state, whichever is used', () => {
  const { ids, names } = listening();
  ids.hear.fire('click');
  assert.deepEqual(names(), PLAYING);
  ids.listen.fire('click');
  assert.deepEqual(names(), AT_REST);
  ids.listen.fire('click');
  assert.deepEqual(names(), PLAYING);
  ids.recording.paused = true;
  ids.recording.fire('ended');
  assert.deepEqual(names(), AT_REST);
});

test('a recording that cannot be played is admitted on both buttons, and a click tries again', async () => {
  const { ids, names } = listening();
  const { play } = ids.recording;
  // A browser that finds no decoder leaves the player as not paused.
  ids.recording.play = function fail() { this.paused = false; this.fire('play'); return Promise.reject(new Error('no decoder')); };
  ids.hear.fire('click');
  await settled();
  assert.deepEqual(names(), ['Cannot play the announcement', 'Cannot play the announcement']);
  assert.match(ids.length.textContent, /cannot play/);
  ids.recording.play = play;
  ids.listen.fire('click');
  assert.deepEqual(names(), PLAYING);
  assert.equal(ids.length.textContent, 'Length 0:34');
});

test('a pause before the sound has come is no failure', async () => {
  const { ids, names } = listening();
  ids.recording.play = function wait() { this.paused = false; this.fire('play'); return Promise.reject(Object.assign(new Error('paused'), { name: 'AbortError' })); };
  ids.hear.fire('click');
  ids.hear.fire('click');
  await settled();
  assert.deepEqual(names(), AT_REST);
});

test('a length that the build did not know is told once the browser knows it', () => {
  const { ids, names } = listening('Play the announcement');
  ids.recording.duration = 65.2;
  ids.recording.fire('loadedmetadata');
  assert.deepEqual(names(), ['Play the announcement, 1 minute 5 seconds', 'Play the announcement']);
  assert.equal(ids.length.textContent, 'Length 1:05');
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

/** The link that copies a message, as far as the script touches it. */
function messageLink(clipboard) {
  const link = Object.assign(element('Copy and open Slack'), { after(node) { this.next = node; } });
  link.dataset.message = 'message-slack';
  const ids = { ways: element('', { '[data-message]': link }), 'message-slack': element('One\nPR 6: https://github.com/a/b/pull/6\n') };
  startPage({ getElementById: (id) => ids[id] ?? null, createElement: () => element() }, { navigator: { clipboard } });
  let isStopped = false;
  const click = async () => {
    link.fire('click', { preventDefault() { isStopped = true; } });
    await settled();
  };
  return { status: link.next, click, isStopped: () => isStopped };
}

test('a click on the link of a chat program copies its message, says so and lets the link open', async () => {
  const copied = [];
  const { status, click, isStopped } = messageLink({ writeText: async (text) => { copied.push(text); } });
  assert.deepEqual([status.attributes.role, status.textContent, copied], ['status', '', []]);
  await click();
  assert.deepEqual(copied, ['One\nPR 6: https://github.com/a/b/pull/6']);
  assert.equal(status.textContent, 'Copied. Paste it into a channel.');
  assert.equal(isStopped(), false);
});

test('with a refused clipboard the link still opens, and nothing claims to be copied', async () => {
  for (const clipboard of [undefined, { writeText: () => Promise.reject(new Error('not allowed')) }]) {
    const { status, click, isStopped } = messageLink(clipboard);
    await click();
    assert.doesNotMatch(status.textContent, /copied/i);
    assert.equal(isStopped(), false);
  }
});

test('a link into a folded part opens every fold around it', () => {
  const box = element();
  const cases = Object.assign(element(), { parentElement: { closest: () => box } });
  const section = Object.assign(element(), { tagName: 'H2', parentElement: { closest: () => cases } });
  open({ hash: '#wrong', more: { wrong: section } });
  assert.deepEqual([cases.open, box.open, section.isInView], [true, true, true]);
});

/** The hour with a landing that the radio tells, and a line that is too everyday for the quick show. */
const onRadio = HOUR.map((moment, index) => ({
  ...moment,
  ...(index === 10 && { radio: { line: 'PR 7: at the gate.', weight: 2 } }),
  ...(index === 20 && { radio: { line: 'Cause found.', weight: 1 } }),
  ...(index === 30 && { radio: { line: 'We are back.', weight: 1, dark: '(silence)' } }),
}));

test('in the quick show the radio is heard long enough, and the words under the picture wait for it', () => {
  const page = open({ moments: onRadio, speed: '20' });
  assert.equal(page.heard(), '');
  page.play.fire('click');
  const seen = [];
  for (let time = 0; time < 20_500; time += 100) {
    page.pass(100);
    seen.push({ line: page.heard(), ticker: page.ticker.textContent, lights: page.field.svg.dataset.lights });
  }
  const having = (line) => seen.filter((frame) => frame.line === line);
  assert.deepEqual([...new Set(seen.map(({ line }) => line))], ['', 'PR 7: at the gate.', '(silence)']);
  const landing = having('PR 7: at the gate.');
  assert.ok(landing.length >= 12, `${landing.length}`);
  assert.equal(new Set(landing.map(({ ticker }) => ticker)).size, 1);
  assert.ok(landing.every(({ ticker }) => !ticker.includes('Note 10.')), 'the two do not say the same');
  assert.ok(having('(silence)').length >= 11);
  assert.ok(having('(silence)').every(({ ticker, lights }) => ticker === 'Power cut.' && lights === 'out'));
  assert.equal(page.heard(), '', 'the picture stands still as the build drew it');
});

test('with every step the radio has time for all, and it is never read out', () => {
  const page = open({ moments: onRadio });
  const heardAt = (cue) => {
    page.seek(cue);
    return page.heard();
  };
  assert.deepEqual([24_950, 25_000, 50_000, 75_000, 76_700, 80_250].map(heardAt), ['', 'PR 7: at the gate.', 'Cause found.', '(silence)', 'We are back.', '']);
  page.seek(25_000);
  page.slider.fire('change');
  assert.doesNotMatch(page.spoken.textContent, /at the gate\./);
  page.speed.value = '20';
  page.speed.fire('change');
  assert.equal(heardAt(55_000), '', 'the quick show has no time for the everyday lines');
});

test('whoever stops the show stops the radio too', () => {
  const page = visit({ moments: onRadio });
  page.look();
  page.pass(3800);
  assert.equal(page.heard(), 'PR 7: at the gate.');
  page.window.fire('scroll');
  assert.equal(page.heard(), '');
});

test('printing unfolds the first level, but not the black box', () => {
  const page = open();
  page.window.fire('beforeprint');
  assert.ok(page.details.every(({ open: isOpen }) => isOpen));
});
