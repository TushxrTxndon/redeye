// The guided tour. The build has written its stops into the page. This script shows them one at a time, each at its place.

const EDGE = 6; // between the frame and the edge of the window
const GAP = 10; // between the frame and its place, and between the frame and the bubble
const HASH = '#tour';
const OWN_KEYS = 'input, select, textarea, audio, pre'; // where the arrow keys have a meaning already

/** The frame around a place, cut off where the window ends or the bubble begins. `floor` is the upper edge of the bubble. */
export function frameFor({ left, top, right, bottom }, { width, floor }) {
  const [x, y] = [left, top].map((side) => Math.max(EDGE, side - GAP));
  return {
    left: x,
    top: y,
    width: Math.max(0, Math.min(width - EDGE, right + GAP) - x),
    height: Math.max(0, Math.min(floor - GAP, bottom + GAP) - y),
  };
}

/** How far to scroll, so that a place stands in the middle above the bubble or, when it is too tall for that, begins at the top. */
export function scrollFor({ top, bottom }, { scrollY, floor }) {
  const room = floor - EDGE - 3 * GAP;
  const spare = Math.max(0, room - (bottom - top)) / 2;
  return Math.max(0, Math.round(scrollY + top - EDGE - GAP - spare));
}

/** What a stop is about, or null when the page does not have it. A heading stands for its whole section. */
function placeOf(document, { dataset }) {
  const found = document.querySelector(dataset.target);
  return (found?.id && found.closest(`section[aria-labelledby="${found.id}"]`)) || found;
}

/** A place in a fold is of little use while that is closed. */
function unfold(place) {
  for (let details = place.closest('details'); details; details = details.parentElement?.closest('details')) details.open = true;
}

/** Starts the replay with its own button, unless it runs already or the reader wants no motion. */
function startReplay(play, motion) {
  if (!play || play.hidden || motion.matches || play.dataset.playing === 'true') return;
  play.click();
}

/** Makes the button for the tour work. A page without one stays as it is. */
export function startTour(document, window) {
  const [button, guide, list, frame, step, back, next, quit, play] = ['take-tour', 'guide', 'tour', 'tour-frame', 'tour-step', 'tour-back', 'tour-next', 'tour-end', 'play']
    .map((id) => document.getElementById(id));
  if (!button || !guide) return;
  const stops = [...list.children].map((item) => ({ item, place: placeOf(document, item) })).filter(({ place }) => place);
  if (stops.length === 0) return;
  const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
  let at = null; // the number of the stop, or null while there is no tour

  const floor = () => guide.getBoundingClientRect().top;

  /** Keeps the frame on its place while the page moves under it. */
  function follow() {
    if (at === null) return;
    const size = frameFor(stops[at].place.getBoundingClientRect(), { width: document.documentElement.clientWidth, floor: floor() });
    frame.hidden = size.height === 0 || size.width === 0;
    for (const [name, value] of Object.entries(size)) frame.style[name] = `${value}px`;
  }

  function travel() {
    if (at === null) return;
    const top = scrollFor(stops[at].place.getBoundingClientRect(), { scrollY: window.scrollY, floor: floor() });
    window.scrollTo({ top, behavior: motion.matches ? 'instant' : 'smooth' });
    follow();
  }

  /** A button that is switched off would lose the focus, so the bubble takes it. */
  function limit(control, isOff) {
    if (isOff && document.activeElement === control) guide.focus({ preventScroll: true });
    control.disabled = isOff;
  }

  function show(number) {
    at = number;
    const { item, place } = stops[at];
    for (const stop of stops) stop.item.hidden = stop.item !== item;
    step.textContent = `${at + 1} of ${stops.length}`;
    limit(back, at === 0);
    limit(next, at === stops.length - 1);
    unfold(place);
    travel();
    // The click that began the tour still has to end the show that the page plays by itself.
    if (item.dataset.replay !== undefined) window.setTimeout(() => { if (at === number) startReplay(play, motion); });
  }

  function move(by) {
    if (stops[at + by]) show(at + by);
  }

  function start() {
    if (at !== null) return;
    guide.hidden = false;
    list.hidden = false;
    document.body.classList.add('on-tour');
    show(0);
    guide.focus({ preventScroll: true });
  }

  /** The reader stays at the place where the tour ended. */
  function end() {
    at = null;
    for (const part of [guide, list, frame]) part.hidden = true;
    document.body.classList.remove('on-tour');
    // Otherwise loading the page again would start the tour again.
    if (window.location.hash === HASH) window.history.replaceState(null, '', window.location.pathname + window.location.search);
    button.focus({ preventScroll: true });
  }

  const keys = new Map([['ArrowRight', () => move(1)], ['ArrowLeft', () => move(-1)], ['Escape', end]]);

  function onKey(event) {
    const act = keys.get(event.key);
    if (at === null || !act || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    if (event.key !== 'Escape' && event.target.closest?.(OWN_KEYS)) return;
    event.preventDefault();
    act();
  }

  function onAddress() {
    if (window.location.hash === HASH) start();
  }

  /** The fonts may have moved the place, and a browser that looks for the part in the address takes the focus away. */
  function onLoad() {
    if (at === null) return;
    travel();
    window.setTimeout(() => { if (at !== null && !guide.contains(document.activeElement)) guide.focus({ preventScroll: true }); });
  }

  button.addEventListener('click', start);
  back.addEventListener('click', () => move(-1));
  next.addEventListener('click', () => move(1));
  quit.addEventListener('click', end);
  document.addEventListener('keydown', onKey);
  window.addEventListener('scroll', follow, { passive: true });
  window.addEventListener('resize', follow);
  window.addEventListener('hashchange', onAddress);
  window.addEventListener('load', onLoad);
  button.hidden = false;
  onAddress();
}

if (globalThis.document) startTour(globalThis.document, globalThis.window);
