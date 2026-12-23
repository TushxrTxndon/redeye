import { stripVTControlCharacters } from 'node:util';
import { repairChecks } from '../nightdesk/checks.mjs';
import { describeSpend } from './budget.mjs';
import { decide, handoverOf, isTrueOf, layoutNote, needsYou, plainly } from './decisions.mjs';
import { describeEffects } from './effects.mjs';

// The words on the board. Each key is also the CSS class of its colour.
const STATUSES = new Map([
  ['landed', 'Landed'],
  ['cleared', 'Cleared'],
  ['holding', 'Holding'],
  ['turbulence', 'Turbulence'],
  ['diverted', 'Diverted'],
  ['on-time', 'On time'],
  ['rebooked', 'Rebooked'],
  ['unknown', 'Unknown'],
]);
const GATES = { passed: 'Passed', failed: 'Failed', timeout: 'Timed out', none: 'No result', pending: 'Pending' };
const CUT_OFF = { unavailable: 'Tirion could not reach its model', failed: 'Tirion stopped before it was done' };
const COLUMNS = ['Flight', 'From', 'Title', 'Picked up', 'Gate', 'Status', 'Remarks'];
const MAX_ENTRIES = 35; // per Markdown section, which keeps the whole text under 200 lines
const MAX_LENGTH = 65_000; // GitHub refuses a comment of more than 65,536 characters

const count = (number, noun) => `${number} ${noun}${number === 1 ? '' : 's'}`;
const byName = (a, b) => a.localeCompare(b);

/** One line, without terminal codes or characters that reverse the reading direction. */
const flatten = (text) =>
  stripVTControlCharacters(String(text ?? ''))
    .replaceAll(/\p{Bidi_Control}/gu, '')
    .replaceAll(/[\p{Cc}\p{Z}]+/gu, ' ');

function clip(text, max = 240) {
  const characters = [...flatten(text).trim()];
  return characters.length > max ? `${characters.slice(0, max - 1).join('')}…` : characters.join('');
}

/** The first few entries, then how many were left out. */
function few(entries, max, separator) {
  const shown = entries.slice(0, max).map((entry) => clip(entry));
  if (entries.length > max) shown.push(`and ${entries.length - max} more`);
  return shown.join(separator);
}

const sentence = (text) => (text === '' || /[.!?…]$/.test(text) ? text : `${text}.`);
const sentences = (texts) => texts.filter(Boolean).map(sentence).join(' ');

const when = (value) => new Date(value ?? Number.NaN);

function clock(value, options = {}) {
  const date = when(value);
  if (Number.isNaN(date.getTime())) return 'unknown';
  return date.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', ...options });
}

// What follows describes the night once, as sections of plain strings and { text, url, tone, flap } parts.
// The two printers escape every one of them, so nothing from a PR reaches a page unescaped.

function toFlight(result) {
  return {
    ...result,
    status: STATUSES.has(result.status) ? result.status : 'unknown',
    failures: (result.failures ?? []).toSorted(byName),
    failedChecks: (result.failedChecks ?? []).toSorted(byName),
    repairs: result.repairs ?? [],
  };
}

const byPickup = (a, b) => when(a.startedAt) - when(b.startedAt) || a.number - b.number;
const prLink = ({ number, url }) => ({ text: `PR ${number}`, url });
const fixLink = ({ number, url }) => ({ text: `Fix PR ${number}`, url });
const flightMark = (flight) => ({ ...prLink(flight), flap: true });

function condition({ metric, actual, threshold, comparator }) {
  const grade = (value) => (metric.endsWith('_rating') && 'ABCDE'[Number(value) - 1]) || value;
  const bound = comparator === 'LT' ? 'minimum' : 'limit';
  return `${metric.replaceAll('_', ' ')} is ${grade(actual)}, the ${bound} is ${grade(threshold)}`;
}

function gateTrouble(gate) {
  if (!gate || gate.state === 'passed') return '';
  const word = GATES[gate.state] ?? 'Unknown';
  return `SonarQube gate: ${[word.toLowerCase(), ...(gate.conditions ?? []).map(condition)].join('; ')}`;
}

/** Why a repair did not count, or '' when nothing stood in its way. */
function setback({ state, reasons }) {
  const said = (reasons ?? []).map((reason) => clip(reason).replace(/\.$/, ''));
  return few([CUT_OFF[state], ...said].filter(Boolean), 5, '; ');
}

/** What `decide` says about a flight, then the story behind it. */
function toDo({ label, line }, flight) {
  const { title, author, status, failures, repairs, gate, fix } = flight;
  const story = sentences([
    failures.length > 0 && `Broken tests: ${few(failures, 8, ', ')}`,
    repairs.length > 0 && `${count(repairs.length, 'repair')} tried`,
    repairs.length > 0 && setback(repairs.at(-1)),
    gateTrouble(gate),
  ]);
  const lines = [[`${label}: ${clip(line, 500)}`], [`${clip(title, 120)}, by ${clip(author ?? 'unknown', 40)}.`]];
  if (story) lines.push([story]);
  if (fix) lines.push([status === 'landed' ? 'To review: ' : 'Unfinished: ', fixLink(fix)]);
  return { mark: flightMark(flight), lines };
}

function howChecked(flight) {
  const lines = repairChecks(flight).map(([check, found]) =>
    [sentences([`${check}: ${clip(found)}`, check === 'Limits' && layoutNote(flight)])]);
  return { mark: flightMark(flight), lines };
}

function proof({ status, verdict, failures, ran, repairs }) {
  const facts = [
    failures.length > 0 && `${count(failures.length, 'failure')} gone`,
    status === 'landed' && verdict === 'gate' && 'SonarQube gate now green',
    Number.isInteger(ran) && count(ran, 'test'),
    count(repairs.length, 'repair'),
    status === 'cleared' && 'not published',
  ];
  return facts.filter(Boolean).join(', ');
}

function outcome(flight) {
  const { status, why, repairs } = flight;
  if (status === 'landed' || status === 'cleared') return sentence(proof(flight));
  if (status === 'rebooked') return 'The author pushed a new commit or closed the PR.';
  return sentences([clip(plainly(clip(why, 500)), 160), repairs.length > 0 && `${count(repairs.length, 'repair')} tried`]);
}

function gateCell({ gate, fix }, project) {
  if (!gate) return 'Not run';
  const query = new URLSearchParams({ id: project ?? '', pullRequest: fix?.number ?? '' });
  return {
    text: GATES[gate.state] ?? 'Unknown',
    url: project && fix ? `https://sonarcloud.io/dashboard?${query}` : null,
    tone: gate.state === 'passed' ? 'landed' : 'diverted',
  };
}

function boardRow(flight, project) {
  const { author, title, startedAt, status, fix } = flight;
  return [
    [flightMark(flight)],
    [clip(author ?? 'unknown', 40)],
    [clip(title, 120)],
    [clock(startedAt)],
    [gateCell(flight, project)],
    [{ text: STATUSES.get(status), tone: status, flap: true }],
    fix ? [outcome(flight), ' ', fixLink(fix)] : [outcome(flight)],
  ];
}

function boardNote({ flights, landed }, only) {
  return sentences([
    flights === 0 ? 'No arrivals' : count(flights, 'flight'),
    landed > 0 && 'A landed fix is an open draft PR; merging it is up to you',
    only && `Redeye was told to look only at these pull requests: ${few(only, 20, ', ')}`,
  ]);
}

function basesMark(bases) {
  const commits = bases.map((base) => String(base).slice(0, 8));
  return `Commit${commits.length > 1 ? 's' : ''} ${few(commits, 3, ', ') || 'unknown'}`;
}

/** Our own runs show that a test fails on the base; a check is known by its name only, unless GitHub gives the cause. */
function causeLine({ cause, noun }) {
  if (cause) return [sentence(`GitHub says: ${clip(cause)}`)];
  return noun === 'check' && ['Only the names match; no cause was recorded.'];
}

/** Told in the past: nobody looked again after the night, and the base may be repaired by now. */
function held(stops, known, baseBranch) {
  const branch = clip(baseBranch) || 'the base branch';
  return stops.map((stop) => {
    const { noun, names, bases } = stop;
    return {
      mark: basesMark(bases),
      lines: [
        [`${count(names.length, `broken ${noun}`)} on ${branch} held ${count(stop.flights.length, 'PR')}:`],
        [sentence(few(names, 8, ', '))],
        causeLine(stop),
        ['Fix it once. Nobody needs to touch ', stop.flights.length === 1 ? 'this one.' : `these ${stop.flights.length}.`],
        stop.flights.flatMap((number, index) => [index > 0 && ', ', prLink(known.get(number))].filter(Boolean)),
      ].filter(Boolean),
    };
  });
}

function flightTroubles(flight) {
  const notes = flight.repairs.flatMap((repair, index) => {
    const why = setback(repair);
    return why ? [sentences([`Repair ${repair.attempt ?? index + 1} did not count`, why])] : [];
  });
  if (flight.resumes > 0) {
    notes.push(`Cut off ${count(flight.resumes, 'time')} by a restart or a provider outage, then resumed.`);
  }
  return notes.map((note) => ({ mark: flightMark(flight), lines: [[note]] }));
}

function wentWrong({ restarts, polls }, flights) {
  const items = flights.flatMap(flightTroubles);
  if (restarts > 0) items.push({ mark: 'Redeye', lines: [[`Restarted ${count(restarts, 'time')} and carried on.`]] });
  if (polls === 0) items.push({ mark: 'Redeye', lines: [['GitHub was never polled, so red PRs may have been missed.']] });
  return items;
}

function onDuty({ startedAt, endsAt, finishedAt }, now) {
  const until = finishedAt ?? now;
  const minutes = Math.floor((when(until) - when(startedAt)) / 60_000);
  if (Number.isNaN(minutes)) return 'not recorded';
  const length = `${Math.floor(minutes / 60)} h ${minutes % 60} min${finishedAt ? '' : ' so far'}`;
  const end = clock(until, { timeZoneName: 'shortOffset' });
  return `${length}, ${clock(startedAt)} to ${end}, planned until ${clock(endsAt)}`;
}

function tokensUsed(repairs) {
  if (repairs.length === 0) return 'none';
  const used = repairs.flatMap(({ tokens }) => tokens ?? []);
  if (used.length === 0) return 'not recorded';
  const sum = (key) => used.reduce((total, tokens) => total + (tokens[key] ?? 0), 0).toLocaleString('en-US');
  const partly = used.length < repairs.length ? `, recorded for ${used.length} of ${repairs.length} runs` : '';
  return `${sum('input')} in, ${sum('output')} out${partly}`;
}

function shiftFacts(shift, flights, now) {
  const repairs = flights.flatMap((flight) => flight.repairs).filter(({ by }) => by !== 'formatter');
  const facts = {
    'On duty': onDuty(shift, now),
    Polls: shift.polls,
    'Restarts survived': shift.restarts,
    'Written to GitHub': describeEffects(flights),
    'Tirion repair runs': repairs.length,
    Tokens: tokensUsed(repairs),
    'Used by the models': describeSpend(shift),
    'SonarQube project': shift.sonarProject,
    Run: shift.runId,
  };
  return Object.entries(facts).map(([mark, value]) => ({ mark, lines: [[clip(value ?? 'not recorded')]] }));
}

/** The words of the model stand here under its own name, and only if they claim nothing that is not so. */
function announcementOf({ headline }, decision) {
  const said = clip(headline);
  if (said && isTrueOf(said, decision.counts)) return { mark: 'The Announcer, a model', lines: [[said]] };
  return { mark: 'Redeye, from the record', lines: [[clip(handoverOf(decision), 2000)]] };
}

function describe(shift, results, now) {
  const decision = decide({ shift, results });
  const known = new Map(results.map(toFlight).map((flight) => [flight.number, flight]));
  const flights = results.map(toFlight).toSorted(byPickup);
  const toDos = (actions) => actions.map((action) => toDo(action, known.get(action.number ?? undefined)));
  const others = decision.actions.filter((action) => !needsYou(action));
  const published = flights.filter(({ fix }) => fix);
  const wrong = wentWrong(shift, flights);
  const list = (title, items, none) => ({ title, items, note: items.length > 0 ? '' : none });
  const day = when(now).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
  return {
    headline: decision.headline,
    repo: clip(shift.repo),
    updated: [`${day} `, { text: clock(now), flap: true }],
    sections: [
      list('Ground stop', held(decision.stops, known, shift.baseBranch), 'No flight was held.'),
      list('Needs you', toDos(decision.actions.filter(needsYou)), 'Nothing needs you.'),
      ...(published.length > 0 ? [list('How each repair was checked', published.map(howChecked), '')] : []),
      ...(others.length > 0 ? [list('Good to know', toDos(others), '')] : []),
      list(`What went wrong (${wrong.length})`, wrong, 'Nothing: no repair was refused or sent back, no outage, no restart.'),
      { title: 'The board', note: boardNote(decision.counts, shift.only), rows: flights.map((flight) => boardRow(flight, shift.sonarProject)) },
      list('Announcement', [announcementOf(shift, decision)], ''),
      list('Shift facts', shiftFacts(shift, flights, now)),
      list('Nothing was merged', [], 'Redeye has no code that merges or approves. That part is yours.'),
    ],
  };
}

function httpsUrl(url) {
  const parsed = URL.parse(url);
  return parsed?.protocol === 'https:' ? parsed.href : null;
}

const ENTITIES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const escapeHtml = (text) => flatten(text).replaceAll(/[&<>"']/g, (char) => ENTITIES[char]);

// The zero-width space stops GitHub from turning @names, #numbers and bare URLs into mentions and links.
const escapeMarkdown = (text) =>
  flatten(text)
    .replaceAll(/[\\`*_~|$[\]]/g, String.raw`\$&`)
    .replaceAll(/[&<]/g, (char) => ENTITIES[char])
    .replaceAll(/(?<=[@#])|(?<=:)(?=\/\/)|(?<=www)(?=\.)/gi, '\u200B');

const percent = (char) => `%${char.codePointAt(0).toString(16).toUpperCase()}`;

function markdownPart(part) {
  if (typeof part === 'string') return escapeMarkdown(part);
  const url = httpsUrl(part.url)?.replaceAll(/[()|\\`]/g, percent);
  return url ? `[${escapeMarkdown(part.text)}](${url})` : escapeMarkdown(part.text);
}

const markdownParts = (parts) => parts.map(markdownPart).join('');
const markdownRow = (cells) => `| ${cells.map(markdownParts).join(' | ')} |`;
const markdownItem = ({ mark, lines }) => `- ${markdownPart(mark)}: ${lines.map(markdownParts).join(' ')}`;
const MARKDOWN_HEAD = [COLUMNS, COLUMNS.map(() => '---')].map((cells) => `| ${cells.join(' | ')} |`);

function markdownSection({ title, note, rows, items }, max) {
  const entries = rows ?? items;
  const lines = entries.slice(0, max).map(rows ? markdownRow : markdownItem);
  const head = rows?.length > 0 ? MARKDOWN_HEAD : [];
  const left = entries.length - lines.length;
  const more = left > 0 && `${left} more in the HTML report.`;
  return [`### ${title}`, escapeMarkdown(note), [...head, ...lines].join('\n'), more].filter(Boolean).join('\n\n');
}

function toMarkdown(view, max = MAX_ENTRIES) {
  const { headline, repo, updated, sections } = view;
  const top = [`## ${escapeMarkdown(headline)}`, `${escapeMarkdown(repo)}, ${markdownParts(updated)}`];
  const text = `${[...top, ...sections.map((section) => markdownSection(section, max))].join('\n\n')}\n`;
  return text.length > MAX_LENGTH && max > 1 ? toMarkdown(view, Math.floor(max / 2)) : text;
}

function htmlPart(part) {
  if (typeof part === 'string') return escapeHtml(part);
  const names = [part.flap && 'flap', part.tone && `tone ${part.tone}`].filter(Boolean).join(' ');
  const text = names ? `<span class="${names}">${escapeHtml(part.text)}</span>` : escapeHtml(part.text);
  const url = httpsUrl(part.url);
  return url ? `<a href="${escapeHtml(url)}">${text}</a>` : text;
}

const htmlParts = (parts) => parts.map(htmlPart).join('');

function htmlItem({ mark, lines }) {
  const text = lines.map((line) => `<p>${htmlParts(line)}</p>`).join('');
  return `<div><dt>${htmlPart(mark)}</dt><dd>${text}</dd></div>`;
}

function htmlRow(cells, index) {
  const [flight, ...rest] = cells.map((cell, i) => `data-label="${COLUMNS[i]}"><div>${htmlParts(cell)}</div>`);
  const columns = rest.map((cell) => `<td ${cell}</td>`).join('');
  return `<tr style="--i:${index}"><th scope="row" ${flight}</th>${columns}</tr>`;
}

function htmlTable(note, rows) {
  const head = COLUMNS.map((column) => `<th scope="col">${column}</th>`).join('');
  const body = rows.map(htmlRow).join('\n');
  return `<table><caption>${escapeHtml(note)}</caption><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table>`;
}

function htmlSection({ title, note, rows, items }) {
  const list = items?.length > 0 ? `<dl>${items.map(htmlItem).join('\n')}</dl>` : `<p>${escapeHtml(note)}</p>`;
  return `<section><h2>${title}</h2>${rows ? htmlTable(note, rows) : list}</section>`;
}

const CSS = `
@page { size: landscape; margin: 12mm; }
:root {
  color-scheme: dark;
  --hall: #0c0a08; --board: #15120e; --stripe: #1b1712; --leaf: #2b251d; --leaf-low: #221d17; --rule: #3b3329;
  --ink: #f4ead8; --dim: #c2b59f; --amber: #ffb938;
}
* { box-sizing: border-box; margin: 0; }
/* On html and once: on body it would be repeated down the page, in bands as high as the text. */
html { background: radial-gradient(60rem 24rem at 50% -8rem, #33240f, transparent) no-repeat var(--hall); }
body {
  padding: clamp(1rem, 3vw, 2.5rem);
  color: var(--ink);
  font: 1rem/1.5 ui-monospace, "Cascadia Mono", "SF Mono", Menlo, Consolas, "DejaVu Sans Mono", monospace;
  font-variant-numeric: tabular-nums;
  overflow-wrap: anywhere;
}
header, main { max-width: 90rem; margin-inline: auto; }
header { display: flex; flex-wrap: wrap; align-items: center; gap: .75rem 1.5rem; }
.sign {
  padding: .3em .7em; background: var(--amber); color: var(--hall);
  font-weight: 700; letter-spacing: .14em; text-transform: uppercase;
}
.now { margin-left: auto; color: var(--dim); }
.now .flap { font-size: 1.5em; vertical-align: middle; }
h1 { margin-top: 2.5rem; font-size: clamp(1.5rem, 4vw, 2.75rem); line-height: 1.25; text-wrap: balance; }
h2 {
  margin-top: 3.5rem; padding-bottom: .6rem; border-bottom: 2px solid var(--amber); color: var(--amber);
  font-size: 1em; letter-spacing: .14em; text-transform: uppercase;
}
a { color: inherit; text-decoration-color: var(--amber); text-underline-offset: .25em; }
a:hover { color: var(--amber); }
a:focus-visible { outline: 3px solid var(--ink); outline-offset: 4px; }
a .flap { border-bottom: 2px solid; }
section > p { padding: 1.1rem 0; }
dl > div {
  display: grid; grid-template-columns: 12em 1fr; gap: .4rem 1.5rem;
  padding: 1.1rem 0; border-bottom: 1px solid var(--rule);
}
dt { color: var(--dim); }
dd p:first-child:not(:only-child) { font-weight: 700; }
table { width: 100%; table-layout: fixed; border-collapse: collapse; background: var(--board); font-size: .95em; }
caption { padding: 1.1rem 0; color: var(--dim); text-align: left; }
th, td {
  padding: 1.15rem .75rem; border-bottom: 1px solid var(--rule);
  font-weight: 400; text-align: left; vertical-align: top;
}
thead th { color: var(--amber); font-size: .8em; letter-spacing: .1em; text-transform: uppercase; overflow-wrap: normal; }
thead th:nth-child(1) { width: 12em; }
thead th:nth-child(2) { width: 10em; }
thead th:nth-child(4) { width: 7.5em; }
thead th:nth-child(5) { width: 9em; }
thead th:nth-child(6) { width: 13.5em; }
tbody tr:nth-child(even) { background: var(--stripe); }
.flap {
  --gap: .3em;
  --cell: calc(1ch + var(--gap));
  display: inline-block; padding: .3em 0 .3em calc(var(--gap) / 2);
  background:
    repeating-linear-gradient(90deg, transparent 0 calc(var(--cell) - 2px), var(--hall) 0 var(--cell)),
    linear-gradient(var(--leaf) 50%, var(--leaf-low) 0);
  background-repeat: no-repeat;
  background-size: calc(100% - var(--gap) / 2) 100%;
  color: var(--amber);
  font-size: .95em; font-weight: 700; line-height: 1.2; letter-spacing: var(--gap);
  text-transform: uppercase; white-space: nowrap;
}
th .flap, dt .flap { min-width: calc(7 * var(--cell) + var(--gap) / 2); }
td .flap { min-width: calc(10 * var(--cell) + var(--gap) / 2); }
.tone { color: var(--tone); }
.landed { --tone: #86e08f; }
.cleared { --tone: #7fd6e8; }
.holding { --tone: #ffe066; }
.turbulence { --tone: #d3b0ff; }
.diverted { --tone: #ff9680; }
.on-time { --tone: #f4ead8; }
.rebooked { --tone: #a9c4ff; }
.unknown { --tone: #c2b59f; }
@media screen and (prefers-reduced-motion: no-preference) {
  .flap { animation: flap .45s ease-out both; animation-delay: calc(min(var(--i, 0), 14) * 55ms); }
  @keyframes flap {
    from { transform: perspective(12em) rotateX(-90deg); }
    60% { transform: perspective(12em) rotateX(20deg); }
  }
}
@media screen and (max-width: 70rem) {
  table, caption, tbody { display: block; }
  thead { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
  tbody tr {
    display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 19rem), 1fr)); gap: .2rem 2rem;
    padding: 1.1rem 1rem; border-bottom: 1px solid var(--rule);
  }
  tbody th, tbody td { display: flex; align-items: baseline; gap: 1rem; padding: .3rem 0; border: 0; }
  tbody th::before, tbody td::before { content: attr(data-label); flex: 0 0 5.5rem; color: var(--dim); font-size: .8em; }
  tbody th > div, tbody td > div { flex: 1; min-width: 0; }
}
@media screen and (max-width: 40rem) {
  dl > div { grid-template-columns: 1fr; }
}
@media print {
  :root {
    color-scheme: light;
    --hall: #fff; --board: #fff; --stripe: #fff; --rule: #999; --ink: #000; --dim: #333; --amber: #000;
  }
  html { background: none; }
  body { padding: 0; font-size: 9pt; }
  h1 { margin-top: 1rem; font-size: 16pt; }
  h2 { margin-top: 1.5rem; break-after: avoid; }
  .sign { background: none; border: 2px solid; color: inherit; }
  .flap { background: none; }
  .flap, .tone { color: inherit; }
  tr, dl > div { break-inside: avoid; }
}
`;

function toHtml({ headline, repo, updated, sections }) {
  const place = escapeHtml(repo);
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<title>${escapeHtml(headline)} Redeye, ${place}</title>
<style>${CSS}</style>
</head>
<body>
<header>
<p class="sign">Arrivals</p>
<p>${place}</p>
<p class="now">${htmlParts(updated)}</p>
</header>
<main>
<h1>${escapeHtml(headline)}</h1>
${sections.map(htmlSection).join('\n')}
</main>
</body>
</html>
`;
}

/** The morning report, as one self-contained page and as Markdown with the same facts in the same order. */
export function renderBoard({ shift, results, now = new Date() }) {
  const view = describe(shift, results, now);
  return { html: toHtml(view), markdown: toMarkdown(view) };
}
