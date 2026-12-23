import { innerCard } from './card.mjs';
import { followupBlock } from './followup.mjs';
import { findingList, link, list, patchLines, stamps } from './parts.mjs';
import { span } from './replay.mjs';
import { count, html, sentence } from './text.mjs';
import { kindName } from './trust.mjs';

/** The gate in the words of SonarQube. A flight that was not published has not been there. */
export function gateWords({ gate }) {
  if (gate === null) return html`SonarQube <strong>was not asked</strong>`;
  const tone = { passed: 'pass', failed: 'fail' }[gate] ?? 'other';
  return html`SonarQube <strong data-word="${tone}">${gate === 'failed' ? 'refused' : gate}</strong>`;
}

/** The way to the lines of a patch that are not shown. */
export function restOf({ rest, isCut }, fix, summary) {
  if (rest === 0 && !isCut) return false;
  // The record keeps only the start of a long patch, so there the number of lines is not known.
  const lines = isCut ? 'The rest of the change' : count(rest, 'more line');
  return html`<p class="more-lines">${fix?.url ? html`<a href="${fix.url}">${lines} in ${fix.text}</a>` : html`<a href="${summary}">${lines} in the summary of the night</a>`}</p>`;
}

function changeOf({ ticket, fix }, summary) {
  if (ticket.change.length === 0) return html`<p class="dim">The record has no patch of this repair.</p>`;
  return html`${patchLines(ticket.change)}
${restOf(ticket, fix, summary)}${ticket.isOnTop && html`<p class="dim">This is the last attempt. It builds on an earlier one that is in the draft too.</p>`}`;
}

const refusedLine = ({ name, reasons, findings }) =>
  html`<div class="go-around"><p><strong>${name} had to go around.</strong> ${sentence(reasons.join('; '))}</p>${findingList(findings)}</div>\n`;

const checksOf = ({ checks, pr }) => checks.length > 0 && html`<details class="checked"><summary>How the repair was checked<span class="hidden">, ${pr.text}</span></summary>
${list(checks.map(([name, found]) => html`${name}: ${sentence(found)}`))}</details>
`;

const known = (value, show) => (value === null ? 'not recorded' : show(value));

export const tableOf = (rows) => html`<dl>${rows.map(([name, value]) => html`<div><dt>${name}</dt><dd>${value}</dd></div>\n`)}</dl>`;
const mainNumbers = ({ ticket, failures }) => [
  ['Kind', known(kindName(failures), String)], ['Lines changed', known(ticket.lines, String)], ['Gate', gateWords(ticket)],
];
const otherNumbers = ({ ticket }) => [
  ['Repair time', known(ticket.seconds, (seconds) => span(seconds * 1000))],
  ['Attempts', String(ticket.attempts)],
];

function stubOf(flight) {
  const { pr, fix } = flight;
  return html`<div class="stub">${tableOf(mainNumbers(flight))}
${fix?.url ? html`<a class="button" href="${fix.url}" aria-label="Review the fix for ${pr.text}">Review the fix</a>` : html`<p class="dim">Not published, so there is no fix PR to review.</p>`}</div>`;
}

const byLine = ({ author, status }) => html`<p class="by">By ${author}. ${status}.</p>\n`;

/** What a ticket tells once it is opened: what was broken, the change, the test runs, and how all of it is known. */
const insideOf = (flight, summary) => html`${byLine(flight)}<p class="broken">${flight.ticket.broken}</p>
<div class="numbers">${tableOf(otherNumbers(flight))}</div>
${changeOf(flight, summary)}
${stamps(flight.runs)}
${flight.repairs.filter(({ refused }) => refused).map(refusedLine)}<p>${flight.action?.line}</p>
<div class="looks">${checksOf(flight)}${innerCard(flight)}</div>${followupBlock(flight)}`;

/**
 * The boarding pass of a repaired flight: the ticket, and the stub with the one button. `summary` is the address of the raw
 * record. The change and everything after it is folded, so that a full night stays short.
 */
export function passOf(flight, summary) {
  const { anchor, pr, title } = flight;
  return html`<article class="pass" id="${anchor}" aria-labelledby="${anchor}-title">
<div class="ticket"><h3 id="${anchor}-title"><span class="number">${link(pr)}</span> ${title}</h3>
<details class="rest"><summary>Details<span class="hidden">, ${pr.text}</span></summary>
${insideOf(flight, summary)}</details></div>
${stubOf(flight)}
</article>
`;
}
