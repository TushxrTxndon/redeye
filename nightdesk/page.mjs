import { clock, heldBy, lengthOf } from './replay.mjs';
import { count, dataBlock, html } from './text.mjs';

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

const numberBox = (key, number, word, meaning) =>
  html`<li data-tone="${key}"><strong>${number}</strong> <span>${word}</span> <small>${meaning}</small></li>`;

function topOf({ headline, counted, numbers, rest, duty, repo, day }) {
  return html`<header>
<p class="sign">Night desk</p>
<p>${repo}, <time>${day}</time></p>
</header>
<main>
<h1>${headline}</h1>
${counted && html`<p class="counted"><strong>Counted from the record: ${counted}</strong> <small>The headline above is the Announcer's, written by a model.</small></p>\n`}<ul class="numbers">
${numberBox('landed', numbers.landed, 'landed', 'Repaired in a fix PR. Merging is up to you.')}
${numberBox('diverted', numbers.needs, numbers.needs === 1 ? 'needs you' : 'need you', 'Redeye could not finish these.')}
${numberBox('holding', numbers.holding, 'holding', 'The main branch is broken too, so look there first.')}
</ul>
${rest && html`<p>Besides these: ${rest}.</p>\n`}<p class="dim">${duty}</p>
`;
}

function needsItem({ pr, title, author, why, repairs, gate, fix }) {
  const last = repairs.at(-1);
  return html`${link(pr)}: <strong>${title}</strong>, by ${author}.
<p>${why || 'No reason was recorded.'}</p>
${last?.reasons.length > 0 && html`<p>${last.name} did not count: ${last.reasons.join('; ')}</p>`}
${gate.ran && !gate.passed && html`<p>SonarQube: ${gate.text}</p>`}
${fix && html`<p>Unfinished: ${link(fix)}</p>`}`;
}

const needsSection = ({ needsYou }) =>
  section('needs', 'Needs you', needsYou.length > 0 ? list(needsYou.map(needsItem)) : html`<p>Nothing needs you: no flight was diverted.</p>`);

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
  const { moments, flights, names, quiet } = night;
  const silence = quiet.stretches > 0
    && html`<p>The log has no event for ${quiet.time} in all, in ${count(quiet.stretches, 'pause')} of two minutes or more. The replay skips them quickly and says so. Routine polls are not counted as events.</p>\n`;
  // Only what the replay reads, and links stay in the table where they were checked.
  const data = {
    names: [...names],
    moments: moments.map(({ at, cue, flight, status, tone, holder, note, loud, quiet: skipped }) => ({ at, cue, flight, status, tone, holder, note, loud, quiet: skipped })),
  };
  const table = html`<table role="table" id="board"><caption>The board at the end of the night. Times are UTC.</caption>
<thead role="rowgroup"><tr role="row">${HEADS}</tr></thead>
<tbody role="rowgroup">
${flights.map(boardRow)}</tbody></table>
`;
  const body = html`${moments.length > 0 && controls(night)}
<div class="hall">${flights.length > 0 ? table : html`<p>No arrivals.</p>`}</div>
${silence}${moments.length > 0 && html`<details><summary>The whole night as text, ${count(moments.length, 'line')}</summary>
<ol class="log">${moments.map((moment) => momentLine(moment, names))}</ol></details>
<script type="application/json" id="night">${dataBlock(data)}</script>`}`;
  return section('replay', 'The night again', body);
}

function repairItem({ name, size, reasons, verdict }) {
  return html`<strong>${name}</strong>${size && html` (${size})`}: ${reasons.length > 0 ? 'refused.' : verdict}
${reasons.length > 0 && list(reasons)}`;
}

const relayLeg = ({ route, what, attempt, isBack }) =>
  html`<li${isBack && html` class="back"`}>${isBack && html`<em>Sent back, attempt ${attempt}.</em> `}<strong>${route}</strong>: ${what}</li>\n`;

function card(flight) {
  const { pr, title, status, fault, why, failures, failedChecks, base, relay, repairs, gate, fix, sonar } = flight;
  const facts = [
    ['Whose fault', html`<p><strong>${fault.whose}</strong></p><p>How we know: ${fault.how}</p>`],
    ['In the record', html`<p>${why || 'No reason was recorded.'}</p>`],
    failures.length > 0 && ['Broken tests', list(failures)],
    failedChecks.length > 0 && ['Red checks', list(failedChecks)],
    base && ['Compared with', html`<p>Commit ${base}</p>`],
    relay.length > 0 && ['Relay', html`<ol class="relay">${relay.map(relayLeg)}</ol>`],
    ['Repairs', repairs.length > 0 ? list(repairs.map(repairItem)) : html`<p>None was tried.</p>`],
    ['SonarQube gate', html`<p>${gate.text}</p>`],
    ['Links', list([pr, fix, sonar].filter(Boolean).map(link))],
  ];
  return html`<details class="card"><summary>${pr.text}: ${title} <span class="tone" data-tone="${flight.tone}">${status}</span></summary>
<dl>${facts.filter(Boolean).map(([name, value]) => html`<div><dt>${name}</dt><dd>${value}</dd></div>\n`)}</dl></details>
`;
}

const cardsSection = ({ flights }) =>
  section('flights', 'Flight by flight', flights.length > 0 ? html`${flights.map(card)}` : html`<p>There was no flight.</p>`);

function wrongSection({ troubles }) {
  const none = html`<p>Nothing that the record knows of: no refused repair, red gate, outage, restart or failed flight.</p>`;
  const items = troubles.map(({ mark, text }) => html`<strong>${mark}</strong>: ${text}`);
  return section('wrong', 'What went wrong', items.length > 0 ? list(items) : none);
}

export const recordingPath = ({ runId, recording }) => `audio/${runId}${recording}`;

function handoverSection(night, root) {
  const { recording, transcript } = night;
  if (!recording && transcript.length === 0) return '';
  const player = recording && html`<audio controls preload="none" aria-label="The handover" src="${root}${recordingPath(night)}"></audio>\n`;
  const words = transcript.length > 0
    ? html`<blockquote>${transcript.map((line) => html`<p>${line}</p>\n`)}</blockquote>`
    : html`<p>No transcript was written.</p>`;
  return section('handover', 'The handover', html`${player}${words}`);
}

function recordSection({ runId, hasLog }, others, root) {
  const files = [
    hasLog && html`<a href="${root}raw/${runId}.jsonl">The log</a>, one event a line`,
    html`<a href="${root}raw/${runId}-summary.json">The summary</a> that this page is made from`,
  ].filter(Boolean);
  const nights = others.map((night) => html`<a href="${root}nights/${night.runId}.html">${night.day}, ${night.runId}</a>: ${night.headline}${night.counted && html` Counted: ${night.counted}`}`);
  return section('record', 'Check it yourself', html`${list(files)}
<h3>Other nights</h3>
${nights.length > 0 ? list(nights) : html`<p>There is no other night yet.</p>`}`);
}

/** The page of one night. `night` and `others` come from `describeNight`. */
export function nightPage(night, others, root) {
  const body = html`${topOf(night)}
${needsSection(night)}${replaySection(night)}${cardsSection(night)}${wrongSection(night)}${handoverSection(night, root)}${recordSection(night, others, root)}</main>`;
  return frame({ title: `${night.headline} Redeye, ${night.repo}, ${night.day}`, root, sample: night.sample, script: night.moments.length > 0, body });
}

export function emptyPage() {
  const body = html`<header><p class="sign">Night desk</p></header>
<main><h1>The first night has not been recorded yet.</h1><p>This page fills itself after the first shift.</p></main>`;
  return frame({ title: 'Redeye night desk', root: './', sample: false, script: false, body });
}
