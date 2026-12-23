import { clean, escapeMarkdown } from '../blackbox/text.mjs';

export const NOT_CHECKED = 'not checked';
const MAX_LENGTH = 160;
const PULL = /^\/[\w.-]+\/[\w.-]+\/pull\/(\d{1,9})$/;

/** A stranger's text for the README. It is cut before it is escaped, so that no escape is cut in half. */
export const safe = (text, max = MAX_LENGTH) =>
  escapeMarkdown(clean(text, max)).replaceAll(/\bGH-(?=\d)/gi, '$&\u200B');

/** `text` as a link to that pull request on GitHub, or without a link when the address is anything else. */
export function linkPull(text, { number, url }) {
  const parsed = typeof url === 'string' ? URL.parse(url) : null;
  const isPull = parsed?.origin === 'https://github.com' && PULL.exec(parsed.pathname)?.[1] === String(number);
  return isPull ? `[${text}](${parsed.origin}${parsed.pathname})` : text;
}

export const nameOf = ({ number }) => (Number.isSafeInteger(number) ? `PR ${number}` : 'A pull request without a number');
export const linkOf = (result) => linkPull(nameOf(result), result);

/** The pull request of a flight, or the id of a flight that the summary does not have. */
export function nameFlight(id, results) {
  const known = results.find((result) => result.id === id);
  return known ? nameOf(known) : safe(id);
}

const row = (cells) => `| ${cells.join(' | ')} |`;
export const table = (head, rows) => [row(head), row(head.map(() => '---')), ...rows.map(row)].join('\n');
export const paragraphs = (parts) => parts.filter(Boolean).join('\n\n');
