import { findRepeats, spendTime } from './steps.mjs';
import { count, duration, few, HOUR_MS, stamp } from './text.mjs';
import { check } from './verdict.mjs';

const SHORTEST_NIGHT_MS = 6 * HOUR_MS;
// Redeye writes a heartbeat after every poll, and its longest steps give up after about 20 minutes.
const LONGEST_SILENCE_MS = HOUR_MS;

const EMPTY = 'The log holds no event.';

function longestSilence(events) {
  return events.slice(1).reduce((longest, { at }, index) => {
    const from = events[index].at;
    return at - from > longest.ms ? { ms: at - from, from, to: at } : longest;
  }, { ms: 0, from: events[0].at, to: events[0].at });
}

export function nightLength({ log }) {
  const end = check('night-length', 'The night was at least 6 hours, without an hour of silence');
  if (!log.ok) return end.notChecked(log.why);
  const { events } = log.data;
  if (events.length === 0) return end.notChecked(EMPTY);
  const [from, to] = [events[0].at, events.at(-1).at];
  const silence = longestSilence(events);
  const evidence = `${duration(Math.max(0, to - from))}, from ${stamp(from)} to ${stamp(to)}. `
    + `Longest silence: ${duration(silence.ms)}, from ${stamp(silence.from)} to ${stamp(silence.to)}.`;
  const holds = to - from >= SHORTEST_NIGHT_MS && silence.ms < LONGEST_SILENCE_MS;
  return holds ? end.confirmed(evidence) : end.contradicted(evidence);
}

/** Only reports. It is confirmed when the time could be added up. */
export function timeSpent({ log }) {
  const end = check('time-spent', 'How the night was spent (only reports)');
  if (!log.ok) return end.notChecked(log.why);
  const { events } = log.data;
  if (events.length === 0) return end.notChecked(EMPTY);
  const { steps, waiting, idle, cutOff, perStep } = spendTime(events);
  const whole = steps + waiting + idle + cutOff;
  const share = (ms) => `${duration(ms)} (${whole > 0 ? Math.round((ms / whole) * 100) : 0}%)`;
  const longest = perStep.slice(0, 3).map(([step, ms]) => `${step} ${duration(ms)}`).join(', ');
  const most = longest === '' ? '' : `, most in ${longest}`;
  const facts = [
    idle > whole / 2 && 'Most of the night was idle.',
    `Nothing to do: ${share(idle)}. Inside steps: ${share(steps)}${most}.`,
    `Waiting between tries for GitHub, SonarQube or the model: ${share(waiting)}; a wait inside a step counts as the step.`,
    cutOff > 0 && `Cut off before a restart: ${share(cutOff)}.`,
  ];
  return end.confirmed(facts.filter(Boolean).join(' '));
}

/** The ids of all flights in the log, each with the statuses it ended with. */
function loggedFlights(events) {
  const flights = new Map();
  for (const { flight, event, status } of events) {
    if (flight === undefined) continue;
    if (!flights.has(flight)) flights.set(flight, new Set());
    if (event === 'flight-done') flights.get(flight).add(status);
  }
  return flights;
}

function compareFlights(results, logged, over) {
  const wrong = [];
  const open = [];
  for (const { id, status } of results) {
    const ends = logged.get(id);
    if (!ends) wrong.push(`${id} is in the summary but not in the log`);
    else if (ends.size === 0) open.push(`the log does not say how ${id} ended`);
    else if (ends.size > 1 || !ends.has(status)) wrong.push(`${id} is ${status} in the summary and ${[...ends].join(' and ')} in the log`);
  }
  const known = new Set(results.map(({ id }) => id));
  for (const [id, ends] of logged) {
    if (known.has(id)) continue;
    // Once the shift is over, no flight may be left out. Before that it may still be under way.
    if (ends.size > 0 || over) wrong.push(`${id} is in the log but not in the summary`);
    else open.push(`${id} has not ended yet and is not in the summary`);
  }
  return { wrong, open };
}

const unreadableNote = ({ unreadable }) => `${count(unreadable.length, 'line')} of the log cannot be read`;

export function sameFlights({ log, summary }) {
  const end = check('same-flights', 'The log and the summary tell of the same flights');
  if (!log.ok) return end.notChecked(log.why);
  if (!summary.ok) return end.notChecked(summary.why);
  const { results } = summary.data;
  const { events, unreadable } = log.data;
  const over = events.some(({ event }) => event === 'shift-end');
  const { wrong, open } = compareFlights(results, loggedFlights(events), over);
  if (wrong.length > 0) return end.contradicted(`${few(wrong)}.`);
  if (open.length > 0) return end.notChecked(`No difference found, but ${few(open)}.`);
  if (unreadable.length > 0) return end.notChecked(`No difference found, but ${unreadableNote(log.data)}.`);
  const list = results.map(({ id, status }) => `${id} ${status}`);
  return end.confirmed(results.length === 0 ? 'Neither of them has a flight.' : `${count(results.length, 'flight')} in both: ${few(list, 8)}.`);
}

const describeRepeat = ({ flight, step, finishedAt, startedAt }) =>
  `${step} of ${flight} finished at ${stamp(finishedAt)} and started again at ${stamp(startedAt)}`;

export function noRepeats({ log }) {
  const end = check('no-repeats', 'No finished step was repeated after a restart');
  if (!log.ok) return end.notChecked(log.why);
  const { events, unreadable } = log.data;
  if (events.length === 0) return end.notChecked(EMPTY);
  const found = findRepeats(events);
  const repeats = found.filter(({ kind }) => kind === 'repeat');
  const restarts = count(events.filter(({ event }) => event === 'shift-resume').length, 'restart');
  if (repeats.length > 0) return end.contradicted(`${restarts}. ${few(repeats.map(describeRepeat))}.`);
  if (found.length > 0) return end.notChecked(`${few(found.map(describeRepeat))}; the log does not show whether that was a repair loop.`);
  if (unreadable.length > 0) return end.notChecked(`No repeat found, but ${unreadableNote(log.data)}.`);
  const steps = events.filter(({ event }) => event === 'step-done').length;
  return end.confirmed(`${restarts}, ${count(steps, 'finished step')}, none of them repeated outside a repair loop.`);
}

export function soundLog({ log }) {
  const end = check('sound-log', 'Every line can be read, and the times never run backwards');
  if (!log.ok) return end.notChecked(log.why);
  const { events, unreadable, cutOff } = log.data;
  if (unreadable.length > 0) return end.contradicted(`${unreadableNote(log.data)}: line ${few(unreadable, 5)}.`);
  if (events.length === 0) return end.notChecked(EMPTY);
  const index = events.findIndex(({ at }, i) => i > 0 && at < events[i - 1].at);
  if (index > 0) {
    const { line, at } = events[index];
    return end.contradicted(`Line ${line} is from ${stamp(at)}, but the event before it is from ${stamp(events[index - 1].at)}.`);
  }
  const torn = cutOff ? ' The last write was cut off, as when a process is killed.' : '';
  return end.confirmed(`${count(events.length, 'event')}, in order.${torn}`);
}

export const checkLog = (night) => [nightLength, timeSpent, sameFlights, noRepeats, soundLog].map((run) => run(night));
