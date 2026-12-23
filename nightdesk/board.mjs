import { withoutQuote } from '../src/decisions.mjs';
import { factsOf } from './facts.mjs';
import { endsOf } from './field.mjs';
import { frame } from './frame.mjs';
import { link, list, section } from './parts.mjs';
import { clock, heldBy, inWords, isCrowded, lengthOf, onBoard, paceFor, showName } from './replay.mjs';
import { count, dataBlock, html } from './text.mjs';

const QUICK = [20, 60]; // the lengths of a show, in seconds
const HEADS = ['Flight', 'Booked', 'Title', 'Status', 'Remarks'].map((name) => html`<th role="columnheader" scope="col">${name}</th>`);

/** The choices of speed as [value, name], the first one chosen. A length that the night does not fill is not offered. */
function speedsOf(moments) {
  const quick = QUICK.filter((seconds) => seconds * 1000 < lengthOf(moments));
  return [...quick.map((seconds) => [String(seconds), inWords(paceFor(moments, seconds).length)]), ['0', 'Every step']];
}

/** The button on the picture. It stays hidden until the script has started. */
export const playButton = ({ moments }) => moments.length > 0
  && html`<button type="button" id="play" hidden>${showName(paceFor(moments, speedsOf(moments)[0][0]))}</button>`;

/** What else moves the picture and the board. It stays hidden as long as the button. */
export const controls = ({ moments }) => moments.length > 0 && html`<div id="controls" hidden>
<p class="clock"><span class="flap" id="clock">00:00:00</span></p>
<label class="slider"><span>The night</span> <input type="range" id="slider" min="0" max="${lengthOf(moments)}" step="50" value="${lengthOf(moments)}"></label>
<label class="speed"><span>Speed</span> <select id="speed">${speedsOf(moments).map(([value, name], index) => html`<option value="${value}"${index === 0 && html` selected`}>${name}</option>`)}</select></label>
<p id="ticker"></p>
<p id="spoken" class="hidden" role="status"></p>
</div>
`;

const flap = ({ status, tone }) => html`<span class="flap" data-tone="${tone}">${status}</span>`;

// The roles keep it a table for a screen reader when the phone layout turns rows into blocks.
const boardRow = (flight, attributes) => html`<tr role="row"${attributes}>
<th role="rowheader" scope="row">${link(flight.pr)}</th>
<td role="cell" class="when"><span class="label">Booked </span>${flight.row ? clock(flight.row.since) : 'not in the log'}</td>
<td role="cell" class="title">${flight.title}</td>
<td role="cell" class="status">${flap(flight)}</td>
<td role="cell" class="remarks"><span class="holder">${heldBy(flight.row)}</span> <span class="remark">${withoutQuote(flight.row?.note || flight.told)}</span></td>
</tr>
`;

const tableOf = (caption, rows, attributes) => html`<table role="table"${attributes}><caption>${caption}</caption>
<thead role="rowgroup"><tr role="row">${HEADS}</tr></thead>
<tbody role="rowgroup">
${rows}</tbody></table>
`;

/** The flights that the board shows once the night is over. Without a log nobody knows what changed last, and the first ones are shown. */
function shownAtEnd(flights) {
  if (!isCrowded(flights.length)) return flights;
  const rows = onBoard(flights.flatMap(({ row }) => row ?? []), flights.length);
  return rows.length > 0 ? flights.filter(({ row }) => rows.includes(row)) : flights.slice(0, 10);
}

/** The board that the replay moves and, when that has no room for all flights, the whole one below it. */
function boardOf(flights) {
  const [total, shown] = [flights.length, shownAtEnd(flights)];
  const isLogged = shown.some(({ row }) => row);
  const note = isLogged ? `${shown.length} of ${total} flights, the last to change.` : `${shown.length} of ${total} flights. The log does not tell which changed last.`;
  const caption = html`<span id="board-when">The board at the end of the night.</span>${isCrowded(total) && html` <span id="board-note">${note}</span>`}`;
  const rows = flights.map((flight) => boardRow(flight, html` data-flight="${flight.id}"${!shown.includes(flight) && html` hidden`}`));
  const whole = isCrowded(total) && html`<details class="whole-board"><summary>The whole board at the end of the night, ${count(total, 'flight')}</summary>
<div class="hall">${tableOf('Every flight, in the order of booking.', flights.map((flight) => boardRow(flight, '')), '')}</div></details>\n`;
  return html`<div class="hall">${tableOf(caption, rows, html` id="board"`)}</div>\n${whole}`;
}

function momentLine({ at, flight, status, note, loud, quiet }, names) {
  const who = flight && html`<strong>${names.get(flight) ?? flight}</strong> `;
  const word = status && !note.startsWith(status) && html`${status}. `;
  return [
    quiet && html`<li class="dim">${quiet}</li>\n`,
    html`<li${loud && html` class="loud"`}><time>${clock(at)}</time> ${who}${word}${note}</li>\n`,
  ];
}

/** Only what the replay reads, with the notes as short as the board has them. Links stay in the page, where they were checked. */
function replayData({ names, flights, moments }) {
  return {
    names: [...names],
    ends: endsOf(flights),
    moments: moments.map(({ at, cue, flight, status, tone, place, holder, note, caption, loud, quiet, radio }) =>
      ({ at, cue, flight, status, tone, place, holder, note: withoutQuote(note), caption, loud, quiet, radio })),
  };
}

/** The board at the end of the night, and the whole log in words. */
export function boardSection(night) {
  const { moments, flights, names, quiet, duty, kills } = night;
  const silence = quiet.stretches > 0
    && html`<p>The log has no event for ${quiet.time} in all, in ${count(quiet.stretches, 'pause')} of two minutes or more. The replay skips them quickly and says so. Routine polls are not counted as events.</p>\n`;
  const body = html`<p>${duty} All times on this page are IST; the raw log is in UTC.</p>
${kills && html`<p>${kills}</p>\n`}${flights.length > 0 ? boardOf(flights) : html`<div class="hall"><p>No arrivals.</p></div>\n`}${silence}${moments.length > 0 && html`<details class="whole"><summary>The whole night as text, ${count(moments.length, 'line')}</summary>
<ol class="log">${moments.map((moment) => momentLine(moment, names))}</ol></details>
<script type="application/json" id="night">${dataBlock(replayData(night))}</script>`}`;
  return section('replay', 'The night again', body);
}

// The night on one page: board/<runId>.html. It has no script, and each part of it leads into the full report.

/** The shapes of a small plane, 44 wide and 28 high. */
export const PLANE_SHAPES = html`<path d="M2 15Q5 9 13 9H24L31 2H37L34 10L42 13V17Q38 20 32 20H26L18 27H13L16 20H9Q3 20 2 15Z"/><circle cx="9" cy="14" r="2"/>`;
const PLANE = html`<svg viewBox="0 0 44 28" aria-hidden="true">${PLANE_SHAPES}</svg>`;
const PLACE_NAMES = { gate: 'repaired', stack: 'not at fault or undecided', apron: 'without a repair' };

const smallPlane = ({ pr, status, place, anchor }, report) => html`<li data-place="${place}"><a href="${report}#${anchor}" aria-label="${pr.text}: ${status}">${PLANE}${pr.text.replace(/^PR /, '#')}</a></li>\n`;
const figure = ([kind, number, name]) => html`<li class="${kind}"><strong>${number}</strong> ${name}</li>\n`;
const corner = (kind, title, body) => html`<section class="corner ${kind}"><h2>${title}</h2>\n${body}</section>\n`;
const draftItem = ({ pr, fix, anchor }, report) => html`<li>${link({ text: fix?.text ?? pr.text, url: fix?.url ?? null })}${!fix?.url && html` <a href="${report}#${anchor}">in the report</a>`}</li>\n`;

function needsCorner({ questions }, report) {
  const items = questions.map(({ title, size }) => html`<strong>${size}</strong> <a href="${report}#needs">${title}</a>`);
  return corner('asks', 'What needs a person', items.length > 0 ? list(items) : html`<p>No question is open.</p>`);
}

function wrongCorner({ refusal, example, crash, troubles }, report) {
  const items = [refusal, example, crash].filter(Boolean);
  const all = html`<p><a href="${report}#wrong">What went wrong: ${troubles}</a></p>`;
  return corner('wrong', 'What went wrong', troubles > 0 ? html`${items.length > 0 && list(items)}${all}` : html`<p>Nothing that the record knows of.</p>`);
}

/** The dashboard of one night: a screen of 1366 by 768, a sheet of paper, or one column on a phone. */
export function boardPage(night) {
  const { runId, headline, repo, time, briefing, flights, reviews, sample } = night;
  const facts = factsOf(night);
  const report = `../nights/${runId}.html`;
  const newest = flights.filter(({ isNewest }) => isNewest);
  const figures = [['red', facts.red, 'red'], ['held', facts.held, 'not at fault'], ['review', facts.drafts, facts.drafts === 1 ? 'draft' : 'drafts'], ['grounded', facts.grounded, 'without a repair'], ['yours', facts.needs, facts.needs === 1 ? 'needs you' : 'need you']];
  const planes = newest.length > 0 ? html`<ul class="planes">${newest.map((flight) => smallPlane(flight, report))}</ul>` : html`<p>No red pull request came in.</p>`;
  const drafts = reviews.length > 0 ? html`<ul class="draft-list">${reviews.map((flight) => draftItem(flight, report))}</ul>` : html`<p>No draft waits.</p>`;
  const body = html`<main class="one-page"><header><h1>${headline}</h1>
<p>${repo}, <strong>${time.day}, ${time.hours}</strong></p>
<p>${briefing.facts}</p>
<a class="button" href="${report}">Open the full report</a></header>
<ul class="figures">${figures.map((one) => figure(one))}</ul>
${corner('fleet', 'Every pull request', html`${planes}<ul class="legend">${Object.entries(PLACE_NAMES).map(([place, name]) => html`<li data-place="${place}">${PLANE}${name}</li>`)}</ul>`)}${corner('reviews', 'Drafts to review', drafts)}${needsCorner(facts, report)}${wrongCorner(facts, report)}</main>`;
  return frame({ title: `Redeye on one page, ${time.day}`, headline, about: briefing.facts, root: '../', sample, body });
}
