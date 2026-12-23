// The pictures of the README: `npm run art` writes them into docs/art/. Each file stands alone, without a script, a font or a link.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { drawController } from './controller.mjs';
import { drawEyes, drawTitle } from './eyes.mjs';
import { html } from './text.mjs';

export const ART_FOLDER = join(import.meta.dirname, '..', 'docs', 'art');

export const INK = '#10162b';
const tenth = (value) => Math.round(value * 10) / 10;
const shapes = (list) => list.map(([fill, d]) => html`<path fill="${fill}" d="${d}"/>`);

// All motion is in here, so that a reader who wants none sees the drawing as it stands: with open eyes.
const MOTION = `
.eye-ball,.eye-lid{animation:open 1.4s cubic-bezier(.2,.9,.3,1) backwards,blink 6s 1.4s infinite}
.sweep{animation:turn 6s linear infinite}
.speed-lines{animation:flicker .5s steps(1) infinite}
.speed-lines+.speed-lines{animation-delay:-.25s}
.bob{animation:bob 4s ease-in-out infinite}
.twinkle{animation:flicker 1.6s steps(1) infinite}
@keyframes open{0%,35%{transform:scaleY(.06)}}
@keyframes blink{0%,94%,100%{transform:none}97%{transform:scaleY(.06)}}
@keyframes turn{to{transform:rotate(360deg)}}
@keyframes flicker{50%{opacity:.45}}
@keyframes bob{50%{transform:translateY(-4px)}}
`;
// The letters over sleeping eyes stay hidden: the eyes in these files are open.
const STYLE = `<style>.kana path{stroke-linecap:square;stroke-linejoin:round}
.zzz{opacity:0}
@media (prefers-reduced-motion:no-preference){${MOTION}}</style>`;

export const sheet = ({ width, height, label }, ...parts) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-label="${label}">\n${STYLE}\n${parts.join('\n')}\n</svg>\n`;

/** Another drawing of the report, put into a box of this one. */
export const boxed = ({ x, y, width, height }, drawing) => html`<svg x="${x}" y="${y}" width="${width}" height="${height}">${drawing}</svg>`;
export const clipTo = (id, points) => html`<clipPath id="${id}"><polygon points="${points}"/></clipPath>`;
export const inkEdge = (points, width) => html`<polygon points="${points}" fill="none" stroke="${INK}" stroke-width="${width}" stroke-linejoin="miter"/>`;
export const dots = (id, fill) => html`<pattern id="${id}" width="12" height="12" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><circle cx="6" cy="6" r="3" fill="${fill}"/></pattern>`;

/** Long thin triangles that fly from both edges towards the middle, in two groups that flicker in turn. */
export function rushLines({ width, top, height, fill, light }) {
  const lines = Array.from({ length: 36 }, (_, index) => {
    const isLeft = index % 4 < 2;
    const y = tenth(top + ((index * 0.618) % 1) * height);
    const half = 1.2 + (index % 5);
    const reach = tenth(width * (0.16 + (index % 7) * 0.045));
    const edge = isLeft ? 0 : width;
    return `M${edge} ${tenth(y - half)}L${tenth(isLeft ? reach : width - reach)} ${y}L${edge} ${tenth(y + half)}Z`;
  });
  const group = (rest, colour) => html`<path class="speed-lines" fill="${colour}" d="${lines.filter((_, index) => index % 2 === rest).join('')}"/>`;
  return html`${group(0, fill)}${group(1, light)}`;
}

// The letters of the logo, each in a box of 104 by 120.
const LETTERS = {
  R: 'M0 0H74L96 22V56L78 72L102 120H66L48 80H32V120H0ZM32 28V53H56L64 46V35L56 28Z',
  E: 'M0 0H94L86 28H32V46H78L71 72H32V92H94L86 120H0Z',
  D: 'M0 0H66L98 32V88L66 120H0ZM32 28V92H54L66 80V40L54 28Z',
  Y: 'M0 0H34L52 40L70 0H104L68 68V120H36V68Z',
};
const LETTER_STEP = 116;

/** A word in thick slanted letters: white with one hard shadow, an edge of red, and an edge of ink. */
export function drawWord(word, { x, y, size }) {
  const letters = [...word].map((letter, index) => html`<path fill-rule="evenodd" transform="translate(${index * LETTER_STEP} 0)" d="${LETTERS[letter]}"/>`);
  const shadow = [...word].map((letter, index) => html`<path clip-rule="evenodd" transform="translate(${index * LETTER_STEP} 0)" d="${LETTERS[letter]}"/>`);
  const edge = (colour, width, drop) => html`<g transform="translate(${drop} ${drop})" fill="${colour}" stroke="${colour}" stroke-width="${width}" stroke-linejoin="miter">${letters}</g>`;
  return html`<g class="wordmark" transform="translate(${x} ${y}) scale(${size}) skewX(-12)"><clipPath id="art-word">${shadow}</clipPath>
${edge(INK, 34, 5)}${edge('#d6182f', 16, 0)}<g fill="#ffffff">${letters}</g><path clip-path="url(#art-word)" fill="#ff8fa3" d="M0 78L${word.length * LETTER_STEP} 62V120H0Z"/></g>`;
}

const BODY = 'M-126 10C-122-24-92-42-54-42H102L128-16V6C116 28 96 42 62 42H-76C-108 42-126 32-126 10Z';
const FIN = 'M56-36L100-88H134L120-24Z';
const WING = 'M-18 24H46L92 58H46Z';

const lashes = (d) => html`<path fill="none" stroke="${INK}" stroke-width="7" stroke-linecap="round" stroke-linejoin="round" d="${d}"/>`;
const MOODS = {
  asleep: {
    paint: '#8c9bea', shade: '#5a68b8',
    face: html`${lashes('M-102-8C-92 8-68 8-58-8M-98-2L-106 6M-62-2L-54 6')}<ellipse cx="-104" cy="22" rx="5" ry="6" fill="#5a0716"/>
<path class="twinkle" fill="#ffffff" stroke="${INK}" stroke-width="5" paint-order="stroke" d="M-100-76H-72V-69L-88-55H-72V-47H-101V-54L-85-68H-100ZM-62-102H-42V-96L-53-86H-42V-80H-63V-86L-52-96H-62Z"/>`,
  },
  smiling: {
    paint: '#43c9a0', shade: '#208a70',
    face: html`${lashes('M-102 0C-94-24-66-24-58 0')}<path fill="#5a0716" stroke="${INK}" stroke-width="4" stroke-linejoin="round" d="M-114 12C-106 18-98 18-90 14C-92 32-110 32-114 12Z"/>`,
  },
  awake: {
    paint: '#ff3b4e', shade: '#a30f24',
    face: html`<ellipse cx="-80" cy="-6" rx="22" ry="26" fill="#ffffff" stroke="${INK}" stroke-width="5"/><ellipse cx="-83" cy="-3" rx="14" ry="19" fill="#d6182f"/><ellipse cx="-83" cy="0" rx="7" ry="10" fill="#1c0208"/><ellipse cx="-89" cy="-11" rx="6" ry="7" fill="#ffffff"/><circle cx="-76" cy="8" r="3" fill="#ffffff"/>
<path fill="${INK}" d="M-110-14C-100-40-66-44-52-14C-68-28-88-28-102-14L-114-6Z"/><path fill="none" stroke="${INK}" stroke-width="5" stroke-linecap="round" d="M-114 24Q-106 18-98 25"/>
<path class="twinkle" fill="#ffffff" stroke="${INK}" stroke-width="5" paint-order="stroke" d="M-126-46L-154-66L-134-38ZM-106-58L-116-90L-94-62ZM-80-62L-72-94L-66-60Z"/>`,
  },
};

const plump = (fill, d) => html`<path fill="${fill}" stroke="${INK}" stroke-width="7" stroke-linejoin="round" d="${d}"/>`;
const WINDOWS = [-28, 4, 36, 68].map((x) => html`<rect x="${x}" y="-24" width="17" height="22" rx="8" fill="#27315f"/><path fill="#8c9bea" d="M${x + 4}-10V-17Q${x + 5}-21 ${x + 10}-21Z"/>`);

/** One plane that flies to the left. Its eye is the window of the cockpit. */
export function drawPlane(mood, { x, y, size }) {
  const { paint, shade, face } = MOODS[mood];
  return html`<g transform="translate(${x} ${y}) scale(${size})"><g class="bob"><path fill="${INK}" stroke="${INK}" stroke-width="7" stroke-linejoin="round" transform="translate(3 6)" d="${BODY}${WING}"/>
${plump(paint, FIN)}<path fill="${shade}" d="M104-84H129L116-30L96-32Z"/>${plump('#ffffff', BODY)}
${shapes([['#c3c0e6', 'M-122 20C-94 32-64 28-40 28H78L112 14C100 33 86 38.5 62 38.5H-76C-98 38.5-116 33-122 20Z'], [paint, 'M88-38.5H100L124-14V-2H112Z']])}${WINDOWS}
<ellipse cx="-54" cy="18" rx="12" ry="6" fill="#ff8fa3"/>${face}${plump(paint, WING)}<path fill="${shade}" d="M2 38L46 54H80L68 45H16Z"/></g></g>`;
}

// Where each plane belongs: the night of the holding stack, the morning of the gates, the alarm of the apron.
const CELLS = [
  ['asleep', '#141b3c', '#27315f', '#4b5aa0'],
  ['smiling', '#a9ecd6', '#6fd3b5', '#ffffff'],
  ['awake', '#d6182f', '#5a0716', '#ff3b4e'],
];

/** The three planes side by side, on slanted cells that fill a strip. */
function planeStrip({ x, y, width, height, size }) {
  const [step, slant] = [width / 3, height * 0.27];
  const cell = ([mood, sky, dark, light], index) => {
    const [left, right] = [x + index * step - (index === 0 ? 2 * slant : 0), x + (index + 1) * step + (index === 2 ? 2 * slant : 0)];
    const points = `${tenth(left + slant)},${y} ${tenth(right + slant)},${y} ${tenth(right)},${y + height} ${tenth(left)},${y + height}`;
    const id = `art-cell-${mood}`;
    return html`${clipTo(id, points)}<g clip-path="url(#${id})"><polygon points="${points}" fill="${sky}"/>
<g transform="translate(${tenth(left)} 0)">${rushLines({ width: tenth(right - left + slant), top: y, height, fill: dark, light })}</g></g>${inkEdge(points, 6)}
${drawPlane(mood, { x: tenth(x + (index + 0.5) * step + slant / 2), y: tenth(y + height * 0.62), size })}`;
  };
  return html`${CELLS.map((one, index) => cell(one, index))}`;
}

function drawPlanes() {
  const frame = '4,4 896,4 896,156 4,156';
  return sheet(
    { width: 900, height: 160, label: 'Three planes: asleep, smiling and awake' },
    html`${clipTo('art-frame', frame)}<g clip-path="url(#art-frame)">${planeStrip({ x: 0, y: 4, width: 880, height: 152, size: 0.78 })}</g>
<path fill="none" stroke="#ffffff" stroke-width="3" d="M1.5 1.5H898.5V158.5H1.5Z"/>${inkEdge(frame, 5)}`,
  );
}

// A small night for the radar in the eyes. The places are those of the report.
const FLIGHTS = Array.from({ length: 12 }, (_, index) => ({ place: ['gate', 'stack', 'apron'][index % 3] }));
const PANELS = {
  eyes: '18,18 806,18 730,300 18,340',
  strip: '18,356 725.7,316 686,462 18,462',
  controller: '824,18 1262,18 1262,462 704,462',
};

/** The katakana of the title. The rest of the title uses a font, which these files do not have. */
const kana = () => String(drawTitle()).match(/<svg class="kana"[\s\S]*?<\/svg>/)?.[0] ?? '';

function drawBanner() {
  const panel = (name, content) => html`${clipTo(`art-${name}`, PANELS[name])}<g clip-path="url(#art-${name})">${content}</g>${inkEdge(PANELS[name], 7)}\n`;
  const eyes = boxed({ x: 18, y: 18, width: 788, height: 282 }, drawEyes({ flights: FLIGHTS }));
  return sheet(
    { width: 1280, height: 480, label: 'Redeye: red eyes that stay open all night, the night controller at sunrise, and three planes' },
    html`<rect x="2.5" y="2.5" width="1275" height="475" fill="#ffffff" stroke="${INK}" stroke-width="5"/>`,
    panel('eyes', html`<rect x="18" y="18" width="790" height="324" fill="#d6182f"/>${eyes}`),
    panel('controller', boxed({ x: 702, y: 18, width: 560, height: 444 }, drawController())),
    panel('strip', planeStrip({ x: 18, y: 312, width: 670, height: 154, size: 0.5 })),
    `<svg x="1196" y="30" width="52" height="224">${kana()}</svg>`,
    drawWord('REDEYE', { x: 96, y: 243, size: 0.8 }),
  );
}

// The eyes of the strips. Each is the left one, around its middle; the right one is its mirror image.
const OPEN_EYE = 'M-80 8C-60-36 32-50 78 10C52 44-42 48-80 8Z';
const ANGRY_EYE = 'M-80-14L74 22C52 48-46 46-80-14Z';
const irisOf = (y, size) => html`<g transform="translate(0 ${y}) scale(${size})"><ellipse rx="31" ry="37" fill="#5a0716"/><ellipse rx="25" ry="31" fill="#d6182f"/><path fill="#ffb98a" d="M-19 14C-10 32 10 32 19 14C12 22-12 22-19 14Z"/><ellipse rx="11" ry="16" fill="#1c0208"/><ellipse cx="-10" cy="-13" rx="8" ry="10" fill="#ffffff"/><circle cx="11" cy="12" r="4" fill="#ffffff"/></g>`;
const openEye = (id, white, shade, pupil) => html`<clipPath id="${id}"><path d="${white}"/></clipPath><path fill="#ffffff" d="${white}"/><g clip-path="url(#${id})">${pupil}<path fill="#5a0716" opacity=".32" d="${shade}"/></g>`;

const ACTS = [
  {
    label: 'Closed eyes at night', sky: '#141b3c', dark: '#0b1030', light: '#4b5aa0',
    eye: () => html`${shapes([[INK, 'M-90-6C-56 22 40 28 88 2C46 46-46 46-90-6ZM-66 14L-92 30L-50 26ZM-42 26L-58 48L-22 34Z'], [INK, 'M-84-38C-40-60 30-58 76-36C28-48-36-50-84-38Z']])}`,
  },
  {
    label: 'Calm eyes', sky: '#a9ecd6', dark: '#6fd3b5', light: '#ffffff',
    eye: (id) => html`<g class="eye-ball">${openEye(id, OPEN_EYE, 'M-90 12C-60-24 40-36 90 20V-60H-90Z', irisOf(-1, 1))}</g><g class="eye-lid">${shapes([[INK, 'M-104-8L-84 0C-58-54 38-66 88 18C38-32-40-36-70 8L-98 16L-86 6Z'], [INK, 'M-52 32C-20 46 24 46 54 28C28 52-26 54-52 32Z']])}</g>${shapes([[INK, 'M-86-50C-40-70 34-66 80-38C30-54-36-58-86-50Z']])}`,
  },
  {
    label: 'Angry eyes', sky: '#d6182f', dark: '#5a0716', light: '#ff3b4e',
    eye: (id) => html`${openEye(id, ANGRY_EYE, 'M-90-6L84 38V-40H-90Z', irisOf(10, 0.78))}${shapes([[INK, 'M-110-36L-76-30L90 22L76 34C34 10-34-4-72-6L-106-10L-88-20Z'], [INK, 'M-62 18C-30 48 26 50 62 30C28 58-38 56-62 18Z'], [INK, 'M-100-66L-84-72L86-14L78 6C30-22-40-46-100-66Z']])}`,
  },
  {
    label: 'Happy eyes at sunrise', sky: '#ffb98a', dark: '#ff8fa3', light: '#ffffff',
    eye: () => html`${shapes([[INK, 'M-88 26C-60-38 50-44 88 22C46-12-42-10-88 26ZM-80 14L-108 8L-72-4Z'], [INK, 'M-80-46C-36-68 32-66 74-42C28-54-34-56-80-46Z']])}<path fill="none" stroke="#ff3b4e" stroke-width="6" stroke-linecap="round" d="M-46 32l-8 14M-22 32l-8 14M2 32l-8 14"/>`,
  },
];

const FRAME = '42,8 1272,8 1238,142 8,142';
const SLIT = '374,0 944,0 906,150 336,150';
const HAIR = 'M352 0H480L402 92L412 40L364 118ZM560 0H684L634 62L632 24L600 40ZM810 0H950L914 124L896 54L884 78Z';
const SPARK = 'M0-26Q4-4 26 0Q4 4 0 26Q-4 4-26 0Q-4-4 0-26Z';

const SLIT_DEFS = [dots('art-skin', '#e9a9a4'), clipTo('art-slit', SLIT)];

/** Two eyes in a slit with slanted ends. It needs SLIT_DEFS. */
function slitOf(eye) {
  const pair = [[520, 1], [760, -1]].map(([x, side], index) => html`<g transform="translate(${x} 78) scale(${side} 1)">${eye(`art-eye-${index}`)}</g>`);
  return html`<g clip-path="url(#art-slit)"><polygon points="${SLIT}" fill="#ffe3d3"/><path fill="url(#art-skin)" d="M330 0H430L400 150H330ZM850 0H950V150H820Z"/>
<path fill="#e9a9a4" transform="translate(8 14)" d="${HAIR}"/><path fill="#e9a9a4" d="M642 78L654 118L632 124Z"/>${pair}<path fill="${INK}" d="${HAIR}"/><path fill="#d6182f" d="M496 0H514L486 54ZM784 0H800L812 46Z"/></g>
${inkEdge(SLIT, 18)}<polygon points="${SLIT}" fill="none" stroke="#ffffff" stroke-width="8"/>`;
}

const LOOKS = { calm: 1, angry: 2 };
/** The slit of one act alone, in a box of another picture. A file has room for one, because of its ids. */
export const drawSlit = (look, { x, y, width }) =>
  html`<svg x="${x}" y="${y}" width="${width}" height="${Math.round(width / 4)}" viewBox="320 -5 640 160"><defs>${SLIT_DEFS}</defs>${slitOf(ACTS[LOOKS[look]].eye)}</svg>`;

/** A slanted strip for a heading: the eyes look out of a slit between two fields of speed lines. */
function drawAct({ label, sky, dark, light, eye }) {
  const [skin, slit] = SLIT_DEFS;
  return sheet(
    { width: 1280, height: 150, label },
    html`<defs>${dots('art-dots', dark)}${skin}${clipTo('art-frame', FRAME)}${slit}</defs>
<polygon points="${FRAME}" fill="${sky}" stroke="#ffffff" stroke-width="14"/>
<g clip-path="url(#art-frame)"><path fill="url(#art-dots)" d="M0 0H230L170 150H0ZM1110 0H1280V150H1050Z"/>${rushLines({ width: 1280, top: 8, height: 134, fill: dark, light })}
${[[250, 42, 0.8], [292, 104, 0.45], [1010, 108, 0.8], [1056, 44, 0.45]].map(([x, y, size]) => html`<g transform="translate(${x} ${y}) scale(${size})"><path class="twinkle" fill="#ffffff" stroke="${INK}" stroke-width="6" paint-order="stroke" d="${SPARK}"/></g>`)}
${slitOf(eye)}</g>${inkEdge(FRAME, 6)}`,
  );
}

/** All pictures, as [name of the file, text of the file]. */
export const drawArt = () => [
  ['banner.svg', drawBanner()],
  ...ACTS.map((act, index) => [`act-${index + 1}.svg`, drawAct(act)]),
  ['planes.svg', drawPlanes()],
];

export function writeArt(folder = ART_FOLDER) {
  mkdirSync(folder, { recursive: true });
  for (const [name, text] of drawArt()) writeFileSync(join(folder, name), text);
}

if (process.argv[1] === import.meta.filename) writeArt();
