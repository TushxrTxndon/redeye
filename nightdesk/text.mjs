import { stripVTControlCharacters } from 'node:util';

// Every title, name, reason and log line on the site comes from strangers. All of it passes through here.

/** One line, without terminal codes or characters that reverse the reading direction. */
export const flatten = (text) =>
  stripVTControlCharacters(String(text ?? ''))
    .toWellFormed()
    .replaceAll(/\p{Bidi_Control}/gu, '')
    .replaceAll(/[\p{Cc}\p{Z}]+/gu, ' ')
    .trim();

export function clip(text, max = 300) {
  const characters = [...flatten(text)];
  return characters.length > max ? `${characters.slice(0, max - 1).join('')}…` : characters.join('');
}

export const count = (number, noun) => `${number} ${noun}${number === 1 ? '' : 's'}`;
/** With a full stop, unless it ends in one already or in a quotation that does. */
export const sentence = (text) => (text === '' || /[.!?…]"?$/.test(text) ? text : `${text}.`);
export const capital = (text) => text.charAt(0).toUpperCase() + text.slice(1);
export const listOf = (value) => (Array.isArray(value) ? value : []);
export const isRecord = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

/** The address when it is a safe one to link to, otherwise null. */
export function httpsUrl(url) {
  const parsed = typeof url === 'string' ? URL.parse(url) : null;
  return parsed?.protocol === 'https:' ? parsed.href : null;
}

const ENTITIES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const escapeHtml = (text) => flatten(text).replaceAll(/[&<>"']/g, (char) => ENTITIES[char]);

class Markup {
  constructor(text) {
    this.text = text;
  }

  toString() {
    return this.text;
  }
}

function put(value) {
  if (value instanceof Markup) return value.text;
  if (Array.isArray(value)) return value.map(put).join('');
  return value === false ? '' : escapeHtml(value);
}

/** A template tag that escapes everything put into it, except what this tag or `dataBlock` made. */
export const html = (strings, ...values) =>
  new Markup(strings.map((part, index) => (index === 0 ? part : put(values[index - 1]) + part)).join(''));

/** A line of a patch with its spaces kept. What a reader could not see, or would see in another place, is shown by its code. */
export function verbatim(line) {
  const code = (char) => `[U+${char.codePointAt(0).toString(16).toUpperCase().padStart(4, '0')}]`;
  const visible = String(line).toWellFormed().replaceAll('\t', '  ').replaceAll(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, code);
  return new Markup(visible.replaceAll(/[&<>"']/g, (char) => ENTITIES[char]));
}

const unicode = (char) => String.raw`\u${char.codePointAt(0).toString(16).padStart(4, '0')}`;

/** JSON for inside a script element: without `<` nothing in it can close the element or open a comment. */
export const dataBlock = (value) => new Markup(JSON.stringify(value).replaceAll(/[<>&\u2028\u2029]/g, unicode));
