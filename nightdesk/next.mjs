import { count, html } from './text.mjs';
import { waysOf } from './ways.mjs';

// What a later run made of the pull requests that the front night left to a person.

/** Where and when a shift flew, as the summary has it. A time that is not recorded is not a number. */
export const spanOf = ({ repo, startedAt, finishedAt }) => ({ repo, start: Date.parse(startedAt), end: Date.parse(finishedAt) });

/** The newest finished run of the same repository that started after `front` ended, or null. */
export function nextOf(front, nights) {
  if (!front?.span.repo) return null;
  const { repo, end } = front.span;
  const later = nights.filter(({ span }) => span.repo === repo && span.start > end && Number.isFinite(span.end));
  return later.toSorted((a, b) => b.span.start - a.span.start)[0] ?? null;
}

const askedIn = ({ questions }) => questions.flatMap(({ flights }) => flights.map(({ flight }) => flight));
const newestIn = ({ flights }) => flights.filter(({ isNewest }) => isNewest);
/** Only a flight with a draft has a review, which is empty until a person has read the draft. */
const draftsIn = (night) => newestIn(night).filter(({ review }) => review);

function tookText(front, next) {
  const left = new Set(askedIn(front).map(({ number }) => number).filter(Boolean));
  const flown = newestIn(next);
  const ours = flown.filter(({ number }) => left.has(number)).length;
  const others = flown.length - ours;
  const took = [ours > 0 && `${ours} of them`, others > 0 && count(others, 'other pull request')].filter(Boolean);
  return took.join(' and ') || 'no pull request';
}

function needText(number) {
  if (number === 0) return 'None still needs a person.';
  return `${number} still ${number === 1 ? 'needs' : 'need'} a person.`;
}

function wrongText(drafts) {
  const wrong = drafts.filter(({ review }) => review.verdict === 'wrong').length;
  if (wrong === 0) return '';
  if (drafts.length === 1) return 'This draft is wrong';
  return `${wrong} of these drafts ${wrong === 1 ? 'is' : 'are'} wrong`;
}

/** The band under the opening, or nothing without a later run. `root` is the way from the page to the top of the site. */
export function nextSection(front, next, root) {
  if (!next) return false;
  const drafts = draftsIn(next);
  const opened = drafts.length > 0 ? count(drafts.length, 'draft') : 'no draft';
  const wrong = wrongText(drafts);
  const { board, comic } = waysOf(next);
  const { day, hours, iso } = next.time;
  return html`<section class="sequel" id="next" aria-labelledby="next-title"><div class="sequel-told"><h2 id="next-title">What happened next</h2>
<p class="sequel-text">A second run took ${tookText(front, next)} and opened ${opened}. ${needText(askedIn(next).length)}</p>
<p><time datetime="${iso}">${day}, ${hours}</time></p></div>
${wrong && html`<p class="sequel-wrong"><strong>${wrong}</strong></p>\n`}<div class="sequel-links"><p><a class="button" href="${root}nights/${next.runId}.html">Open the second run</a></p>
<p><a href="${root}${board}">Its board</a> <a href="${root}${comic}">Its comic</a></p></div></section>
`;
}
