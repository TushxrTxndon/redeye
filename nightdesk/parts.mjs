import { html, verbatim } from './text.mjs';

// The small pieces that every section of the page is made of.

export const link = ({ text, url }) => (url ? html`<a href="${url}">${text}</a>` : html`${text}`);
/** Flights as short links to their places on this page. */
export const flightLinks = (flights, needs) => html`<ul class="chips">${flights.map(({ anchor, pr }) =>
  html`<li${needs && html` data-needs="${needs}"`}><a href="#${anchor}" aria-label="${pr.text}">${pr.text.replace(/^PR /, '#')}</a></li>\n`)}</ul>`;
export const list = (items) => html`<ul>${items.map((item) => html`<li>${item}</li>\n`)}</ul>`;
/** What SonarQube found, as a short list, or nothing. */
export const findingList = (findings = []) => findings.length > 0 && html`<ul class="findings">${findings.map((finding) => html`<li>${finding}</li>\n`)}</ul>`;
export const section = (id, title, body, isSign = false) => html`<section class="part part-${id}" aria-labelledby="${id}"><h2 id="${id}"${isSign && html` class="plate-title"`}>${title}</h2>
${body}</section>
`;

const WORDS = { pass: 'passed', fail: 'failed', differs: 'differed' };

/** The runs of the tests as a row of stamps. Green and red stand for passed and failed only, and never without the word. */
export const stamps = (runs) => html`<ul class="runs" aria-label="The runs of the tests">${runs.map(([name, word]) =>
  html`<li data-word="${word}">${name} <strong>${WORDS[word] ?? word}</strong></li>\n`)}</ul>`;

const CLASSES = { added: 'added', removed: 'removed', same: 'same', file: 'file' };

/** Lines of a patch, which are a stranger's text. */
export const patchLines = (lines) => html`<pre><code>${lines.map(({ kind, line }) =>
  html`<span class="${CLASSES[kind] ?? 'place'}">${verbatim(line)}</span>\n`)}</code></pre>`;
