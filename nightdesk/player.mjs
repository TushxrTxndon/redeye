import { startListening } from './listen.mjs';
import { createPicture } from './picture.mjs';
import { boardAt, clock, flip, heldBy, lengthOf } from './replay.mjs';

const FLIP_MS = 500;
// A tab that was in the background goes on where it was, not where it would have been.
const LONGEST_FRAME_MS = 250;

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
  return {
    show(row) {
      element.hidden = !row;
      if (!row) return;
      flap.show(row.status);
      status.dataset.tone = row.tone;
      remark.textContent = row.note;
      holder.textContent = heldBy(row);
    },
    turn: flap.turn,
  };
}

/** Adds the replay to a page that is complete without it. All text goes in as text, never as markup. */
export function startPlayer(document, window) {
  const find = (id) => document.getElementById(id);
  const { names, moments, ends } = JSON.parse(find('night').textContent);
  const [play, slider, speed, ticker, spoken] = ['play', 'slider', 'speed', 'ticker', 'spoken'].map(find);
  const nameOf = new Map(names);
  const end = lengthOf(moments);
  const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const isStill = () => motion.matches;
  const rows = new Map([...document.querySelectorAll('[data-flight]')].map((row) => [row.dataset.flight, createRow(document, row, isStill)]));
  const picture = createPicture(document, { moments, ends });
  let isFirst = true; // the build has drawn the end of the night already, so nothing glides there
  let cue = end;
  let playing = false;
  let frame = null; // the time of the last frame, or null while nothing moves

  function describe({ last, quiet }) {
    if (quiet) return quiet;
    if (!last) return '';
    return last.flight ? `${nameOf.get(last.flight) ?? last.flight}: ${last.note}` : last.note;
  }

  function draw() {
    const board = boardAt(moments, cue);
    const shown = new Map(board.rows.map((row) => [row.flight, row]));
    for (const [flight, row] of rows) row.show(shown.get(flight));
    picture.show(board, cue, isFirst || isStill());
    isFirst = false;
    find('clock').textContent = clock(board.time);
    ticker.textContent = describe(board);
    ticker.className = !board.quiet && board.last?.loud ? 'loud' : '';
    slider.value = String(cue);
    slider.setAttribute('aria-valuetext', `${clock(board.time)} UTC`);
    return board;
  }

  /** Spoken only when the reader stops somewhere; reading out every step would drown the page. */
  function announce() {
    const board = boardAt(moments, cue);
    const flights = board.rows.map((row) => `${[nameOf.get(row.flight) ?? row.flight, row.status, heldBy(row)].filter(Boolean).join(' ')}.`);
    spoken.textContent = [`${clock(board.time)} UTC.`, describe(board), ...flights].join(' ');
  }

  function tick(now) {
    const elapsed = Math.min(LONGEST_FRAME_MS, now - frame);
    frame = now;
    if (playing) {
      cue = Math.min(end, cue + elapsed * Number(speed.value));
      draw();
      if (cue === end) setPlaying(false);
    }
    const moving = [picture, ...rows.values()].map((part) => part.turn(elapsed)).includes(true);
    if (playing || moving) window.requestAnimationFrame(tick);
    else frame = null;
  }

  function wake() {
    if (frame !== null) return;
    frame = window.performance.now();
    window.requestAnimationFrame(tick);
  }

  function setPlaying(value) {
    playing = value;
    play.textContent = playing ? 'Pause' : 'Play';
    if (!playing) announce();
  }

  /** A link to a flight leads to its card, which is of little use while it is folded. */
  function unfold() {
    const target = find((window.location?.hash ?? '').slice(1));
    if (target?.tagName === 'DETAILS') target.open = true;
  }

  play.addEventListener('click', () => {
    if (!playing && cue >= end) cue = 0;
    setPlaying(!playing);
    draw();
    wake();
  });
  slider.addEventListener('input', () => {
    // The slider moves in steps, so its last one may fall just short of the end.
    cue = Number(slider.value) + Number(slider.step) > end ? end : Number(slider.value);
    draw();
    wake();
  });
  slider.addEventListener('change', announce);
  window.addEventListener('hashchange', unfold);
  window.addEventListener('beforeprint', () => {
    for (const details of document.querySelectorAll('details')) details.open = true;
  });

  document.querySelector('caption')?.replaceChildren('Times are UTC. The replay is not to scale: quiet stretches are skipped.');
  find('controls').hidden = false;
  unfold();
  draw();
  wake();
}

/** A night without a log has nothing to replay, and one without a recording nothing to hear. */
export function startPage(document, window) {
  startListening(document);
  if (document.getElementById('night')) startPlayer(document, window);
}

if (globalThis.document) startPage(globalThis.document, globalThis.window);
