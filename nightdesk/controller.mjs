// Akane, the night controller: one original drawing, made of flat shapes. Nothing in it comes from a pull request.
import { html } from './text.mjs';

const INK = '#10162b';
const HAIR = '#10162b';
const HAIR_LIGHT = '#2b3570';
const HAIR_GLOW = '#4b5aa0';
const HAIR_SHINE = '#7c8be0';
const INSIDE = '#ff2f4b';
const WINE = '#5a0716';
const CRIMSON = '#d6182f';
const SKIN = '#ffe3d3';
const SKIN_SHADE = '#e9a9a4';
const SKIN_SOFT = '#f8cabd';
const LINE_SOFT = '#a3525a';
const NAVY = '#1c2456';
const NAVY_SHADE = '#10163a';
const NAVY_LIGHT = '#33408a';
const GOLD = '#ffc72c';
const GOLD_SHADE = '#c9831a';
const WHITE = '#ffffff';
const PAPER_SHADE = '#b9bfe6';
const RIM = '#ffb98a';

const round = (number) => Math.round(number * 10) / 10;
const point = ([x, y]) => `${round(x)} ${round(y)}`;
const flat = (fill, d) => html`<path fill="${fill}" d="${d}"/>`;
const flats = (shapes) => shapes.map(([fill, d]) => flat(fill, d));
const layer = (name, ...parts) => html`<g class="${name}">${parts}</g>`;

/** A shape with an ink line that is thick on the side the ink is moved to, and thin on the other. */
const inked = (fill, d, [dx, dy] = [1, 2]) =>
  html`<path fill="${INK}" stroke="${INK}" stroke-width="2.4" stroke-linejoin="round" transform="translate(${dx} ${dy})" d="${d}"/>${flat(fill, d)}`;

/** A filled curve that ends in a sharp tip. `root` is its width at the start, `width` its width in the middle. */
function blade([from, bend, turn, tip], width, root = 0) {
  const length = Math.hypot(tip[0] - from[0], tip[1] - from[1]);
  const across = [(from[1] - tip[1]) / length, (tip[0] - from[0]) / length];
  const beside = ([x, y], by) => point([x + across[0] * by, y + across[1] * by]);
  const half = width / 2;
  return `M${beside(from, -root / 2)}C${beside(bend, -half)} ${beside(turn, -half)} ${point(tip)}`
    + `C${beside(turn, half)} ${beside(bend, half)} ${beside(from, root / 2)}Z`;
}
const line = (fill, width, ...points) => flat(fill, blade(points, width));

// The style sheet moves the groups with a name that starts with ak-, each around its own point. They stand inside of the layers,
// because nightdesk/gaze.mjs moves those. Where nothing moves them, the drawing looks the same without them.
const moving = (name, around, ...parts) => html`<g class="ak-${name}" transform-origin="${point(around)}">${parts}</g>`;
/** All that breathes with the head turns around the same point in the neck. */
const breathing = (...parts) => moving('head', [346, 430], ...parts);
const swingingLock = (points, ...parts) => moving('lock', points[0], ...parts);

/** The head is built upright and symmetric around the point between the eyes, and then leans a little. */
const onHead = (...parts) => html`<g transform="translate(342 284) rotate(-5) scale(1.08)">${parts}</g>`;
const EYE_PLACES = ['translate(-40 0) scale(-1.04 .96)', 'translate(40 0) scale(1.04 .96)'];
const MIRRORED = ['scale(-1 1)', 'scale(1 1)'];
const twice = (places, ...parts) => places.map((place) => html`<g transform="${place}">${parts}</g>`);

const DEFS = html`<defs>
<linearGradient id="tc-dawn" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#3b2a86"/><stop offset=".36" stop-color="#d1478f"/><stop offset=".64" stop-color="#ff7a6b"/><stop offset="1" stop-color="#ffd35c"/></linearGradient>
<linearGradient id="tc-iris-glow" x1="0" y1="0" x2="0" y2="1"><stop offset=".2" stop-color="#8f0d22"/><stop offset=".6" stop-color="#d6182f"/><stop offset="1" stop-color="#ff6a62"/></linearGradient>
<pattern id="tc-dots" width="12" height="12" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><circle cx="6" cy="6" r="2.6" fill="#3b2a86"/></pattern>
`;

// The sky

const SUN = [338, 282];
const RAYS = 16;
function ray(index) {
  const at = (turn, reach) => point([SUN[0] + Math.cos(turn) * reach, SUN[1] + Math.sin(turn) * reach]);
  const middle = ((index + 0.5) * 2 * Math.PI) / RAYS;
  return `M${at(middle, 190)}L${at(middle - 0.085, 760)}L${at(middle + 0.085, 760)}Z`;
}
const sky = () => layer('tc-sky',
  html`<rect width="640" height="760" fill="url(#tc-dawn)"/><path fill="url(#tc-dots)" opacity=".28" d="M0 0H640V96C470 170 300 60 0 236Z"/>`,
  html`<g opacity=".55">${[[-20, 196, 230, 5], [20, 214, 150, 3], [-10, 330, 190, 4], [470, 60, 190, 5], [520, 78, 130, 3]].map(([x, y, long, wide]) =>
    line(WHITE, wide, [x, y], [x + long / 3, y - 3], [x + long / 1.5, y - 9], [x + long, y - 16]))}</g>`);
const sun = () => layer('tc-sun',
  html`<g fill="#ffa9b0" opacity=".42">${Array.from({ length: RAYS }, (_, index) => html`<path d="${ray(index)}"/>`)}</g>`,
  html`<circle cx="${SUN[0]}" cy="${SUN[1]}" r="226" fill="#ffe58a"/><circle cx="${SUN[0]}" cy="${SUN[1]}" r="212" fill="#fff6cf"/>`);

const CLOUD = 'M-20 150C-26 118 8 100 32 110C30 70 76 50 104 74C118 34 182 40 186 86C214 74 240 94 234 120C262 122 270 146 256 160H-20Z';
const CLOUD_SHADE = 'M-20 150C0 132 20 130 40 142C52 118 86 116 100 136C122 104 160 112 166 136C186 116 212 122 214 140C232 130 250 138 256 160H-20Z';
const CLOUD_DEEP = 'M-20 160C10 146 34 150 54 156C80 140 110 148 128 156C160 144 196 148 256 160V460H-20Z';
const cloud = (move) => html`<g transform="${move}">${flats([[WHITE, CLOUD], ['#ffb3c7', CLOUD_SHADE], ['#a06bc4', CLOUD_DEEP]])}</g>`;
const AIRLINER = [
  [WHITE, 'M0 0C8 -5 46 -9 58 -5C64 -3 64 1 58 3C44 7 10 6 0 0Z'],
  [PAPER_SHADE, 'M0 0C16 3 46 2 62 -1C62 1 60 3 58 3C44 7 10 6 0 0Z'],
  [CRIMSON, 'M4 -1L-5 -17L3 -17L16 -3Z'],
  [INK, 'M34 1L12 20L20 20L46 2Z'],
];
const clouds = () => layer('tc-clouds',
  cloud('translate(-46 352) scale(1.02)'), cloud('translate(690 420) scale(-.9 .9)'),
  html`<g transform="translate(112 84) rotate(-14)">${[line(WHITE, 9, [2, 0], [-50, -2], [-110, 5], [-210, 4]), line('#ffd0d8', 4, [2, 5], [-40, 6], [-90, 12], [-150, 11]), flats(AIRLINER)]}</g>`, farPlanes());

// The hair

const HAIR_MASS = 'M0 -122C54 -122 91 -84 92 -24C94 30 98 70 96 104C94 150 74 186 40 206H-46C-78 186 -96 140 -92 88C-88 50 -92 20 -92 -24C-91 -84 -54 -122 0 -122Z';
/** Each lock: its curve and its width. The wind blows from the left. */
const LOCKS = [
  [[[384, 196], [480, 110], [540, 250], [664, 150]], 58],
  [[[392, 424], [420, 500], [480, 500], [524, 592]], 46],
  [[[398, 226], [500, 160], [560, 310], [696, 214]], 72],
  [[[396, 390], [440, 480], [520, 470], [596, 588]], 60],
  [[[400, 262], [510, 220], [560, 380], [696, 300]], 76],
  [[[398, 350], [470, 430], [540, 420], [676, 520]], 70],
  [[[400, 304], [500, 310], [560, 440], [690, 400]], 76],
  [[[402, 240], [480, 200], [530, 300], [606, 262]], 36],
  [[[402, 330], [480, 372], [530, 430], [610, 446]], 34],
];
/** Single hairs that have come loose. */
const LOOSE = [
  [[372, 160], [450, 90], [520, 190], [600, 110]],
  [[410, 380], [500, 470], [560, 440], [634, 560]],
  [[270, 210], [236, 260], [262, 340], [222, 420]],
  [[300, 162], [262, 172], [240, 200], [206, 204]],
];
/** The red inside of the hair, where the wind lifts a lock. */
const LIFTED = [
  [[[400, 220], [490, 150], [550, 300], [640, 214]], 50],
  [[[404, 260], [510, 220], [570, 380], [664, 296]], 60],
  [[[402, 306], [500, 300], [560, 450], [668, 392]], 66],
  [[[402, 360], [480, 440], [550, 440], [650, 540]], 62],
  [[[396, 410], [440, 500], [500, 490], [566, 600]], 46],
];
const shift = (points, by) => points.map(([x, y], index) => [x, y + (index === 3 ? 0 : by)]);
function lock([points, width]) {
  const [from, bend, turn, tip] = points;
  const inner = [from, bend, turn, [tip[0] - (tip[0] - turn[0]) * 0.35, tip[1] - (tip[1] - turn[1]) * 0.35]];
  return [
    flat(HAIR, blade(points, width, width * 0.8)),
    flat(HAIR_LIGHT, blade(shift(inner, -width * 0.12), width * 0.26)),
    line(HAIR_GLOW, width * 0.07, ...shift(inner, -width * 0.2)),
    line(HAIR_LIGHT, width * 0.09, ...shift(inner, width * 0.2)),
    line(RIM, 3, ...shift(points, -width * 0.42)),
  ];
}
const hairBack = () => layer('tc-hair-back', breathing(
  html`<g>${LIFTED.map(([points, width]) => swingingLock(points, flat(WINE, blade(shift(points, 9), width, width)), flat(INSIDE, blade(points, width, width))))}</g>`,
  onHead(flat(HAIR, HAIR_MASS)), html`<g>${LOCKS.map((one) => swingingLock(one[0], lock(one)))}</g>`,
  html`<g>${LOOSE.map((points) => swingingLock(points, line(HAIR, 2.4, ...points)))}</g>`,
  onHead(flats([
    [WINE, 'M-66 50C-70 90 -62 130 -46 176C-48 130 -44 100 -30 80ZM68 50C74 90 70 130 58 176C58 130 50 100 34 80Z'],
    [CRIMSON, 'M-62 60C-68 96 -62 130 -52 160C-56 126 -54 96 -48 68ZM66 60C74 96 72 130 62 160C64 126 60 96 52 68Z'],
  ]))));

const CAP = 'M0 -131C58 -131 93 -90 92 -28C92 -10 88 4 82 16C80 -10 76 -34 64 -52C50 -74 26 -94 0 -96C-26 -94 -50 -74 -64 -52C-76 -34 -80 -10 -82 16C-88 4 -92 -10 -92 -28C-93 -90 -58 -131 0 -131Z';
/** The locks of the fringe, the lowest one first: where the tip is, how wide it is, and how far it swings out. */
const FRINGE_TIPS = [
  [-73, 24, 17, -13], [75, 28, 17, 13], [-63, -17, 23, -17], [67, -14, 23, 16], [-44, -36, 27, -17], [52, -35, 28, 17],
  [-19, -15, 25, -19], [30, -30, 26, 15], [-3, 5, 24, -17], [16, -13, 21, 13], [7, -30, 19, -9],
];
const fringeLock = ([x, y, width, swing]) => {
  const root = [x * 0.62 + 4, (x * x) / 130 - 106];
  return { width, root: width * 0.95, points: [root, [x * 0.86 + swing, root[1] + 20], [x + swing, y - 26], [x, y]] };
};
const SIDE_STRANDS = [
  { width: 21, root: 24, points: [[-74, -56], [-94, 10], [-62, 62], [-86, 142]] },
  { width: 23, root: 24, points: [[74, -56], [92, 10], [64, 66], [104, 146]] },
];
const FRINGE = FRINGE_TIPS.map(fringeLock);
const shapeOf = ({ points, width, root }) => blade(points, width, root);

/** A point in a lock: `part` goes from 0 at the root to 1 at the tip, `across` from -1 at one side to 1 at the other. */
function within({ points, width, root }, part, across) {
  const rest = 1 - part;
  const shares = [rest ** 3, 3 * rest * rest * part, 3 * rest * part * part, part ** 3];
  const middle = [0, 1].map((axis) => shares.reduce((sum, share, index) => sum + share * points[index][axis], 0));
  const [from, , , tip] = points;
  const length = Math.hypot(tip[0] - from[0], tip[1] - from[1]);
  const by = (across * (root * shares[0] + width * (shares[1] + shares[2]))) / 2;
  return point([middle[0] + ((from[1] - tip[1]) / length) * by, middle[1] + ((tip[0] - from[0]) / length) * by]);
}
/** A streak along a lock, pointed at both ends. */
function streak(one, [from, to], [left, right]) {
  const middle = (from + to) / 2;
  return `M${within(one, from, (left + right) / 2)}Q${within(one, middle, left)} ${within(one, to, (left + right) / 2)}Q${within(one, middle, right)} ${within(one, from, (left + right) / 2)}Z`;
}
/** The part of the band of light on one lock: a crescent that hangs down in the middle. */
function shineOn(one, start, size) {
  const at = (down, across) => within(one, start + down * size, across);
  return `M${at(0, -0.92)}Q${at(0.5, 0)} ${at(0, 0.92)}Q${at(0.62, 0.5)} ${at(0.72, 0.1)}Q${at(0.66, -0.4)} ${at(0, -0.92)}Z`;
}
const frontLock = (one, start, size) => moving('strand', one.points[0], flats([
  [HAIR, shapeOf(one)],
  [HAIR_LIGHT, streak(one, [0.12, 0.92], [-0.95, -0.1])],
  [CRIMSON, streak(one, [0.55, 0.97], [0.55, 1.05])],
  [HAIR_SHINE, shineOn(one, start, size)],
]));
const lengthOf = ({ points: [from, , , tip] }) => Math.hypot(tip[0] - from[0], tip[1] - from[1]);
const CROWN = [-78, -52, -28, 26, 50, 76];
const hairFront = () => layer('tc-hair-front', breathing(onHead(
  SIDE_STRANDS.map((one) => frontLock(one, 0.34, 0.12)), flat(HAIR, CAP),
  html`<g clip-path="url(#tc-hair-clip)">${CROWN.map((x) => line(HAIR_LIGHT, 7, [x * 0.16, -128], [x * 0.7, -122], [x * 0.98, -100], [x * 1.08, -56]))}</g>`,
  FRINGE.map((one) => frontLock(one, 24 / lengthOf(one), 17 / lengthOf(one))),
  line(RIM, 3.4, [92, -26], [93, -76], [66, -116], [20, -129]),
  [[[-10, -129], [-30, -146], [-58, -134], [-78, -116]], [[16, -129], [40, -146], [62, -126], [88, -130]], [[66, -40], [82, 10], [60, 50], [74, 96]]].map((points) => line(HAIR, 1.8, ...points)),
)));

// The uniform

const NECK = 'M322 346C325 392 325 428 304 462L346 510L410 464C390 430 387 392 389 340Z';
const JACKET = 'M304 462C268 488 210 500 172 514C136 528 122 566 114 636L98 770H590C586 690 580 610 562 562C550 532 522 520 490 510C452 498 424 484 408 460L352 520Z';
const LEFT_LAPEL = 'M280 556L198 548L214 622L342 740L312 600L296 500Z';
const RIGHT_LAPEL = 'M434 554L516 544L498 620L342 740L388 600L408 500Z';
const LEFT_COLLAR = 'M300 456L250 488L230 546L284 562L306 508Z';
const RIGHT_COLLAR = 'M414 452L468 484L488 540L430 560L402 508Z';
const JACKET_SHADES = [
  'M98 770L114 636C118 604 124 580 132 564C148 610 164 660 158 770Z',
  'M176 566C188 620 190 690 182 770H206C208 700 200 620 176 566Z',
  'M214 622L342 740L352 770H296C264 740 226 690 204 634Z',
  'M498 620L342 740L350 770H384C430 730 480 690 512 628Z',
  'M540 580C534 640 536 700 544 770H590C586 690 580 620 566 572Z',
  'M520 600C516 660 506 720 490 770H512C524 720 530 660 520 600Z',
];
const SHIRT = [
  [WHITE, 'M300 484L348 506L410 484L390 600L342 740L310 600Z'],
  [PAPER_SHADE, 'M322 520L300 500L312 600L342 740L340 640ZM376 520L402 508L388 600L352 712Z'],
];
const TIE = [
  [CRIMSON, 'M338 522L364 522L378 640L342 740L326 640Z'],
  ['#8f0d22', 'M338 522L364 522L366 540L342 552ZM352 580L378 640L342 740L350 660Z'],
  ['#ff3b4e', 'M341 556L347 554L344 640L336 676L332 640Z'],
];
const KNOT = 'M340 506L358 505L365 524L350 532L336 524Z';
const COLLAR_WINGS = ['M308 444L290 474L324 530L348 502C330 488 316 470 308 444Z', 'M406 440C396 474 374 492 348 502L378 530L424 470Z'];

/** Corners in order: inner back, outer back, outer front, inner front. The stripes stand across, near the arm. */
function epaulette([innerBack, outerBack, outerFront, innerFront]) {
  const mix = (a, b, share) => [a[0] + (b[0] - a[0]) * share, a[1] + (b[1] - a[1]) * share];
  const slice = (from, to) => `M${[mix(innerBack, outerBack, from), mix(innerBack, outerBack, to), mix(innerFront, outerFront, to), mix(innerFront, outerFront, from)].map(point).join('L')}Z`;
  const stripes = [0.3, 0.47, 0.64, 0.81].map((from) => slice(from, from + 0.1));
  const [x, y] = mix(mix(innerBack, innerFront, 0.5), mix(outerBack, outerFront, 0.5), 0.13).map(round);
  return [inked(NAVY_LIGHT, slice(0, 1)), stripes.map((d) => flat(GOLD, d)), html`<circle cx="${x}" cy="${y}" r="4.5" fill="${GOLD}"/>`];
}
const WING = 'M10 -6C24 -20 40 -20 56 -18C52 -12 48 -10 44 -9C48 -8 48 -6 46 -4C42 -1 38 0 34 0C36 2 34 5 30 6C22 9 16 8 10 6Z';
const badge = () => html`<g transform="translate(486 682) rotate(-3)">${[
  inked(GOLD, WING), html`<g transform="scale(-1 1)">${inked(GOLD, WING)}</g>`,
  flat(GOLD_SHADE, 'M12 4C22 4 30 1 44 -9C48 -8 48 -6 46 -4C42 -1 38 0 34 0C36 2 34 5 30 6C22 9 16 8 12 4ZM-12 4C-22 4 -30 1 -44 -9C-48 -8 -48 -6 -46 -4C-42 -1 -38 0 -34 0C-36 2 -34 5 -30 6C-22 9 -16 8 -12 4Z'),
  inked(WHITE, 'M-17 1C-9 -12 9 -12 17 -1C9 11 -9 11 -17 1Z'),
]}<circle r="7.5" fill="${CRIMSON}"/><circle r="3.2" fill="${INK}"/><circle cx="-2.6" cy="-3" r="1.8" fill="${WHITE}"/></g>`;
const body = () => layer('tc-body',
  inked(SKIN, NECK),
  flats([
    [SKIN_SOFT, 'M322 346L389 340C387 392 390 430 410 464L388 480C384 450 380 436 370 430C352 440 334 432 324 416Z'],
    [SKIN_SHADE, 'M322 346L389 340C387 370 387 392 388 408C374 424 344 420 324 396Z'],
    [RIM, 'M388 404C390 430 398 448 410 464L403 469C392 450 387 430 388 404Z'],
  ]),
  line(SKIN_SHADE, 2.4, [376, 436], [374, 456], [364, 474], [353, 490]), line(SKIN_SHADE, 2, [326, 440], [330, 458], [336, 474], [342, 488]),
  inked(NAVY, JACKET, [0, -2]), JACKET_SHADES.map((d) => flat(NAVY_SHADE, d)),
  flats(SHIRT), flats(TIE), inked(CRIMSON, KNOT), flat('#8f0d22', 'M352 506L358 505L365 524L350 532Z'),
  COLLAR_WINGS.map((d) => inked(WHITE, d)), flat(PAPER_SHADE, 'M406 440C396 474 374 492 348 502L356 510C384 502 404 482 414 456ZM308 444L302 454C312 478 326 494 341 510L348 502C330 488 316 470 308 444Z'),
  [LEFT_LAPEL, RIGHT_LAPEL, LEFT_COLLAR, RIGHT_COLLAR].map((d) => inked(NAVY, d)),
  flats([
    [NAVY_SHADE, 'M284 562L306 508L312 600L342 740C322 690 296 620 284 562ZM430 560L402 508L388 600L342 740C378 690 414 620 430 560Z'],
    [RIM, 'M562 564C580 610 586 690 590 770H581C579 690 574 612 562 564ZM133 566C122 590 117 610 114 636L98 770H106L121 640C124 612 128 590 133 566Z'],
    [NAVY_LIGHT, 'M198 548L214 622L234 640L218 556ZM250 488L230 546L240 549L262 484Z'],
    [NAVY_LIGHT, 'M468 484L488 540L478 543L456 480Z'],
  ]),
  [
    line(GOLD, 6, [198, 549], [206, 600], [232, 638], [342, 739]), line(GOLD, 6, [516, 545], [506, 600], [470, 640], [342, 739]),
    line(GOLD, 5, [300, 458], [262, 480], [244, 500], [230, 546]), line(GOLD, 5, [414, 454], [452, 474], [472, 496], [488, 540]),
  ],
  epaulette([[226, 494], [152, 519], [134, 550], [218, 524]]), epaulette([[478, 502], [544, 522], [564, 556], [492, 532]]),
  badge());

// The face

const FACE = 'M0 -98C46 -98 74 -66 75 -22C76 4 74 22 70 39C65 61 46 82 23 98C14 105 7 108 0 108C-7 108 -14 105 -23 98C-46 82 -65 61 -70 39C-74 22 -76 4 -75 -22C-74 -66 -46 -98 0 -98Z';
/** The eye on the right, around its own middle. The other one is its mirror image. */
const EYE = 'M-20 6C-17 -8 -8 -17 3 -17C13 -17 19 -9 21 -1C19 9 12 16 2 16.5C-8 16.5 -16 12 -20 6Z';
const head = () => layer('tc-head', breathing(onHead(inked(SKIN, FACE, [0.4, 1.2]), html`<g clip-path="url(#tc-face-clip)">${[
  flat(SKIN_SOFT, 'M80 -20L66 4C68 24 63 42 53 57C42 73 24 92 -4 108H80Z'),
  html`<g fill="${SKIN_SOFT}" transform="translate(2 13)">${[...FRINGE, ...SIDE_STRANDS].map((one) => html`<path d="${shapeOf(one)}"/>`)}</g>`,
  html`<g fill="${SKIN_SHADE}" transform="translate(1 5)">${FRINGE.map((one) => html`<path d="${shapeOf(one)}"/>`)}</g>`,
  flat(RIM, 'M75 10C74 22 72 30 70 39C65 61 46 82 23 98C14 105 7 108 0 108C22 98 48 78 60 58C67 44 72 28 75 10Z'),
]}</g>`)));
const BLUSH = [1, 0.88, 0.76, 0.64, 0.52, 0.4].map((part) => [15 * part, 8 * part]);
const face = () => layer('tc-face', breathing(onHead(
  twice(MIRRORED, BLUSH.map(([rx, ry]) => html`<ellipse cx="46" cy="30" rx="${rx}" ry="${ry}" fill="#ff8fa3" opacity=".1"/>`)),
  flats([
    [SKIN_SHADE, 'M1.5 37C3 41 5 44 4 46.5C2.5 49 -2 49 -4 47.4C0 46.4 1.4 42 1.5 37Z'],
    [WHITE, 'M-2 39.6C-.6 38.6 .4 40 0 42C-.6 43.4 -2.6 43 -2 39.6Z'],
    ['#f3aaa6', 'M-10 64.4C-6 61.8 -2.4 60.8 0 62C2.4 60.8 6 61.8 10 64.4C5 67 -5 67 -10 64.4Z'],
    ['#ee8f98', 'M-9 67C-4 68.4 4 68.4 9 67C6.4 73.6 -6.4 73.6 -9 67Z'],
    [WHITE, 'M-4.4 69.8C-2.6 70.6 0 70.7 1.6 70.3C.6 72 -3.4 72 -4.4 69.8Z'],
    [INK, 'M-16 61.4C-13 64.6 -6 66.4 0 66.4C6 66.4 13 64.6 16 61.4C15.4 65.6 7 67.6 0 67.5C-7 67.6 -15.4 65.6 -16 61.4Z'],
    [SKIN_SHADE, 'M-6 78C-2 79.4 2 79.4 6 78C3 81 -3 81 -6 78Z'],
  ]),
  twice(EYE_PLACES, line('#3a1626', 3.6, [-18, -31.6], [-6, -38], [10, -39], [28, -29])),
  twice(EYE_PLACES, flats([[WHITE, EYE], [PAPER_SHADE, 'M-20 6C-17 -8 -8 -17 3 -17C13 -17 19 -9 21 -1C15 -9 8 -11.5 1 -11C-8 -10 -15 -4 -20 6Z']])),
)));

/** Thin rays in the lower half of an iris, from the pupil outwards. */
const IRIS_RAYS = [-60, -36, -12, 12, 36, 60].map((degrees) => {
  const at = (turn, reach) => point([Math.sin(turn) * 13.4 * reach, Math.cos(turn) * 16.6 * reach]);
  const turn = (degrees * Math.PI) / 180;
  return `M${at(turn, 0.42)}L${at(turn - 0.07, 0.86)}L${at(turn + 0.07, 0.86)}Z`;
}).join('');
/** One iris. Both look at the same place, so both have the light on the same side. */
const iris = (x) => html`<g transform="translate(${x} 0)"><ellipse rx="14.6" ry="17.8" fill="#3a0410"/><ellipse rx="13.2" ry="16.4" fill="url(#tc-iris-glow)"/><path fill="#ff9a7a" d="M-10 7C-6 14 6 14 10 7C8 18 -8 18 -10 7Z"/><path fill="#ffd0b8" opacity=".75" d="${IRIS_RAYS}"/><path fill="#2a0310" opacity=".62" d="M-14 -4.4C-13 -13 -8 -18 0 -18C8 -18 13 -13 14 -4.4Q0 1 -14 -4.4Z"/><ellipse rx="4.8" ry="6.8" fill="#1a0610"/><ellipse cx="-5.2" cy="-6.6" rx="4.4" ry="5.6" fill="#ffffff"/><circle cx="5.8" cy="7.4" r="2.2" fill="#ffffff"/></g>`;
const irises = () => breathing(onHead(html`<g clip-path="url(#tc-eye-clip)">${layer('tc-iris', iris(-39.4), iris(39.4))}</g>`));
/** The skin of a closed lid. It is not seen until the style sheet lets her blink. */
const CLOSED_LID = html`<path class="ak-lid" transform-origin="0 -18" opacity="0" fill="${SKIN_SOFT}" stroke="${SKIN_SOFT}" stroke-width="2" d="${EYE}"/>`;
const lids = () => layer('tc-lids', breathing(onHead(twice(EYE_PLACES, CLOSED_LID, moving('lash', [0, 6],
  flat(INK, 'M-22 9C-19 -9 -9 -20.6 4 -21C13 -21 19 -17 23 -12.4C26 -11 29 -12 32.6 -15.6C31.6 -8.6 28 -3.6 21.6 0C19.6 -8 13 -14.8 3 -15C-8 -15 -16 -6 -22 9Z'),
  line(INK, 2.6, [15, -16], [20, -19], [24, -21], [27, -25]), line(INK, 2.6, [20, -13], [25, -16], [30, -18], [33, -21.6]), line(INK, 2.2, [22, -4], [26, -4.4], [29, -5.6], [32, -8])),
  line(LINE_SOFT, 1.7, [-13, -21], [-5, -28], [10, -28.6], [22, -21]),
  line(INK, 2, [21, 0], [19, 10], [11, 17], [-1, 17.4]),
))));

// The headset

const BAND = [[INK, 13], [WHITE, 9], [CRIMSON, 3]];
const BOOM = 'M97 36C94 66 70 86 42 81';
/** The right cup, seen nearly from the front: a dark cushion at the head, then the white shell with its red light. */
const EAR_CUP = [
  html`<rect x="75" y="-20" width="17" height="56" rx="8" fill="${INK}"/><rect x="78" y="-16" width="6" height="48" rx="3" fill="${HAIR_GLOW}"/>`,
  inked(WHITE, 'M86 -24C104 -24 112 -10 112 8C112 26 104 40 86 40Z', [0.4, 1]),
  flat(PAPER_SHADE, 'M98 -21.6C108 -17 112 -6 112 8C112 26 104 40 86 40V34C100 34 106 6 98 -21.6Z'),
  html`<rect x="92" y="-9" width="11" height="34" rx="5.5" fill="${CRIMSON}" stroke="${INK}" stroke-width="2"/><rect x="94.4" y="-5" width="3" height="13" rx="1.5" fill="#ffd0d8"/>`,
];
const headset = () => layer('tc-headset',
  breathing(onHead(
    html`<g fill="none">${BAND.map(([stroke, width]) => html`<path stroke="${stroke}" stroke-width="${width}" d="M-93 -14C-96 -78 -56 -115 0 -115C56 -115 96 -78 93 -14"/>`)}</g>`,
    twice(MIRRORED, EAR_CUP),
    html`<g fill="none" stroke-linecap="round"><path stroke="${INK}" stroke-width="6" d="${BOOM}"/><path stroke="${WHITE}" stroke-width="2.6" d="${BOOM}"/></g>`,
    html`<g transform="translate(36 80) rotate(14)"><rect x="-11" y="-6" width="21" height="12" rx="6" fill="${INK}"/><rect x="-8.6" y="-3.4" width="11" height="6.8" rx="3.4" fill="${CRIMSON}"/></g>`,
  )));

// What the wind carries

/** x, y, size, turn, whether it is red, and whether the wind lifts it. Its way must not lead over her eyes, so the far ones fly behind her. */
const FAR_PLANES = [[60, 262, 0.5, -20, false], [168, 196, 0.42, 14, true], [586, 40, 0.5, -28, false], [212, 72, 0.55, -34, true]];
const PLANES = [[96, 330, 0.7, -12, true], [610, 392, 0.7, -24, false, true]];
const PETALS = [[150, 410, 0.8, 30, true], [196, 336, 0.6, -40, false], [520, 474, 0.9, 12, true, true], [470, 58, 0.7, -16, true]];
const CLOSE = [[36, 600, 2.5, -24, true], [606, 640, 1.8, -38, false]];
const tone = (red) => (red ? [CRIMSON, WINE] : [WHITE, PAPER_SHADE]);
const placed = ([x, y, size, turn, red, isLifted], draw) =>
  moving(isLifted ? 'rise' : 'fall', [x, y], html`<g transform="translate(${x} ${y}) rotate(${turn}) scale(${size})">${draw(tone(red))}</g>`);
const plane = ([light, dark]) => [inked(light, 'M44 0L-20 -20L-8 -2L-18 12Z'), flat(dark, 'M44 0L-8 -2L-12 17L-2 6Z')];
const PETAL = 'M-20 3C-16 -8 2 -15 17 -11L13 -3L21 1C15 11 -6 13 -20 3Z';
const petal = ([light, dark]) => flats([[light, PETAL], [dark, 'M-20 3C-8 8 8 8 21 1C15 11 -6 13 -20 3Z']]);
const softPetal = ([light]) => [1.24, 1.12, 1].map((size) => html`<path fill="${light}" opacity=".3" transform="scale(${size})" d="${PETAL}"/>`);
const farPlanes = () => html`<g>${FAR_PLANES.map((one) => placed(one, plane))}</g>`;
const petals = () => layer('tc-petals', PLANES.map((one) => placed(one, plane)), PETALS.map((one) => placed(one, petal)), CLOSE.map((one) => placed(one, softPetal)));

const clip = (id, ...shapes) => html`<clipPath id="${id}">${shapes.map((d) => html`<path d="${d}"/>`)}</clipPath>`;

/** The night controller in front of the sunrise. A picture only: what the night came to stands in the text. */
export function drawController() {
  return html`<svg class="controller" viewBox="0 0 640 760" preserveAspectRatio="xMidYMin slice" aria-hidden="true" focusable="false">${[
    DEFS, clip('tc-face-clip', FACE), html`<clipPath id="tc-eye-clip">${EYE_PLACES.map((place) => html`<path transform="${place}" d="${EYE}"/>`)}</clipPath>`, clip('tc-hair-clip', CAP), html`</defs>`,
    sky(), sun(), clouds(), hairBack(), body(), head(), face(), irises(), lids(), hairFront(), headset(), petals(),
  ]}</svg>`;
}
