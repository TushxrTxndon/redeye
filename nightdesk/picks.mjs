import { link } from './parts.mjs';
import { gateWords, tableOf } from './pass.mjs';
import { count, html, sentence } from './text.mjs';

// Two repairs side by side: the one to read first and the one to doubt. They have the same facts in the same order.

const isLint = (name) => name.startsWith('lint.');

function failedText({ failures, failedChecks }) {
  const lint = failures.filter(isLint).length;
  const tests = failures.length - lint;
  const told = [tests > 0 && count(tests, 'test'), lint > 0 && count(lint, 'linter finding')].filter(Boolean);
  if (told.length > 0) return told.join(', ');
  return failedChecks.length > 0 ? count(failedChecks.length, 'check') : 'not recorded';
}

const OWN_TEST = new Map([[true, ' The repair has a test of its own.'], [false, ' The repair has no test of its own.']]);

/** What nightdesk/checks.mjs found out about the tests. It speaks of the published commit only, so that is not repeated on both tickets. */
const testsText = ({ checks }) => (new Map(checks).get('Tests') ?? 'not checked').replace(' on the commit that was published', '');

function testsFact(flight) {
  const own = OWN_TEST.get(flight.ticket.hasOwnTest);
  return own ? `${sentence(testsText(flight))}${own}` : testsText(flight);
}

const factsOf = (flight) => [
  ['Had failed', failedText(flight)],
  ['Tries', flight.ticket.attempts > 0 ? String(flight.ticket.attempts) : 'not recorded'],
  ['Gate', html`${gateWords(flight.ticket)}${flight.ticket.refusals > 0 && html` after ${count(flight.ticket.refusals, 'refusal')}`}`],
  ['Tests', testsFact(flight)],
];

const READ = new Map([
  ['', 'Nobody has read it yet.'], ['right', 'A person read it and calls it right.'], ['wrong', 'A person read it and calls it wrong.'], ['unsure', 'A person read it and is not sure about it.'],
]);
const readText = ({ review }) => READ.get(review?.verdict) ?? '';

/** That the failed tests pass is said only when every test of the published commit did. */
function trustText(flight) {
  const tests = flight.failures.filter((name) => !isLint(name)).length;
  const isGreen = tests > 0 && testsText(flight).includes(' passed ');
  const passes = tests === 1 ? 'The test that failed passes in this draft.' : 'The tests that failed pass in this draft.';
  return [isGreen && passes, readText(flight)].filter(Boolean).join(' ');
}

/** The same reason as in the briefing: the word of a person goes first. */
const doubtText = (flight) => (['wrong', 'unsure'].includes(flight.review?.verdict)
  ? readText(flight)
  : 'SonarQube had asked for more tested lines, and no test was added.');

function pickOf(flight, { id, name, closing }) {
  const { pr, fix, anchor } = flight;
  return html`<div class="pass pick" role="group" aria-labelledby="${id}">
<div class="ticket"><h3 id="${id}"><span class="number">${name}</span> ${link(pr)}</h3>
${tableOf(factsOf(flight))}</div>
<div class="stub"><p>${closing}</p>
<a class="button" href="${fix?.url ?? `#${anchor}`}" aria-label="Open the draft for ${pr.text}">Open the draft</a></div></div>
`;
}

/** The two tickets, or false for a night that does not have both. */
export const picksBlock = (picks) => picks !== null && html`<div class="picks">${pickOf(picks.trust, {
  id: 'pick-trust', name: 'Read this first', closing: trustText(picks.trust),
})}${pickOf(picks.doubt, {
  id: 'pick-doubt', name: 'Doubt this one', closing: doubtText(picks.doubt),
})}</div>
<p class="motto"><strong>A green gate is not a review.</strong></p>
`;
