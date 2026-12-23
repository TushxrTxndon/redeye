import { failuresLeft } from './flight.mjs';
import { oneLine } from './orders.mjs';

const MAX_SENTENCE = 200;
const count = (number, noun) => `${number} ${noun}${number === 1 ? '' : 's'}`;

const findings = (file) =>
  `${file.failures.length > 0 ? count(failuresLeft(file).length, 'failing test') : count(file.issues.length, 'SonarQube finding')} to explain.`;
const advice = (file) => (file.advice ? `Likely cause: ${file.advice.cause}` : 'The failure as it is, without advice.');
function repair({ repairs }) {
  const { files, lines } = repairs.at(-1);
  return `A repair of ${count(lines, 'line')} in ${count(files, 'file')} to prove.`;
}
const refusal = ({ reasons }) => `Refused: ${reasons.join(' ') || 'the repair was not finished.'}`;

// Work that passes to another role: [from, to, what is handed over], by the step that is done and its `next`.
const HANDOFFS = {
  'inspector-layout brief': ['Inspector', 'Navigator', findings],
  'inspector-checks brief': ['Inspector', 'Navigator', findings],
  'navigator-plan order': ['Navigator', 'Mechanic', advice],
  'mechanic-guard proof': ['Mechanic', 'Inspector', repair],
  'inspector-proof review': ['Inspector', 'Reviewer', ({ ran }) => `A repair that passes ${count(ran, 'test')}, to judge.`],
  'reviewer-ruling push': ['Reviewer', 'Dispatcher', () => 'An honest repair to publish.'],
  'tower-debrief brief': [null, 'Navigator', refusal],
};
const AFTER_THE_REPAIR = new Set(['Inspector', 'Reviewer', 'Dispatcher']);

/** What a finished step hands to another role, or null when the work stays where it is. */
export function handoffAfter(step, file) {
  const found = HANDOFFS[`${step} ${file?.next}`];
  if (!found) return null;
  const [from, to, describe] = found;
  const attempt = file.repairs.length + (AFTER_THE_REPAIR.has(to) ? 0 : 1);
  return { flight: file.flight.id, from: from ?? file.refusedBy, to, attempt, what: oneLine(describe(file), MAX_SENTENCE) };
}

const keyOf = ({ flight, from, to, attempt }) => [flight, from, to, attempt].join(' ');

function keysIn(readLog) {
  try {
    return new Set(readLog().filter(({ event }) => event === 'handoff').map(keyOf));
  } catch {
    // A hand-over that is logged twice is a smaller loss than the flight.
    return new Set();
  }
}

/**
 * Logs each hand-over once. A step that was finished but not saved when the process died is replayed, so the log
 * itself is asked what it holds already: any other record could be cut off from it.
 */
export function createHandoffLog({ log, readLog }) {
  let known = null;
  return (step, file) => {
    const handoff = handoffAfter(step, file);
    if (!handoff) return;
    known ??= keysIn(readLog);
    if (known.has(keyOf(handoff))) return;
    log(handoff.from.toLowerCase(), 'handoff', handoff);
    known.add(keyOf(handoff));
  };
}
