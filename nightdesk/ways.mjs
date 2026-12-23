import { PLANE_SHAPES } from './board.mjs';
import { chatLines } from './chat.mjs';
import { link } from './parts.mjs';
import { lengthInWords } from './replay.mjs';
import { html } from './text.mjs';

// The one place on the page of a night where every other form of the report is found.

/** Where the other forms of a night stand, seen from the top of the site. */
export const waysOf = ({ runId }) => ({ mail: `mail/${runId}.eml`, comic: `comic/${runId}.svg`, board: `board/${runId}.html` });

const chatLine = ({ label, text, links }) => html`<p><strong>${label}</strong> ${text}${links.map((one) => html` ${link(one)}`)}</p>\n`;

/** The message as a chat shows it. Its last line leads to this page, so here it is no link. */
function chatPanel(night) {
  const { title, lines } = chatLines(night);
  return html`<li class="way way-chat"><h3>Chat message</h3>
<p>How it looks in Slack or Discord</p>
<div class="chat"><p class="chat-name"><strong>Redeye</strong></p>
<p><strong>${title}</strong></p>
${lines.map((line) => chatLine(line))}<p>Full report</p></div>
<p>To send it:</p>
<p class="take"><code class="command" data-command="the chat message">npm run tell -- ${night.runId}</code></p></li>
`;
}

const drawing = (shapes) => html`<svg class="way-art" viewBox="0 0 120 80" aria-hidden="true">${shapes}</svg>\n`;
const ENVELOPE = drawing(html`<path d="M14 14H106V68H14Z"/><path class="shade" d="M14 68L50 40H70L106 68Z"/><path d="M14 14L60 48L106 14Z"/><path d="M42 46Q60 26 78 46Q60 66 42 46Z"/><circle class="red" cx="60" cy="46" r="7.5"/><circle cx="60" cy="46" r="3"/>`);
const PLACES = ['gate', 'stack', 'apron', 'stack', 'gate', 'stack'];
const parked = PLACES.map((place, index) => html`<g class="${place}" transform="translate(${16 + 31 * (index % 3)} ${28 + 21 * Math.floor(index / 3)}) scale(.6)">${PLANE_SHAPES}</g>`);
const SHEET = drawing(html`<path d="M10 10H110V70H10Z"/><path class="red" d="M10 10H110V24H10Z"/>${parked}`);
const HEADSET = drawing(html`<path class="thin" d="M32 44C32 4 88 4 88 44"/><path class="red" d="M24 38H38V64H24ZM82 38H96V64H82Z"/><path class="thin" d="M89 64Q88 74 66 74M50 46V56M60 38V60M70 46V56M12 44V58M108 44V58"/>`);

const linkPanel = (kind, { href, title, text, action, isFile, picture }) => html`<li class="way way-${kind}"><a href="${href}"${isFile && html` download`}><h3>${title}</h3>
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
<ul>${chatPanel(night)}${linkPanel('mail', { href: `${root}${mail}`, title: 'Email', text: 'Opens as a draft. Nothing is sent.', action: 'Get the email', isFile: true, picture: ENVELOPE })}${linkPanel('board', { href: `${root}${board}`, title: 'One page', text: 'The night at one look. Prints well.', action: 'Open the page', isFile: false, picture: SHEET })}${voicePanel(night)}${linkPanel('comic', { href: `${root}${comic}`, title: 'Comic strip', text: 'The night in six panels.', action: 'Read the comic', isFile: false, picture: small })}</ul></section>
`;
}
