// Where every plane on the airfield stands. The build draws with this file and the browser moves the planes with it,
// so both always agree, and it imports nothing. All sizes are in the units of the picture.

export const PLANE = { width: 78, height: 40 };
const HULL_SHIFT = 3; // the fin is higher than the wing is low, so the middle of a plane is below the middle of its cell
export const OUT_MS = 1700; // a frame may come late, and the field has to stay dark for 1.5 s at least
const PLACES = new Map([['landed', 'gate'], ['cleared', 'gate'], ['holding', 'stack'], ['turbulence', 'stack'], ['rebooked', 'stack']]);

/** The place that a verdict sends a plane to. Whatever is new or has no verdict needs a person. */
export const placeFor = (tone) => PLACES.get(tone) ?? 'apron';

const roomFor = (planes) => Math.round(60 + 2.9 * planes);

function wide() {
  return {
    crop: 'wide', width: 1600, height: 744, horizon: 408, dusk: 270,
    sky: { x: 905, y: 98, width: 670, height: 262, largest: 1.5 },
    gates: { x: 60, y: 446, width: 1480, height: 122, largest: 1.5 },
    lane: { x: 880, y: 592, width: 620, least: 70, scale: 1 },
    apron: { x: 370, y: 618, width: 1180, height: 122, largest: 1.5 },
  };
}

/** For a phone everything stands below each other, and each place is as high as its planes need. */
function tall({ gate, stack, apron, all }) {
  const sky = { x: 12, y: stack > 0 ? 318 : 296, width: 376, height: roomFor(all + 1), largest: 1.2 };
  const horizon = sky.y + sky.height + 112;
  const gates = { x: 12, y: horizon + 24, width: 376, height: roomFor(gate), largest: 1.2 };
  const lane = { x: 100, y: gates.y + gates.height + 26, width: 250, least: 40, scale: 0.9 };
  const field = { x: 12, y: lane.y + 108, width: 376, height: roomFor(apron), largest: 1.2 };
  return { crop: 'tall', width: 400, height: field.y + field.height + 14, horizon, dusk: 250, sky, gates, lane, apron: field };
}

/** The measures of one crop of the picture for a night whose planes end at `places`. */
export function layoutOf(crop, places) {
  const having = (place) => places.filter((other) => other === place).length;
  const counts = { gate: having('gate'), stack: having('stack'), apron: having('apron'), all: places.length };
  return { ...(crop === 'tall' ? tall(counts) : wide()), counts };
}

/** The rows and columns that let `count` planes be as large as they can. With `isFlat`, rather a long row than a high pile. */
function gridOf({ width, height, largest }, count, isFlat) {
  let best = { columns: 1, rows: 1, scale: 0 };
  for (let columns = 1; columns <= count; columns += 1) {
    const rows = Math.ceil(count / columns);
    const scale = Math.min(largest, width / columns / PLANE.width, height / rows / PLANE.height);
    if (scale > best.scale || (isFlat && scale === best.scale)) best = { columns, rows, scale };
  }
  return best;
}

function cellOf(area, { columns, rows, scale }, pitch, index) {
  const [row, column] = [Math.floor(index / columns), index % columns];
  return { row, x: area.x + (column + 0.5) * pitch, y: area.y + ((row + 0.5) * area.height) / rows + HULL_SHIFT * scale, scale, isLeft: true };
}

/** On the ground planes stand from left to right, close to each other. */
function groundSpot(area, count, index) {
  const grid = gridOf(area, count, true);
  return cellOf(area, grid, Math.min(area.width / grid.columns, PLANE.width * grid.scale * 1.3), index);
}

/** In the sky the rows go to and fro, as planes do that circle. */
function skySpot(area, count, index) {
  const grid = gridOf(area, count, false);
  const pitch = area.width / grid.columns;
  const spot = cellOf(area, grid, pitch, index);
  const isBack = spot.row % 2 === 1;
  return isBack ? { ...spot, x: 2 * area.x + area.width - spot.x, isLeft: false } : spot;
}

/** Planes that are worked on roll along the runway to the tower, `part` of the way, and never into the one before them. */
function laneSpots(lane, workers) {
  const spots = new Map();
  const gap = PLANE.width * lane.scale;
  const queue = workers.toSorted((a, b) => b.part - a.part);
  const end = lane.x + lane.width;
  const start = Math.min(lane.x, Math.max(lane.least, end - gap * (queue.length - 1)));
  let before = -Infinity;
  queue.forEach((plane, index) => {
    const ideal = lane.x + (1 - plane.part) * lane.width;
    const last = end - gap * (queue.length - 1 - index); // leaves room for those behind it
    const x = Math.max(start + gap * index, before + gap, Math.min(ideal, last));
    spots.set(plane, { x, y: lane.y, scale: lane.scale, isLeft: true });
    before = x;
  });
  return spots;
}

/** Where each of `planes` stands, as { x, y, scale, isLeft }, or null for one that is not booked yet. */
export function spotsAt(layout, planes) {
  const { sky, gates, lane, apron, counts } = layout;
  const sizeOf = (place) => Math.max(counts[place], planes.filter((plane) => plane?.place === place).length);
  // One cell more than planes: those on approach fill the sky from below, those that hold from above, and they never meet.
  const cells = planes.length + 1;
  const [atGates, onApron] = [sizeOf('gate'), sizeOf('apron')];
  const working = laneSpots(lane, planes.filter((plane) => plane?.place === 'work'));
  const spotFor = {
    gate: ({ index }) => groundSpot(gates, atGates, index),
    apron: ({ index }) => groundSpot(apron, onApron, index),
    stack: ({ index }) => skySpot(sky, cells, index),
    approach: ({ index }) => skySpot(sky, cells, cells - 1 - index),
    work: (plane) => working.get(plane),
  };
  return planes.map((plane) => plane && spotFor[plane.place](plane));
}

/** What the log says of each flight at `cue`: its place, since which moment, and how much of its story is told. */
function statesAt(moments, cue) {
  const states = new Map();
  const totals = new Map();
  moments.forEach(({ cue: at, flight, place, tone }, turn) => {
    if (!flight) return;
    totals.set(flight, (totals.get(flight) ?? 0) + 1);
    if (at > cue) return;
    const state = states.get(flight) ?? { place: 'approach', since: turn, told: 0, tone: '' };
    const isMove = place !== undefined && place !== state.place;
    states.set(flight, { place: place ?? state.place, since: isMove ? turn : state.since, told: state.told + 1, tone: tone || state.tone });
  });
  return { states, totals };
}

/**
 * The planes at a cue, in the order of `ends`, which holds [flight, place, tone] as the summary has them. The end of the
 * night shows the summary, also for a flight that the log does not know. `index` counts in the order of arrival.
 */
export function planesAt(moments, cue, ends) {
  const { states, totals } = statesAt(moments, cue);
  const isOver = cue >= (moments.at(-1)?.cue ?? 0);
  const planes = ends.map(([flight, place, tone]) => {
    const state = states.get(flight);
    if (isOver) return { place, tone, since: state?.since ?? Infinity, part: 1 };
    return state ? { place: state.place, tone: state.tone, since: state.since, part: state.told / totals.get(flight) } : null;
  });
  const taken = {};
  const order = planes.map((plane, turn) => ({ plane, turn })).filter(({ plane }) => plane);
  order.sort((a, b) => (a.plane.since === b.plane.since ? a.turn - b.turn : a.plane.since - b.plane.since));
  for (const { plane } of order) {
    plane.index = taken[plane.place] ?? 0;
    taken[plane.place] = plane.index + 1;
  }
  return planes;
}

const tenth = (value) => Math.round(value * 10) / 10;
export const moveTo = ({ x, y, scale }) => `translate(${tenth(x)} ${tenth(y)}) scale(${Math.round(scale * 1000) / 1000})`;
export const faceTo = ({ isLeft }) => `scale(${isLeft ? 1 : -1} 1)`;

/** A spot between two others, `part` of the way, slower at both ends. */
export function glide(from, to, part) {
  const eased = part * part * (3 - 2 * part);
  const between = (key) => from[key] + (to[key] - from[key]) * eased;
  return { x: between('x'), y: between('y'), scale: between('scale'), isLeft: to.x <= from.x };
}

/** How dark it is: 1 at the start of the night, 0 at its end. */
export function darknessAt(moments, time) {
  const [start, end] = [moments[0]?.at ?? 0, moments.at(-1)?.at ?? 0];
  const part = end > start ? (time - start) / (end - start) : 1;
  return Math.round((1 - part * part) * 100) / 100;
}

/** Whether the lights are out: for a moment after a restart, and never at the end, where the page stands still. */
export function isPowerOut(moments, last, cue) {
  return Boolean(last?.loud) && cue < moments.at(-1).cue && cue - last.cue < OUT_MS;
}
