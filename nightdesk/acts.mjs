import { tellNothing } from '../src/decisions.mjs';
import { count, html } from './text.mjs';

// The page is one episode in four acts. Each act but the first opens with a card: its title, one line from the record, and a pair of eyes.

const FACE = 'M34 3H317L287 127H3Z';
const HAIR = 'M34 3H317L313 17L286 34L280 14L238 28L230 10L176 33L158 8L118 27L104 10L58 36L52 13L28 25Z';
const MIRROR = 'translate(320 0) scale(-1 1)';

/**
 * The left eye of each look; the right one is its mirror image. `opening` is the shape between the lids, null for a closed eye.
 * `ink` holds the lids and the brow as filled shapes, thick in the middle and thin at the ends.
 */
const LOOKS = {
  calm: {
    opening: 'M48 74Q92 68 138 80Q98 106 62 90Q52 83 48 74Z', iris: { x: 96, y: 76, r: 22 },
    ink: 'M34 64L44 68Q92 52 144 82Q96 68 56 78L50 80L42 75L34 76L40 71ZM62 87Q98 106 130 82Q98 99 62 87ZM56 53Q92 34 132 57Q92 40 56 53ZM46 42Q92 22 138 41Q92 31 46 42Z',
  },
  sharp: {
    opening: 'M46 58Q92 60 142 90Q100 102 66 90Q52 78 46 58Z', iris: { x: 98, y: 78, r: 17 },
    ink: 'M28 42L42 48Q96 50 152 95Q96 68 54 68L44 66L30 58L38 56ZM66 90Q100 106 138 91Q100 98 66 90ZM36 30Q92 34 148 72L150 60Q96 26 36 30ZM150 74L156 88L152 76Z',
  },
  happy: {
    opening: null, iris: null,
    ink: 'M46 88Q92 20 142 88Q94 46 46 88ZM46 88L34 82L48 80ZM54 72L42 64L58 66ZM50 44Q92 24 134 42Q92 32 50 44Z',
  },
};

const both = (shape) => html`${shape}<g transform="${MIRROR}">${shape}</g>`;

/** Two irises. The light falls on both from the same side, so they are not mirrored. */
function irises({ x, y, r }) {
  const iris = (at) => html`<circle class="gaze-ring" cx="${at}" cy="${y}" r="${r + 3}"/><circle class="gaze-iris" cx="${at}" cy="${y}" r="${r}"/><circle class="gaze-ink" cx="${at}" cy="${y}" r="${Math.round(r * 0.48)}"/><ellipse class="gaze-white" cx="${at - 8}" cy="${y - 5}" rx="6" ry="7"/><circle class="gaze-white" cx="${at + 8}" cy="${y + 9}" r="3"/>`;
  return html`${iris(x)}${iris(320 - x)}`;
}

/** The part between the lids. An id is there once on a page, because each look is. */
function openEyes(look, { opening, iris }) {
  if (!opening) return false;
  // Without a group: a clip path may hold only shapes.
  const shapes = html`<path d="${opening}"/><path d="${opening}" transform="${MIRROR}"/>`;
  return html`<clipPath id="gaze-${look}">${shapes}</clipPath><g class="gaze-white">${shapes}</g><g clip-path="url(#gaze-${look})">${irises(iris)}</g>`;
}

const EXTRAS = {
  calm: false,
  sharp: html`<path class="gaze-white" d="M270 38Q272 52 286 54Q272 56 270 70Q268 56 254 54Q268 52 270 38Z"/>`,
  happy: html`<g class="gaze-blush"><ellipse cx="66" cy="103" rx="25" ry="9"/><ellipse cx="254" cy="103" rx="25" ry="9"/></g><path class="gaze-mark" d="M56 108L62 98M66 108L72 98M76 108L82 98M238 108L244 98M248 108L254 98M258 108L264 98"/>`,
};

/** A close-up of two eyes. Decoration, so a screen reader does not hear of it. */
const eyesOf = (look) => html`<svg class="gaze gaze-${look}" viewBox="0 0 320 130" aria-hidden="true"><path class="gaze-skin" d="${FACE}"/><path class="gaze-shade" d="${HAIR}" transform="translate(0 9)"/><path class="gaze-shade" d="M157 98L166 98L160 112Z"/><g class="look">${openEyes(look, LOOKS[look])}<g class="gaze-ink">${both(html`<path d="${LOOKS[look].ink}"/>`)}</g></g>${EXTRAS[look]}<path class="gaze-ink" d="${HAIR}"/><path class="gaze-frame" d="${FACE}"/></svg>`;

const sentences = (...parts) => parts.filter(Boolean).join(' ');

function theirsAct({ counts: { held } }) {
  const pilots = held > 0 && `${count(held, 'pilot')} did nothing wrong. The runway itself was closed.`;
  return { number: 2, title: 'Not their fault', look: 'calm', line: sentences(pilots) };
}

/** A repair that was stopped. An attempt that changed nothing is no repair, as in nightdesk/trust.mjs. */
const isRefused = ({ refused }) => Boolean(refused?.by) && !refused.reasons.some(tellNothing);
const isBySonar = ({ refused }) => refused.reasons.some((reason) => reason.startsWith('The SonarQube gate failed'));

function refusedText(total, bySonar) {
  const others = total - bySonar;
  if (total === 0) return '';
  if (bySonar === 0) return `Our own checks refused ${count(total, 'repair')}.`;
  return `SonarQube refused ${count(bySonar, 'repair')}${others > 0 ? `, our checks ${others} more` : ''}.`;
}

/** The repairs that were stopped, and who stopped them in one sentence, or ''. */
export function refusalsOf(flights) {
  const refused = flights.flatMap(({ repairs }) => repairs.filter(isRefused));
  return { refused, text: refusedText(refused.length, refused.filter(isBySonar).length) };
}

function gateAct({ flights }) {
  const { refused, text } = refusalsOf(flights);
  const again = flights.filter(({ repairs }) => repairs.slice(0, -1).some(isRefused)).length;
  const passed = flights.filter(({ place }) => place === 'gate').length;
  const arrived = refused.length === 0 && passed > 0 && `${count(passed, 'repair')} reached a gate.`;
  return {
    number: 3, title: refused.length > 0 ? 'Refused at the gate' : 'At the gate', look: 'sharp', isRefused: refused.length > 0, passed,
    line: sentences(text, again > 0 && 'Tirion went back and tried again.', arrived),
  };
}

function morningAct({ questions: { length } }) {
  return { number: 4, title: 'Morning', look: 'happy', line: sentences('The sun is up.', length > 0 && `${count(length, 'question')} ${length === 1 ? 'is' : 'are'} yours.`) };
}

/** The acts below the picture, as { number, title, look, line }. The third one also has { isRefused, passed }. */
export const actsOf = (night) => ({ theirs: theirsAct(night), gate: gateAct(night), morning: morningAct(night) });

/** A part whose heading is the title of its act. */
export const part = (id, body) => html`<div class="part part-${id}">${body}</div>
`;

/** One act. `id` is the address of its title, which is also the heading of its first part. */
export const actSection = ({ number, title, look, line }, id, body) => html`<section class="act act-${number}" aria-labelledby="${id}"><div class="act-card"><div class="act-strip"><div class="act-words"><p class="act-number">Act ${number}</p>
<h2 id="${id}">${title}</h2>${line && html`
<p class="act-line">${line}</p>`}</div>
${eyesOf(look)}</div></div>
${body}</section>
`;

/** The way down the page at its right edge, as [{ number, title, id }]. The script shows it and flies the plane. */
export const flightPath = (stops) => html`<nav class="flight-path" id="flight-path" aria-label="The four acts" hidden><ol>${stops.map(({ number, title, id }) =>
  html`<li><a href="#${id}" aria-label="Act ${number}: ${title}"></a></li>\n`)}</ol>
<svg class="path-plane" viewBox="-16 -16 32 32" aria-hidden="true"><path d="M0 15L-3 9L-3 3L-14-2V-6L-3-4L-2-10L-6-13V-15H6V-13L2-10L3-4L14-6V-2L3 3L3 9Z"/></svg></nav>
`;
