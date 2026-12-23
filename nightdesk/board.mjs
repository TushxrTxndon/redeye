import { withoutQuote } from '../src/decisions.mjs';
import { endsOf } from './field.mjs';
import { link, section } from './parts.mjs';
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
