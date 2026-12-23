import { askedIn, causeOf, linkOf, mergeLine, reportUrl, titleOf, wrongLines } from './mail.mjs';
import { clip, count, sentence } from './text.mjs';

// The morning report as a short message for Slack and for Discord.

// Slack takes 150 letters in a header and 3,000 in a section. Discord takes 256 in a title and 4,096 in a description.
// Escaping makes a text longer, five times at most in Slack and about twice in Discord, and all lines share one description.
const MAX_HEADER = 150;
const MAX_TITLE = 120;
const MAX_TEXT = 240;
const MAX_WRONG = 400;
const ROOM_FOR_LINKS = 1100;
const CRIMSON = 0xd6182f;

function needsLine({ questions }) {
  if (questions.length === 0) return null;
  const which = questions.length === 1 ? sentence(questions[0].title) : `${questions.length} questions. The first: ${sentence(questions[0].title)}`;
  return {
    label: 'Needs you', text: `${count(askedIn(questions), 'pull request')}. ${which}`,
    links: questions.flatMap(({ flights }) => flights.map(({ flight }) => linkOf(flight.pr))),
  };
}

function repairedLine({ reviews, counts }) {
  const told = [
    reviews.length > 0 && `${count(reviews.length, 'draft')} ${reviews.length === 1 ? 'waits' : 'wait'} for your review.`,
    counts.cleared > 0 && `${count(counts.cleared, 'repair')} not published.`,
  ].filter(Boolean);
  if (told.length === 0) return null;
  return { label: 'Repaired', text: told.join(' '), links: reviews.filter(({ fix }) => fix).map(({ fix }) => linkOf(fix)) };
}

function heldLine({ stops, counts }) {
  if (stops.length === 0) return null;
  const why = stops.length === 1 ? causeOf(stops[0]) : `${stops.length} groups. The first: ${causeOf(stops[0])}`;
  return { label: 'Not at fault', text: clip(`${count(counts.held, 'pull request')}. ${why}`, MAX_TEXT), links: [] };
}

function wrongLine(night) {
  const text = clip(wrongLines(night).join(' '), MAX_WRONG);
  return text ? { label: 'What went wrong', text, links: [] } : null;
}

/** The message as data: { title, lines: [{ label, text, links: [{ text, url }] }], url }. Nothing in it is escaped yet. */
export function chatLines(night) {
  const url = reportUrl(night);
  const report = { label: 'Report', text: mergeLine(night), links: [{ text: 'Open the report', url }] };
  const lines = [needsLine(night), repairedLine(night), heldLine(night), wrongLine(night), report].filter(Boolean);
  return { title: titleOf(night), lines: lines.map((line) => ({ ...line, links: line.links.filter((link) => link.url) })), url };
}

/** As many links as there is room for, then how many were left out. */
function fitLinks(links, room) {
  const shown = [];
  let size = 0;
  for (const link of links) {
    size += link.length + 2;
    if (size > room) break;
    shown.push(link);
  }
  const left = links.length - shown.length;
  return `${shown.join(', ')}${left > 0 ? ` and ${left} more in the report` : ''}`;
}

/** One line in the markup of a chat program: `escape`, `bold` and `link` are its ways to write. */
function lineIn({ label, text, links }, { escape, bold, link }) {
  const linked = fitLinks(links.map((one) => link(escape(one.text), one.url)), ROOM_FOR_LINKS);
  return [`${bold(label)}:`, escape(text), linked].filter(Boolean).join(' ');
}

const ENTITIES = { '&': '&amp;', '<': '&lt;', '>': '&gt;' };
const escapeSlack = (text) => text.replaceAll(/[&<>]/g, (char) => ENTITIES[char]);
const SLACK = { escape: escapeSlack, bold: (text) => `*${text}*`, link: (text, url) => `<${escapeSlack(url)}|${text}>` };

/** The payload for a webhook of Slack. `verbatim` stops it from making links and mentions of plain text. */
export function slackOf(night) {
  const { title, lines } = chatLines(night);
  const sections = lines.map((line) => ({ type: 'section', text: { type: 'mrkdwn', text: lineIn(line, SLACK), verbatim: true } }));
  const header = clip(escapeSlack(title), MAX_HEADER);
  return { text: header, blocks: [{ type: 'header', text: { type: 'plain_text', text: header } }, ...sections] };
}

const DISCORD = {
  escape: (text) => text.replaceAll(/[\\`*_~|<>[\]]/g, String.raw`\$&`), bold: (text) => `**${text}**`, link: (text, url) => `[${text}](${url})`,
};

/** The payload for a webhook of Discord. */
export function discordOf(night) {
  const { title, lines } = chatLines(night);
  const description = lines.map((line) => lineIn(line, DISCORD)).join('\n');
  return { embeds: [{ title: DISCORD.escape(clip(title, MAX_TITLE)), description, color: CRIMSON }], allowed_mentions: { parse: [] } };
}
