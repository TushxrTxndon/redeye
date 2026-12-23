import { storyOf } from './story.mjs';
import { lengthInWords } from './replay.mjs';
import { count, html, sentence } from './text.mjs';
import { dollarsOf, kindOf } from './trust.mjs';

// The first thing on the page: what the night came to, and where to begin.

const MINUTE_MS = 60_000;
const NUMBERS = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve'];

/** How long the shift was, in whole hours or, for a short one, minutes. A night that is not finished has no length. */
function hoursText({ startedAt, finishedAt }) {
  const minutes = Math.floor((Date.parse(finishedAt) - Date.parse(startedAt)) / MINUTE_MS);
  if (!(minutes > 0)) return '';
  const [number, unit] = minutes < 60 ? [minutes, 'minute'] : [Math.floor(minutes / 60), 'hour'];
  return `${NUMBERS[number] ?? number} ${unit}${number === 1 ? '' : 's'} in the tower.`;
}

/** What was looked at, and what it cost when that is recorded. A flight that never got a result was booked, not checked. */
function checkedText({ red }, open, dollars) {
  const checked = `${red === open ? 'No red pull request' : count(red - open, 'red pull request')} checked`;
  const fuel = dollars && `${dollars} of fuel, which is model time.`;
  if (fuel && open === 0 && red > 0) return `${checked} on ${fuel}`;
  return [sentence(open > 0 ? `${checked}, ${open} not finished` : checked), fuel].filter(Boolean).join(' ');
}

/** Only a cause that the record knows is called one. Several groups can have the same. */
function causeText(stops, held) {
  const [{ cause, noun, branch }] = stops;
  if (cause && stops.every((stop) => stop.cause === cause)) {
    return held === 1 ? 'The cause is not in the pull request. Fix it once.' : 'One cause for all of them. Fix it once.';
  }
  return stops.length === 1 ? `The same ${noun}s were red on ${branch} too.` : `They fall into ${stops.length} groups. Start with the first.`;
}

const heldLine = ({ counts: { held }, stops }) => held > 0
  && { number: held, label: 'not at fault', text: causeText(stops, held), href: '#theirs' };

function startText({ pr, failures }, isOnly) {
  // What the only repair was about stands in the section about trust already.
  if (isOnly) return `It is for ${pr.text}.`;
  const tests = failures.filter((failure) => kindOf([failure]) === 'tests').length;
  const had = tests === 1 ? 'a failing test' : 'failing tests';
  return `Start with ${pr.text}${tests > 0 ? `, which had ${had}` : ''}.`;
}

const firstToRead = (reviews) => reviews.find(({ failures }) => kindOf(failures) === 'tests') ?? reviews[0];

function reviewLine({ reviews }) {
  if (reviews.length === 0) return false;
  const start = firstToRead(reviews);
  const isOnly = reviews.length === 1;
  return { number: reviews.length, label: `${isOnly ? 'repair' : 'repairs'} to review`, text: startText(start, isOnly), href: start.fix?.url ?? `#${start.anchor}` };
}

/** One question is asked here. Several are counted, unless the line in the picture does so in the same words. */
function questionText(questions, subline) {
  const [{ title }] = questions;
  if (questions.length === 1) return sentence(title);
  const counted = `They come down to ${questions.length} questions.`;
  return subline.includes(counted) ? `The first question: ${sentence(title)}` : counted;
}

function needsLine({ questions, subline }) {
  const number = questions.reduce((sum, { flights }) => sum + flights.length, 0);
  return number > 0 && { number, label: number === 1 ? 'needs you' : 'need you', text: questionText(questions, subline), href: '#needs' };
}

// Why a fix is in doubt, the most serious reason first. What a person says goes before what Redeye noticed.
const DOUBTS = [
  { fits: ({ review }) => review?.verdict === 'wrong', says: 'was read by a person, who calls it wrong.' },
  { fits: ({ review }) => review?.verdict === 'unsure', says: 'was read by a person, who is not sure about it.' },
  { fits: ({ ticket }) => ticket.isStillUntested && ticket.gate === 'passed', says: 'passed SonarQube, but its new code has no test of its own.' },
  { fits: ({ ticket }) => ticket.isStillUntested, says: 'has no test of its own, and SonarQube had asked for more tested lines.' },
];

const doubtsOf = (reviews) => DOUBTS.flatMap((doubt) =>
  reviews.filter((flight) => DOUBTS.find(({ fits }) => fits(flight)) === doubt).map((flight) => ({ flight, says: doubt.says })));

/** The flight that the briefing says to start with and the one it says to doubt, or null. One that is in doubt itself is not offered as the good example. */
export function picksOf(reviews) {
  const doubted = doubtsOf(reviews).map(({ flight }) => flight);
  const trust = firstToRead(reviews);
  return doubted.length > 0 && !doubted.includes(trust) ? { trust, doubt: doubted[0] } : null;
}

function doubtLine({ reviews, flights }) {
  const doubted = doubtsOf(reviews);
  if (doubted.length === 0) return false;
  const [{ flight, says }] = doubted;
  const fix = `fix for ${flight.pr.text}`;
  const doubt = doubted.length === 1 ? `The ${fix} ${says}` : `Start with the ${fix}. It ${says}`;
  return {
    // A few examples are no test in the draft, so what they showed stands behind the doubt and does not end it.
    number: doubted.length, label: 'to doubt', text: [doubt, flight.followup?.brief].filter(Boolean).join(' '),
    href: storyOf(flights)?.flight === flight ? '#story' : `#${flight.anchor}`,
  };
}

/** The briefing as { facts, lines }. `night` has the parts of `describeNight`, and `open` counts the pull requests without a result. */
export function briefingOf(night) {
  const { shift, counts, open, reviews } = night;
  const facts = [hoursText(shift), checkedText(counts, open, dollarsOf(shift.spend)), 'Nothing was merged.', reviews.length > 0 && 'That part is yours.'];
  return {
    facts: facts.filter(Boolean).join(' '),
    lines: [heldLine(night), reviewLine(night), needsLine(night), doubtLine(night)].filter(Boolean),
  };
}

const lineItem = ({ number, label, text, href }) => html`<li><a href="${href}"><strong><span class="number">${number}</span> ${label}</strong> <span class="todo">${text}</span></a></li>\n`;

// As src/decisions.mjs writes it, for several flights and for one.
const QUOTES = ["This is not the pilots' fault.", "This is not the pilot's fault."];

/** The way to hear the announcement. nightdesk/listen.mjs turns the link into a button for the one player of the page. */
function voiceBlock({ recording, seconds, announcement }) {
  if (!recording) return false;
  const quote = QUOTES.find((text) => announcement.lines.some((line) => line.includes(text)));
  return html`<div class="voice"><a class="button" id="hear" href="#handover">Play the announcement${seconds > 0 && `, ${lengthInWords(seconds)}`}</a>${quote && html` <q>${quote}</q>`}</div>
`;
}

export const briefingSection = ({ briefing: { facts, lines }, ...night }) => html`<section class="briefing" aria-labelledby="briefing"><div class="opening"><div><p class="greeting" id="briefing">Good morning, captain.</p>
<p>${facts}</p></div>
${voiceBlock(night)}</div>
${lines.length > 0 && html`<ul>${lines.map(lineItem)}</ul>\n`}</section>
`;
