import { clean, count, stamp } from '../blackbox/text.mjs';
import { listOf } from '../nightdesk/text.mjs';
import { nameFlight, NOT_CHECKED, paragraphs, safe, table } from './text.mjs';

const HEAD = ['Planned for', 'Killed at', 'What was running', 'First line in the log after it', 'Went on with'];

const named = ({ events }, name) => events.filter(({ event }) => event === name);
const add = (numbers) => numbers.reduce((sum, number) => sum + number, 0);

/** Each kill with what the log says between it and the next one. `after` is null when there is no log. */
export function killsOf({ watch, events }) {
  const kills = named(watch, 'killed');
  return kills.map((kill, index) => {
    const until = kills[index + 1]?.at ?? Infinity;
    return { ...kill, after: events && events.filter(({ at }) => at > kill.at && at < until) };
  });
}

/** How many restarts of the night followed a planned kill, or null when there is no log to tell. */
export function plannedRestarts({ watch, events }) {
  if (!events) return null;
  return killsOf({ watch, events }).filter(({ after }) => after.some(({ event }) => event === 'shift-resume')).length;
}

function timeOf(value) {
  const time = Date.parse(value);
  return Number.isNaN(time) ? NOT_CHECKED : stamp(time);
}

function backAfter({ at, after }) {
  if (!after) return NOT_CHECKED;
  return after.length > 0 ? `${Math.ceil((after[0].at - at) / 1000)} s` : 'none';
}

function wentOnWith({ flight, after }) {
  if (!after) return NOT_CHECKED;
  const next = after.find((event) => event.event === 'step-start' && event.flight === flight);
  return next ? safe(next.agent) : 'no step of this pull request';
}

function skippedLine(skipped) {
  if (skipped.length === 0) return '';
  const reasons = [...new Set(skipped.map(({ why }) => clean(why)))];
  return `Why the others did not take place: ${safe(reasons.join('; '))}.`;
}

/** The kills that the watchman wrote down before it made them, or '' without its file. */
export function killsText({ watch, events, results }) {
  if (!watch) return '';
  const kills = killsOf({ watch, events });
  const skipped = named(watch, 'skipped');
  // A plug that comes too late plans no moments and notes only how many kills it leaves out.
  const planned = add(named(watch, 'planned').map((entry) => listOf(entry.kills).length))
    + add(skipped.map((entry) => (Number.isSafeInteger(entry.kills) ? entry.kills : 0)));
  const unread = watch.unreadable.length + Number(watch.cutOff);
  const rows = kills.map((kill) => [
    timeOf(kill.plannedAt), stamp(kill.at), `${safe(kill.step)}, ${nameFlight(kill.flight, results)}`, backAfter(kill), wentOnWith(kill),
  ]);
  const intro = `${count(planned, 'kill')} of Redeye ${planned === 1 ? 'was' : 'were'} planned, ${kills.length} took place.`;
  return paragraphs([
    '**Planned kills**',
    planned + kills.length === 0 ? 'No kill was planned.' : `${intro} The watchman wrote down the times first.`,
    rows.length > 0 && table(HEAD, rows),
    skippedLine(skipped),
    unread > 0 && `${count(unread, 'line')} in the file of the watchman could not be read.`,
  ]);
}
