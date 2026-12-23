import { faceTo, layoutOf, moveTo, planesAt, spotsAt } from './places.mjs';
import { lengthOf } from './replay.mjs';
import { clip, count, html } from './text.mjs';

const SPILL = 1600; // the scenery goes on beyond both edges, for screens that are wider than the picture
const SIZES = {
  wide: { sign: 26, small: 19, tower: 1, hall: { x: 40, width: 690, top: 330, drop: 32 }, towerAt: { x: 802, top: 150 } },
  tall: { sign: 22, small: 16, tower: 0.42, hall: { x: 104, width: 330, top: null, drop: 18 }, towerAt: { x: 52, top: null } },
};
const SKYLINE = [34, 52, 28, 70, 44, 90, 38, 60, 24, 48, 76, 30, 56, 40, 64, 26];
const LETTER = 0.62; // of the size of the type, on average

const strip = (className, y, height) => html`<rect class="${className}" x="${-SPILL}" y="${y}" width="${3 * SPILL}" height="${height}"/>`;
const tenth = (value) => Math.round(value * 10) / 10;

/** The planes of a night as the summary has them: [flight, place, tone], in the order of the board. */
export const endsOf = (flights) => flights.map(({ id, place, tone }) => [id, place, tone]);

/** The houses behind the airfield, as { x, top, step }. */
function housesOf({ horizon, crop }) {
  const [step, high] = crop === 'wide' ? [46, 1] : [24, 0.6];
  return Array.from({ length: Math.ceil((3 * SPILL) / step) }, (_, index) => ({ x: index * step - SPILL, top: tenth(horizon - SKYLINE[index % SKYLINE.length] * high), step }));
}

const farPath = (houses, horizon) => `M${-SPILL} ${horizon}${houses.map(({ top, step }) => `V${top}h${step}`).join('')}V${horizon}Z`;

function skyline(layout) {
  const { horizon } = layout;
  const houses = housesOf(layout);
  const sides = houses.map(({ x, top, step }) => `M${tenth(x + step * 0.62)} ${horizon}V${top}H${x + step}V${horizon}Z`);
  return html`<path class="far" d="${farPath(houses, horizon)}"/><path class="far-shade" d="${sides.join('')}"/>`;
}

/** Two lit windows on the houses that nothing stands before. */
function farWindows(layout, { x: left, width, tower }) {
  const isFree = ({ x, step }) => x + step < Math.min(left, tower.x - 60 * tower.size) || x > Math.max(left + width, tower.x + 60 * tower.size);
  const houses = housesOf(layout).filter((house) => isFree(house) && Math.abs(house.x - layout.width / 2) < layout.width);
  const windows = houses.map(({ x, top, step }) => {
    const [first, second, size] = [tenth(x + step * 0.16), tenth(x + step * 0.38), tenth(step * 0.11)];
    return [first, second].map((at) => `M${at} ${tenth(top + step * 0.18)}h${size}v${size}h${-size}Z`).join('');
  });
  return html`<path d="${windows.join('')}"/>`;
}

/** Points that look thrown, and are the same in every build. */
const scatter = (size, { width, horizon }, salt) => Array.from({ length: size }, (_, index) => [
  tenth(((index * 0.754878 + salt) % 1) * 2 * width - width / 2), tenth(((index * 0.56984 + salt) % 1) * (horizon - 30) + 6),
]);

function stars(layout) {
  const sizes = [[90, 1.6], [44, 2.8], [18, 4.4]];
  const dots = sizes.map(([size, wide], index) => html`<path class="star" stroke-width="${wide}" d="${scatter(size, layout, 0.13 + index * 0.29).map(([x, y]) => `M${x} ${y}h0`).join('')}"/>`);
  const sparkles = scatter(14, layout, 0.47).map(([x, y], index) => {
    const r = index % 3 === 0 ? 11 : 7;
    return `M${x} ${tenth(y - r)}q1 ${r - 1} ${r} ${r}q${1 - r} 1 ${-r} ${r}q-1 ${1 - r} ${-r} ${-r}q${r - 1}-1 ${r} ${-r}Z`;
  });
  return html`${dots}<path class="sparkle" d="${sparkles.join('')}"/>`;
}

// A cloud is a heap of lobes, [x, y, radius] in units of its size. It stands on y = 0.
// A small one high up is one closed shape: five arcs between these points, and a flat bottom.
const HEAP = [[-1.6, -0.2, 0.5], [-1.05, -0.5, 0.62], [-0.45, -1.05, 0.68], [0.1, -1.75, 0.66], [0.62, -1.1, 0.7], [1.2, -0.5, 0.6], [0.1, -0.5, 0.95], [1.7, -0.15, 0.42]];
const FLAT = [[-1.5, 0], [-1.05, -0.26], [-0.45, -0.42], [0.42, -0.36], [1.02, -0.2], [1.5, 0]];

/** The places of the clouds: none is behind the headline at the upper left or where planes wait in the sky. `light` is the side of the sun. */
function cloudsOf({ crop, horizon, sky }) {
  if (crop === 'wide') {
    return [
      { lobes: HEAP, x: -470, y: horizon, size: 130, light: 1 }, { lobes: HEAP, x: -140, y: horizon, size: 96, light: 1 }, { lobes: HEAP, x: 70, y: horizon, size: 50, light: 1 },
      { lobes: HEAP, x: 795, y: horizon, size: 50, light: 1 }, { lobes: HEAP, x: 1800, y: horizon, size: 104, light: -1 }, { lobes: HEAP, x: 2060, y: horizon, size: 140, light: -1 },
      { lobes: FLAT, x: 1430, y: 72, size: 70, light: -1 }, { lobes: FLAT, x: 830, y: 84, size: 44, light: 1 }, { lobes: FLAT, x: 1800, y: 96, size: 84, light: -1 },
    ];
  }
  return [
    { lobes: HEAP, x: -130, y: horizon, size: 62, light: 1 }, { lobes: HEAP, x: 12, y: horizon, size: 46, light: 1 },
    { lobes: HEAP, x: 396, y: horizon, size: 46, light: -1 }, { lobes: HEAP, x: 530, y: horizon, size: 66, light: -1 },
    { lobes: FLAT, x: 128, y: sky.y + sky.height + 30, size: 32, light: 1 }, { lobes: FLAT, x: 344, y: sky.y + sky.height + 24, size: 24, light: -1 },
  ];
}

/** The one outline of a small cloud. `part`, `dx` and `dy` are as in `lobesOf`. */
function flatOutline({ lobes, x, y, size }, part, dx, dy) {
  const points = lobes.map(([left, top]) => [x + (left * part + dx * 0.5) * size, y + (top * part + dy * 0.5) * size]);
  const arcs = points.slice(1).map(([right, top], index) => {
    const [left, before] = points[index];
    const r = tenth(Math.hypot(right - left, top - before) * 0.54);
    return `A${r} ${r} 0 0 1 ${tenth(right)} ${tenth(top)}`;
  });
  return `M${points[0].map(tenth).join(' ')}${arcs.join('')}Z`;
}

/** The outline of a cloud. Each lobe is `part` of its size, and moved by `dx` and `dy` parts of it. */
function lobesOf(cloud, part, dx, dy) {
  const { lobes, x, y, size } = cloud;
  if (lobes === FLAT) return flatOutline(cloud, part, dx, dy);
  return lobes.map(([left, top, radius]) => {
    const r = tenth(radius * size * part);
    const [cx, cy] = [x + (left + radius * dx) * size, y + (top + radius * dy) * size];
    const arc = `a${r} ${r} 0 1 0`;
    return `M${tenth(cx - r)} ${tenth(cy)}${arc} ${tenth(2 * r)} 0${arc} ${tenth(-2 * r)} 0Z`;
  }).join('');
}

/** Three hard tones by day. */
const dayCloud = (cloud) => html`<path class="cloud-shadow" d="${lobesOf(cloud, 1, 0, 0)}"/><path class="cloud-pink" d="${lobesOf(cloud, 0.86, cloud.light * 0.1, -0.12)}"/><path class="cloud-white" d="${lobesOf(cloud, 0.64, cloud.light * 0.24, -0.28)}"/>`;
/** A silhouette by night, with a thin edge of red moonlight. */
const nightCloud = (cloud) => html`<path class="cloud-rim" d="${lobesOf(cloud, 1, 0, 0)}"/><path class="cloud-dark" d="${lobesOf(cloud, 0.975, cloud.light * -0.03, 0.035)}"/>`;

/** The moon is the red eye that stays open all night. */
function redMoon({ x, y, r }, crop) {
  const at = (part) => tenth(r * part);
  return html`<circle fill="url(#glow-${crop})" cx="${x}" cy="${y}" r="${at(2)}"/><g class="moon" transform="translate(${x} ${y})"><circle class="moon-ring" r="${r}"/><circle class="moon-disc" r="${at(0.9)}"/><circle class="moon-ring" r="${at(0.58)}"/><circle class="moon-iris" r="${at(0.5)}"/><ellipse class="moon-pupil" rx="${at(0.25)}" ry="${at(0.34)}"/><path class="moon-pupil" d="M${at(-1.2)} ${at(-0.1)}Q0 ${at(-2.05)} ${at(1.2)} ${at(-0.1)}Q0 ${at(-1.4)} ${at(-1.2)} ${at(-0.1)}Z"/><ellipse class="moon-light" cx="${at(-0.32)}" cy="${at(-0.32)}" rx="${at(0.17)}" ry="${at(0.22)}"/><circle class="moon-light" cx="${at(0.3)}" cy="${at(0.34)}" r="${at(0.09)}"/></g>`;
}

function sunOf({ x, y, r }) {
  const rays = [[-1, -0.09], [-0.8, -0.21], [-0.55, -0.3], [0.7, -0.24], [0.9, -0.1]];
  const far = r * 9;
  return html`<path class="rays" d="${rays.map(([dx, dy]) => `M${tenth(x + dx * far)} ${tenth(y + dy * far * 0.5)}L${x} ${tenth(y - r * 0.3)}V${tenth(y + r * 0.3)}Z`).join('')}"/><circle class="halo" cx="${x}" cy="${y}" r="${tenth(r * 1.75)}"/><circle class="halo" cx="${x}" cy="${y}" r="${tenth(r * 1.32)}"/><circle class="sun" cx="${x}" cy="${y}" r="${r}"/>`;
}

const stopsOf = (stops) => stops.map(([offset, colour, opacity = 1]) => html`<stop offset="${tenth(offset)}%" stop-color="${colour}" stop-opacity="${opacity}"/>`);
const downward = (id, horizon, stops) => html`<linearGradient id="${id}" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="0" y2="${horizon}">${stopsOf(stops)}</linearGradient>`;

/** Where the lights of the sky stand. `veil` keeps the sky dark behind the white headline, also at dawn. */
const SKIES = {
  wide: ({ horizon }) => ({
    sun: { x: 1240, y: horizon - 14, r: 98 }, moon: { x: 1262, y: 218, r: 104 }, comet: [800, 92], veil: [360, 90, 900, 390], band: [900, 150, 120],
  }),
  tall: ({ horizon, sky }) => ({
    sun: { x: 268, y: horizon - 12, r: 56 }, moon: { x: 268, y: horizon - 152, r: 56 }, comet: [36, sky.y + 24], veil: [200, 90, 460, 260], band: [230, 280, 70],
  }),
};

function skyColours({ crop, horizon, dusk }, [x, y, rx, ry]) {
  const violet = (dusk / horizon) * 100;
  return html`<defs>${downward(`dawn-${crop}`, horizon, [[0, '#3b3a8f'], [violet, '#b45fa8'], [violet + (100 - violet) * 0.5, '#ff8fa3'], [100, '#ffd08a']])}
${downward(`dark-${crop}`, horizon, [[0, '#0b1030'], [60, '#2a2468'], [100, '#5b3a8c']])}
<linearGradient id="milky-${crop}" x1="0" y1="0" x2="0" y2="1">${stopsOf([[0, '#b9a8ff', 0], [50, '#b9a8ff', 0.34], [100, '#b9a8ff', 0]])}</linearGradient>
<radialGradient id="glow-${crop}">${stopsOf([[45, '#ff3b4e', 0.55], [100, '#ff3b4e', 0]])}</radialGradient>
<radialGradient id="veil-${crop}" gradientUnits="userSpaceOnUse" cx="0" cy="0" r="1" gradientTransform="translate(${x} ${y}) scale(${rx} ${ry})">${stopsOf([[0, '#1d1b58', 0.7], [70, '#1d1b58', 0.55], [100, '#1d1b58', 0]])}</radialGradient></defs>`;
}

/** The dawn, and over it the night, which the replay fades with its `data-dark`. */
function skyOf(layout) {
  const { crop, horizon } = layout;
  const { sun, moon, comet: [x, y], veil, band: [bandX, bandY, half] } = SKIES[crop](layout);
  const clouds = cloudsOf(layout);
  const filled = (name) => html`<rect fill="url(#${name}-${crop})" x="${-SPILL}" y="0" width="${3 * SPILL}" height="${horizon}"/>`;
  return html`${skyColours(layout, veil)}
<g aria-hidden="true">${filled('dawn')}${sunOf(sun)}${filled('veil')}<g class="clouds">${clouds.map(dayCloud)}</g>
<g data-dark="1" opacity="0">${filled('dark')}<rect fill="url(#milky-${crop})" transform="rotate(-24 ${bandX} ${bandY})" x="${-SPILL}" y="${bandY - half}" width="${3 * SPILL}" height="${2 * half}"/>
<g class="stars">${stars(layout)}<path class="comet" d="M${x} ${y}q-6 1-5 5q2 3 6 0L${x + 92} ${y - 42}Z"/></g>${redMoon(moon, crop)}${clouds.map(nightCloud)}</g></g>
`;
}

/** The ovals that the planes of the stack fly, one for every two rows. */
function holds({ sky }, spots) {
  if (spots.length === 0) return false;
  const rows = [...new Set(spots.map(({ y }) => y))].sort((a, b) => a - b);
  const xs = spots.map(({ x }) => x);
  const [left, right] = [Math.max(sky.x, Math.min(...xs) - 40), Math.min(sky.x + sky.width, Math.max(...xs) + 40)];
  const oval = (y, index) => {
    if (index % 2 === 1) return false;
    const height = Math.max(16, (rows[index + 1] ?? y) - y);
    return html`<rect class="hold" x="${tenth(left)}" y="${tenth(y)}" width="${tenth(right - left)}" height="${tenth(height)}" rx="${tenth(height / 2)}"/>`;
  };
  return html`${rows.map((y, index) => oval(y, index))}`;
}

function measureHall({ crop, horizon }) {
  const { hall, towerAt, tower } = SIZES[crop];
  const foot = horizon + hall.drop;
  return { ...hall, top: hall.top ?? horizon - 62, foot, tower: { x: towerAt.x, top: towerAt.top ?? foot - 290 * tower, size: tower } };
}

const TOWER = { shaft: 'M-20 70H20L27 290H-27Z', cab: 'M-52 22H52L38 74H-38Z', roof: 'M-58 12H58V24H-58ZM-3-34H3V12H-3Z' };
const placeTower = ({ x, top, size }) => `translate(${x} ${tenth(top)}) scale(${size})`;
const hallPath = ({ x, width, top, foot }) => `M${x} ${foot}V${tenth(top + 26)}Q${x + width / 2} ${tenth(top - 26)} ${x + width} ${tenth(top + 8)}V${foot}Z`;

/** The dark on the ground and on everything that stands on it. The sky has a night of its own. */
function shadeOf(layout, hall) {
  const { horizon, height } = layout;
  return html`<g class="night" data-shade="1" opacity="0">${strip('ground', horizon, tenth(height - horizon))}<path d="${farPath(housesOf(layout), horizon)}${hallPath(hall)}"/><path transform="${placeTower(hall.tower)}" d="${Object.values(TOWER).join('')}"/></g>`;
}

/** The colours of the sky on the wet concrete: long flat shapes. */
function shine({ width, height }, { foot }) {
  const room = height - foot;
  const shapes = Array.from({ length: 14 }, (_, index) => {
    const long = width * (0.12 + (index % 4) * 0.05);
    const [x, y] = [((index * 0.618) % 1) * width * 1.5 - width * 0.3, foot + room * (0.06 + index * 0.066)];
    return html`<path class="shine-${index % 3}" d="M${tenth(x)} ${tenth(y)}l${tenth(long * 0.2)}-3h${tenth(long * 0.7)}l${tenth(long * 0.1)} 3l${tenth(long * -0.3)} 3h${tenth(long * -0.5)}Z"/>`;
  });
  return html`${shapes}`;
}

/** The terminal with its pier, the tower, and a bridge to each plane of the first row. */
function buildings(layout, hall, parked) {
  const { x, width, top, foot, tower } = hall;
  const [middle, end] = [x + width / 2, x + width];
  const first = parked.filter(({ y }) => y === parked[0].y);
  const bridges = first.map((spot) => html`<rect class="bridge" x="${tenth(spot.x - 24 * spot.scale)}" y="${foot - 4}" width="${tenth(9 * spot.scale)}" height="${tenth(Math.max(4, spot.y - 8 * spot.scale - foot + 4))}"/>`);
  return html`<rect class="pier" x="${x}" y="${tenth(foot - 38)}" width="${2 * SPILL}" height="38"/><rect class="pier-shade" x="${x}" y="${tenth(foot - 10)}" width="${2 * SPILL}" height="10"/>${bridges}
<path class="hall" d="${hallPath(hall)}"/><path class="hall-shade" d="M${x} ${tenth(top + 26)}Q${middle} ${tenth(top - 26)} ${end} ${tenth(top + 8)}V${foot}H${end - 16}V${tenth(top + 22)}Q${middle} ${tenth(top - 12)} ${x} ${tenth(top + 38)}Z"/><path class="outline" d="${hallPath(hall)}"/>
<g class="tower" transform="${placeTower(tower)}"><path class="shaft" d="${TOWER.shaft}"/><path class="shaft-shade" d="M4 70H20L27 290H6ZM-20 74H20V90H-19Z"/><path class="outline" d="${TOWER.shaft}"/><path class="cab" d="${TOWER.cab}"/><path class="roof" d="${TOWER.roof}"/><path class="roof-shade" d="M-56 19H56V23H-56Z"/></g>`;
}

const windowsIn = (from, to, y, step, width, height) => Array.from(
  { length: Math.max(0, Math.floor((to - from) / step)) },
  (_, index) => html`<rect x="${tenth(from + index * step)}" y="${tenth(y)}" width="${width}" height="${height}"/>`,
);

function lights(layout, hall, sign) {
  const { crop, lane, apron, height, width } = layout;
  const { x, foot, tower } = hall;
  const end = crop === 'wide' ? width - 40 : width;
  const row = (y) => html`<path class="lamp-row" d="M${-SPILL + 10} ${y}H${2 * SPILL}"/>`;
  const mast = crop === 'wide' ? width - 26 : width - 6;
  const [lamp, right] = [tenth(apron.y - 44), apron.x + apron.width];
  const lower = crop === 'wide' && windowsIn(sign.x + sign.width + 20, x + hall.width - 24, hall.top + 74, 17, 9, 8);
  return html`<g class="lights">
<g class="lit">${farWindows(layout, hall)}${lower}${windowsIn(sign.x + sign.width + 20, x + hall.width - 20, hall.top + 38, 34, 22, 24)}${windowsIn(x + hall.width + (crop === 'wide' ? 150 : 0), end, foot - 26, 30, 18, 10)}</g>
<g class="lit" transform="${placeTower(tower)}"><path d="M-44 28H-17L-14 66H-34ZM-11 28H11L9 66H-9ZM17 28H44L34 66H14Z"/><path d="M-6 100H6V116H-6ZM-6 150H6V166H-6ZM-6 200H6V216H-6Z"/></g>
${row(tenth(lane.y - 24 * lane.scale))}${row(tenth(lane.y + 24 * lane.scale))}
<path class="beam" d="M${mast} ${lamp}L${apron.x - 20} ${tenth(height)}H${mast}Z"/><ellipse class="pool" cx="${apron.x + apron.width / 2}" cy="${tenth(apron.y + apron.height / 2)}" rx="${tenth((right - apron.x) / 2 + 14)}" ry="${tenth(apron.height / 2 + 6)}"/>
<rect class="lamp" x="${mast - 16}" y="${tenth(lamp - 6)}" width="24" height="10"/></g>`;
}

/** Where a sign hangs and how large it is. `extra` is its second, smaller line. */
function placeSign({ place, name, main, extra }, layout, hall) {
  const { sign, small } = SIZES[layout.crop];
  const isWide = layout.crop === 'wide';
  const at = {
    gate: isWide ? [hall.x + 26, 370] : [hall.x + 22, tenth(hall.top + 14)],
    stack: isWide ? [layout.sky.x, 24] : [16, 248],
    apron: isWide ? [50, 632] : [16, tenth(layout.lane.y + 32)],
  };
  const [x, y] = at[place];
  const title = tenth(name.length * LETTER * sign);
  const box = tenth(Math.max(2, String(main).length) * 0.7 * sign + 14);
  const width = tenth(Math.max(title + box + 34, extra.length * LETTER * small + 24));
  return { x, y, width, height: tenth(sign * 1.6 + (extra ? small * 1.4 : 0)), title, box, sign, small };
}

/** Black on yellow, as at an airport. A link to the section that tells more. */
function signOf({ place, href, name, main, extra, spoken }, { x, y, width, height, title, box, sign, small }, crop) {
  const line = tenth(sign * 1.16);
  const supports = {
    stack: crop === 'wide' && html`<path class="post" d="M${x + 30} 0V${y}M${tenth(x + width - 30)} 0V${y}"/>`,
    apron: html`<path class="post" d="M${x + 30} ${tenth(y + height)}v14M${tenth(x + width - 30)} ${tenth(y + height)}v14"/>`,
  };
  return html`${supports[place] ?? false}<a class="sign" href="#${href}" aria-label="${spokenOf({ name, main, extra, spoken })}"><rect class="plate" x="${x}" y="${y}" width="${width}" height="${height}" rx="4"/>
<text x="${x + 12}" y="${tenth(y + line)}" font-size="${sign}">${name}</text><rect class="count-box" x="${tenth(x + title + 20)}" y="${tenth(y + sign * 0.22)}" width="${box}" height="${tenth(sign * 1.18)}" rx="3"/>
<text class="count" data-count="${place}" x="${tenth(x + title + 20 + box / 2)}" y="${tenth(y + line)}" font-size="${sign}" text-anchor="middle">${main}</text>${extra && html`<text class="extra" x="${x + 12}" y="${tenth(y + sign * 1.6 + small * 0.8)}" font-size="${small}">${extra}</text>`}</a>
`;
}

/** What is painted on a plane: the number, or a question mark for a flight without a usable one. */
const labelOf = ({ number }) => (Number.isSafeInteger(number) && number > 0 ? String(number) : '?');

/** The window of the cockpit is an eye. All three are drawn, and the style sheet shows the one that fits the place. */
const EYES = html`<g class="eye awake"><ellipse class="eye-white" cx="-28" cy="-1" rx="5" ry="6"/><ellipse class="iris" cx="-28.6" cy="-0.4" rx="3.4" ry="4.6"/><circle class="pupil" cx="-28.6" cy="0" r="1.8"/><circle class="glint" cx="-29.9" cy="-2.4" r="1.5"/><path class="lid" d="M-33.5-3Q-28-10-22.5-3"/></g><g class="eye asleep"><path class="lid" d="M-33.5-1Q-28 5-22.5-1"/><path class="zed-edge" d="M-36-20H-30L-36-14H-30"/><path class="zed" d="M-36-20H-30L-36-14H-30"/></g><path class="eye happy lid" d="M-33.5 2Q-28-9-22.5 2"/>`;

function planeOf(flight, plane, spot, index) {
  const label = labelOf(flight);
  const size = Math.min(20, tenth(80 / label.length));
  return html`<a class="plane" data-plane="${index}" data-place="${plane.place}" href="#${flight.anchor}" transform="${moveTo(spot)}" aria-label="${flight.pr.text}, ${flight.status}"><title>${flight.pr.text}: ${clip(flight.title, 90)} (${flight.status})</title><g class="hull" transform="${faceTo(spot)}"><path class="fin" d="M18-9L31-22H39L36-6Z"/><path class="body" d="M-37 3C-36-7-27-12-16-12H30L37-5V1C34 8 28 12 18 12H-22C-32 12-37 9-37 3Z"/><path class="belly" d="M-35.6 6C-28 9-20 8.6-12 8.6H22L33.4 4.4C31 9 26 11 18 11H-22C-29 11-34 9.6-35.6 6Z"/><ellipse class="blush" cx="-22.5" cy="6.6" rx="3" ry="1.6"/>${EYES}<path class="wing" d="M-4 9H12L22 15H12Z"/></g><text x="2" y="7" font-size="${size}" text-anchor="middle">${label}</text></a>
`;
}

function cropOf(crop, { flights, moments, signs }) {
  const ends = endsOf(flights);
  const layout = layoutOf(crop, ends.map(([, place]) => place));
  const planes = planesAt(moments, lengthOf(moments), ends);
  const spots = spotsAt(layout, planes);
  const at = (place) => spots.filter((_, index) => planes[index].place === place);
  const parked = at('gate').toSorted((a, b) => a.y - b.y);
  const hall = measureHall(layout);
  const placed = signs.map((sign) => placeSign(sign, layout, hall));
  const gateSign = placed[signs.findIndex(({ place }) => place === 'gate')];
  const { width, height, horizon, lane } = layout;
  const deep = tenth(height - horizon);
  return html`<svg class="crop crop-${crop}" data-crop="${crop}" viewBox="0 0 ${width} ${tenth(height)}" role="group" aria-labelledby="field-text">
${skyOf(layout)}<g aria-hidden="true">${skyline(layout)}${strip('grass', horizon, deep)}${strip('concrete', hall.foot, tenth(height - hall.foot))}${shine(layout, hall)}
${buildings(layout, hall, parked)}${strip('runway', tenth(lane.y - 20 * lane.scale), tenth(40 * lane.scale))}${strip('runway-shade', tenth(lane.y + 13 * lane.scale), tenth(7 * lane.scale))}<path class="dashes" d="M${-SPILL} ${tenth(lane.y)}H${2 * SPILL}"/>
${holds(layout, at('stack'))}${shadeOf(layout, hall)}
${lights(layout, hall, gateSign)}</g>
${signs.map((sign, index) => signOf(sign, placed[index], crop))}${flights.map((flight, index) => planeOf(flight, planes[index], spots[index], index))}${bubble(layout, hall)}</svg>
`;
}

/** The bubble of the radio, between the sky and the ground, where no plane stands. Decoration: its last lines stand on the page as text. */
function bubble({ crop, width, sky }, { tower }) {
  const isWide = crop === 'wide';
  const y = sky.y + sky.height + (isWide ? 4 : 2);
  const x = tower.x + (isWide ? 48 : 32);
  const [tip, from, to] = isWide ? [22, 17, 31] : [10, 11, 20];
  // The tail lies over the frame of the bubble and is open on that side, so the two have one outline.
  return html`<g class="radio" data-radio="1" aria-hidden="true" hidden=""><foreignObject x="${x}" y="${y}" width="${width - x - 10}" height="80"><p></p></foreignObject>
<path d="M${x + 3.5} ${y + from}L${x - tip} ${y + from - 5}L${x + 3.5} ${y + to}"/></g>`;
}

const planesText = (number) => count(number, 'plane');

/** Who needs a person. When nothing but drafts waits, the sign counts these, and says so below. */
function needsSign(others, reviews) {
  const sign = { place: 'apron', href: 'needs', name: 'Needs you' };
  const drafts = `${reviews === 1 ? 'draft' : 'drafts'} to review`;
  if (others === 0 && reviews > 0) return { ...sign, main: reviews, extra: drafts, spoken: `Needs you: ${reviews} ${drafts}` };
  return { ...sign, main: others, extra: reviews > 0 ? `and ${reviews} ${drafts}` : '' };
}

const spokenOf = ({ name, main, extra, spoken }) => spoken ?? `${name} ${main}${extra && `, ${extra}`}`;

/** The three signs. `main` is what the headline counts; planes beyond that are told in the second line. */
export function signsOf({ flights, counts, reviews }) {
  const at = (place) => flights.filter((flight) => flight.place === place).length;
  const undecided = at('stack') - counts.held;
  return [
    { place: 'gate', href: 'repaired', name: 'Repaired', main: counts.repaired, extra: '' },
    { place: 'stack', href: 'theirs', name: 'Not at fault', main: counts.held, extra: undecided > 0 ? `and ${undecided} undecided` : '' },
    needsSign(counts.needs - reviews, reviews),
  ];
}

/** The picture in words, for those who do not see it. */
export function fieldText({ flights, counts, signs, reviews }) {
  const at = (place) => flights.filter((flight) => flight.place === place).length;
  if (flights.length === 0) return 'The airfield at the end of the night: no plane at the gates, none in the sky and none on the apron.';
  const [, { extra }] = signs;
  const drafts = reviews > 0 && `${count(reviews, 'draft')} at the gates ${reviews === 1 ? 'waits' : 'wait'} for your review.`;
  const again = counts.flights - counts.red;
  const flown = again > 0 && `There are ${counts.flights} flights for ${count(counts.red, 'pull request')}, because Redeye flew some again after a new push.`;
  return [
    `The airfield at the end of the night: ${planesText(at('gate'))} at the gates, repaired;`,
    `${planesText(at('stack'))} circling in the holding stack, ${counts.held} of them not at fault${extra && ` ${extra}`};`,
    `${planesText(at('apron'))} on the near apron, ${counts.needs === reviews ? 'nobody is asked for there.' : 'waiting for a person.'}`,
    drafts,
    flown,
  ].filter(Boolean).join(' ');
}

/** The airfield twice, for wide and for narrow screens. The style sheet shows one of them, and hides the other from everybody. */
export const drawField = (night) => html`${cropOf('wide', night)}${cropOf('tall', night)}`;
