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

function skyline({ horizon, crop }) {
  const [step, high] = crop === 'wide' ? [46, 1] : [24, 0.6];
  const roofs = Array.from({ length: Math.ceil((3 * SPILL) / step) }, (_, index) => `V${tenth(horizon - SKYLINE[index % SKYLINE.length] * high)}h${step}`);
  return html`<path class="far" d="M${-SPILL} ${horizon}${roofs.join('')}V${horizon}Z"/>`;
}

function stars({ width, sky }) {
  const all = Array.from({ length: 36 }, (_, index) => [(index * 397) % width, (index * 131) % (sky.y + sky.height), index % 5 === 0 ? 2.2 : 1.3]);
  return html`<g class="stars" data-dark="1" opacity="0">${all.map(([x, y, r]) => html`<circle cx="${x}" cy="${tenth(y)}" r="${r}"/>`)}</g>`;
}

function skyOf(layout) {
  const { crop, width, horizon, dusk } = layout;
  const sun = crop === 'wide' ? { x: 1240, r: 74 } : { x: width - 110, r: 46 };
  return html`<defs><linearGradient id="dawn-${crop}" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="0" y2="${horizon}">
<stop class="stop-night" offset="0"/><stop class="stop-violet" offset="${tenth((dusk / horizon) * 100)}%"/><stop class="stop-light" offset="100%"/></linearGradient></defs>
<g aria-hidden="true"><rect fill="url(#dawn-${crop})" x="${-SPILL}" y="0" width="${3 * SPILL}" height="${horizon}"/>
<circle class="sun" cx="${sun.x}" cy="${horizon}" r="${sun.r}"/>
<rect class="night" data-dark="1" opacity="0" x="${-SPILL}" y="0" width="${3 * SPILL}" height="${horizon}"/>
${stars(layout)}</g>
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

/** The terminal with its pier, the tower, and a bridge to each plane of the first row. */
function buildings(layout, hall, parked) {
  const { x, width, top, foot, tower } = hall;
  const first = parked.filter(({ y }) => y === parked[0].y);
  const bridges = first.map((spot) => html`<rect class="bridge" x="${tenth(spot.x - 24 * spot.scale)}" y="${foot - 4}" width="${tenth(9 * spot.scale)}" height="${tenth(Math.max(4, spot.y - 8 * spot.scale - foot + 4))}"/>`);
  return html`<rect class="pier" x="${x}" y="${tenth(foot - 38)}" width="${2 * SPILL}" height="38"/>${bridges}
<path class="hall" d="M${x} ${foot}V${tenth(top + 26)}Q${x + width / 2} ${tenth(top - 26)} ${x + width} ${tenth(top + 8)}V${foot}Z"/>
<g transform="translate(${tower.x} ${tenth(tower.top)}) scale(${tower.size})"><path class="shaft" d="M-20 70H20L27 290H-27Z"/><path class="cab" d="M-52 22H52L38 74H-38Z"/><path class="roof" d="M-58 12H58V24H-58ZM-3-34H3V12H-3Z"/></g>`;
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
  return html`<g class="lights">
<g class="lit">${windowsIn(sign.x + sign.width + 20, x + hall.width - 20, hall.top + 38, 34, 22, 24)}${windowsIn(x + hall.width + (crop === 'wide' ? 150 : 0), end, foot - 26, 30, 18, 10)}</g>
<g class="lit" transform="translate(${tower.x} ${tenth(tower.top)}) scale(${tower.size})"><path d="M-44 28H-17L-14 66H-34ZM-11 28H11L9 66H-9ZM17 28H44L34 66H14Z"/><path d="M-6 100H6V116H-6ZM-6 150H6V166H-6ZM-6 200H6V216H-6Z"/></g>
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

function planeOf(flight, plane, spot, index) {
  const label = labelOf(flight);
  const size = Math.min(20, tenth(80 / label.length));
  return html`<a class="plane" data-plane="${index}" data-place="${plane.place}" href="#${flight.anchor}" transform="${moveTo(spot)}" aria-label="${flight.pr.text}, ${flight.status}"><title>${flight.pr.text}: ${clip(flight.title, 90)} (${flight.status})</title><g class="hull" transform="${faceTo(spot)}"><path class="fin" d="M18-9L31-22H39L36-6Z"/><path class="body" d="M-37 3C-36-7-27-12-16-12H30L37-5V1C34 8 28 12 18 12H-22C-32 12-37 9-37 3Z"/><path class="glass" d="M-34-3L-28-8H-24V-3Z"/><path class="wing" d="M-4 9H12L22 15H12Z"/></g><text x="2" y="7" font-size="${size}" text-anchor="middle">${label}</text></a>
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
${skyOf(layout)}<g aria-hidden="true">${skyline(layout)}${strip('grass', horizon, deep)}${strip('concrete', hall.foot, tenth(height - hall.foot))}
${buildings(layout, hall, parked)}${strip('runway', tenth(lane.y - 20 * lane.scale), tenth(40 * lane.scale))}<path class="dashes" d="M${-SPILL} ${tenth(lane.y)}H${2 * SPILL}"/>
${holds(layout, at('stack'))}<rect class="night" data-shade="1" opacity="0" x="${-SPILL}" y="0" width="${3 * SPILL}" height="${tenth(height)}"/>
${lights(layout, hall, gateSign)}</g>
${signs.map((sign, index) => signOf(sign, placed[index], crop))}${flights.map((flight, index) => planeOf(flight, planes[index], spots[index], index))}${bubble(layout, hall)}</svg>
`;
}

/** The bubble of the radio, between the sky and the ground, where no plane stands. Decoration: its last lines stand on the page as text. */
function bubble({ crop, width, sky }, { tower }) {
  const isWide = crop === 'wide';
  const y = sky.y + sky.height + (isWide ? 4 : 2);
  const x = tower.x + (isWide ? 48 : 32);
  return html`<g class="radio" data-radio="1" aria-hidden="true" hidden=""><path d="M${tenth(x - 20 * (isWide ? 1 : 0.5))} ${y + 14}L${x + 2} ${y + 6}V${y + 22}Z"/>
<foreignObject x="${x}" y="${y}" width="${width - x - 10}" height="80"><p></p></foreignObject></g>`;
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
