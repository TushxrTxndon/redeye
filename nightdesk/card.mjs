import { followupBlock } from './followup.mjs';
import { findingList, link, list, patchLines, stamps } from './parts.mjs';
import { html } from './text.mjs';

/** The refused patch beside the rule that stopped it. With `isExact` it quotes SonarQube as the record does, otherwise in plain words. */
export function refusalBox({ lines, note, reasons, told, tried, rule, by }, isExact) {
  const isPlain = told.isSonar && !isExact;
  const said = isPlain ? told.reasons : reasons;
  // Without `tried` nothing was changed, and the rule is the whole reason.
  const saysMore = tried !== '' && said.some((reason) => !rule.includes(reason));
  const findings = isPlain && findingList(told.findings);
  return html`<div class="refusal">
<div class="patch"><p class="cap">What Tirion wrote</p>
${lines.length > 0 && patchLines(lines)}
${note && html`<p class="dim">${note}</p>`}</div>
<div class="rule"><p class="cap">${by ? html`Stopped by the ${by}` : 'Stopped'}</p>
${tried && html`<p>${tried}</p>\n`}<p class="loud">${rule}</p>
${(saysMore || findings) && html`<p class="cap">${isPlain ? 'In plain words' : 'In the record'}</p>\n`}${saysMore && list(said)}${findings}</div>
</div>`;
}

function repairItem({ name, size, verdict, refused }) {
  return html`<strong>${name}</strong>${size && html` (${size})`}: ${refused ? 'refused.' : verdict}
${refused && refusalBox(refused, true)}`;
}

const relayLeg = ({ route, what, attempt, isBack }) =>
  html`<li${isBack && html` class="back"`}>${isBack && html`<em>Sent back, attempt ${attempt}.</em> `}<strong>${route}</strong>: ${what}</li>\n`;

/** Everything that the record holds about a flight. */
function facts(flight) {
  const { pr, fault, why, failures, failedChecks, base, relay, repairs, gate, fix, sonar, runs } = flight;
  const all = [
    ['Whose fault', html`<p><strong>${fault.whose}</strong></p><p>How we know: ${fault.how}</p>`],
    ['Test runs', stamps(runs)],
    ['In the record', html`<p>${why || 'No reason was recorded.'}</p>`],
    failures.length > 0 && ['Broken tests', list(failures)],
    failedChecks.length > 0 && ['Red checks', list(failedChecks)],
    base && ['Compared with', html`<p>Commit ${base}</p>`],
    relay.length > 0 && ['Relay', html`<ol class="relay">${relay.map(relayLeg)}</ol>`],
    ['Repairs', repairs.length > 0 ? list(repairs.map(repairItem)) : html`<p>None was tried.</p>`],
    ['SonarQube gate', html`<p>${gate.text}</p>${gate.record && html`<p>In the record: ${gate.record}</p>`}`],
    ['Links', list([pr, fix, sonar].filter(Boolean).map(link))],
  ];
  return html`<dl>${all.filter(Boolean).map(([name, value]) => html`<div><dt>${name}</dt><dd>${value}</dd></div>\n`)}</dl>`;
}

/** The record of a flight that already has a place of its own on the page. `first` is what a reader needs before the facts. */
export const innerCard = (flight, first = false) => html`<details class="card"><summary>How we know<span class="hidden">, ${flight.pr.text}</span></summary>
${first}${facts(flight)}</details>
`;

/** A flight that is one line in a list until somebody opens it. */
export const card = (flight) => html`<details class="card" id="${flight.anchor}"><summary>${flight.pr.text}: ${flight.title} <span class="outcome">${flight.status}</span></summary>
${facts(flight)}${followupBlock(flight)}</details>
`;
