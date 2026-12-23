import { endsOf } from './field.mjs';
import { link, section } from './parts.mjs';
import { clock, heldBy, lengthOf } from './replay.mjs';
import { count, dataBlock, html } from './text.mjs';

const SPEEDS = [['0.5', 'Half'], ['1', 'Normal'], ['2', '2 times'], ['4', '4 times'], ['8', '8 times']];
const HEADS = ['Flight', 'Booked', 'Title', 'Status', 'Remarks'].map((name) => html`<th role="columnheader" scope="col">${name}</th>`);

/** What moves the picture and the board. It stays hidden until the script has started. */
export const controls = ({ moments }) => moments.length > 0 && html`<div id="controls" hidden>
<button type="button" id="play">Play</button>
<p class="clock"><span class="flap" id="clock">00:00:00</span> UTC</p>
<label class="slider">The night <input type="range" id="slider" min="0" max="${lengthOf(moments)}" step="50" value="${lengthOf(moments)}"></label>
<label>Speed <select id="speed">${SPEEDS.map(([value, name]) => html`<option value="${value}"${value === '1' && html` selected`}>${name}</option>`)}</select></label>
<p id="ticker"></p>
<p id="spoken" class="hidden" role="status"></p>
</div>
`;

const flap = ({ status, tone }) => html`<span class="flap" data-tone="${tone}">${status}</span>`;

// The roles keep it a table for a screen reader when the phone layout turns rows into blocks.
const boardRow = (flight) => html`<tr role="row" data-flight="${flight.id}">
<th role="rowheader" scope="row">${link(flight.pr)}</th>
<td role="cell" class="when"><span class="label">Booked </span>${flight.row ? clock(flight.row.since) : 'not in the log'}</td>
<td role="cell" class="title">${flight.title}</td>
<td role="cell" class="status">${flap(flight)}<p class="holder">${heldBy(flight.row)}</p></td>
<td role="cell" class="remark">${flight.row?.note || flight.why}</td>
</tr>
`;

function momentLine({ at, flight, status, note, loud, quiet }, names) {
  const who = flight && html`<strong>${names.get(flight) ?? flight}</strong> `;
  const word = status && !note.startsWith(status) && html`${status}. `;
  return [
    quiet && html`<li class="dim">${quiet}</li>\n`,
    html`<li${loud && html` class="loud"`}><time>${clock(at)}</time> ${who}${word}${note}</li>\n`,
  ];
}

/** Only what the replay reads. Links stay in the page, where they were checked. */
function replayData({ names, flights, moments }) {
  return {
    names: [...names],
    ends: endsOf(flights),
    moments: moments.map(({ at, cue, flight, status, tone, place, holder, note, loud, quiet }) => ({ at, cue, flight, status, tone, place, holder, note, loud, quiet })),
  };
}

/** The board at the end of the night, and the whole log in words. */
export function boardSection(night) {
  const { moments, flights, names, quiet, duty, kills } = night;
  const silence = quiet.stretches > 0
    && html`<p>The log has no event for ${quiet.time} in all, in ${count(quiet.stretches, 'pause')} of two minutes or more. The replay skips them quickly and says so. Routine polls are not counted as events.</p>\n`;
  const table = html`<table role="table" id="board"><caption>The board at the end of the night. Times are UTC, as in the log.</caption>
<thead role="rowgroup"><tr role="row">${HEADS}</tr></thead>
<tbody role="rowgroup">
${flights.map(boardRow)}</tbody></table>
`;
  const body = html`<p>${duty}</p>
${kills && html`<p>${kills}</p>\n`}<div class="hall">${flights.length > 0 ? table : html`<p>No arrivals.</p>`}</div>
${silence}${moments.length > 0 && html`<details class="whole"><summary>The whole night as text, ${count(moments.length, 'line')}</summary>
<ol class="log">${moments.map((moment) => momentLine(moment, names))}</ol></details>
<script type="application/json" id="night">${dataBlock(replayData(night))}</script>`}`;
  return section('replay', 'The night again', body);
}
