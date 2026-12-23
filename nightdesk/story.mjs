import { part } from './acts.mjs';
import { followupLink } from './followup.mjs';
import { link, patchLines } from './parts.mjs';
import { restOf } from './pass.mjs';
import { capital, html, sentence } from './text.mjs';
import { kindOf } from './trust.mjs';

const LONGEST_LINE = 160; // of a patch: one endless line would push everything else off the screen
const TRIES = ['First', 'Second', 'Third'];
const ON_TOP = 'It goes on top of the try before it.';
// Why the share of tested lines went up all the same is not in the record, so nothing is said about it.
const NO_TEST = 'SonarQube had asked for more tested lines. This try added no test.';
const FOUND = new Map([['right', 'calls it right'], ['wrong', 'calls it wrong'], ['unsure', 'is not sure about it']]);

/** What is told of one flight, or null when it was not refused first and accepted then, with both patches in the record. */
function tellFlight(flight) {
  const [before, last] = flight.repairs.slice(-2);
  const { change, rest, isCut } = flight.ticket;
  if (flight.place !== 'gate' || !before?.refused?.short || !last || last.refused || change.length === 0) return null;
  const { short, tried, rule } = before.refused;
  return {
    flight,
    first: { patch: short, reason: [tried, capital(rule)].filter(Boolean).join(' ') },
    second: { patch: { lines: change, rest, isCut } },
  };
}

/** The flight that shows best what a refusal is good for: { flight, first: { patch, reason }, second: { patch } }, or null. */
export function storyOf(flights) {
  const stories = flights.map(tellFlight).filter(Boolean);
  return stories.find(({ flight }) => kindOf(flight.failures) === 'tests') ?? stories[0] ?? null;
}

const shorten = ({ kind, line }) => ({ kind, line: line.length > LONGEST_LINE ? `${line.slice(0, LONGEST_LINE)}…` : line });

/** What the person found who read the draft, or '' for a repair that was never published as one. */
function reviewLine(review) {
  if (!review) return '';
  const { verdict, note } = review;
  if (!FOUND.has(verdict)) return 'Nobody has read this draft yet.';
  return sentence(`A person read this draft and ${FOUND.get(verdict)}${note && `: ${note}`}`);
}

const tryItem = ({ number, word, verdict, patch, fix, texts }, summary) => html`<div class="try try-${word}"><h3>${TRIES[number - 1] ?? `${number}th`} try</h3>
<p class="verdict" data-word="${word}">${verdict}</p>
${patchLines(patch.lines.map(shorten))}
${restOf(patch, fix, summary)}${texts.filter(Boolean).map((text) => html`<p>${text}</p>`)}</div>
`;

/** Two patches side by side, below the title of their act. `summary` is the address of the raw record. */
export function storySection(flights, summary) {
  const story = storyOf(flights);
  if (!story) return false;
  const { flight: { pr, title, ticket, fix, repairs, review }, first, second } = story;
  const number = repairs.length;
  const read = reviewLine(review);
  return part('story', html`<p><strong>${link(pr)}: ${sentence(title)}</strong> ${ticket.broken}</p>
<div class="tries">${tryItem({ number: number - 1, word: 'fail', verdict: 'Refused', patch: first.patch, fix: null, texts: [first.reason] }, summary)}${tryItem({
  number, word: 'pass', verdict: 'Passed the checks', patch: second.patch, fix, texts: [ticket.isOnTop && ON_TOP, ticket.isStillUntested && NO_TEST, ticket.isStillUntested && followupLink(story.flight)],
}, summary)}</div>${read && html`\n<p>${read}</p>`}`);
}
