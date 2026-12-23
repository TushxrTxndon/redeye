import assert from 'node:assert/strict';
import { test } from 'node:test';
import { lookFrom, nearer, otherState, placeIn, startGaze, startShutting } from '../nightdesk/gaze.mjs';

const SHEET = { left: 0, top: 0, width: 1000, height: 700 };
const EYES = { left: 0, top: 0, width: 600, height: 300 };

/** As much of an element as the script uses. */
function element(parts = {}) {
  const listeners = {};
  const style = {};
  return {
    dataset: {}, attributes: {}, hidden: false, children: [], values: style,
    style: { setProperty(name, value) { style[name] = Number(value); } },
    setAttribute(name, value) { this.attributes[name] = value; },
    append(node) { this.children.push(node); },
    querySelector: (selector) => parts[selector] ?? null,
    getBoundingClientRect: () => parts.box,
    addEventListener: (name, listener) => { listeners[name] = listener; },
    dispatchEvent(event) { listeners[event.type]?.(event); },
    fire: (name, event = {}) => listeners[name]?.({ type: name, ...event }),
  };
}

/** The sheet in a browser with a clock and frames that only the test moves on. */
function open({ still = false } = {}) {
  const sheet = element({ box: SHEET, '.shot-eyes': element({ box: EYES }) });
  const motion = Object.assign(element(), { matches: still });
  const frames = [];
  const timers = new Map();
  let [now, last] = [0, 0];
  const window = Object.assign(element(), {
    innerWidth: 1000, innerHeight: 800,
    matchMedia: () => motion,
    requestAnimationFrame: (callback) => frames.push(callback),
    setTimeout(callback, ms) {
      last += 1;
      timers.set(last, { callback, at: now + ms });
      return last;
    },
    clearTimeout: (timer) => timers.delete(timer),
  });
  const document = { documentElement: element(), getElementById: (id) => (id === 'sheet' ? sheet : null) };
  startGaze(document, window);
  /** Draws frames until none is asked for, and returns how many there were. */
  function settle() {
    let drawn = 0;
    for (; frames.length > 0 && drawn < 1000; drawn += 1) frames.shift()();
    return drawn;
  }
  function pass(ms) {
    now += ms;
    for (const [timer, { callback, at }] of [...timers]) {
      if (at > now) continue;
      timers.delete(timer);
      callback();
    }
  }
  return { sheet, motion, window, document, frames, settle, pass };
}

test('a point has a place on the sheet from -1 to 1, and none beside it', () => {
  assert.deepEqual(placeIn(SHEET, { x: 500, y: 350 }), { x: 0, y: 0 });
  assert.deepEqual(placeIn(SHEET, { x: 1000, y: 0 }), { x: 1, y: -1 });
  assert.equal(placeIn(SHEET, { x: 1001, y: 350 }), null);
  assert.equal(placeIn(SHEET, { x: 500, y: -1 }), null);
});

test('the eyes look at a point anywhere, and never further than to their end', () => {
  const screen = { width: 1000, height: 800 };
  assert.deepEqual(lookFrom(EYES, { x: 300, y: 150 }, screen), { x: 0, y: 0 });
  assert.deepEqual(lookFrom(EYES, { x: 550, y: 350 }, screen), { x: 0.5, y: 0.5 });
  assert.deepEqual(lookFrom(EYES, { x: 5000, y: -5000 }, screen), { x: 1, y: -1 });
});

test('a frame makes 12% of the way, and the last bit at once', () => {
  assert.equal(nearer(0, 1), 0.12);
  assert.equal(nearer(1, 0), 0.88);
  assert.equal(nearer(0.999, 1), 1);
  assert.equal(nearer(1, 1), 1);
});

test('the first click shuts, the next one opens', () => {
  assert.deepEqual([undefined, 'open', 'shut'].map(otherState), ['shut', 'shut', 'open']);
});

test('layers and eyes follow the pointer smoothly, and then no frame is asked for', () => {
  const { sheet, window, frames, settle } = open();
  assert.equal(frames.length, 0, 'nothing runs before anybody moves');
  window.fire('pointermove', { clientX: 1000, clientY: 350 });
  window.fire('pointermove', { clientX: 1000, clientY: 700 });
  assert.equal(frames.length, 1, 'there is one loop');
  frames.shift()();
  assert.deepEqual(sheet.values, { '--x': 0.12, '--y': 0.12, '--look-x': 0.12, '--look-y': 0.12 });
  assert.ok(settle() < 60);
  assert.deepEqual(sheet.values, { '--x': 1, '--y': 1, '--look-x': 1, '--look-y': 1 });
});

test('beside the sheet its layers rest, and the eyes still look', () => {
  const { sheet, document, window, settle } = open();
  window.fire('pointermove', { clientX: 300, clientY: 790 });
  settle();
  assert.deepEqual([sheet.values['--x'], sheet.values['--y'], sheet.values['--look-y']], [0, 0, 1]);
  window.fire('pointermove', { clientX: 1000, clientY: 0 });
  settle();
  document.documentElement.fire('pointerleave');
  settle();
  assert.deepEqual([sheet.values['--x'], sheet.values['--y']], [0, 0]);
});

test('a touch is looked at', () => {
  const { sheet, window, settle } = open();
  window.fire('pointerdown', { clientX: 50, clientY: 150 });
  settle();
  assert.equal(sheet.values['--look-x'], -0.5);
});

test('after 6 seconds without input the eyes glance to both sides once', () => {
  const { sheet, window, settle, pass } = open();
  const seen = [];
  const after = (ms) => {
    pass(ms);
    settle();
    seen.push(sheet.values['--look-x']);
  };
  pass(5000);
  window.fire('keydown');
  after(5000);
  assert.deepEqual(seen, [undefined], 'a key counts as input');
  pass(1000);
  for (const ms of [0, 700, 700, 20_000]) after(ms);
  assert.deepEqual(seen.slice(1), [-0.8, 0.8, 0, 0]);
});

test('input during the glance ends it', () => {
  const { sheet, window, settle, pass } = open();
  pass(6000);
  pass(0);
  window.fire('pointermove', { clientX: 300, clientY: 150 });
  pass(1500);
  settle();
  assert.equal(sheet.values['--look-x'], 0);
});

test('with reduced motion nothing follows and nobody glances, also when that is chosen later', () => {
  const still = open({ still: true });
  still.window.fire('pointermove', { clientX: 1000, clientY: 700 });
  still.pass(10_000);
  assert.equal(still.settle(), 0);
  assert.deepEqual(still.sheet.values, {});

  const { sheet, window, motion, settle } = open();
  window.fire('pointermove', { clientX: 1000, clientY: 700 });
  settle();
  motion.matches = true;
  motion.fire('change');
  assert.deepEqual(sheet.values, { '--x': 0, '--y': 0, '--look-x': 0, '--look-y': 0 });
});

/** The button in a page with or without a replay. */
function withButton({ slider } = {}) {
  const [button, sky, root] = [element(), Object.assign(element(), { namespaceURI: 'svg' }), element()];
  button.hidden = true;
  const document = {
    documentElement: root,
    getElementById: (id) => ({ eyes: button, slider })[id] ?? null,
    querySelector: (selector) => (selector === '.tc-sky' ? sky : null),
    createElementNS: () => element(),
  };
  startShutting(document, { Event });
  return { button, sky, root };
}

test('a click shuts the eyes and tells everybody, the next one opens them', () => {
  const slider = Object.assign(element(), { max: '900', value: '900' });
  const shown = [];
  slider.addEventListener('input', () => shown.push(slider.value));
  const { button, sky, root } = withButton({ slider });
  assert.equal(button.hidden, false, 'the button is of use only with the script');
  assert.equal(root.dataset.eyes, undefined, 'the page starts as the build drew it');
  assert.deepEqual(sky.children.map(({ attributes }) => attributes.class), ['tc-night']);

  button.fire('click');
  assert.equal(root.dataset.eyes, 'shut');
  assert.deepEqual(button.attributes, { 'aria-pressed': 'true', 'aria-label': 'Open the eyes: morning' });
  button.fire('click');
  assert.equal(root.dataset.eyes, 'open');
  assert.deepEqual(button.attributes, { 'aria-pressed': 'false', 'aria-label': 'Shut the eyes: back to the night' });
  assert.deepEqual(shown, ['0', '900'], 'the airport goes to the start of the night and back to its end');
});

test('a page without a replay or without the opening works too', () => {
  const { button, root } = withButton();
  button.fire('click');
  assert.equal(root.dataset.eyes, 'shut');
  const empty = { getElementById: () => null };
  assert.doesNotThrow(() => {
    startShutting(empty, {});
    startGaze(empty, {});
  });
});
