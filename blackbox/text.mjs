import { stripVTControlCharacters } from 'node:util';

const MAX_LENGTH = 400;
const SECOND_MS = 1000;
const MINUTE_MS = 60 * SECOND_MS;
export const HOUR_MS = 60 * MINUTE_MS;

/** One line, without terminal codes or characters that reverse the reading direction, as in src/board.mjs. */
export function clean(text, max = MAX_LENGTH) {
  const line = stripVTControlCharacters(String(text ?? ''))
    .replaceAll(/\p{Bidi_Control}/gu, '')
    .replaceAll(/[\p{Cc}\p{Z}]+/gu, ' ')
    .trim();
  const characters = [...line];
  return characters.length > max ? `${characters.slice(0, max - 1).join('')}…` : line;
}

const ENTITIES = { '&': '&amp;', '<': '&lt;' };

// The zero-width space stops GitHub from turning @names, #numbers and bare URLs into mentions and links.
export const escapeMarkdown = (text) =>
  clean(text)
    .replaceAll(/[\\`*_~|$[\]]/g, String.raw`\$&`)
    .replaceAll(/[&<]/g, (char) => ENTITIES[char])
    .replaceAll(/(?<=[@#])|(?<=:)(?=\/\/)|(?<=www)(?=\.)/gi, '\u200B');

export const count = (number, noun) => `${number} ${noun}${number === 1 ? '' : 's'}`;

export const short = (sha) => String(sha).slice(0, 8);

export function few(items, max = 3) {
  const shown = items.slice(0, max).join(', ');
  return items.length > max ? `${shown} and ${items.length - max} more` : shown;
}

export function duration(ms) {
  if (ms < MINUTE_MS) return `${Math.floor(ms / SECOND_MS)} s`;
  const minutes = Math.floor(ms / MINUTE_MS);
  return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}

/** The same on every machine, whatever its time zone. */
export function stamp(ms) {
  const [day, time] = new Date(ms).toISOString().split('T');
  return `${day} ${time.slice(0, 8)} UTC`;
}
