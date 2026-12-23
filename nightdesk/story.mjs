import { link, patchLines, section } from './parts.mjs';
import { restOf } from './pass.mjs';
import { capital, html, sentence } from './text.mjs';
import { kindOf } from './trust.mjs';

const LONGEST_LINE = 160; // of a patch: one endless line would push everything else off the screen
const TRIES = ['First', 'Second', 'Third'];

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

const tryItem = ({ number, word, verdict, patch, fix, text }, summary) => html`<div class="try"><h3>${TRIES[number - 1] ?? `${number}th`} try</h3>
<p class="verdict" data-word="${word}">${verdict}</p>
${patchLines(patch.lines.map(shorten))}
${restOf(patch, fix, summary)}${text && html`<p>${text}</p>`}</div>
`;

/** Two patches side by side. `summary` is the address of the raw record. */
export function storySection(flights, summary) {
  const story = storyOf(flights);
  if (!story) return false;
  const { flight: { pr, title, ticket, fix, repairs }, first, second } = story;
  const number = repairs.length;
  return section('story', 'Story of the night', html`<p><strong>${link(pr)}: ${sentence(title)}</strong> ${ticket.broken}</p>
<div class="tries">${tryItem({ number: number - 1, word: 'fail', verdict: 'Refused', patch: first.patch, fix: null, text: first.reason }, summary)}${tryItem({
  number, word: 'pass', verdict: 'Accepted', patch: second.patch, fix, text: ticket.isOnTop && 'It goes on top of the try before it.',
}, summary)}</div>`);
}
