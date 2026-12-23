import { storyOf } from './story.mjs';
import { count, html, sentence } from './text.mjs';
import { kindOf, modelTime } from './trust.mjs';

// The first thing on the page: what the night came to, and where to begin.

/** What was looked at. A flight that never got a result was booked, not checked. */
function checkedText({ red }, open) {
  const checked = `${red === open ? 'No red pull request' : count(red - open, 'red pull request')} checked`;
  return sentence(open > 0 ? `${checked}, ${open} not finished` : checked);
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

function reviewLine({ reviews }) {
  if (reviews.length === 0) return false;
  const start = reviews.find(({ failures }) => kindOf(failures) === 'tests') ?? reviews[0];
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

function doubtLine({ reviews, flights }) {
  const doubted = DOUBTS.flatMap((doubt) => reviews.filter((flight) => DOUBTS.find(({ fits }) => fits(flight)) === doubt).map((flight) => ({ flight, says: doubt.says })));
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
  const cost = modelTime(night.spend);
  return {
    facts: [checkedText(night.counts, night.open), cost && `${cost}.`, 'Nothing was merged.'].filter(Boolean).join(' '),
    lines: [heldLine(night), reviewLine(night), needsLine(night), doubtLine(night)].filter(Boolean),
  };
}

const lineItem = ({ number, label, text, href }) => html`<li><a href="${href}"><strong><span class="number">${number}</span> ${label}</strong> <span class="todo">${text}</span></a></li>\n`;

export const briefingSection = ({ facts, lines }) => html`<section class="briefing" aria-labelledby="briefing"><p class="greeting" id="briefing">Good morning, captain.</p>
<p>${facts}</p>
${lines.length > 0 && html`<ul>${lines.map(lineItem)}</ul>\n`}</section>
`;
