import { plainly } from '../src/decisions.mjs';
import { placeFor } from './places.mjs';
import { createRadio } from './radio.mjs';
import { clock, span } from './replay.mjs';
import { inOneLine, tellSonar } from './sonar.mjs';
import { clip, count, listOf, sentence } from './text.mjs';
import { stepWords, wordFor } from './words.mjs';

const QUIET_MS = 120_000;
// How long the show stays on a moment. A minute of the night takes a second, within these bounds.
const BEAT = { note: 150, status: 700, loud: 2500, longest: 2500 };

const said = (value) => clip(typeof value === 'object' ? JSON.stringify(value) : value);
const because = (text, reason) => sentence(reason ? `${text}: ${reason}` : text);
const capital = (text) => text.charAt(0).toUpperCase() + text.slice(1);
const plain = (text) => clip(inOneLine(tellSonar(typeof text === 'object' ? said(text) : text)), 900);
const nameOf = (event) => clip(event.agent, 60) || 'unnamed step';

/** What each flight in the air was doing when the log broke off, and every step it had finished. */
export function inTheAir(events) {
  const air = new Map();
  const finished = new Map();
  for (const { event, flight, agent } of events) {
    if (event === 'flight-start') air.set(flight, { step: null, open: false });
    if (event === 'step-start') air.set(flight, { step: agent, open: true });
    if (event === 'step-done') {
      air.set(flight, { step: agent, open: false });
      finished.set(flight, (finished.get(flight) ?? new Set()).add(agent));
    }
    if (['flight-waits', 'flight-failed', 'flight-done'].includes(event)) air.delete(flight);
  }
  return [...air].map(([flight, last]) => ({ flight, ...last, finished: finished.get(flight) ?? new Set() }));
}

/** How a flight went on after a cut, as { note, short, isRepeat }, or null when the log does not show it. `short` ends a sentence. */
function wentOn({ flight, step, open, finished }, after) {
  const first = after.find((event) => event.event === 'step-start' && event.flight === flight)?.agent;
  if (!first) return null;
  const name = stepWords(first).called;
  if (open && first === step) {
    return { note: `${capital(name)} was cut off half-way and started again, no finished step was repeated.`, short: `${name}, cut off half-way, started again` };
  }
  if (finished.has(first)) return { note: `It went on with ${name}, which had been finished before.`, short: `it went on with ${name}, which had been finished before`, isRepeat: true };
  return { note: `It went on with ${name}, no finished step was repeated.`, short: `it went on with ${name}` };
}

/** The kill of the watchman that this restart came from, or undefined when nobody had planned it. */
function killBefore({ events, index, kills, time }) {
  const last = events.slice(0, index).findLast((event) => event.event === 'shift-resume');
  const since = Date.parse(last?.at) || 0;
  return kills.findLast(({ at }) => at > since && at <= time);
}

function cutWords(cut, kill) {
  if (kill) return `Planned power cut. The watchman pulled the plug at ${clock(kill.at)}, to test the restart. It had set the time before: ${clock(kill.plannedAt)}.`;
  return cut.length > 0 ? 'Power cut.' : 'Restart.';
}

/** The restart in one sentence, for the moment in which the field is dark: planned or not, how long, and what went on. */
function cutCaption({ cut, kill, gap, went }) {
  const unplanned = cut.length > 0 ? 'Power cut, not planned as far as the record shows' : 'Restart, not planned as far as the record shows';
  const unseen = cut.length > 0 ? 'the log does not show what went on' : 'no flight was in the air';
  return `${kill ? 'Planned power cut' : unplanned}: Redeye was back ${span(gap)} after the last line in the log, and ${went[0]?.short ?? unseen}.`;
}

/** The log has no line for the cut itself, only the last line before it and the first one after it. */
function restart(event, { events, index, gap, kills, time }) {
  const later = events.slice(index + 1);
  const end = later.findIndex((other) => other.event === 'shift-resume');
  const after = end === -1 ? later : later.slice(0, end);
  const cut = inTheAir(events.slice(0, index));
  const back = `Back ${span(gap)} after the last line in the log.`;
  const went = cut.map((flight) => wentOn(flight, after)).filter(Boolean);
  const kill = killBefore({ events, index, kills, time });
  const note = [cutWords(cut, kill), back, ...went.map((flight) => flight.note)].join(' ');
  // Only what the log shows: each flight in the air went on, and none with a step that it had finished.
  const isClean = cut.length > 0 && went.length === cut.length && !went.some(({ isRepeat }) => isRepeat);
  return { note, caption: cutCaption({ cut, kill, gap, went }), loud: true, trouble: 'restart', kill, back: gap, isClean, hit: clip(cut[0]?.flight, 100) };
}

function stepDone(event) {
  const { after, doing } = stepWords(event.agent);
  // The debrief asks for another repair only when the last one was refused. Older logs send it straight to the order.
  if (event.agent === 'tower-debrief' && ['brief', 'order'].includes(event.next)) return { note: 'The repair was refused. Going round again.' };
  return { note: `Done: ${doing}.`, ...(after && { status: after, tone: '' }) };
}

/** The role in the name of a step: `inspector-head` is work of the Inspector. */
function roleIn(step) {
  const [role] = clip(step, 40).split('-');
  return capital(role);
}

/** Who did not answer. An agent has the name of its role, and only a step has a hyphen in its name. */
const roleOf = (event) => (/^[a-z]{1,40}$/.test(event.agent) ? `the ${roleIn(event.agent)}` : nameOf(event));

/** Until the first hand-over only the steps tell who has the flight; from then on the hand-overs do. */
function stepStart(event, { handed }) {
  const { during, doing } = stepWords(event.agent);
  const holder = handed.has(clip(event.flight, 100)) ? undefined : roleIn(event.agent);
  return { note: sentence(doing), holder, place: 'work', ...(during && { status: during, tone: '' }) };
}

function handedOver({ from, to, attempt, what }) {
  const taker = clip(to, 40);
  const relay = {
    route: `${clip(from, 40) || 'Someone'} to ${taker || 'someone'}`,
    what: sentence(said(what ?? '')) || 'The log does not say what.',
    attempt: Number.isInteger(attempt) ? attempt : 0,
  };
  return { note: `${relay.route}: ${sentence(plain(what ?? '')) || relay.what}`, holder: taker || undefined, relay };
}

function announced({ headline, handover }) {
  const texts = [headline && 'a headline', handover && 'a handover'].filter(Boolean).join(' and ');
  return { note: `The Announcer wrote ${texts || 'nothing that could be used'}.` };
}

function morningTold({ voice, discord }) {
  const parts = [
    voice !== undefined && (voice ? 'The handover was spoken.' : 'The voice did not work.'),
    discord !== undefined && (discord ? 'Discord was told.' : 'Discord could not be told.'),
  ];
  return { note: parts.filter(Boolean).join(' '), ...([voice, discord].includes(false) && { trouble: 'morning' }) };
}

function booked({ checks }) {
  const names = listOf(checks).map((name) => clip(name, 60)).join(', ');
  return { status: 'Booked', tone: 'on-time', place: 'approach', note: because('Booked', names && `red checks ${names}`) };
}

function done({ status, why }) {
  const word = wordFor(status);
  return { ...word, holder: '', place: placeFor(word.tone), note: because(word.status, plainly(plain(why))) };
}

const repairName = ({ attempt }) => `repair ${said(attempt) || 'without a number'}`;

// An event that is new here is told by its name.
const TELL = new Map([
  ['shift-start', () => ({ note: 'The night shift starts.' })],
  ['shift-resume', restart],
  ['shift-end', () => ({ note: 'The night shift ends.' })],
  ['heartbeat', () => ({ note: 'The log ends here, with the shift still open.' })],
  ['nothing-to-do', ({ why }) => ({ note: because('Nothing to do', said(why)) })],
  ['poll-failed', ({ error }) => ({ note: because('GitHub did not answer', said(error)), trouble: 'poll' })],
  ['flight-booked', booked],
  ['flight-start', ({ resumes }) => ({ status: 'Boarding', tone: '', place: 'work', note: resumes > 0 ? 'Going on where it stopped.' : 'Boarding.' })],
  ['flight-waits', ({ error }) => ({ status: 'Waiting', tone: 'turbulence', place: 'approach', note: because('Has to wait', said(error)), trouble: 'wait' })],
  ['flight-failed', ({ error }) => ({ note: because('Redeye could not go on', said(error)), trouble: 'failed' })],
  ['flight-done', done],
  ['step-start', stepStart],
  ['step-done', stepDone],
  ['handoff', handedOver],
  ['announced', announced],
  ['morning-told', morningTold],
  ['no-answer', (event) => ({ note: because(`No answer from ${roleOf(event)}`, said(event.error)), trouble: 'answer' })],
  ['cleanup-failed', ({ error }) => ({ note: because('A work folder could not be removed', said(error)), trouble: 'cleanup' })],
  ['mechanic/start', (event) => ({ note: `Tirion starts ${repairName(event)}.` })],
  ['mechanic/finish', (event) => ({ note: because(`Tirion ended ${repairName(event)}`, said(event.state)) })],
]);
const byName = (event) => ({ note: `${nameOf(event)}: ${clip(event.event, 60) || 'unnamed event'}.` });

/** Times that never run backwards. A line without a usable time gets that of the line before it. */
function steadyTimes(events) {
  const times = events.map(({ at }) => Date.parse(at));
  let latest = times.find(Number.isFinite) ?? 0;
  return times.map((time) => {
    if (time > latest) latest = time;
    return latest;
  });
}

function quietNote(gap, polls) {
  if (gap < QUIET_MS) return '';
  const only = polls > 0 ? `, only ${count(polls, 'routine poll')}` : '';
  return `Skipping ${span(gap)} without any event${only}.`;
}

function beat(moment, gap) {
  if (moment.loud) return BEAT.loud;
  return Math.min(BEAT.longest, Math.max(moment.status || moment.holder ? BEAT.status : BEAT.note, gap / 60));
}

/**
 * The log as moments the board can show: { at, cue, flight, status, tone, place, holder, note, caption, relay, loud, trouble, gap, quiet, radio }.
 * `holder` is the role that has the flight from then on, '' when nobody has, and missing when that stays as it was.
 * `place` is where its plane goes, and missing when it stays. `kills` are those that the watchman carried out as planned.
 * Routine polls are left out and counted, so that a night of nothing but polls is told as a quiet one.
 * The radio needs the `results` too: the log does not hold why each repair was refused.
 */
export function tellMoments(events, kills = [], results = []) {
  const listen = createRadio(events, results);
  const times = steadyTimes(events);
  const moments = [];
  const handed = new Set();
  let polls = 0;
  let cue = 0;
  events.forEach((event, index) => {
    if (event.event === 'heartbeat' && index < events.length - 1) {
      polls += 1;
      return;
    }
    const at = times[index];
    const gap = moments.length > 0 ? at - moments.at(-1).at : 0;
    const sinceLastLine = index > 0 ? at - times[index - 1] : 0;
    const tell = TELL.get(`${event.agent}/${event.event}`) ?? TELL.get(event.event) ?? byName;
    const told = tell(event, { events, index, gap: sinceLastLine, handed, kills, time: at });
    if (told.relay && told.holder) handed.add(clip(event.flight, 100));
    if (moments.length > 0) cue += Math.round(beat(moments.at(-1), gap));
    moments.push({ at, cue, flight: clip(event.flight, 100), ...told, gap, quiet: quietNote(gap, polls), radio: listen(event, index, { at, kill: told.kill, back: told.back, isClean: told.isClean }) });
    polls = 0;
  });
  return moments;
}
