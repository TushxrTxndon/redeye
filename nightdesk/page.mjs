import { actSection, actsOf, flightPath, part } from './acts.mjs';
import { boardSection, controls, playButton } from './board.mjs';
import { briefingSection } from './briefing.mjs';
import { card, innerCard, refusalBox } from './card.mjs';
import { drawController } from './controller.mjs';
import { drawField } from './field.mjs';
import { followupBlock } from './followup.mjs';
import { unbroken } from './headline.mjs';
import { findingList, flightLinks, link, list, section } from './parts.mjs';
import { passOf } from './pass.mjs';
import { picksBlock } from './picks.mjs';
import { radioLog } from './radio.mjs';
import { playTime } from './replay.mjs';
import { storyOf, storySection } from './story.mjs';
import { clip, count, html, sentence } from './text.mjs';
import { trustSection } from './trust.mjs';

const CSP = "default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self'; media-src 'self'; base-uri 'none'; form-action 'none'";

// Whoever shows a link to the page asks for its picture from outside, so that needs the full address.
const SITE = 'https://tushxrtxndon.github.io/redeye/';
export const SHARE = 'share.png';
const SHARE_TAGS = html`<meta property="og:image" content="${SITE}${SHARE}">
<meta name="twitter:card" content="summary_large_image">
`;

/** A page around `body`. `root` is the way from the page to the top of the site. */
function frame({ title, headline, about, root, sample, scripts = [], isShared = false, skip = false, body }) {
  const banner = html`<p class="sample"><strong>Sample.</strong> These flights are invented. No real pull request was repaired.</p>`;
  const mark = sample && html`Sample: `;
  return `${html`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="${CSP}">
<meta name="referrer" content="no-referrer">
<title>${mark}${title}</title>
<meta name="description" content="${mark}${about}">
<meta property="og:type" content="article">
<meta property="og:title" content="${mark}${headline}">
<meta property="og:description" content="${mark}${about}">
${isShared && SHARE_TAGS}<link rel="icon" type="image/svg+xml" href="${root}favicon.svg">
<link rel="stylesheet" href="${root}style.css">
${scripts.map((name) => html`<script type="module" src="${root}${name}"></script>\n`)}</head>
<body>
${skip}${sample && banner}
${body}
</body>
</html>
`}`;
}

/** Whose night it was and the line under the headline over the sky, the picture, and what moves it. */
const hero = (night) => html`<figure class="field" id="act-1"><div class="stage"><div class="masthead">
<p>${night.repo}, <time${night.time.iso && html` datetime="${night.time.iso}"`}>${night.time.day}, ${night.time.hours}</time></p>
${night.subline && html`<p class="subline">${unbroken(night.subline)}</p>`}</div>
${drawField(night)}${playButton(night)}</div>
${controls(night)}<figcaption id="field-text">${night.fieldText}</figcaption></figure>
`;

const seeIt = (refused) => html`<details class="see"><summary>See it</summary>
${refusalBox(refused, false)}</details>`;

/** The command to copy or, where none is safe to copy, the names of the files. The script puts a button behind it. */
function commandLine({ flight, command, paths }) {
  if (command) return html`<p class="take"><code class="command" data-command="${flight.pr.text}">${command}</code></p>\n`;
  return paths.length > 0 && html`<p>In ${paths.map((path) => clip(path, 100)).join(', ')}.</p>\n`;
}

function caseItem(asked) {
  const { flight, said, also } = asked;
  const { action, pr, fix, title, anchor, story, repairs, isRefused } = flight;
  const first = html`${said !== action.line && html`<p>${action.line}</p>\n`}<p class="story">${story}</p>\n`;
  return html`<li id="${anchor}" data-needs="${action.label}"><p class="result">${link(pr)}: ${title}${fix && html` (${link(fix)})`}</p>
${said && html`<p>${said}</p>\n`}${findingList(action.findings)}${also.length > 0 && html`<p class="dim">Also: ${sentence(also.join('; '))}</p>\n`}${commandLine(asked)}<div class="looks">${isRefused && seeIt(repairs.at(-1).refused)}${innerCard(flight, first)}</div>${followupBlock(flight)}</li>
`;
}

// The kinds are words of nightdesk/questions.mjs, never of a pull request.
const questionItem = ({ kind, title, text, flights }) => html`<li data-kind="${kind}"><div class="question"><h3>${title}</h3>
<p>${text}</p></div>
<div class="asked">${flightLinks(flights.map(({ flight }) => flight))}
<details class="cases"><summary>Show the ${flights.length === 1 ? 'pull request' : `${flights.length} pull requests`}</summary>
<ul class="needs">${flights.map(caseItem)}</ul></details></div></li>
`;

function needsPart({ questions, reviews, earlier }) {
  const drafts = reviews.length > 0 && html`<div class="drafts"><p><strong class="label">Review</strong> ${reviews.length === 1 ? 'one draft:' : `${reviews.length} drafts:`}</p>
${flightLinks(reviews, 'Review')}</div>\n`;
  const none = reviews.length === 0 && html`<p>Nothing needs you. Finish the coffee first.</p>`;
  const before = earlier.length > 0 && html`<details class="earlier"><summary>Earlier flights of pull requests that flew again: ${earlier.length}</summary>
${earlier.map(card)}</details>`;
  return part('needs', html`${questions.length > 0 ? html`<ol class="questions" id="questions">${questions.map(questionItem)}</ol>` : none}
${drafts}${before}`);
}

function repairedBody({ flights, picks }, summary) {
  const passes = flights.filter(({ place }) => place === 'gate').map((flight) => passOf(flight, summary));
  return passes.length > 0 ? html`${picksBlock(picks)}<div class="passes">${passes}</div>` : html`<p>No repair reached a gate during this night.</p>`;
}

/** The address of the title of the third act: its first part, unless the tickets need a heading of their own below a refusal. */
function gateId(story, { isRefused, passed }) {
  if (story) return 'story';
  return isRefused && passed > 0 ? 'gate' : 'repaired';
}

/** The third act as { id, html }. */
function gateSection(night, act, summary) {
  const story = storySection(night.flights, summary);
  const id = gateId(story, act);
  const body = repairedBody(night, summary);
  const repaired = id === 'repaired' ? part('repaired', body) : section('repaired', 'Repaired while you slept', body, true);
  return { id, html: actSection(act, id, html`${story}${repaired}`) };
}

function stopBlock({ cause, noun, names, size, branch, flights }, index) {
  const id = index === 0 ? 'stop' : `stop-${index + 1}`;
  const more = names.length > 5 ? ` and ${names.length - 5} more` : '';
  const reason = cause
    ? html`<p>GitHub said:</p>\n<blockquote><p>${cause}</p></blockquote>`
    : html`<p>The same ${noun}s were red on ${branch}: ${names.slice(0, 5).join(', ')}${more}. The record has no cause.</p>`;
  return html`<section class="stop" aria-labelledby="${id}"><h3 id="${id}">Ground stop: ${count(size, 'flight')}</h3>
${reason}
<p><strong>Fix it once. Nobody needs to touch ${size === 1 ? 'this one' : `these ${size}`}.</strong></p>
${flightLinks(flights)}</section>
`;
}

const undecidedBlock = ({ label, line, flights }) => html`<section class="stop" data-label="${label}"><h3>${label === 'Watch' ? 'Turbulence' : label}: ${count(flights.length, 'flight')}</h3>
<p>${line}${label === 'Watch' && html` Nobody is cleared and nobody is blamed.`}</p>
${flightLinks(flights)}</section>
`;

function theirsPart({ stops, undecided }) {
  const none = stops.length + undecided.length === 0 && html`<p>No flight was held for a fault that is not its own.</p>`;
  const since = stops.length > 0 && html`<p class="dim">It was so on ${stops[0].branch} that night. Not checked since.</p>\n`;
  return part('theirs', html`${none}${stops.map((stop, index) => stopBlock(stop, index))}${since}${undecided.map(undecidedBlock)}`);
}

function wrongSection({ troubles, kills }) {
  const none = html`<p>Nothing that the record knows of: no refused repair, red gate, outage, restart or failed flight.</p>`;
  const items = troubles.map(({ mark, anchor, text, findings }) =>
    html`<strong>${anchor ? html`<a href="#${anchor}">${mark}</a>` : mark}</strong>: ${text}${findingList(findings)}`);
  return section('wrong', html`What went wrong: ${items.length}`, html`${kills && html`<p class="planned"><strong>Not all of it was bad luck.</strong> ${kills}</p>\n`}${items.length > 0 ? list(items) : none}`);
}

const elsewhere = ({ anchor, pr, title, status }) => html`<p><a href="#${anchor}">${pr.text}: ${title}</a> <span class="outcome">${status}</span></p>\n`;

/** All flights in the order of the board. One that has a ticket or a question of its own is told there. */
function flightsSection({ flights, stops, undecided }) {
  const here = new Set([...stops, ...undecided].flatMap((group) => group.flights));
  const items = flights.map((flight) => (here.has(flight) ? card(flight) : elsewhere(flight)));
  return section('flights', 'Every flight', items.length > 0 ? html`<div class="flights">${items}</div>` : html`<p>There was none.</p>`);
}

const recordItem = ({ value, title, text, flight }) => html`<li><strong class="value">${value}</strong><div><h3>${title}: <a href="#${flight.anchor}">${flight.pr.text}</a></h3><p>${text}</p></div></li>\n`;
const recordsSection = ({ records }) => records.length > 0
  && section('records', "The night's records", html`<ul class="records">${records.map(recordItem)}</ul>`);

export const recordingPath = ({ runId, recording }) => `audio/${runId}${recording}`;

const BYLINES = {
  model: 'Words of the Announcer, a model. They were kept because they claim no number and no success that the record does not have.',
  record: 'Written by Redeye from the record.',
  unknown: 'The record does not say who wrote this.',
};

/** The browser's own player, which a script turns into one large button. */
function playerOf(night, root) {
  const length = night.seconds !== null && playTime(night.seconds);
  return html`<div class="player"><button type="button" id="listen" hidden>Play the announcement</button>
<p id="length">${length && html`Length ${length}`}</p>
<audio id="recording" controls preload="${length ? 'none' : 'metadata'}" aria-label="The announcement" src="${root}${recordingPath(night)}"></audio></div>
`;
}

function announcementSection(night, root) {
  const { by, lines, headline, isRefused } = night.announcement;
  const words = lines.length > 0
    ? html`<blockquote>${headline && html`<p><strong>${headline}</strong></p>\n`}${lines.map((line) => html`<p>${line}</p>\n`)}</blockquote>`
    : html`<p>No transcript was written.</p>`;
  return section('handover', 'The announcement', html`<div class="spoken">${night.recording && playerOf(night, root)}<div>${words}
<p class="dim">${BYLINES[by]}${isRefused && html` The text in the record claimed something that did not happen, so it is not shown here.`}${night.reader && html` ${night.reader}`}</p></div></div>`);
}

/** What the black box found in the public record. Without its file nobody has asked. */
function checkLine(check) {
  if (!check) return html`<p>Against GitHub and SonarQube: not checked.</p>`;
  const { at, asked, confirmed, contradicted, notChecked } = check;
  const zone = { timeZone: 'Asia/Kolkata' };
  const day = new Date(at).toLocaleDateString('en-GB', { ...zone, day: 'numeric', month: 'long', year: 'numeric' });
  const time = new Date(at).toLocaleTimeString('en-GB', { ...zone, hour: '2-digit', minute: '2-digit' });
  return html`<p>Checked against ${asked.join(' and ')} on ${day} at ${time}: ${confirmed} confirmed, ${contradicted} contradicted, ${notChecked} not checked.</p>`;
}

function recordSection({ runId, hasLog, hasTrace, hasDiary, check, fuel }, root) {
  const files = [
    hasLog && html`<a href="${root}raw/${runId}.jsonl">The log</a>, one event a line`,
    hasTrace && html`<a href="${root}raw/${runId}-trace.jsonl">The trace of Omega</a>, which ran the agents: names, times and token counts, no texts`,
    hasDiary && html`<a href="${root}raw/${runId}-watchman.jsonl">The diary of the watchman</a>, who starts Redeye again when it dies and pulls the plug when that is planned`,
    html`<a href="${root}raw/${runId}-summary.json">The summary</a> that this page is made from`,
  ].filter(Boolean);
  return section('record', 'How to check it all', html`${checkLine(check)}
${list(files)}
<p>${fuel}</p>
<p>Each flight on this page opens to everything that the record holds about it.</p>`);
}

function nightsSection(others, root) {
  const nights = others.map((night) => html`<a href="${root}nights/${night.runId}.html">${night.time.day}, ${night.runId}</a>: ${night.headline}`);
  return section('nights', 'Other nights', nights.length > 0 ? list(nights) : html`<p>There is no other night yet.</p>`);
}

/** Everything that proves the rest of the page, in one fold. A link into it opens it, in most browsers without the script too. */
const blackBox = (night, others, root) => html`<details class="black-box" id="black-box"><summary><h2>The black box</h2></summary>
${boardSection(night)}${radioLog(night)}${recordsSection(night)}${wrongSection(night)}${flightsSection(night)}${recordSection(night, root)}${nightsSection(others, root)}</details>
<p class="on-paper">Open this before printing.</p>
`;

// The guided tour. Its stops are written here, so that each number is of the record, and nightdesk/tour.mjs shows them.

const CHECK_ABOUT = 'https://github.com/TushxrTxndon/redeye/blob/main/blackbox/README.md';
const proof = (url, text) => url && html`<a href="${url}" target="_blank" rel="noopener">${text}<span class="hidden"> (opens a new tab)</span></a> `;

function airportStop({ counts: { red }, flights, undecided, moments }) {
  if (flights.length === 0) return { target: '.stage', title: 'No red pull requests', text: 'Each red pull request is a plane at this airport. This night had none.' };
  const asleep = undecided.length > 0 ? 'is not at fault, or nobody could tell' : 'is not at fault';
  return {
    target: '.stage', isReplay: moments.length > 0, title: count(red, 'red pull request'),
    text: `Each plane is a pull request. A sleeping one ${asleep}. A smiling one is repaired. One that is wide awake needs a person.`,
  };
}

function causeStop({ stops: [stop] }) {
  if (!stop) return false;
  const { size, cause, noun, branch } = stop;
  const why = cause ? html`GitHub said: <q>${clip(cause, 140)}</q>` : `The same ${noun}s were red on ${branch} too.`;
  return { target: '#stop', title: 'Not their fault', text: html`${count(size, 'pull request')} ${size === 1 ? 'was' : 'were'} red for a reason from outside. ${why}` };
}

function refusalStop({ flights }) {
  const story = storyOf(flights);
  if (!story) return false;
  const { pr, fix, repairs } = story.flight;
  const who = repairs.at(-2).refused.by === 'Dispatcher' ? 'SonarQube' : 'Redeye';
  return {
    target: '#story', title: 'Refused at the gate', links: proof(fix?.url, 'Open the draft'),
    text: `${who} refused ${repairs.length === 2 ? 'the first try' : 'a try'} for ${pr.text}. Tirion tried again, and that try passed the checks.`,
  };
}

function personStop({ questions, reviews }) {
  const open = [[questions, 'question'], [reviews, 'draft']].filter(([items]) => items.length > 0).map(([items, noun]) => count(items.length, noun));
  if (open.length === 0) return false;
  const wait = questions.length + reviews.length === 1 ? 'waits' : 'wait';
  const what = questions.length > 0 ? `The first question: ${sentence(questions[0].title)}` : 'Redeye never merges or approves.';
  return { target: '#needs', title: 'Your turn', text: `${open.join(' and ')} ${wait} for a person. ${what}` };
}

function proofStop({ runId, hasLog, check }, root) {
  const checked = check
    ? `Checked against ${check.asked.join(' and ')}: ${check.confirmed} confirmed, ${check.contradicted} contradicted, ${check.notChecked} not checked.`
    : 'Every number here is counted from the record.';
  const record = hasLog ? proof(`${root}raw/${runId}.jsonl`, 'Read the log') : proof(`${root}raw/${runId}-summary.json`, 'Read the summary');
  return {
    target: '#record', title: 'Do not take our word for it', links: html`${record}${check && proof(CHECK_ABOUT, 'About the check')}`,
    text: html`${checked} Pull the plug yourself: <code>npm run drill</code>`,
  };
}

const tourItem = ({ target, isReplay, title, text, links }) => html`<li data-target="${target}"${isReplay && html` data-replay`}><p class="guide-title">${title}</p>
<p>${text}</p>${links && html`\n<p class="guide-links">${links}</p>`}</li>
`;

/** The head of the controller. The whole drawing may stand on the page too, so the ids of this one have other names. */
const portrait = () => html([String(drawController())
  .replace('class="controller"', 'class="guide-face"').replace(/viewBox="[^"]*"/, 'viewBox="195 115 280 280"').replaceAll('tc-', 'guide-tc-')]);

function tourGuide(night, root) {
  const stops = [airportStop(night), causeStop(night), refusalStop(night), personStop(night), proofStop(night, root)].filter(Boolean);
  return html`<div id="tour-frame" hidden></div>
<div class="guide" id="guide" role="dialog" aria-label="Guided tour" tabindex="-1" hidden><div class="guide-head">${portrait()}</div>
<div class="guide-bubble"><div class="guide-words" aria-live="polite"><p class="guide-step" id="tour-step"></p>
<ol id="tour" hidden>${stops.map(tourItem)}</ol></div>
<p class="guide-buttons"><button type="button" id="tour-back">Back</button> <button type="button" id="tour-next">Next</button> <button type="button" id="tour-end">End the tour</button></p></div></div>`;
}

function aboutText({ signs, repo, time }) {
  const numbers = signs.map(({ name, main, extra }) => `${name}: ${main}${extra && ` ${extra}`}.`);
  return `${numbers.join(' ')} Redeye on ${repo}, ${time.day}. Nothing was merged.`;
}

/** Something to replay, to hear or to copy. */
const hasScript = ({ moments, recording, questions }) =>
  moments.length > 0 || Boolean(recording) || questions.some(({ flights }) => flights.some(({ command }) => command));

/** The page of one night. `night` and `others` come from `describeNight`. `isShared` says that the site has a picture of this page. */
export function nightPage(night, others, root, isShared = false) {
  const trust = trustSection(night.trust);
  const skip = html`<a class="skip" href="#${trust ? 'trust' : 'needs'}">Skip the picture</a>\n`;
  const acts = actsOf(night);
  const gate = gateSection(night, acts.gate, `${root}raw/${night.runId}-summary.json`);
  const stops = [{ number: 1, title: 'The night', id: 'act-1' }, { ...acts.theirs, id: 'theirs' }, { ...acts.gate, id: gate.id }, { ...acts.morning, id: 'needs' }];
  const body = html`<main>
${briefingSection(night)}${hero(night)}<div class="day">
${actSection(acts.theirs, 'theirs', theirsPart(night))}${gate.html}${actSection(acts.morning, 'needs', html`${needsPart(night)}${trust}${announcementSection(night, root)}`)}<div class="credits">
${blackBox(night, others, root)}<p class="last"><strong>Nothing was merged.</strong></p>
<p class="next">Next episode: tonight.</p></div>
</div>${hasScript(night) && flightPath(stops)}</main>
${tourGuide(night, root)}`;
  return frame({
    title: `Redeye: ${night.headline} ${night.repo}, ${night.time.day}`, headline: night.headline, about: aboutText(night), root,
    sample: night.sample, scripts: [...(hasScript(night) ? ['player.mjs'] : []), 'gaze.mjs', 'tour.mjs'], isShared, skip, body,
  });
}

export function emptyPage() {
  const headline = 'The first night has not been recorded yet.';
  const body = html`<main class="day empty"><h1>${headline}</h1>
<p>You need not wait for it. The drill flies one small repair on your own machine, pulls the plug in the middle, and checks that Redeye goes on without repeating finished work. It needs git and Node 22.18 or later, but no account and no key.</p>
<pre><code>git clone https://github.com/TushxrTxndon/redeye.git
cd redeye
npm ci --ignore-scripts
npm run drill</code></pre>
<p>The kill, git and the tests are real. GitHub, SonarQube and Tirion are stand-ins there. <a href="https://github.com/TushxrTxndon/redeye/blob/main/drill/README.md">More about the drill</a></p>
<p>After the first shift this page tells how the night went.</p></main>`;
  return frame({
    title: 'Redeye night desk', headline, about: 'Redeye repairs red pull requests overnight. After its first shift this page tells how the night went.', root: './', sample: false, body,
  });
}
