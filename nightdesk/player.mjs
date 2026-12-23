import { airtimeOf, onAir } from './airtime.mjs';
import { startListening } from './listen.mjs';
import { createPicture } from './picture.mjs';
import { isPowerOut } from './places.mjs';
import { boardAt, boardNote, clock, flip, heldBy, lengthOf, onBoard, paceFor, showName } from './replay.mjs';

const FLIP_MS = 500;
// Paper gets the folds of the first level. The black box and the folds within a fold stay as the reader left them: they fill dozens of sheets.
const PRINTED = 'details:not(.black-box, details details)';
// A tab that was in the background goes on where it was, not where it would have been.
const LONGEST_FRAME_MS = 250;
// In a quick show dozens of steps pass in a second. Its planes and letters hurry, and its words stay long enough to be seen.
const HURRY = 3;
const WORDS_MS = 700;
const SEEN = 0.4; // the part of the picture that has to be visible before the night plays by itself

/** Letters that flip to a new word. A screen reader gets the word itself, never the letters on their way. */
function createFlap(document, element, isStill) {
  const letters = document.createElement('span');
  const spoken = document.createElement('span');
  letters.setAttribute('aria-hidden', 'true');
  spoken.className = 'hidden';
  let [from, to, since] = ['', element.textContent, null];
  letters.textContent = to;
  spoken.textContent = to;
  element.replaceChildren(letters, spoken);

  return {
    show(text) {
      if (text === to) return;
      [from, to, since] = [letters.textContent, text, isStill() ? null : 0];
      spoken.textContent = text;
      if (since === null) letters.textContent = text;
    },
    /** Returns whether it is still moving. */
    turn(elapsed) {
      if (since === null) return false;
      since += elapsed;
      letters.textContent = flip(from, to, Math.min(1, since / FLIP_MS));
      if (since >= FLIP_MS) since = null;
      return since !== null;
    },
  };
}

function createRow(document, element, isStill) {
  const status = element.querySelector('.flap');
  const remark = element.querySelector('.remark');
  const holder = element.querySelector('.holder');
  const flap = createFlap(document, status, isStill);
  const isHiddenAtEnd = element.hidden; // the build knows flights that the log does not
  return {
    show(row, isShown, isOver) {
      element.hidden = isOver ? isHiddenAtEnd : !isShown;
      if (!row) return;
      flap.show(row.status);
      status.dataset.tone = row.tone;
      remark.textContent = row.note;
      holder.textContent = heldBy(row);
    },
    turn: flap.turn,
  };
}

/** The bubbles beside the tower, one in each crop. Without a line they are gone. */
function createBubbles(document) {
  const bubbles = [...document.querySelectorAll('[data-radio]')].map((element) => ({ element, text: element.querySelector('p') }));
  let shown = '';
  return (line) => {
    if (line === shown) return;
    shown = line;
    for (const { element, text } of bubbles) {
      text.textContent = line;
      if (line) element.removeAttribute('hidden');
      else element.setAttribute('hidden', '');
    }
  };
}

/**
 * Plays the night once by itself, for a visitor who has just opened the page, as soon as the picture is visible.
 * Whatever the visitor does ends that, also before it began.
 */
function createShow(document, window, { button, motion, start, finish }) {
  let state = 'over'; // or 'waiting' for the picture, or 'running'
  let watch;

  /** Returns whether it was running until now. */
  function stop() {
    const wasRunning = state === 'running';
    watch?.disconnect();
    state = 'over';
    if (wasRunning) finish();
    return wasRunning;
  }

  /** The button gets its click after the press. If the press ended the show, the click would start it again. */
  function onPress({ type, key, target }) {
    if (target === button && (type !== 'keydown' || key === 'Enter' || key === ' ')) return;
    stop();
  }

  function onSight(entries) {
    if (state !== 'waiting' || !entries.some(({ isIntersecting }) => isIntersecting)) return;
    watch.disconnect();
    state = 'running';
    start();
  }

  /** Waits for the picture, unless the visitor came for something else, wants no motion or does not look. */
  function offer() {
    if (motion.matches || document.hidden || window.location?.hash || window.scrollY > 0 || !window.IntersectionObserver) return;
    state = 'waiting';
    for (const name of ['pointerdown', 'keydown', 'click', 'scroll']) window.addEventListener(name, onPress, { passive: true });
    for (const [target, name] of [[document, 'visibilitychange'], [motion, 'change'], [window, 'beforeprint']]) target.addEventListener(name, stop);
    watch = new window.IntersectionObserver(onSight, { threshold: SEEN });
    watch.observe(document.querySelector('.stage'));
  }

  return { offer, stop, isRunning: () => state === 'running' };
}

/** Adds the replay to a page that is complete without it. All text goes in as text, never as markup. */
export function startPlayer(document, window) {
  const find = (id) => document.getElementById(id);
  const { names, moments, ends } = JSON.parse(find('night').textContent);
  const [play, slider, speed, ticker, spoken] = ['play', 'slider', 'speed', 'ticker', 'spoken'].map(find);
  const nameOf = new Map(names);
  const end = lengthOf(moments);
  const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
  let isJump = true; // the build has drawn the end of the night already, so nothing glides there
  const isStill = () => isJump || motion.matches;
  const rows = new Map([...document.querySelectorAll('[data-flight]')].map((row) => [row.dataset.flight, createRow(document, row, isStill)]));
  const picture = createPicture(document, { moments, ends });
  const [when, note] = ['board-when', 'board-note'].map(find);
  const noteAtEnd = note?.textContent;
  let pace = paceFor(moments, speed.value);
  let cue = end;
  let spent = pace.length; // the time of the show at the cue; it goes on while the picture stays on a power cut
  let worded = 0; // and when the words under the picture changed
  let playing = false;
  let frame = null; // the time of the last frame, or null while nothing moves
  const isQuick = () => Number(speed.value) > 0;
  const speak = createBubbles(document);
  let air = airtimeOf(moments, pace, isQuick());
  const show = createShow(document, window, { button: play, motion, start: () => { playFrom(0); }, finish });

  /** The sentence of the moment. The one about a power cut stays as long as the field is dark. */
  function describe({ last, quiet }) {
    if (last?.caption && (!quiet || isPowerOut(moments, last, cue))) return last.caption;
    if (quiet) return quiet;
    if (!last) return '';
    return last.flight ? `${nameOf.get(last.flight) ?? last.flight}: ${last.note}` : last.note;
  }

  function tell(board, isOnAir) {
    const isHurried = playing && isQuick() && cue < end;
    const isLoud = !board.quiet && board.last?.loud;
    ticker.className = [isLoud && 'loud', isHurried && 'quick'].filter(Boolean).join(' ');
    const isTooSoon = spent >= worded && spent - worded < WORDS_MS;
    // A power cut and a pause are always told, the other steps only when there is time for them and the radio is silent.
    if (isHurried && !isLoud && !board.quiet && (isOnAir || isTooSoon)) return;
    const words = describe(board);
    if (words === ticker.textContent) return;
    ticker.textContent = words;
    worded = spent;
  }

  function draw() {
    const board = boardAt(moments, cue);
    const isOver = cue >= end;
    const known = new Map(board.rows.map((row) => [row.flight, row]));
    const shown = new Set(onBoard(board.rows, ends.length));
    for (const [flight, row] of rows) row.show(known.get(flight), shown.has(known.get(flight)), isOver);
    if (note) note.textContent = isOver ? noteAtEnd : boardNote(shown.size, ends.length);
    picture.show(board, cue, isStill());
    find('clock').textContent = clock(board.time);
    // The page at rest is the one that the build has drawn, without a bubble.
    const line = isJump ? '' : onAir(air, spent);
    speak(line);
    tell(board, line !== '');
    slider.value = String(cue);
    slider.setAttribute('aria-valuetext', `${clock(board.time)} IST`);
    return board;
  }

  /** Spoken only when the reader stops somewhere; reading out every step would drown the page. */
  function announce() {
    const board = boardAt(moments, cue);
    const flights = onBoard(board.rows, ends.length).map((row) => `${[nameOf.get(row.flight) ?? row.flight, row.status, heldBy(row)].filter(Boolean).join(' ')}.`);
    spoken.textContent = [`${clock(board.time)}.`, describe(board), ...flights].join(' ');
  }

  function tick(now) {
    const elapsed = Math.min(LONGEST_FRAME_MS, now - frame);
    frame = now;
    if (playing) {
      spent = Math.min(pace.length, spent + elapsed);
      cue = pace.cueAt(spent);
      draw();
      if (spent === pace.length) setPlaying(false);
    }
    const turned = isQuick() ? elapsed * HURRY : elapsed;
    const moving = [picture, ...rows.values()].map((part) => part.turn(turned)).includes(true);
    if (playing || moving) window.requestAnimationFrame(tick);
    else frame = null;
  }

  function wake() {
    if (frame !== null) return;
    frame = window.performance.now();
    window.requestAnimationFrame(tick);
  }

  /** At the end the button starts the whole night, and says how long that takes. */
  function nameButton() {
    const next = cue >= end ? showName(pace) : 'Play';
    const now = show.isRunning() ? 'Stop' : 'Pause';
    play.textContent = playing ? now : next;
    play.dataset.playing = String(playing);
  }

  function setPlaying(value) {
    playing = value;
    // What nobody asked for is not read out either.
    if (!playing && !show.stop()) announce();
    nameButton();
  }

  function goTo(value) {
    cue = value;
    spent = pace.timeAt(cue);
    nameButton();
    draw();
    wake();
  }

  function playFrom(value) {
    setPlaying(true);
    goTo(value);
  }

  /** Stops at the end of the night, with every plane and letter where it belongs. */
  function finish() {
    playing = false;
    isJump = true;
    goTo(end);
    isJump = false;
  }

  /** A link leads to a card, a ticket or a section, which is of little use while it, or a part around it, is folded. */
  function unfold() {
    const target = find((window.location?.hash ?? '').slice(1));
    const own = target?.tagName === 'DETAILS' ? target : target?.querySelector('.rest');
    const folded = own ?? target?.parentElement?.closest('details');
    if (!folded) return;
    for (let details = folded; details; details = details.parentElement?.closest('details')) details.open = true;
    target.scrollIntoView();
  }

  play.addEventListener('click', () => {
    if (show.stop()) return;
    if (!playing && cue >= end) {
      playFrom(0);
      return;
    }
    setPlaying(!playing);
    draw(); // not `goTo`, which would start a power cut again from its beginning
    wake();
  });
  slider.addEventListener('input', () => {
    const value = Number(slider.value);
    show.stop(); // moves the slider to the end
    // The slider moves in steps, so its last one may fall just short of the end.
    goTo(value + Number(slider.step) > end ? end : value);
  });
  speed.addEventListener('change', () => {
    show.stop();
    pace = paceFor(moments, speed.value);
    air = airtimeOf(moments, pace, isQuick());
    goTo(cue);
  });
  slider.addEventListener('change', announce);
  window.addEventListener('hashchange', unfold);
  window.addEventListener('beforeprint', () => {
    for (const details of document.querySelectorAll(PRINTED)) details.open = true;
  });

  if (when) when.textContent = 'The replay is not to scale: quiet stretches are skipped.';
  // A night of one moment has an end, but nothing that leads to it.
  for (const part of [play, find('controls')]) part.hidden = end === 0;
  unfold();
  goTo(end);
  isJump = false;
  if (end > 0) show.offer();
}

const COPIED_MS = 2000;

/** A button behind a command that copies it. Where the browser does not let a page do that, it selects the text instead. */
function addCopyButton(document, window, code) {
  const name = 'Copy the command';
  const about = code.dataset.command;
  const [button, status] = ['button', 'span'].map((tag) => document.createElement(tag));
  let timer;

  function show(word, spoken) {
    button.textContent = word;
    status.textContent = spoken;
  }

  async function copy() {
    window.clearTimeout(timer);
    try {
      await window.navigator.clipboard.writeText(code.textContent);
      show('Copied', `Copied the command for ${about}.`);
    } catch {
      window.getSelection().selectAllChildren(code);
      show('Selected, copy it now', `The command for ${about} is selected. Copy it with the keyboard.`);
    }
    timer = window.setTimeout(() => show(name, ''), COPIED_MS);
  }

  button.type = 'button';
  button.className = 'copy';
  button.setAttribute('aria-label', `${name} for ${about}`);
  status.className = 'hidden';
  status.setAttribute('role', 'status'); // read out politely, without taking the focus from the button
  show(name, '');
  button.addEventListener('click', copy);
  code.after(button, status);
}

/** A link that copies a message on its way to the chat program. It opens in any case, and only a copy that worked is told. */
function addCopyToLink(document, window, link) {
  const message = document.getElementById(link.dataset.message);
  const status = document.createElement('span');
  status.className = 'copy-status';
  status.setAttribute('role', 'status');
  link.after(status);
  link.addEventListener('click', async () => {
    status.textContent = '';
    try {
      await window.navigator.clipboard.writeText(message.textContent.trim());
      status.textContent = 'Copied. Paste it into a channel.'; // stays, because the reader is in the other tab now
    } catch {
      status.textContent = 'The browser did not allow the copy.';
    }
  });
}

function startCopying(document, window) {
  const partsOf = (id, selector) => [...document.getElementById(id)?.querySelectorAll?.(selector) ?? []];
  const commands = ['ways', 'questions'].flatMap((id) => partsOf(id, '[data-command]'));
  for (const code of commands) addCopyButton(document, window, code);
  for (const link of partsOf('ways', '[data-message]')) addCopyToLink(document, window, link);
}

/** The cards of the acts slide in once, when they are first seen. A card that nobody has to scroll to stands there already. */
function startCards(document, window) {
  const cards = [...document.querySelectorAll('.act-card')];
  if (cards.length === 0 || !window.IntersectionObserver) return;
  const watch = new window.IntersectionObserver((entries) => {
    for (const { target } of entries.filter(({ isIntersecting }) => isIntersecting)) {
      target.classList.replace('waiting', 'arrived');
      watch.unobserve(target);
    }
  }, { threshold: SEEN });
  for (const card of cards.filter((one) => one.getBoundingClientRect().top > window.innerHeight)) {
    card.classList.add('waiting');
    watch.observe(card);
  }
}

/** How far down the flight path a reader is who looks at `y`: 0 to 1, with an equal part of it for each stretch between two `points`. */
export function pathAt(points, y) {
  const next = points.findIndex((point) => point > y);
  if (next <= 0) return next < 0 ? 1 : 0;
  const from = points[next - 1];
  return (next - 1 + (y - from) / (points[next] - from)) / (points.length - 1);
}

const TURN_FROM = 2; // px: a smaller movement does not turn the plane

/** The small plane at the edge flies along as the reader scrolls, its nose in the direction of the scrolling. Without motion it stands at the end of its way. */
function startFlightPath(document, window) {
  const path = document.getElementById('flight-path');
  const plane = path.querySelector('.path-plane');
  const acts = [...document.querySelectorAll('.act')];
  const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
  let isAsked = false;
  let turnedAt = window.scrollY;

  /** Small steps add up, because `turnedAt` stays where it is until they are worth a turn. */
  function turn(y) {
    if (Math.abs(y - turnedAt) < TURN_FROM) return;
    plane.style.setProperty('--nose', y > turnedAt ? '0deg' : '180deg');
    turnedAt = y;
  }

  function draw() {
    isAsked = false;
    const height = document.documentElement.scrollHeight;
    const room = height - window.innerHeight;
    // The line that is read moves from the top of the window to its bottom, so that the plane arrives with the end of the page.
    const y = room > 0 ? (window.scrollY / room) * height : 0;
    const points = [0, ...acts.map((act) => act.getBoundingClientRect().top + window.scrollY), height];
    const part = motion.matches ? 1 : pathAt(points, y);
    plane.style.transform = `translateY(${Math.round(part * path.clientHeight)}px)`;
    turn(Math.max(0, Math.min(window.scrollY, room))); // a page that springs back at its end does not turn the plane
  }

  function ask() {
    if (isAsked) return;
    isAsked = true;
    window.requestAnimationFrame(draw);
  }

  path.hidden = false;
  for (const name of ['scroll', 'resize']) window.addEventListener(name, ask, { passive: true });
  motion.addEventListener('change', ask);
  ask();
}

/** A night without a log has nothing to replay, one without a recording nothing to hear, and one without a command nothing to copy. */
export function startPage(document, window) {
  startListening(document);
  startCopying(document, window);
  if (document.getElementById('night')) startPlayer(document, window);
  if (!document.getElementById('flight-path')) return;
  startCards(document, window);
  startFlightPath(document, window);
}

if (globalThis.document) startPage(globalThis.document, globalThis.window);
