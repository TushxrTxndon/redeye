import { innerCard } from './card.mjs';
import { link, list, patchLines, stamps } from './parts.mjs';
import { span } from './replay.mjs';
import { count, html, sentence } from './text.mjs';

/** The gate in the words of SonarQube. A flight that was not published has not been there. */
function gateWords({ gate }) {
  if (gate === null) return html`SonarQube <strong>was not asked</strong>`;
  const tone = { passed: 'pass', failed: 'fail' }[gate] ?? 'other';
  return html`SonarQube <strong data-word="${tone}">${gate === 'failed' ? 'refused' : gate}</strong>`;
}

function restOf({ rest, isCut }, fix, summary) {
  if (rest === 0 && !isCut) return false;
  // The record keeps only the start of a long patch, so there the number of lines is not known.
  const lines = isCut ? 'The rest of the change' : count(rest, 'more line');
  return html`<p class="rest">${fix?.url ? html`<a href="${fix.url}">${lines} in ${fix.text}</a>` : html`<a href="${summary}">${lines} in the summary of the night</a>`}</p>`;
}

function changeOf({ ticket, fix }, summary) {
  if (ticket.change.length === 0) return html`<p class="dim">The record has no patch of this repair.</p>`;
  return html`${patchLines(ticket.change)}
${restOf(ticket, fix, summary)}${ticket.isOnTop && html`<p class="dim">This is the last attempt. It builds on an earlier one that is in the draft too.</p>`}`;
}

const refusedLine = ({ name, reasons }) => html`<p class="go-around"><strong>${name} had to go around.</strong> ${sentence(reasons.join('; '))}</p>\n`;

const checksOf = ({ checks, pr }) => checks.length > 0 && html`<details class="checked"><summary>How the repair was checked, ${pr.text}</summary>
${list(checks.map(([name, found]) => html`${name}: ${sentence(found)}`))}</details>
`;

const known = (value, show) => (value === null ? 'not recorded' : show(value));

function stubOf({ pr, fix, ticket }) {
  const rows = [
    ['Gate', gateWords(ticket)],
    ['Lines changed', known(ticket.lines, String)],
    ['Repair time', known(ticket.seconds, (seconds) => span(seconds * 1000))],
    ['Attempts', String(ticket.attempts)],
  ];
  return html`<div class="stub"><dl>${rows.map(([name, value]) => html`<div><dt>${name}</dt><dd>${value}</dd></div>\n`)}</dl>
${fix?.url ? html`<a class="button" href="${fix.url}" aria-label="Review the fix for ${pr.text}">Review the fix</a>` : html`<p class="dim">Not published, so there is no fix PR to review.</p>`}</div>`;
}

/** The boarding pass of a repaired flight: the ticket, and the stub with the one button. `summary` is the address of the raw record. */
export function passOf(flight, summary) {
  const { anchor, pr, title, author, status, action, ticket, repairs, runs } = flight;
  return html`<article class="pass" id="${anchor}" aria-labelledby="${anchor}-title">
<div class="ticket"><h3 id="${anchor}-title"><span class="number">${link(pr)}</span> ${title}</h3>
<p class="by">By ${author}. ${status}.</p>
<p class="broken">${ticket.broken}</p>
${changeOf(flight, summary)}
${stamps(runs)}
${repairs.filter(({ refused }) => refused).map(refusedLine)}<p>${action?.line}</p>
${checksOf(flight)}${innerCard(flight)}</div>
${stubOf(flight)}
</article>
`;
}
