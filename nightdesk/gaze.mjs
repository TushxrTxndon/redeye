// The opening comes alive: its layers follow the pointer, the eyes look at it, and a click shuts them. The style sheet does the drawing.

const SMOOTHING = 0.12; // the part of the way that is made in each frame
const NEAR = 0.002;
const IDLE_MS = 6000;
// Where the eyes look after a while without any input: to the left, to the right, and back.
const GLANCE = [{ after: 0, x: -0.8 }, { after: 700, x: 0.8 }, { after: 1400, x: 0 }];
const REST = { x: 0, y: 0, 'look-x': 0, 'look-y': 0 };
const NAMES = { open: 'Shut the eyes: back to the night', shut: 'Open the eyes: morning' };

const clamp = (value) => Math.max(-1, Math.min(1, value));

/** Where a point is as seen from the middle of a box, from -1 to 1 in both directions. It is null outside the box. */
export function placeIn({ left, top, width, height }, { x, y }) {
  const [across, down] = [((x - left) / width) * 2 - 1, ((y - top) / height) * 2 - 1];
  return Math.abs(across) <= 1 && Math.abs(down) <= 1 ? { x: across, y: down } : null;
}

/** How far the eyes in the middle of a box turn to a point anywhere, from -1 to 1. At half a screen away they are at their end. */
export function lookFrom({ left, top, width, height }, { x, y }, screen) {
  return { x: clamp((x - left - width / 2) / (screen.width / 2)), y: clamp((y - top - height / 2) / (screen.height / 2)) };
}

/** One frame nearer to the goal, and at the goal when hardly anything is missing. */
export function nearer(from, to) {
  const next = from + (to - from) * SMOOTHING;
  return Math.abs(to - next) < NEAR ? to : next;
}

export const otherState = (state) => (state === 'shut' ? 'open' : 'shut');

/** The replay shows the start of the night while the eyes are shut, and its end when they open. */
function turnReplay(document, window, state) {
  const slider = document.getElementById('slider');
  if (!slider) return;
  slider.value = state === 'shut' ? '0' : slider.max;
  slider.dispatchEvent(new window.Event('input'));
}

/** The sky behind the controller gets its night from a layer that the style sheet shows. */
function addNightSky(document) {
  const sky = document.querySelector('.tc-sky');
  if (!sky) return;
  const dark = document.createElementNS(sky.namespaceURI, 'path');
  dark.setAttribute('class', 'tc-night');
  dark.setAttribute('d', 'M-80-80H720V840H-80Z');
  sky.append(dark);
}

/** A click shuts the eyes, and it is night on the page. The next one opens them. Nothing is stored. */
export function startShutting(document, window) {
  const button = document.getElementById('eyes');
  if (!button) return;
  const { dataset } = document.documentElement;
  addNightSky(document);
  button.hidden = false;
  button.addEventListener('click', () => {
    const state = otherState(dataset.eyes);
    dataset.eyes = state;
    button.setAttribute('aria-pressed', String(state === 'shut'));
    button.setAttribute('aria-label', NAMES[state]);
    turnReplay(document, window, state);
  });
}

/** The values that the style sheet moves everything with. No frame is asked for while they stand still. */
function createMover(window, element) {
  let now = { ...REST };
  let goal = { ...REST };
  let isMoving = false;

  function write() {
    for (const [name, value] of Object.entries(now)) element.style.setProperty(`--${name}`, String(Math.round(value * 1000) / 1000));
  }

  function tick() {
    now = Object.fromEntries(Object.entries(now).map(([name, value]) => [name, nearer(value, goal[name])]));
    write();
    isMoving = Object.keys(now).some((name) => now[name] !== goal[name]);
    if (isMoving) window.requestAnimationFrame(tick);
  }

  return {
    goTo(change) {
      goal = { ...goal, ...change };
      if (isMoving) return;
      isMoving = true;
      window.requestAnimationFrame(tick);
    },
    stop() {
      now = { ...REST };
      goal = { ...REST };
      write();
    },
  };
}

/** Lets the layers and the eyes follow the pointer or the finger, unless the visitor wants less motion. */
export function startGaze(document, window) {
  const sheet = document.getElementById('sheet');
  if (!sheet) return;
  const eyes = sheet.querySelector('.shot-eyes');
  const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const mover = createMover(window, sheet);
  let timers = [];

  const glance = () => {
    timers = GLANCE.map(({ after, x }) => window.setTimeout(() => mover.goTo({ 'look-x': x, 'look-y': 0 }), after));
  };

  function wait() {
    for (const timer of timers) window.clearTimeout(timer);
    timers = motion.matches ? [] : [window.setTimeout(glance, IDLE_MS)];
  }

  function follow({ clientX: x, clientY: y }) {
    wait();
    if (motion.matches) return;
    const look = lookFrom(eyes.getBoundingClientRect(), { x, y }, { width: window.innerWidth, height: window.innerHeight });
    const place = placeIn(sheet.getBoundingClientRect(), { x, y }) ?? { x: 0, y: 0 };
    mover.goTo({ ...place, 'look-x': look.x, 'look-y': look.y });
  }

  for (const name of ['pointermove', 'pointerdown']) window.addEventListener(name, follow, { passive: true });
  for (const name of ['keydown', 'scroll']) window.addEventListener(name, wait, { passive: true });
  document.documentElement.addEventListener('pointerleave', () => mover.goTo({ x: 0, y: 0 }));
  motion.addEventListener('change', () => {
    wait();
    if (motion.matches) mover.stop();
  });
  wait();
}

if (globalThis.document) {
  startShutting(globalThis.document, globalThis.window);
  startGaze(globalThis.document, globalThis.window);
}
