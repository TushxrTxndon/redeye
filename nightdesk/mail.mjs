import { clip, count, html, httpsUrl, sentence } from './text.mjs';

// The morning report as a mail that opens as a draft, and the facts that nightdesk/chat.mjs tells too.

// The same address as in nightdesk/page.mjs, which keeps it for itself. A test compares the two.
export const SITE = 'https://tushxrtxndon.github.io/redeye/';
const GREETING = 'Good morning, captain.';
const NOT_MERGED = 'Nothing was merged.';
const OPEN_REPORT = 'Open the report';

const MAX_URL = 400;
const MAX_TITLE = 70;
const MAX_CAUSE = 200;
const LINKS_SHOWN = 5; // for each question: the report has them all
const STOPS_SHOWN = 3;

/** A stranger's text in one line. The zero-width space keeps mail and chat programs from making links or mentions of it. */
export const calm = (text, max) =>
  clip(text, max).replaceAll('@', '@\u200B').replaceAll('://', ':\u200B//').replaceAll(/www\./gi, (www) => `${www.slice(0, 3)}\u200B.`);

const percent = (char) => `%${char.codePointAt(0).toString(16).toUpperCase()}`;

/** The address when it leads to GitHub, without letters that mean something in a chat message, otherwise null. */
function githubUrl(address) {
  const url = httpsUrl(address);
  if (!url) return null;
  const { host, username, password } = new URL(url);
  if (host !== 'github.com' || username || password) return null;
  const safe = url.replaceAll(/[()<>|\\]/g, percent);
  return safe.length <= MAX_URL ? safe : null;
}

/** A link of the page for a message. `url` is null when there is no safe one, and the text stands alone then. */
export const linkOf = ({ text, url }) => ({ text: calm(text, 40), url: githubUrl(url) });

export const reportUrl = ({ runId }) => `${SITE}nights/${encodeURIComponent(runId)}.html`;

/** The headline of the page. Invented flights are never told as real ones. */
export const titleOf = ({ headline, sample }) => `${sample ? 'Sample: ' : ''}${calm(headline, 200)}`;

/** 'Nothing was merged.' when the page says so and no flight says otherwise, or ''. */
export function mergeLine({ briefing, flights }) {
  const isSaid = briefing.facts.includes(NOT_MERGED);
  return isSaid && !flights.some(({ status }) => /merged/i.test(status)) ? NOT_MERGED : '';
}

export const askedIn = (questions) => questions.reduce((sum, { flights }) => sum + flights.length, 0);

/** What held one group of flights, in one line. */
export function causeOf({ cause, noun, branch }) {
  return cause ? `GitHub said: ${sentence(calm(cause, MAX_CAUSE))}` : `The same ${noun}s were red on ${calm(branch, 60)} too.`;
}

function refusedLine(flights) {
  const tries = flights.map(({ repairs }) => repairs.filter(({ reasons }) => reasons.length > 0).length).filter((number) => number > 0);
  const total = tries.reduce((sum, number) => sum + number, 0);
  return total > 0 && `${count(total, 'repair')} did not count, in ${count(tries.length, 'pull request')}.`;
}

function plannedWords(planned, restarts) {
  if (planned === 0) return 'The record shows no plan for that.';
  if (planned < restarts) return `${planned} of them came from planned power cuts.`;
  return restarts === 1 ? 'That was a planned power cut.' : 'All of them were planned power cuts.';
}

/** The summary can count more restarts than the log shows. `duty` is the line of the page that has the number of the summary. */
function restartLine({ moments, duty }) {
  const seen = moments.filter(({ trouble }) => trouble === 'restart');
  const [, counted] = /, (\d{1,9}) restarts?\.$/.exec(duty) ?? [];
  const restarts = Math.max(seen.length, Number(counted ?? 0));
  if (restarts === 0) return false;
  return `Redeye was restarted ${restarts === 1 ? 'once' : `${restarts} times`}. ${plannedWords(seen.filter(({ kill }) => kill).length, restarts)}`;
}

function doubtLine({ briefing }) {
  const doubt = briefing.lines.find(({ kind }) => kind === 'doubt');
  return doubt && `${count(doubt.number, 'draft')} to doubt. ${calm(doubt.text, 300)}`;
}

function undecidedLine({ undecided }) {
  const open = undecided.reduce((sum, { flights }) => sum + flights.length, 0);
  return open > 0 && `${count(open, 'pull request')} without a clear answer.`;
}

/** What went wrong, in a few lines. The report has every entry with its reason. */
export function wrongLines(night) {
  const lines = [refusedLine(night.flights), restartLine(night), doubtLine(night), undecidedLine(night)].filter(Boolean);
  return lines.length === 0 && night.troubles.length > 0 ? ['The report tells what it was.'] : lines;
}

function needsGroup({ questions }) {
  return {
    label: `Needs you: ${askedIn(questions)}`,
    items: questions.map(({ title, flights }) => ({
      text: `${sentence(title)} ${count(flights.length, 'pull request')}.`,
      links: flights.slice(0, LINKS_SHOWN).map(({ flight }) => linkOf(flight.pr)),
      more: Math.max(0, flights.length - LINKS_SHOWN),
    })),
  };
}

const draftItem = ({ pr, fix, title }) => ({ text: `${calm(pr.text, 40)}: ${calm(title, MAX_TITLE)}`, links: fix ? [linkOf(fix)] : [], more: 0 });
const lineItem = (text) => ({ text, links: [], more: 0 });

function heldGroup({ stops, counts }) {
  const lines = stops.slice(0, STOPS_SHOWN).map((stop) => (stops.length === 1 ? causeOf(stop) : `${count(stop.size, 'pull request')}. ${causeOf(stop)}`));
  const left = stops.length - STOPS_SHOWN;
  return { label: `Not at fault: ${counts.held}`, items: [...lines, ...(left > 0 ? [`The report has ${count(left, 'more group')}.`] : [])].map((line) => lineItem(line)) };
}

function wrongGroup(night) {
  const entries = night.troubles.length;
  const inReport = entries > 0 ? ` (${entries} ${entries === 1 ? 'entry' : 'entries'} in the report)` : '';
  return { label: `What went wrong${inReport}`, items: wrongLines(night).map((line) => lineItem(line)) };
}

/** Everything both parts of the mail say, so that neither can say more than the other. */
function factsOf(night) {
  const { reviews, counts } = night;
  const groups = [
    needsGroup(night),
    { label: `Repaired, waiting for your review: ${reviews.length}`, items: reviews.map((flight) => draftItem(flight)) },
    { label: 'Repaired, not published', items: counts.cleared > 0 ? [lineItem(`${count(counts.cleared, 'repair')} only on the machine of Redeye.`)] : [] },
    heldGroup(night),
    wrongGroup(night),
  ];
  return { title: titleOf(night), groups: groups.filter(({ items }) => items.length > 0), closing: mergeLine(night), url: reportUrl(night) };
}

const moreText = (more) => `and ${more} more in the report`;

function itemText({ text, links, more }) {
  const lines = links.map((link) => (link.url ? `  ${link.text}: ${link.url}` : `  ${link.text}`));
  return [`- ${text}`, ...lines, more > 0 && `  ${moreText(more)}`].filter(Boolean).join('\r\n');
}

const groupText = ({ label, items }) => [label, ...items.map((item) => itemText(item))].join('\r\n');

function textPart({ title, groups, closing, url }) {
  const end = [closing, `${OPEN_REPORT}: ${url}`].filter(Boolean).join('\r\n');
  return `${['REDEYE', `${GREETING}\r\n${title}`, ...groups.map((group) => groupText(group)), end].join('\r\n\r\n')}\r\n`;
}

const MAX_ADDRESS = 1900; // some browsers and mail programs cut a longer one
const MAX_HEADLINE = 400; // encoded, and the address has it twice
const MAX_SHORT_TITLE = 40;
const GMAIL = 'https://mail.google.com/mail/?view=cm&fs=1';

const encodedSize = (text) => encodeURIComponent(text).length;
const gmailAddress = ({ title, text }) => `${GMAIL}&su=${encodeURIComponent(title)}&body=${encodeURIComponent(text)}`;

/** The text, cut until its encoded form has room. A letter can take twelve signs there. */
function clipEncoded(text, room) {
  let short = text;
  for (let size = [...text].length - 1; size > 0 && encodedSize(short) > room; size -= 1) short = clip(text, size);
  return short;
}

function draftLine({ pr, fix, title }) {
  const { text, url } = linkOf(fix ?? pr);
  return [`${text}: ${calm(title, MAX_SHORT_TITLE)}`, fix && url].filter(Boolean).join(' ');
}

function shortText({ title, groups, url }) {
  const parts = groups.map(({ label, lines, left }) => [label, ...lines.map((line) => `- ${line}`), left > 0 && moreText(left)].filter(Boolean).join('\r\n'));
  return [`${GREETING}\r\n${title}`, ...parts, `${OPEN_REPORT}: ${url}`].join('\r\n\r\n');
}

/** The mail in short as { title, text }. Whole lines of the longest group are left out until it fits into an address. */
function shortMail(night) {
  const { reviews } = night;
  const textsOf = ({ label, items }) => ({ label, lines: items.map(({ text }) => text), left: 0 });
  const groups = [
    textsOf(needsGroup(night)),
    { label: `Repaired, waiting for your review: ${reviews.length}`, lines: reviews.map((flight) => draftLine(flight)), left: 0 },
    textsOf(wrongGroup(night)),
  ].filter(({ lines }) => lines.length > 0);
  const facts = { title: clipEncoded(titleOf(night), MAX_HEADLINE), groups, url: reportUrl(night) };
  const sizeOf = ({ lines }) => encodedSize(lines.join('\r\n'));
  const write = () => ({ title: facts.title, text: shortText(facts) });
  while (gmailAddress(write()).length >= MAX_ADDRESS && groups.some(({ lines }) => lines.length > 0)) {
    const longest = groups.reduce((most, group) => (sizeOf(group) > sizeOf(most) ? group : most), groups[0]);
    longest.lines.pop();
    longest.left += 1;
  }
  return write();
}

/** The address that opens a new message in Gmail. It names nobody who gets it. */
export function gmailLink(night) {
  const { title, text } = shortMail(night);
  return gmailAddress({ title, text: text.replaceAll('\r\n', '\n') });
}

/** The same message for the mail program of the reader. RFC 6068 wants CRLF there. */
export function mailtoLink(night) {
  const { title, text } = shortMail(night);
  return `mailto:?subject=${encodeURIComponent(title)}&body=${encodeURIComponent(text)}`;
}

// A mail has no style sheet that every program reads, so each element has its own style.
const FONT = 'font-family:Verdana,Arial,sans-serif;color:#10162b;';
const STYLE = {
  body: 'margin:0;padding:0;background-color:#f7f8fb;',
  sheet: 'width:100%;max-width:600px;background-color:#ffffff;',
  head: 'padding:16px 24px;background-color:#d6182f;color:#ffffff;font-family:Verdana,Arial,sans-serif;font-size:22px;font-weight:bold;letter-spacing:4px;',
  cell: `padding:12px 24px;${FONT}font-size:14px;line-height:1.5;`,
  title: `margin:4px 0 0;${FONT}font-size:20px;line-height:1.3;`,
  label: `margin:0 0 4px;${FONT}font-size:15px;`,
  list: 'margin:0;padding:0 0 0 20px;',
  link: 'color:#10162b;text-decoration:underline;',
  button: 'display:inline-block;padding:12px 20px;background-color:#ffc72c;color:#10162b;font-weight:bold;text-decoration:none;',
};

const linkHtml = ({ text, url }) => (url ? html`<a href="${url}" style="${STYLE.link}">${text}</a>` : html`${text}`);
const linksHtml = (links) => links.map((link, index) => html`${index > 0 && html`, `}${linkHtml(link)}`);
const itemHtml = ({ text, links, more }) =>
  html`<li>${text}${links.length > 0 && html` `}${linksHtml(links)}${more > 0 && html` ${moreText(more)}`}</li>\r\n`;
const rowHtml = (inside) => html`<tr><td style="${STYLE.cell}">${inside}</td></tr>\r\n`;
const groupHtml = ({ label, items }) => rowHtml(html`<h2 style="${STYLE.label}">${label}</h2>
<ul style="${STYLE.list}">${items.map((item) => itemHtml(item))}</ul>`);

function htmlPart({ title, groups, closing, url }) {
  return String(html`<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${title}</title></head>
<body style="${STYLE.body}"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td align="center">
<table role="presentation" cellpadding="0" cellspacing="0" border="0" align="center" style="${STYLE.sheet}">
<tr><td style="${STYLE.head}">REDEYE</td></tr>
${rowHtml(html`${GREETING}<h1 style="${STYLE.title}">${title}</h1>`)}${groups.map((group) => groupHtml(group))}${rowHtml(html`${closing && html`<p style="margin:0 0 12px;"><strong>${closing}</strong></p>`}<a href="${url}" style="${STYLE.button}">${OPEN_REPORT}</a>`)}</table></td></tr></table></body></html>
`).replaceAll(/\r?\n/g, '\r\n');
}

const base64 = (text) => Buffer.from(text, 'utf8').toString('base64');
const inLines = (text) => base64(text).match(/.{1,76}/g).join('\r\n');

const PLAIN_BYTES = 68; // with "Subject: " a line stays within the 78 of RFC 5322
const WORD_BYTES = 45; // 60 letters of base64: with its frame an encoded word stays below the 75 of RFC 2047

/** The pieces put together again in rows of at most `room` bytes, unless a single piece is longer. */
function rowsOf(pieces, room) {
  const rows = [''];
  for (const piece of pieces) {
    if (rows.at(-1) && Buffer.byteLength(rows.at(-1) + piece) > room) rows.push('');
    rows[rows.length - 1] += piece;
  }
  return rows;
}

/** A header text, folded, and encoded by RFC 2047 when it is not plain ASCII. No letter is cut in two. */
export function headerText(text) {
  const line = clip(text, 200);
  // Each piece but the first begins with its space, so a folded row does too.
  if (/^[ -~]*$/.test(line) && !line.includes('=?')) return rowsOf(line.split(/(?= )/), PLAIN_BYTES).join('\r\n');
  return rowsOf([...line], WORD_BYTES).map((word) => `=?UTF-8?B?${base64(word)}?=`).join('\r\n ');
}

const partOf = (boundary, type, text) =>
  [`--${boundary}`, `Content-Type: ${type}; charset=utf-8`, 'Content-Transfer-Encoding: base64', '', inLines(text), ''].join('\r\n');

/** The text of an .eml file from what `describeNight` made. The same night gives the same bytes, so it has no date. */
export function mailOf(night) {
  const facts = factsOf(night);
  const boundary = `redeye-${String(night.runId).replaceAll(/[^\w-]/g, '-').slice(0, 50)}`;
  return [
    'X-Unsent: 1',
    `Subject: ${headerText(facts.title)}`,
    'MIME-Version: 1.0',
    `Content-Type: multipart/alternative; boundary="${boundary}"`,
    '',
    `${partOf(boundary, 'text/plain', textPart(facts))}${partOf(boundary, 'text/html', htmlPart(facts))}--${boundary}--`,
    '',
  ].join('\r\n');
}
