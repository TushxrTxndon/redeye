import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { read, unread } from './verdict.mjs';

const TIME = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,9})?Z$/;
const LOG = '.jsonl';
// They lie next to the log of the same night, and are none.
const OTHERS = ['-trace.jsonl', '-watchman.jsonl'];
const SUMMARY = '-summary.json';
const ENDINGS = [LOG, SUMMARY, '\\'];
// The form that newShift of src/state.mjs gives a run id.
const RUN_ID = /^\d{8}-\d{6}-[0-9a-f]{4}$/;

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const isText = (value) => typeof value === 'string' && value !== '';
const isFlightId = (value) => value === undefined || isText(value);

function parse(text) {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/** An event with its time in milliseconds and its line number, or null when the line does not hold one. */
function toEvent(text, line) {
  const event = parse(text);
  if (!isObject(event) || !isText(event.agent) || !isText(event.event) || !isFlightId(event.flight)) return null;
  const at = TIME.test(event.at) ? Date.parse(event.at) : Number.NaN;
  return Number.isNaN(at) ? null : { ...event, at, line };
}

/** Unlike `readEvents` of src/log.mjs this goes on after a bad line, because a bad line is a finding here. */
export function parseLog(text) {
  const lines = text.split('\n');
  // What follows the last line break is a write that was cut off, unless it is whole.
  const tail = lines.pop();
  const cutOff = tail.trim() !== '' && parse(tail) === undefined;
  if (!cutOff) lines.push(tail);
  const events = [];
  const unreadable = [];
  for (const [index, line] of lines.entries()) {
    if (line.trim() === '') continue;
    const event = toEvent(line, index + 1);
    if (event) events.push(event);
    else unreadable.push(index + 1);
  }
  return { events, unreadable, cutOff };
}

function parseSummary(text) {
  const summary = parse(text);
  const valid = isObject(summary) && isObject(summary.shift) && Array.isArray(summary.results)
    && summary.results.every((result) => isObject(result) && isText(result.id));
  return valid ? read(summary) : unread('The summary is not in the form that Redeye writes.');
}

/** The run id in what a person typed, `<runId>` or `runs/<runId>`, or null when it is anything else. */
export function runIdOf(typed) {
  const name = typed.replace(/^runs[\\/]/, '');
  const ending = ENDINGS.find((end) => name.endsWith(end)) ?? '';
  const id = name.slice(0, name.length - ending.length);
  return RUN_ID.test(id) ? id : null;
}

/** The names in a folder. A folder that is not there holds none. */
function namesIn(dir) {
  try {
    return readdirSync(dir);
  } catch (error) {
    if (error.code === 'ENOENT') return [];
    throw error;
  }
}

/** `wanted` is only compared. The path that is opened is made from the name in the listing. */
function readListed({ dir, names }, wanted, what, use) {
  const listed = names.find((name) => name === wanted);
  if (listed === undefined) return unread(`The ${what} is missing.`);
  try {
    return use(readFileSync(join(dir, listed), 'utf8'));
  } catch (error) {
    return unread(`The ${what} could not be read (${error.code ?? error.name}).`);
  }
}

function readFrom(folder, runId) {
  return {
    runId,
    log: readListed(folder, `${runId}${LOG}`, 'log', (text) => read(parseLog(text))),
    summary: readListed(folder, `${runId}${SUMMARY}`, 'summary', parseSummary),
  };
}

/** The night with this id, or null when the folder has neither its log nor its summary. */
export function readNight(dir, runId) {
  const names = namesIn(dir);
  const isThere = names.some((name) => name === `${runId}${LOG}` || name === `${runId}${SUMMARY}`);
  return isThere ? readFrom({ dir, names }, runId) : null;
}

/** From the first to the last event, or null when there is no event. */
export function spanOf({ log }) {
  const events = log.ok ? log.data.events : [];
  return events.length > 0 ? { from: events[0].at, to: events.at(-1).at } : null;
}

function lengthOf(night) {
  const span = spanOf(night);
  return span ? span.to - span.from : -1;
}

/** The longest night in a folder, or null when it holds none. */
export function longestNight(dir) {
  const names = namesIn(dir);
  const isLog = (name) => name.endsWith(LOG) && !OTHERS.some((other) => name.endsWith(other));
  const nights = names.filter(isLog).map((name) => readFrom({ dir, names }, name.slice(0, -LOG.length)));
  return nights.reduce((best, night) => (best === null || lengthOf(night) > lengthOf(best) ? night : best), null);
}
