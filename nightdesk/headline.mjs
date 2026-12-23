import { count, html } from './text.mjs';

function forOne({ repaired, needs }, drafts) {
  if (repaired > 0) return drafts > 0 ? 'It is repaired, and the draft waits for your review.' : 'It is repaired.';
  return needs > 0 ? 'It needs you.' : 'Nobody has to get up for it.';
}

function forSeveral({ red, repaired, needs }, drafts) {
  const others = needs - drafts;
  if (repaired + others === 0) return 'Nobody has to get up for them.';
  if (others === red) return 'All need you.';
  const waiting = drafts > 0 && `${count(drafts, 'draft')} ${drafts === 1 ? 'waits' : 'wait'} for your review`;
  const parts = [
    repaired > 0 && (repaired === red ? 'All repaired' : `${repaired} repaired`),
    others > 0 ? `${others} ${others === 1 ? 'needs' : 'need'} you` : waiting,
  ];
  return `${parts.filter(Boolean).join(', ')}.`;
}

/** The headline of src/decisions.mjs, except where that would count a repaired pull request twice: as repaired and as waiting. */
export function headlineFor({ headline, counts }, drafts) {
  if (counts.red === 0 || counts.held > 0) return headline;
  return `${count(counts.red, 'red pull request')}. ${counts.red === 1 ? forOne(counts, drafts) : forSeveral(counts, drafts)}`;
}

/** The same text for a large type: no line ends between a number and its word. */
export const unbroken = (text) => html`${text.split(/(?<=\d) /).map((part, index) => html`${index > 0 && html`&nbsp;`}${part}`)}`;
