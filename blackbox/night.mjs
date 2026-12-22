import { readdirSync, readFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { read, unread } from './verdict.mjs';

const TIME = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,9})?Z$/;
const ENDINGS = ['-summary.json', '-report.html', '-report.md', '.jsonl', '.log'];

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

function readText(path, what, use) {
  try {
    return use(readFileSync(path, 'utf8'));
  } catch (error) {
    const why = error.code === 'ENOENT' ? 'is missing' : `could not be read (${error.code ?? error.name})`;
    return unread(`The ${what} ${why}.`);
  }
}

/** `path` is runs/<runId>, with or without the ending of one of its files. */
export function readNight(path) {
  const ending = ENDINGS.find((name) => path.endsWith(name)) ?? '';
  const stem = ending ? path.slice(0, -ending.length) : path;
  return {
    runId: basename(stem),
    log: readText(join(dirname(stem), `${basename(stem)}.jsonl`), 'log', (text) => read(parseLog(text))),
    summary: readText(join(dirname(stem), `${basename(stem)}-summary.json`), 'summary', parseSummary),
  };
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
  let names;
  try {
    names = readdirSync(dir);
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
  const nights = names.filter((name) => name.endsWith('.jsonl')).map((name) => readNight(join(dir, name)));
  return nights.reduce((best, night) => (best === null || lengthOf(night) > lengthOf(best) ? night : best), null);
}
