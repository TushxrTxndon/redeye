import { html } from './text.mjs';

// The opening shot: the eyes of the controller, who watches the night on the radar in them. All of it is drawn here.

const [WIDTH, HEIGHT] = [1600, 520];
const MOST_BLIPS = 60;
const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));
const IRIS = { rx: 108, ry: 130 };
const BAND = '0,104 1600,36 1600,424 0,492';
// Where the middle of each lower lid is. An eye is drawn around that point, so that it closes towards it.
const LID_LINE = 402;

const tenth = (value) => Math.round(value * 10) / 10;

/** Thin triangles from beyond the edges towards the centre, in two groups that flicker in turn. */
function speedLine(index) {
  const angle = ((index + (index % 3) * 0.23) / 40) * 2 * Math.PI;
  const at = (reach, turn) => `${tenth(WIDTH / 2 + Math.cos(angle + turn) * 1000 * reach)} ${tenth(HEIGHT / 2 + Math.sin(angle + turn) * 460 * reach)}`;
  const half = 0.014 + (index % 4) * 0.006;
  return `M${at(1, -half)}L${at(1, half)}L${at(0.3 + (index % 5) * 0.06, 0)}Z`;
}

function speedLines() {
  const all = Array.from({ length: 40 }, (_, index) => speedLine(index));
  const group = (rest, fill) => html`<path class="speed-lines" fill="${fill}" d="${all.filter((_, index) => index % 2 === rest).join('')}"/>`;
  return html`<g class="lines"><path fill="#d6182f" d="M-80-80H1680V600H-80Z"/>${group(0, '#5a0716')}${group(1, '#ff3b4e')}</g>`;
}

const BLIPS = { held: ['#ffffff', false], gate: ['#ffd23f', true] };
const kindOf = ({ place }) => (place === 'stack' ? 'held' : place);

/** One point of light for a flight, on a spiral between the pupil and the ring. */
function blip(flight, index, { length }) {
  const reach = 0.46 + 0.4 * Math.sqrt((index + 0.5) / length);
  const angle = index * GOLDEN_ANGLE - 0.6;
  const [cx, cy] = [tenth(Math.cos(angle) * reach * IRIS.rx), tenth(Math.sin(angle) * reach * IRIS.ry)];
  const [fill, glows] = BLIPS[kindOf(flight)] ?? ['#ffb3bd', false];
  const size = length > 24 ? 3.4 : 4.8;
  return html`${glows && html`<circle class="glow" cx="${cx}" cy="${cy}" r="${tenth(size * 2.1)}" fill="${fill}" opacity=".35"/>`}<circle class="blip" cx="${cx}" cy="${cy}" r="${size}" fill="${fill}"/>`;
}

/** Two rows of lights that meet far away, larger towards the viewer. */
function runway() {
  const lights = Array.from({ length: 6 }, (_, index) => {
    const near = (index / 5) ** 1.5;
    const [x, y, r] = [tenth(8 + 28 * near), tenth(52 + 48 * near), tenth(1.4 + 2.6 * near)];
    return html`<circle cx="${-x}" cy="${y}" r="${r}"/><circle cx="${x}" cy="${y}" r="${r}"/>`;
  });
  return html`<path fill="#3a0410" opacity=".55" d="M-6 50H6L31 114H-31Z"/><g fill="#ffd23f">${lights}</g>`;
}

const ring = (part) => html`<ellipse rx="${tenth(IRIS.rx * part)}" ry="${tenth(IRIS.ry * part)}"/>`;

const iris = (flights) => html`<g class="iris" transform="translate(0 -119)"><ellipse rx="${IRIS.rx}" ry="${IRIS.ry}" fill="url(#eyes-iris)"/>
<g fill="none" stroke="#ff9c9c" stroke-width="2" opacity=".45">${[0.84, 0.64, 0.44].map(ring)}<path d="M-96 0H96M0-118V118"/></g>
<path fill="#2a0310" opacity=".62" d="M-101.6-44A${IRIS.rx} ${IRIS.ry} 0 0 1 101.6-44Q0-6-101.6-44Z"/>
<g transform="scale(1 1.22)"><path class="sweep" fill="#ffc4bc" opacity=".38" d="M0 0L94 0A94 94 0 0 1 60.4 72Z"/></g>
${runway()}<path fill="#ffb98a" opacity=".85" d="M-74 66C-44 118 44 118 74 66C52 134-52 134-74 66Z"/>
<ellipse rx="30" ry="44" fill="#1c0208"/>${flights.map(blip)}
<ellipse rx="${IRIS.rx - 4}" ry="${IRIS.ry - 4}" fill="none" stroke="#3a0410" stroke-width="8"/></g>
`;

const WHITE = 'M174-78C140-150 70-224-20-227C-104-229-160-190-184-126C-172-60-118-4-30 0C62 4 130-30 174-78Z';
const LID_SHADE = 'M-210-270H210V-50C136-128 70-180-18-184C-96-186-150-156-184-92Z';
// The lid runs out into three long lashes at the outer corner, all in one shape.
const LID = 'M190-60C142-160 74-244-18-252C-84-256-134-242-170-214Q-222-236-262-300Q-250-222-204-184Q-266-192-324-238Q-286-160-212-146Q-268-138-330-158Q-270-96-172-114C-150-182-100-214-20-213C64-212 130-150 190-60Z';
const CREASE = 'M128-204C74-262-6-282-74-278C-126-274-168-258-196-234C-166-252-126-266-74-269C-8-272 66-250 128-204Z';
const LOWER_LID = 'M-190-108C-176-48-112 10-6 7C44 5 80-6 112-26C76-12 30-5-14-6C-94-8-154-50-180-112Z';
const BROW = 'M160-240L170-268C92-296-18-322-118-322C-172-320-208-302-236-270C-202-292-162-300-116-299C-24-297 80-268 160-240Z';

/**
 * One eye around the middle of its lower lid. `side` is 1 for the left one and -1 for its mirror image, where only the light stays on its side.
 * The groups `look` and `shine` follow the pointer. They stand in unmirrored space, so that both eyes look the same way.
 */
const eye = (flights, x, side) => html`<g class="eye" transform="translate(${x} ${LID_LINE}) scale(${side} 1)"><g class="eye-ball"><path fill="#ffffff" d="${WHITE}"/>
<g clip-path="url(#eyes-white)"><path fill="#c9c3e6" d="${LID_SHADE}"/><g transform="scale(${side} 1)"><g class="look">${iris(flights)}</g>
<g class="shine"><g fill="#ffffff" transform="translate(0 -119)"><ellipse cx="-38" cy="-40" rx="27" ry="41" transform="rotate(24 -38 -40)"/><circle cx="46" cy="46" r="13"/><path opacity=".8" d="M-56 90C-28 116 24 120 52 96C26 130-34 126-56 90Z"/><path opacity=".34" fill="#ffd9d9" d="M58-74C88-44 96 2 82 40C76 6 70-34 58-74Z"/></g></g></g></g>
<path fill="#10162b" d="${LOWER_LID}"/></g>
<g class="eye-lid" fill="#10162b"><path d="${LID}"/><path fill="#8a3b4c" d="${CREASE}"/></g><path fill="#10162b" d="${BROW}"/>
<path fill="none" stroke="#ff8fa3" stroke-width="7" stroke-linecap="round" d="M-128 40l-14 24M-98 42l-14 24M-68 43l-14 24M-38 43l-14 24"/></g>
`;

// A lock of hair: where it starts at the top, how wide it is, the point it ends in, and how far its S swings out.
const LOCKS = [
  [30, 230, 40, 530, 26], [166, 130, 112, 486, -22], [262, 140, 190, 262, 16], [364, 78, 322, 214, -10], [470, 170, 384, 178, 12], [692, 176, 632, 212, -12],
  [786, 104, 736, 330, 18], [872, 140, 850, 246, -14], [1012, 190, 944, 184, 12], [1226, 140, 1282, 206, -12], [1350, 104, 1408, 256, 16], [1530, 290, 1548, 530, -26],
];
// Thin ones that hang loose.
const STRANDS = [[222, 15, 290, 452, 26], [330, 11, 296, 372, -20], [742, 13, 796, 292, 18], [926, 11, 872, 226, -16], [1290, 14, 1338, 384, 24]];
const ABOVE = -80; // the hair begins beyond the edge, because it moves
const STEPS = [0, 1, 2, 3, 4, 5, 6, 7];

/** A point in a lock: `down` goes from 0 at the top to 1 at the tip, `across` from -1 at its left side to 1 at its right one. */
function within([x, width, tipX, tipY, swing], down, across) {
  const middle = x + (tipX - x) * down ** 1.5 + Math.sin(down * 2 * Math.PI) * swing;
  return `${tenth(middle + across * (width / 2) * (1 - down ** 1.7))} ${tenth(down * tipY)}`;
}

const middleOf = (a, b) => {
  const [[ax, ay], [bx, by]] = [a, b].map((point) => point.split(' ').map(Number));
  return `${tenth((ax + bx) / 2)} ${tenth((ay + by) / 2)}`;
};

/** One soft line through the points, from the first to the last. */
function softLine(points) {
  const bends = points.slice(1, -1).map((point, index) => {
    const next = points[index + 2];
    return `Q${point} ${index + 3 === points.length ? next : middleOf(point, next)}`;
  });
  return `${points[0]}${bends.join('')}`;
}

/** A lock with two curved sides that ends in a sharp point. */
function lock(one) {
  const side = (across) => STEPS.map((step) => within(one, step / 7, across));
  const [left, right] = [side(-1), side(1).toReversed()];
  const top = ([x]) => `${x.split(' ')[0]} ${ABOVE}`;
  return `M${top(left)}L${softLine(left)}L${softLine(right)}L${top(right.toReversed())}Z`;
}

/** A streak along a lock, pointed at both ends. */
function streak(one, { across, wide, from, to }) {
  const side = (sign) => STEPS.map((step) => within(one, from + ((to - from) * step) / 7, across + sign * wide * Math.sin((step / 7) * Math.PI)));
  return `M${softLine(side(-1))}L${softLine(side(1).toReversed())}Z`;
}

/** The part of the angel ring on one lock: a crescent with pointed ends and three thin spikes, or two on a narrow lock. */
function ringOn(one, index) {
  const [x, width, , tipY] = one;
  const start = Math.min(0.5, (112 + 46 * ((x - WIDTH / 2) / WIDTH) ** 2 * 4) / tipY);
  const size = Math.min(1, tipY / 400);
  const at = (across, depth) => within(one, start + (depth * size) / tipY, across);
  const spikes = [[0.46, 58], [0.04, 96], [-0.42, 70]].slice(width < 110 ? 1 : 0);
  const teeth = spikes.map(([across, depth], place) => `L${at(across + 0.1, 32)}L${at(across, depth + ((index + place) % 3) * 12)}L${at(across - 0.1, 32)}`);
  return `M${at(-0.88, 0)}Q${at(0, 24)} ${at(0.88, 0)}Q${at(0.72, 24)} ${at(0.56, 32)}${teeth.join('')}Q${at(-0.72, 24)} ${at(-0.88, 0)}Z`;
}

const SHADOWS = LOCKS.map(([x, width, tipX, tipY, swing]) => lock([x + 16, width + 14, tipX + 14, tipY + 30, swing])).join('');

/** One lock after the other, so that each covers a part of the one before it. Its inside is crimson. */
const hairLock = (one, index) => html`<path fill="#10162b" d="${lock(one)}"/><path fill="#27315f" d="${streak(one, { across: -0.4, wide: 0.2, from: 0, to: 0.94 })}"/>
<path fill="#ff2f4b" d="${streak(one, { across: 0.68, wide: index % 3 === 0 ? 0.3 : 0.2, from: 0.3, to: 0.99 })}"/><path class="ring" fill="#4b5aa0" d="${ringOn(one, index)}"/>`;
const HAIR = html`<g class="hair">${LOCKS.map((one, index) => hairLock(one, index))}<path class="strands" fill="#10162b" d="${STRANDS.map(lock).join('')}"/></g>
`;

const HEADSET = html`<g class="headset"><path fill="none" stroke="#10162b" stroke-width="22" stroke-linecap="round" d="M1452 372C1440 440 1380 440 1276 434"/>
<path fill="none" stroke="#4b5aa0" stroke-width="9" stroke-linecap="round" d="M1452 372C1440 440 1380 440 1276 434"/>
<rect x="1208" y="414" width="82" height="34" rx="17" fill="#27315f" stroke="#10162b" stroke-width="7"/><path fill="none" stroke="#4b5aa0" stroke-width="5" d="M1226 424v14M1240 424v14M1254 424v14"/>
<rect x="1398" y="196" width="118" height="200" rx="52" fill="#27315f" stroke="#10162b" stroke-width="9"/><path fill="#10162b" d="M1486 206C1516 226 1516 366 1486 386C1500 340 1500 252 1486 206Z"/>
<rect x="1420" y="224" width="58" height="144" rx="28" fill="#10162b"/><circle cx="1449" cy="296" r="19" fill="#5a0716"/><circle cx="1449" cy="296" r="13" fill="#ff3b4e"/><circle cx="1444" cy="291" r="4" fill="#ffffff"/>
<path fill="none" stroke="#4b5aa0" stroke-width="7" stroke-linecap="round" d="M1412 262C1414 238 1424 220 1440 212"/></g>
`;

const DEFS = html`<defs><linearGradient id="eyes-iris" x1="0" y1="0" x2="0" y2="1"><stop offset=".12" stop-color="#5a0716"/><stop offset=".5" stop-color="#d6182f"/><stop offset=".8" stop-color="#ff6a5a"/><stop offset="1" stop-color="#ffb98a"/></linearGradient>
<pattern id="eyes-dots" width="16" height="16" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><circle cx="8" cy="8" r="4" fill="#e9a9a4"/></pattern>
<clipPath id="eyes-band"><polygon points="${BAND}"/></clipPath><clipPath id="eyes-white"><path d="${WHITE}"/></clipPath></defs>
`;

const FACE = html`<path fill="#ffe3d3" d="M-60-60H1660V580H-60Z"/><path fill="url(#eyes-dots)" d="M0 0H330L230 520H0ZM1270 0H1600V520H1340Z"/>
<path class="hair-shadow" fill="#e9a9a4" d="${SHADOWS}"/><path fill="#e9a9a4" d="M826 300C838 350 846 392 838 424C832 440 812 446 798 440C814 424 824 372 826 300Z"/>
<path fill="#10162b" d="M778 428C788 444 806 448 824 438C808 442 792 438 778 428Z"/>
`;

// Seen only while the eyes are shut. As drawings they are no words of the page.
const SNORES = [[690, 290, 1], [780, 200, 1.4], [890, 110, 1.9]];
const SLEEP = html`<g class="zzz" fill="#ffffff" stroke="#10162b" stroke-width="6" stroke-linejoin="round">${SNORES.map(([x, y, size]) =>
  html`<g transform="translate(${x} ${y}) scale(${size})"><path d="M0 0H48V13L20 41H49V55H-2V42L26 14H0Z"/></g>`)}</g>`;

/** The wide close-up of both eyes. Decoration: what it shows stands on the page as text. */
export function drawEyes({ flights }) {
  const seen = flights.slice(0, MOST_BLIPS);
  return html`<svg class="eyes" viewBox="0 0 ${WIDTH} ${HEIGHT}" preserveAspectRatio="xMidYMid slice" aria-hidden="true">${DEFS}${speedLines()}
<polygon points="${BAND}" fill="none" stroke="#10162b" stroke-width="30"/><polygon points="${BAND}" fill="none" stroke="#ffffff" stroke-width="20"/>
<g clip-path="url(#eyes-band)"><g class="face">${FACE}${eye(seen, 500, 1)}${eye(seen, 1100, -1)}</g>${HAIR}${HEADSET}</g>${SLEEP}</svg>
`;
}

// レッドアイ, each sign in a box of 60 by 60, one below the other.
const KANA = [
  'M14 3V52L55 25',
  'M12 23L18 37M29 20L34 33M52 21C49 41 39 52 22 57',
  'M18 3V59M18 25L48 40M37 5L43 17M50 1L56 13',
  'M5 10H54L36 29M29 22V32C29 45 22 53 11 58',
  'M51 3C41 19 25 30 5 37M32 25V59',
];
const kanaLayer = (stroke, width) => html`<g fill="none" stroke="${stroke}" stroke-width="${width}">${KANA.map((d, index) => html`<path transform="translate(12 ${10 + index * 70})" d="${d}"/>`)}</g>`;
const titleLayer = (fill, stroke, width) => html`<text fill="${fill}" stroke="${stroke}" stroke-width="${width}" textLength="640" lengthAdjust="spacingAndGlyphs">REDEYE</text>`;

/** The title of the film, in drawings of their own, so that no screen cuts it off. */
export const drawTitle = () => html`<svg class="logo" viewBox="0 0 720 166" aria-hidden="true"><g transform="translate(28 142) skewX(-10)">${titleLayer('#10162b', '#10162b', 38)}${titleLayer('#ffffff', '#d6182f', 20)}</g></svg>
<svg class="kana" viewBox="0 0 84 362" aria-hidden="true">${kanaLayer('#10162b', 22)}${kanaLayer('#ffffff', 11)}</svg>
`;
