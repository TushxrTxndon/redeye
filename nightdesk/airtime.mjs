import { OUT_MS } from './places.mjs';

// When the radio speaks during the replay. The browser loads this file too.

const LEAST_MS = 1200; // nobody reads a line in less
const MOST_MS = 2500;
const SILENCE = 5; // more telling than any line

const endOf = ({ from, until }) => until ?? from + LEAST_MS;
const byStart = (a, b) => a.from - b.from;

/** The lines of a moment. After a power cut the radio is back when the lights are. */
function callsAt({ cue, loud, radio }, next, { timeAt }) {
  if (!radio) return [];
  const { line, weight, dark } = radio;
  const from = timeAt(cue);
  if (!loud || !next) return [{ from, line, weight }];
  const lit = timeAt(Math.min(cue + OUT_MS, next.cue));
  return [...(dark ? [{ from, until: lit, line: dark, weight: SILENCE }] : []), { from: lit, line, weight }];
}

/**
 * The lines that a show has time for, as { from, until, line } in milliseconds of the show. Where two would meet, the more
 * telling one is kept. A quick show leaves out the everyday ones, and those that its end would cut off.
 */
export function airtimeOf(moments, pace, isQuick) {
  const calls = moments.flatMap((moment, index) => callsAt(moment, moments[index + 1], pace))
    .filter((call) => !isQuick || (call.weight > 1 && endOf(call) <= pace.length));
  const kept = [];
  for (const call of calls.toSorted((a, b) => b.weight - a.weight || byStart(a, b))) {
    if (kept.every((other) => call.from >= endOf(other) || endOf(call) <= other.from)) kept.push(call);
  }
  const last = isQuick ? pace.length : Infinity;
  return kept.sort(byStart).map(({ from, until, line }, index) =>
    ({ from, until: until ?? Math.min(from + MOST_MS, kept[index + 1]?.from ?? last), line }));
}

/** The line at a time of the show, or ''. */
export const onAir = (air, time) => air.find(({ from, until }) => from <= time && time < until)?.line ?? '';
