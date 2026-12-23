import { isCoverage, questionsOf } from './questions.mjs';
import { clock, span } from './replay.mjs';
import { conditionWords, coverageWords } from './sonar.mjs';
import { clip, count, html, isRecord, listOf, sentence } from './text.mjs';

// The radio of the tower. Each line comes from an event in the log and says no more than the record shows.

const LONGEST = 90;
const LAST = 10;
// How telling a line is. A quick show has time only for those above `other`.
const WEIGHT = { firstHold: 4, review: 4, gate: 3, landing: 2, other: 1 };
// What setup-python says, which does not name its language, and what others say.
const NO_PYTHON = [/\bversion '(3\.\d{1,2})' with architecture '[\w-]{1,20}' was not found\b/, /\bPython (3\.\d{1,2}) (?:was|is) not (?:found|available)\b/];

// Why a flight is parked, by the kind of its question in nightdesk/questions.mjs.
const PARKED = new Map([
  ['disagree', 'The author and the tests disagree.'],
  ['untested', 'SonarQube wants a test, and we may not write one.'],
  ['unreadable', 'We could not get its tests to run.'],
  ['layout', 'Its tests need tidying, and we may not touch them.'],
]);
const NO_REPAIR = 'We have no repair to show.';

export const sayOf = ({ from, to, text }) => (from ? `${from} to ${to}: ${text}` : text);

/** One call of at most 90 letters, with the names in it. */
const call = (from, to, text) => ({ from, to, text: clip(text, LONGEST - sayOf({ from, to, text: '' }).length) });
const toAll = (text) => call('Tower', 'all', text);

function nameOf(flight, result) {
  const id = clip(flight, 20);
  const number = clip(result?.number, 12) || /^pr(\d{1,9})-/.exec(id)?.[1];
  return number ? `PR ${number}` : id || 'a flight';
}

function greeting(at) {
  const hour = Number(clock(at).slice(0, 2));
  if (Number.isNaN(hour)) return 'hello';
  if (hour >= 5 && hour < 12) return 'good morning';
  return hour >= 12 && hour < 17 ? 'good afternoon' : 'good evening';
}

function holdWords(why) {
  const [, cause = ''] = String(why).split('GitHub says: ');
  const version = NO_PYTHON.map((pattern) => pattern.exec(cause)?.[1]).find(Boolean);
  return version ? `The runway has no Python ${version}.` : 'Red without you too.';
}

function ended({ flight, status, why }, { result, kind }) {
  const say = (text) => call('Tower', nameOf(flight, result), text);
  if (status === 'holding') return say(`hold. Not your fault. ${holdWords(why)}`);
  if (status === 'landed') return say('at the gate. A person will take it from here.');
  return status === 'diverted' ? say(`parked. ${PARKED.get(kind) ?? NO_REPAIR}`) : null;
}

function handedOver({ from, to, what }, { result }) {
  if (from !== 'Inspector' || to !== 'Navigator') return null;
  if (/SonarQube finding/.test(what)) return call(from, to, 'the tests pass, SonarQube does not. Have a look.');
  if (!/failing test/.test(what)) return null;
  // A test that came with the pull request did not pass without it: it was not there.
  const before = /\bpass(?:es)? on the base\b/.test(result?.why) ? 'passed without it' : 'not without it';
  return call(from, to, `failed twice here, ${before}. This one is real.`);
}

/** The newest event before this one that fits, of the same flight. */
const before = ({ flight }, { events, index }, fits) => events.slice(0, index).findLast((event) => event.flight === flight && fits(event));

function tirionStarts(event, context) {
  const order = before(event, context, ({ event: name, to }) => name === 'handoff' && to === 'Mechanic');
  const isKnown = String(order?.what).startsWith('Likely cause:');
  return call('Navigator', 'Mechanic', isKnown ? 'cause found. Bring the small screwdriver.' : 'no cause found. Bring the whole toolbox.');
}

/** The repair that a step was about, as the record has it. */
function repairAt(event, context) {
  const start = before(event, context, ({ agent, event: name }) => agent === 'mechanic' && name === 'start');
  return start && listOf(context.result?.repairs).find((repair) => isRecord(repair) && repair.attempt === start.attempt);
}

/** Whether the debrief after this step orders another repair. */
function goesAround({ flight }, { events, index }) {
  const debrief = events.slice(index + 1).find((event) => event.flight === flight && event.agent === 'tower-debrief' && event.event === 'step-done');
  return Boolean(debrief) && debrief.next !== 'done';
}

function reviewed(event, context) {
  const repair = event.next === 'debrief' && repairAt(event, context);
  if (repair?.refusedBy !== 'Reviewer') return null;
  const reason = clip(listOf(repair.reasons)[0]).replace(/^The Reviewer refused it: /, '');
  return call('Reviewer', 'Mechanic', `${goesAround(event, context) ? 'go around' : 'negative'}. ${sentence(reason)}`);
}

function gateWords(conditions) {
  const coverage = conditions.find(isCoverage);
  if (coverage) return coverageWords(coverage);
  const [first] = conditions.map(conditionWords);
  return first ? first.charAt(0).toUpperCase() + first.slice(1) : 'The gate stays red';
}

function judged(event, context) {
  const gate = event.next === 'debrief' && repairAt(event, context)?.gate;
  if (gate?.state !== 'failed') return null;
  return call('SonarQube', 'Dispatcher', `negative. ${sentence(gateWords(listOf(gate.conditions).filter(isRecord)))}`);
}

/** The diary knows when the plug was pulled. Of any other cut only the last line before it is known. */
function backAgain(event, { at, kill, back = 0, isClean }) {
  const time = kill ? `after ${span(at - kill.at)}.` : `${span(back)} after our last line.`;
  return toAll(`we are back${kill ? '' : ','} ${time}${isClean ? ' Nobody has to repeat anything.' : ''}`);
}

const CALLS = new Map([
  ['tower/shift-start', (event, { at }) => toAll(`${greeting(at)}. We are awake so that you need not be.`)],
  ['tower/shift-resume', backAgain],
  ['tower/shift-end', (event, { at }) => toAll(`${greeting(at)}. Nothing was merged. That part is yours.`)],
  ['tower/flight-done', ended],
  ['inspector/handoff', handedOver],
  ['mechanic/start', tirionStarts],
  ['reviewer-ruling/step-done', reviewed],
  ['dispatcher-gate/step-done', judged],
  ['watchman/killed', () => ({ from: '', to: '', text: '(silence)' })],
]);

/**
 * What the radio says at an event of the log or of the watchman's diary, as { from, to, text }, or null.
 * The context holds the `events` with the `index` of this one, its time `at`, the `result` of its flight and the `kind` of
 * question that it became; for a restart also the `kill` before it, the time `back` since the last line, and `isClean`.
 */
export function radioOf(event, context = {}) {
  return CALLS.get(`${event.agent}/${event.event}`)?.(event, { events: [], index: 0, ...context }) ?? null;
}

const idOf = (id) => clip(id, 100);

/** Listens to a whole night. Returns a function that gives the { line, weight, dark } of an event; `dark` is said while the lights are out. */
export function createRadio(events, results) {
  const resultOf = new Map(results.map((result) => [idOf(result.id), result]));
  const kindOf = new Map(questionsOf(results, {}).flatMap(({ kind, flights }) => flights.map(({ result }) => [idOf(result.id), kind])));
  let hasHeld = false;

  function weigh({ agent, event, status }) {
    if (event === 'step-done') return agent === 'reviewer-ruling' ? WEIGHT.review : WEIGHT.gate;
    if (event !== 'flight-done') return WEIGHT.other;
    if (status === 'holding' && !hasHeld) {
      hasHeld = true;
      return WEIGHT.firstHold;
    }
    return status === 'landed' ? WEIGHT.landing : WEIGHT.other;
  }

  return (event, index, more) => {
    const id = idOf(event.flight);
    const said = radioOf(event, { events, index, result: resultOf.get(id), kind: kindOf.get(id), ...more });
    if (!said) return undefined;
    return { line: sayOf(said), weight: weigh(event), ...(more.kill && { dark: sayOf(radioOf({ agent: 'watchman', event: 'killed' })) }) };
  };
}

function linesOf({ at, kill, radio }) {
  if (!radio) return [];
  return [...(radio.dark ? [{ at: kill.at, line: radio.dark }] : []), { at, line: radio.line }];
}

/** The end of the radio as text, for readers without the picture. */
export function radioLog({ moments }) {
  const lines = moments.flatMap(linesOf).slice(-LAST);
  return lines.length > 0 && html`<details class="whole" id="radio"><summary>The radio of the tower, the last ${count(lines.length, 'line')}</summary>
<ol class="log">${lines.map(({ at, line }) => html`<li><time>${clock(at)}</time> ${line}</li>\n`)}</ol></details>\n`;
}
