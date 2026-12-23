import { PLANE_SHAPES } from './board.mjs';
import { chatLines, discordText, slackText } from './chat.mjs';
import { gmailLink, mailtoLink } from './mail.mjs';
import { lengthInWords } from './replay.mjs';
import { clip, flatten, html } from './text.mjs';

// The one place on the page of a night where every other form of the report is found.

/** Where the other forms of a night stand, seen from the top of the site. */
export const waysOf = ({ runId }) => ({ mail: `mail/${runId}.eml`, comic: `comic/${runId}.svg`, board: `board/${runId}.html` });

const MAX_LINE = 90; // of the preview: the copied message has more
const CHATS = [
  { kind: 'slack', name: 'Slack', address: 'https://app.slack.com/client', textOf: (night) => slackText(night) },
  { kind: 'discord', name: 'Discord', address: 'https://discord.com/channels/@me', textOf: (night) => discordText(night) },
];

/** The first sentences that fit. When not even one does, its first whole words. */
export function previewOf(text, max = MAX_LINE) {
  const fits = (words) => [...words].length <= max;
  const [first, ...others] = flatten(text).split(/(?<=[.!?…]"?) /);
  if (!fits(first)) {
    const start = [...first].slice(0, max).join('');
    const end = start.lastIndexOf(' ');
    return end > 0 ? `${start.slice(0, end).replace(/[,;:]$/, '')}…` : clip(first, max);
  }
  let shown = first;
  for (const next of others) {
    if (!fits(`${shown} ${next}`)) break;
    shown += ` ${next}`;
  }
  return shown;
}

const chatLine = ({ label, text }) => html`<p><strong>${label}</strong> ${previewOf(text)}</p>\n`;
// `html` makes one line of a text, so each line of the message goes in alone.
const messageLine = (line) => html`${line}\n`;

/** The message as the chat program shows it, and a link that copies it and opens the program. */
function chatPanel(night, { kind, name, address, textOf }) {
  const { title, lines } = chatLines(night);
  return html`<li class="way way-${kind}"><h3>${name}</h3>
<div class="chat chat-${kind}"><p class="chat-bar">${name}</p>
<div class="chat-message"><p class="chat-name"><strong>Redeye</strong></p>
<div class="chat-text"><p><strong>${title}</strong></p>
${lines.map((line) => chatLine(line))}</div></div></div>
<div class="way-do"><a class="button" href="${address}" target="_blank" rel="noopener noreferrer" data-message="message-${kind}">Copy and open ${name}</a></div>
<pre id="message-${kind}" hidden>${textOf(night).split('\n').map((line) => messageLine(line))}</pre></li>
`;
}

/** Three ways to one message. The style sheet puts the mail program first on a phone. */
const mailPanel = (night, file) => html`<li class="way way-mail"><h3>Email</h3>
${ENVELOPE}<div class="way-do"><a class="button way-gmail" href="${gmailLink(night)}" target="_blank" rel="noopener noreferrer">Open in Gmail</a>
<a class="button way-app" href="${mailtoLink(night)}">Open in my mail app</a>
<a class="way-file" href="${file}" download>Get the .eml file</a></div>
<p>Opens a new message. You choose who gets it.</p></li>
`;

const drawing = (shapes) => html`<svg class="way-art" viewBox="0 0 120 80" aria-hidden="true">${shapes}</svg>\n`;
const ENVELOPE = drawing(html`<path d="M14 14H106V68H14Z"/><path class="shade" d="M14 68L50 40H70L106 68Z"/><path d="M14 14L60 48L106 14Z"/><path d="M42 46Q60 26 78 46Q60 66 42 46Z"/><circle class="red" cx="60" cy="46" r="7.5"/><circle cx="60" cy="46" r="3"/>`);
const PLACES = ['gate', 'stack', 'apron', 'stack', 'gate', 'stack'];
const parked = PLACES.map((place, index) => html`<g class="${place}" transform="translate(${16 + 31 * (index % 3)} ${28 + 21 * Math.floor(index / 3)}) scale(.6)">${PLANE_SHAPES}</g>`);
const SHEET = drawing(html`<path d="M10 10H110V70H10Z"/><path class="red" d="M10 10H110V24H10Z"/>${parked}`);
const HEADSET = drawing(html`<path class="thin" d="M32 44C32 4 88 4 88 44"/><path class="red" d="M24 38H38V64H24ZM82 38H96V64H82Z"/><path class="thin" d="M89 64Q88 74 66 74M50 46V56M60 38V60M70 46V56M12 44V58M108 44V58"/>`);

const linkPanel = (kind, { href, title, text, action, picture }) => html`<li class="way way-${kind}"><a href="${href}"><h3>${title}</h3>
${picture}<p>${text}</p>
<p class="way-go">${action}</p></a></li>
`;

/** The player stands with the announcement. A second one could speak at the same time, so this is the way to it. */
function voicePanel({ recording, seconds, reader }) {
  if (!recording) return false;
  const length = seconds > 0 && html`${lengthInWords(seconds)}. `;
  return linkPanel('voice', { href: '#handover', title: 'Voice note', text: html`${length}${reader}`, action: 'Listen', picture: HEADSET });
}

/** All forms of the report as the panels of a manga. `root` is the way from the page to the top of the site. */
export function waysSection(night, root) {
  const { mail, comic, board } = waysOf(night);
  const small = html`<img src="${root}${comic}" alt="" width="1600" height="1574" loading="lazy">\n`;
  return html`<section class="ways" id="ways" aria-labelledby="ways-title"><h2 id="ways-title">Take the report your way</h2>
<ul>${CHATS.map((chat) => chatPanel(night, chat))}${mailPanel(night, root + mail)}${linkPanel('board', { href: `${root}${board}`, title: 'One page', text: 'The night at one look. Prints well.', action: 'Open the page', picture: SHEET })}${voicePanel(night)}${linkPanel('comic', { href: `${root}${comic}`, title: 'Comic strip', text: 'The night in six panels.', action: 'Read the comic', picture: small })}</ul>
<div class="way-tell"><p>Slack and Discord. Or send it by itself:</p>
<p class="take"><code class="command" data-command="the chat message">npm run tell -- ${night.runId}</code></p></div></section>
`;
}
