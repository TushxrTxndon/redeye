// The replay: moments and a position give the state of the board. The browser loads this file too, so it
// imports nothing. A position is a `cue`, in milliseconds of the show, because the show is not to scale:
// quiet stretches are skipped quickly, and events of the same second are pulled apart.

const DRUM = ' ABCDEFGHIJKLMNOPQRSTUVWXYZ';
const TURNS = 5; // letters that pass before a flap shows the right one

const IST_MS = 5.5 * 3_600_000; // India has no summer time

/** The time of day in IST, as everywhere on the page. The log itself is in UTC. */
export function clock(time) {
  return time > 0 ? new Date(time + IST_MS).toISOString().slice(11, 19) : 'unknown';
}

export function span(milliseconds) {
  const seconds = Math.round(milliseconds / 1000);
  if (seconds < 60) return `${seconds} s`;
  const minutes = Math.round(seconds / 60);
  return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}

/** The length of a recording as on a player: 1:05. */
export function playTime(seconds) {
  const whole = Math.round(seconds);
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`;
}

/** The same in words: 34 seconds, 1 minute 5 seconds. */
export function lengthInWords(seconds) {
  const whole = Math.round(seconds);
  const parts = [[Math.floor(whole / 60), 'minute'], [whole % 60, 'second']].filter(([number]) => number > 0);
  return parts.map(([number, unit]) => `${number} ${unit}${number === 1 ? '' : 's'}`).join(' ') || 'under a second';
}

export const lengthOf = (moments) => moments.at(-1)?.cue ?? 0;

const HOLD_MS = 1200; // how long a quick show stays on a power cut
const LIGHT_MS = 400; // and how long the lights are on after it, so that two cuts do not look like one
const LEAST = 1 / 4; // the part of a show that is left for the night itself, however many cuts it had

const portion = (part, whole) => (whole > 0 ? part / whole : 0);

/** How much of the show the way from one moment to the next gets: half by the clock, half by what happened. */
function sharesOf(moments) {
  const [events, time] = [lengthOf(moments), (moments.at(-1)?.at ?? 0) - (moments[0]?.at ?? 0)];
  const halves = events > 0 && time > 0 ? 2 : 1;
  return moments.slice(1).map(({ cue, at }, index) => (portion(cue - moments[index].cue, events) + portion(at - moments[index].at, time)) / halves);
}

/** Reads a line through `points` at `value`: from milliseconds to the cue, or back. Where it stands still, the first one counts. */
function readLine(points, from, to, value) {
  const index = points.findIndex((point) => point[from] >= value);
  if (index <= 0) return points.at(index)[to];
  const [a, b] = [points[index - 1], points[index]];
  return a[to] + ((b[to] - a[to]) * (value - a[from])) / (b[from] - a[from]);
}

/**
 * The whole night in `seconds`, with the field dark for `hold` ms at every power cut. A shorter night is not stretched.
 * With more cuts than fit the show gets longer: shorter ones would only flicker.
 */
export function paceOf(moments, { seconds, hold }) {
  const wanted = Math.min(seconds * 1000, lengthOf(moments));
  // The night is over at its last moment, so a cut there is never dark.
  const held = moments.slice(0, -1).filter(({ loud }) => loud).length * (hold + LIGHT_MS);
  const moving = Math.max(wanted - held, wanted * LEAST);
  const points = [{ ms: 0, cue: 0 }];
  const go = (ms, cue) => points.push({ ms: points.at(-1).ms + ms, cue });
  sharesOf(moments).forEach((share, index) => {
    const [{ cue, loud }, next] = [moments[index], moments[index + 1]];
    if (loud) {
      go(hold, cue);
      go(moving * share, Math.max(cue, next.cue - 1));
    }
    go(loud ? LIGHT_MS : moving * share, next.cue);
  });
  return {
    length: points.at(-1).ms,
    cueAt: (ms) => readLine(points, 'ms', 'cue', ms),
    timeAt: (cue) => readLine(points, 'cue', 'ms', cue),
  };
}

/** The pace for a choice in the list of speeds: a number of seconds, or 0 for every step. */
export function paceFor(moments, choice) {
  const seconds = Number(choice);
  if (seconds > 0) return paceOf(moments, { seconds, hold: HOLD_MS });
  return { length: lengthOf(moments), cueAt: (ms) => ms, timeAt: (cue) => cue };
}

/** The length of a show in words: 20 seconds, 1 minute. */
export function inWords(milliseconds) {
  const seconds = Math.round(milliseconds / 1000);
  const [number, unit] = seconds < 60 ? [seconds, 'second'] : [Math.round(milliseconds / 60_000), 'minute'];
  return `${number} ${unit}${number === 1 ? '' : 's'}`;
}

export const showName = (pace) => `The night in ${inWords(pace.length)}`;

/** Who has the flight now, or '' when nobody has. */
export const heldBy = (row) => (row?.holder ? `With the ${row.holder}` : '');

function rowsAfter(passed) {
  const rows = new Map();
  passed.forEach(({ flight, at, status, tone, note, holder }, turn) => {
    if (!flight) return;
    const row = rows.get(flight) ?? { flight, since: at, status: 'Unknown', tone: 'unknown', holder: '' };
    rows.set(flight, { ...row, note, changed: turn, holder: holder ?? row.holder, ...(status && { status, tone }) });
  });
  return [...rows.values()];
}

const ALL_FIT = 12; // flights that the board shows without leaving any out
const SHOWN = 10;

export const isCrowded = (total) => total > ALL_FIT;

/** The rows that the board has room for on a night with `total` flights: those that changed last, in the order they came in. */
export function onBoard(rows, total) {
  if (!isCrowded(total)) return rows;
  const latest = new Set(rows.toSorted((a, b) => b.changed - a.changed).slice(0, SHOWN));
  return rows.filter((row) => latest.has(row));
}

/** What a board that leaves flights out says about it. */
export const boardNote = (shown, total) =>
  (shown < SHOWN ? `${shown} of ${total} flights, the others are not booked yet.` : `${shown} of ${total} flights, the last to change.`);

/** What the board shows at a cue: the clock, one row per flight so far, the last moment, and the quiet it is in. */
export function boardAt(moments, cue) {
  const passed = moments.filter((moment) => moment.cue <= cue);
  const last = passed.at(-1) ?? null;
  const next = moments[passed.length] ?? null;
  const part = last && next ? (cue - last.cue) / (next.cue - last.cue) : 0;
  return {
    passed: passed.length,
    time: last ? last.at + part * ((next?.at ?? last.at) - last.at) : 0,
    rows: rowsAfter(passed),
    last,
    quiet: part > 0 ? next.quiet : '',
  };
}

/** The letters of a split-flap board on their way from one word to another, `part` of the way. */
export function flip(from, to, part) {
  const width = Math.max(from.length, to.length);
  const letters = Array.from({ length: width }, (_, index) => {
    const target = to[index] ?? ' ';
    // The flaps on the left stop first.
    const left = Math.ceil((1 - part) * TURNS + index / width - part);
    if (part >= 1 || left <= 0 || target === from[index]) return target;
    const at = Math.max(0, DRUM.indexOf(target.toUpperCase()));
    return DRUM[(at - left + DRUM.length) % DRUM.length];
  });
  return letters.join('').trimEnd();
}
