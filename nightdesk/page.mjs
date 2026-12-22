import { clock, heldBy, lengthOf } from './replay.mjs';
import { count, dataBlock, html, sentence, verbatim } from './text.mjs';

const CSP = "default-src 'none'; script-src 'self'; style-src 'self'; media-src 'self'; base-uri 'none'; form-action 'none'";
const SPEEDS = [['0.5', 'Half'], ['1', 'Normal'], ['2', '2 times'], ['4', '4 times'], ['8', '8 times']];

const link = ({ text, url }) => (url ? html`<a href="${url}">${text}</a>` : html`${text}`);
const flap = ({ status, tone }) => html`<span class="flap" data-tone="${tone}">${status}</span>`;
const section = (id, title, body) => html`<section aria-labelledby="${id}"><h2 id="${id}">${title}</h2>
${body}</section>
`;
const list = (items) => html`<ul>${items.map((item) => html`<li>${item}</li>\n`)}</ul>`;

/** A page around `body`. `root` is the way from the page to the top of the site. */
function frame({ title, root, sample, script, body }) {
  const banner = html`<p class="sample"><strong>Sample.</strong> These flights are invented, to show how the page works. No real pull request was repaired.</p>`;
  return `${html`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="${CSP}">
<meta name="referrer" content="no-referrer">
<title>${sample && html`Sample: `}${title}</title>
<link rel="stylesheet" href="${root}style.css">
${script && html`<script type="module" src="${root}player.mjs"></script>`}
</head>
<body>
${sample && banner}
${body}
</body>
</html>
`}`;
}

const topOf = ({ headline, repo, time }) => html`<header>
<p class="sign">Night desk</p>
<p>${repo}, <time${time.iso && html` datetime="${time.iso}"`} title="${time.utc}">${time.day}, ${time.hours}</time></p>
</header>
<main>
<h1>${headline}</h1>
`;

const flightLink = ({ anchor, pr, title }) => html`<a href="#${anchor}">${pr.text}</a> ${title}`;

function stopSection({ cause, noun, names, size, branch, flights }, index) {
  const id = index === 0 ? 'stop' : `stop-${index + 1}`;
  const more = names.length > 5 ? ` and ${names.length - 5} more` : '';
  const reason = cause
    ? html`<p>GitHub said:</p>\n<blockquote><p>${cause}</p></blockquote>`
    : html`<p>The same ${noun}s were red on ${branch}: ${names.slice(0, 5).join(', ')}${more}. The record has no cause.</p>`;
  return html`<section class="stop" aria-labelledby="${id}"><h2 id="${id}">Ground stop: ${count(size, 'flight')}</h2>
${reason}
<p><strong>Fix it once. Nobody needs to touch ${size === 1 ? 'this one' : html`these ${size}`}.</strong> <span class="dim">It was so on ${branch} during the night. Redeye has not looked again since.</span></p>
<details><summary>Show all</summary>
${list(flights.map(flightLink))}</details></section>
`;
}

const WORD_TONES = { pass: 'landed', fail: 'diverted', differs: 'turbulence' };
const runsLine = (runs) => html`<ul class="runs" aria-label="The runs of the tests">${runs.map(([name, word]) =>
  html`<li>${name} <strong class="tone" data-tone="${WORD_TONES[word] ?? 'unknown'}">${word}</strong></li>\n`)}</ul>`;

const LINE_KINDS = { '+': 'added', '-': 'removed', '@': 'place' };
function patchLine(line) {
  const kind = /^(?:diff --git |index |--- |\+\+\+ )/.test(line) ? 'place' : LINE_KINDS[line[0]] ?? 'same';
  return html`<span class="${kind}">${verbatim(line)}</span>\n`;
}

/** The refused patch beside the rule that stopped it. */
function refusalBox({ lines, note, reasons, tried, rule, by }) {
  return html`<div class="refusal">
<div class="patch"><p class="cap">What Tirion wrote</p>
${lines.length > 0 && html`<pre><code>${lines.map(patchLine)}</code></pre>`}
${note && html`<p class="dim">${note}</p>`}</div>
<div class="rule"><p class="cap">${by ? html`Stopped by the ${by}` : 'Stopped'}</p>
<p>${tried}</p>
<p class="loud">${rule}</p>
<p class="cap">In the record</p>
${list(reasons)}</div>
</div>`;
}

const seeIt = (refused) => html`<details class="see"><summary>See it</summary>
${refusalBox(refused)}</details>`;

function needsItem({ label, line, flight }) {
  const { pr, fix, anchor, story, runs, repairs, isRefused } = flight;
  return html`<li data-needs="${label}"><p class="result"><strong class="label">${label}</strong> ${link(pr)}: ${line}</p>
<p class="story">${story}</p>
${runsLine(runs)}
${isRefused && seeIt(repairs.at(-1).refused)}
<p>${fix && html`${link(fix)} · `}<a href="#${anchor}">How we know, ${pr.text}</a></p></li>
`;
}

function needsSection({ needs, others }) {
  const items = needs.length > 0 ? html`<ul class="needs">${needs.map(needsItem)}</ul>` : html`<p>Nothing needs you.</p>`;
  const rest = others.map(({ label, line, flight }) => html`<strong>${label}</strong> ${link(flight.pr)}: ${line} <a href="#${flight.anchor}">How we know, ${flight.pr.text}</a>`);
  return section('needs', 'Needs you', html`${items}
${rest.length > 0 && html`<h3>Good to know</h3>\n${list(rest)}`}`);
}

function checkedSection({ flights }) {
  const items = flights.filter(({ checks }) => checks.length > 0)
    .map(({ pr, checks }) => html`<strong>${link(pr)}</strong>${list(checks.map(([name, found]) => html`${name}: ${sentence(found)}`))}`);
  return items.length > 0 && section('checked', 'How each repair was checked', list(items));
}

// The roles keep it a table for a screen reader when the phone layout turns rows into blocks.
const boardRow = (flight) => html`<tr role="row" data-flight="${flight.id}">
<th role="rowheader" scope="row">${link(flight.pr)}</th>
<td role="cell" class="when"><span class="label">Booked </span>${flight.row ? clock(flight.row.since) : 'not in the log'}</td>
<td role="cell" class="title">${flight.title}</td>
<td role="cell" class="status">${flap(flight)}<p class="holder">${heldBy(flight.row)}</p></td>
<td role="cell" class="remark">${flight.row?.note || flight.why}</td>
</tr>
`;

const HEADS = ['Flight', 'Booked', 'Title', 'Status', 'Remarks'].map((name) => html`<th role="columnheader" scope="col">${name}</th>`);

const controls = ({ moments }) => html`<div id="controls" hidden>
<p class="clock"><span class="flap" id="clock">00:00:00</span> UTC</p>
<button type="button" id="play">Play</button>
<label>Speed <select id="speed">${SPEEDS.map(([value, name]) => html`<option value="${value}"${value === '1' && html` selected`}>${name}</option>`)}</select></label>
<label class="slider">The night <input type="range" id="slider" min="0" max="${lengthOf(moments)}" step="50" value="${lengthOf(moments)}"></label>
<p id="ticker"></p>
<p id="spoken" class="hidden" role="status"></p>
</div>
`;

function momentLine({ at, flight, status, note, loud, quiet }, names) {
  const who = flight && html`<strong>${names.get(flight) ?? flight}</strong> `;
  const word = status && !note.startsWith(status) && html`${status}. `;
  return [
    quiet && html`<li class="dim">${quiet}</li>\n`,
    html`<li${loud && html` class="loud"`}><time>${clock(at)}</time> ${who}${word}${note}</li>\n`,
  ];
}

function replaySection(night) {
  const { moments, flights, names, quiet, duty } = night;
  const silence = quiet.stretches > 0
    && html`<p>The log has no event for ${quiet.time} in all, in ${count(quiet.stretches, 'pause')} of two minutes or more. The replay skips them quickly and says so. Routine polls are not counted as events.</p>\n`;
  // Only what the replay reads, and links stay in the table where they were checked.
  const data = {
    names: [...names],
    moments: moments.map(({ at, cue, flight, status, tone, holder, note, loud, quiet: skipped }) => ({ at, cue, flight, status, tone, holder, note, loud, quiet: skipped })),
  };
  const table = html`<table role="table" id="board"><caption>The board at the end of the night. Times are UTC, as in the log.</caption>
<thead role="rowgroup"><tr role="row">${HEADS}</tr></thead>
<tbody role="rowgroup">
${flights.map(boardRow)}</tbody></table>
`;
  const body = html`<p class="dim">${duty}</p>
${moments.length > 0 && controls(night)}
<div class="hall">${flights.length > 0 ? table : html`<p>No arrivals.</p>`}</div>
${silence}${moments.length > 0 && html`<details><summary>The whole night as text, ${count(moments.length, 'line')}</summary>
<ol class="log">${moments.map((moment) => momentLine(moment, names))}</ol></details>
<script type="application/json" id="night">${dataBlock(data)}</script>`}`;
  return section('replay', 'The night again', body);
}

function repairItem({ name, size, verdict, refused }) {
  return html`<strong>${name}</strong>${size && html` (${size})`}: ${refused ? 'refused.' : verdict}
${refused && refusalBox(refused)}`;
}

const relayLeg = ({ route, what, attempt, isBack }) =>
  html`<li${isBack && html` class="back"`}>${isBack && html`<em>Sent back, attempt ${attempt}.</em> `}<strong>${route}</strong>: ${what}</li>\n`;

function card(flight) {
  const { anchor, pr, title, status, fault, why, failures, failedChecks, base, relay, repairs, gate, fix, sonar } = flight;
  const facts = [
    ['Whose fault', html`<p><strong>${fault.whose}</strong></p><p>How we know: ${fault.how}</p>`],
    ['Test runs', runsLine(flight.runs)],
    ['In the record', html`<p>${why || 'No reason was recorded.'}</p>`],
    failures.length > 0 && ['Broken tests', list(failures)],
    failedChecks.length > 0 && ['Red checks', list(failedChecks)],
    base && ['Compared with', html`<p>Commit ${base}</p>`],
    relay.length > 0 && ['Relay', html`<ol class="relay">${relay.map(relayLeg)}</ol>`],
    ['Repairs', repairs.length > 0 ? list(repairs.map(repairItem)) : html`<p>None was tried.</p>`],
    ['SonarQube gate', html`<p>${gate.text}</p>`],
    ['Links', list([pr, fix, sonar].filter(Boolean).map(link))],
  ];
  return html`<details class="card" id="${anchor}"><summary>${pr.text}: ${title} <span class="tone" data-tone="${flight.tone}">${status}</span></summary>
<dl>${facts.filter(Boolean).map(([name, value]) => html`<div><dt>${name}</dt><dd>${value}</dd></div>\n`)}</dl></details>
`;
}

function wrongSection({ troubles }) {
  const none = html`<p>Nothing that the record knows of: no refused repair, red gate, outage, restart or failed flight.</p>`;
  const items = troubles.map(({ mark, anchor, text }) => html`<strong>${anchor ? html`<a href="#${anchor}">${mark}</a>` : mark}</strong>: ${text}`);
  return section('wrong', html`What went wrong: ${items.length}`, items.length > 0 ? list(items) : none);
}

export const recordingPath = ({ runId, recording }) => `audio/${runId}${recording}`;

const BYLINES = {
  model: 'Words of the Announcer, a model. They were kept because they claim no number and no success that the record does not have.',
  record: 'Written by Redeye from the record, not by a model.',
  unknown: 'The record does not say who wrote this.',
};

function announcementSection(night, root) {
  const { by, lines, headline, isRefused } = night.announcement;
  const player = night.recording && html`<audio controls preload="none" aria-label="The announcement" src="${root}${recordingPath(night)}"></audio>\n`;
  const words = lines.length > 0
    ? html`<blockquote>${headline && html`<p><strong>${headline}</strong></p>\n`}${lines.map((line) => html`<p>${line}</p>\n`)}</blockquote>`
    : html`<p>No transcript was written.</p>`;
  return section('handover', 'The announcement', html`${player}${words}
<p class="dim">${BYLINES[by]}${isRefused && ' The text in the record claimed something that did not happen, so it is not shown here.'}</p>`);
}

/** What the black box found in the public record. Without its file nobody has asked. */
function checkLine(check) {
  if (!check) return html`<p>Against GitHub and SonarQube: not checked.</p>`;
  const { at, asked, confirmed, contradicted, notChecked } = check;
  const time = new Date(at).toLocaleTimeString('en-GB', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit' });
  const utc = new Date(at).toISOString().slice(0, 16).replace('T', ' ');
  return html`<p title="${utc} UTC">Checked against ${asked.join(' and ')} at ${time} IST: ${confirmed} confirmed, ${contradicted} contradicted, ${notChecked} not checked.</p>`;
}

function recordSection({ runId, hasLog, hasTrace, flights, check }, others, root) {
  const files = [
    hasLog && html`<a href="${root}raw/${runId}.jsonl">The log</a>, one event a line`,
    hasTrace && html`<a href="${root}raw/${runId}-trace.jsonl">The trace of Omega</a>, which ran the agents: names, times and token counts, no texts`,
    html`<a href="${root}raw/${runId}-summary.json">The summary</a> that this page is made from`,
  ].filter(Boolean);
  const nights = others.map((night) => html`<a href="${root}nights/${night.runId}.html">${night.time.day}, ${night.runId}</a>: ${night.headline}`);
  return section('record', 'Check it yourself', html`${checkLine(check)}
${list(files)}
<h3>Flight by flight</h3>
${flights.length > 0 ? flights.map(card) : html`<p>There was no flight.</p>`}
<h3>Other nights</h3>
${nights.length > 0 ? list(nights) : html`<p>There is no other night yet.</p>`}`);
}

/** The page of one night. `night` and `others` come from `describeNight`. */
export function nightPage(night, others, root) {
  const body = html`${topOf(night)}${night.stops.map(stopSection)}${needsSection(night)}${checkedSection(night)}${wrongSection(night)}${replaySection(night)}${announcementSection(night, root)}${recordSection(night, others, root)}<p class="last"><strong>Nothing was merged.</strong> Redeye has no code that merges or approves. That part is yours.</p>
</main>`;
  return frame({ title: `${night.headline} Redeye, ${night.repo}, ${night.time.day}`, root, sample: night.sample, script: night.moments.length > 0, body });
}

export function emptyPage() {
  const body = html`<header><p class="sign">Night desk</p></header>
<main><h1>The first night has not been recorded yet.</h1>
<p>You need not wait for it. The drill flies one small repair on your own machine, pulls the plug in the middle, and checks that Redeye goes on without repeating finished work. It needs git and Node 22.18 or later, but no account and no key.</p>
<pre><code>git clone https://github.com/TushxrTxndon/redeye.git
cd redeye
npm ci --ignore-scripts
npm run drill</code></pre>
<p>The kill, git and the tests are real. GitHub, SonarQube and Tirion are stand-ins there. <a href="https://github.com/TushxrTxndon/redeye/blob/main/drill/README.md">More about the drill</a></p>
<p>After the first shift this page tells how the night went.</p></main>`;
  return frame({ title: 'Redeye night desk', root: './', sample: false, script: false, body });
}
