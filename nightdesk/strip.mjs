import { boxed, clipTo, dots, drawPlane, drawSlit, drawWord, INK, inkEdge, rushLines, sheet } from './art.mjs';
import { drawController } from './controller.mjs';
import { drawEyes } from './eyes.mjs';
import { factsOf } from './facts.mjs';
import { count, flatten, html } from './text.mjs';

// The night as a comic strip: one file that stands alone, with a title bar and six panels. Every number in it is from nightdesk/facts.mjs.

const [WIDTH, HEIGHT] = [1600, 1574];
const PANEL = { top: 190, step: 460, height: 440, slant: 20 };
const LINE = 1.25; // the height of a line, as a part of the size of its letters
const PAD = { x: 16, y: 10 };
const MOST_PLANES = 20;

// How wide a letter is at most, as a part of its size. The reader's own font draws the text, so there is some room to spare.
const WIDTHS = [[/[\u2E80-\u{10FFFF}]/u, 1.2], [/[mwMW@%]/, 0.98], [/\p{Lu}/u, 0.76]];
const widthOf = (text) => [...text].reduce((sum, char) => sum + (WIDTHS.find(([kind]) => kind.test(char))?.[1] ?? 0.61), 0);

/** A word in pieces that each fit into a line. */
function piecesOf(word, room) {
  const pieces = [''];
  for (const char of word) {
    if (widthOf(pieces.at(-1) + char) > room) pieces.push('');
    pieces[pieces.length - 1] += char;
  }
  return pieces;
}

/** The text in lines of `room`. */
function wrap(text, room) {
  const lines = [''];
  for (const word of text.split(' ').flatMap((one) => piecesOf(one, room))) {
    const longer = lines.at(-1) ? `${lines.at(-1)} ${word}` : word;
    if (widthOf(longer) <= room) lines[lines.length - 1] = longer;
    else lines.push(word);
  }
  return lines;
}

/** As many whole sentences from the start of the text as fit into `most` lines of `room`. None may fit, and none ends in three dots. */
export function fitting(text, room, most) {
  const sentences = text.split(/(?<=[.!?…]) (?=[\p{Lu}\p{N}])/u);
  for (let size = sentences.length; size > 0; size -= 1) {
    const lines = wrap(sentences.slice(0, size).join(' '), room);
    if (lines.length <= most && !lines.at(-1).endsWith('…')) return lines;
  }
  return [];
}

const KINDS = {
  heading: { size: 25, most: 1, fill: INK, ink: '#ffffff', edge: '#ffffff', round: 0 },
  balloon: { size: 32, most: 3, fill: '#ffffff', ink: INK, edge: INK, round: 26 },
  note: { size: 21, most: 6, fill: '#f7f8fb', ink: INK, edge: INK, round: 0 },
};

/** The tail of a balloon, up or to the right. It lies over the edge of the balloon and is open there, so both have one outline. */
function tailOf(way, { x, y, width, height }) {
  const [end, middle] = [x + width, y + height / 2];
  const d = way === 'up' ? `M${end - 90} ${y + 4}L${end - 40} ${y - 44}L${end - 56} ${y + 4}` : `M${end - 4} ${middle - 9}L${end + 34} ${middle + 14}L${end - 4} ${middle + 11}`;
  return html`<path fill="#ffffff" stroke="${INK}" stroke-width="5" stroke-linejoin="round" d="${d}"/>`;
}

/** Words in a box that is as large as they need, or false when no sentence fits. It hangs from `y` or stands on `bottom`. */
function words(kind, text, { x, y, bottom, room = 330, tail, ...changes }) {
  const { size, most, fill, ink, edge, round } = { ...KINDS[kind], ...changes };
  const lines = fitting(text, (room - 2 * PAD.x) / size, most);
  if (lines.length === 0) return false;
  const width = Math.ceil(Math.max(...lines.map((line) => widthOf(line))) * size) + 2 * PAD.x;
  const height = Math.ceil(lines.length * size * LINE) + 2 * PAD.y;
  const top = y ?? bottom - height;
  const [side, rise] = [width - 2 * round, height - 2 * round];
  const arc = (dx, dy) => (round > 0 ? `a${round} ${round} 0 0 1 ${dx * round} ${dy * round}` : '');
  const shape = `M${x + round} ${top}h${side}${arc(1, 1)}v${rise}${arc(-1, 1)}h${-side}${arc(-1, -1)}v${-rise}${arc(1, -1)}Z`;
  const line = (part, index) => html`<text x="${x + PAD.x}" y="${Math.round(top + PAD.y + size * (0.95 + index * LINE))}">${part}</text>`;
  return html`<g class="${kind}"><path fill="${fill}" stroke="${edge}" stroke-width="5" d="${shape}"/>${tail ? tailOf(tail, { x, y: top, width, height }) : ''}<g fill="${ink}" font-size="${size}">${lines.map((part, index) => line(part, index))}</g></g>`;
}

const AREA = { x: 385, y: 70, width: 350, height: 350 };

/** One plane for each pull request, as large as the place allows. */
function fleet(mood, number) {
  const total = Math.min(number, MOST_PLANES);
  const choices = Array.from({ length: total }, (_, index) => {
    const [columns, rows] = [index + 1, Math.ceil(total / (index + 1))];
    return { columns, rows, size: Math.min(AREA.width / columns / 310, AREA.height / rows / 190) };
  });
  const [{ columns, rows, size }] = choices.toSorted((a, b) => b.size - a.size);
  const at = (index) => ({
    x: Math.round(AREA.x + (AREA.width * ((index % columns) + 0.5)) / columns + 8 * size),
    y: Math.round(AREA.y + (AREA.height * (Math.floor(index / columns) + 0.5)) / rows + 22 * size),
    size: Math.round(size * 100) / 100,
  });
  return html`${Array.from({ length: total }, (_, index) => drawPlane(mood, at(index)))}`;
}

/** An empty sky with a moon that is a red eye. */
const MOON = html`<circle cx="560" cy="230" r="112" fill="${INK}"/><circle cx="560" cy="230" r="104" fill="#ffffff"/><circle cx="560" cy="230" r="70" fill="#5a0716"/><circle cx="560" cy="230" r="60" fill="#d6182f"/><circle cx="560" cy="230" r="26" fill="#1c0208"/><circle cx="534" cy="202" r="17" fill="#ffffff"/><circle cx="584" cy="258" r="8" fill="#ffffff"/>`;

const NIGHT = ['#141b3c', '#0b1030', '#4b5aa0'];
const MINT = ['#a9ecd6', '#6fd3b5', '#ffffff'];
const RED = ['#d6182f', '#5a0716', '#ff3b4e'];
const DAWN = ['#ffb98a', '#ff8fa3', '#ffffff'];
const join = (...parts) => parts.filter(Boolean).join(' ');

function beginning({ flights, time }, { red }) {
  return {
    title: 'The night begins', colours: NIGHT, isWide: true, art: boxed({ x: -10, y: 0, width: 810, height: 236 }, drawEyes({ flights })),
    say: red > 0 ? `${count(red, 'red pull request')}.` : 'Nothing is red tonight.', note: `${time.day}, ${time.hours}. The eyes stay open.`,
  };
}

function causeOf([stop]) {
  if (!stop) return '';
  return stop.cause ? `GitHub said: ${stop.cause}` : `The same ${stop.noun}s were red on ${stop.branch} too.`;
}

function fault({ stops }, { held, undecided }) {
  const open = undecided > 0 && `For ${undecided} nobody could tell.`;
  const circling = held + undecided;
  return {
    title: 'Whose fault is it?', colours: NIGHT, art: circling > 0 ? fleet('asleep', circling) : MOON,
    say: held > 0 ? `${held} did nothing wrong.` : 'Nobody was held.',
    note: join(open, causeOf(stops)) || 'No cause from outside was found.',
  };
}

function repair(_, { repaired, red }) {
  if (repaired > 0) return { title: 'The repair', colours: MINT, art: fleet('smiling', 1), say: `${repaired} repaired!`, note: 'Tirion writes each repair. The tests run twice, to be sure.' };
  if (red === 0) return { title: 'No repair', colours: NIGHT, art: MOON, say: 'Nothing to repair.', note: 'Tirion had the night off.' };
  return { title: 'No repair', colours: NIGHT, art: fleet('awake', 1), say: 'No repair tonight.', note: 'No repair reached a gate during this night.' };
}

function troubleNote({ refusal, example, crash, troubles }) {
  if (refusal || crash) return join(refusal, crash, example);
  return troubles > 0 ? `What went wrong: ${troubles}. The report tells it all.` : 'Nothing went wrong that the record knows of.';
}

function gate(_, facts) {
  const isRefused = facts.refused > 0;
  const plane = drawPlane(isRefused ? 'awake' : 'smiling', { x: 570, y: 320, size: 0.9 });
  return {
    title: isRefused ? 'Refused!' : 'At the gate', colours: isRefused ? RED : MINT,
    art: html`${drawSlit(isRefused ? 'angry' : 'calm', { x: 345, y: 82, width: 400 })}${plane}`,
    say: isRefused ? `${facts.refused} refused!` : 'None refused.', note: troubleNote(facts), most: 9,
  };
}

function drafts({ reviews }, { drafts: number }) {
  const names = reviews.slice(0, 6).map(({ pr }) => pr.text).join(', ');
  const more = number > 6 ? ` and ${number - 6} more` : '';
  return {
    title: 'The drafts', colours: DAWN, art: number > 0 ? fleet('smiling', number) : MOON,
    say: number > 0 ? `${count(number, 'draft')} ${number === 1 ? 'waits' : 'wait'} for you.` : 'No draft waits.',
    note: join(names && `For ${names}${more}.`, 'Nothing was merged.'),
  };
}

function morningWords({ needs, drafts: number }) {
  if (needs > 0) return `${needs} ${needs === 1 ? 'needs' : 'need'} you, captain.`;
  return number > 0 ? 'Only drafts wait, captain.' : 'Sleep on, captain.';
}

function morning(_, facts) {
  const [first] = facts.questions;
  const asked = first && `${count(facts.questions.length, 'question')}. The first: ${first.title}`;
  return {
    title: 'Morning', colours: DAWN, art: html`${boxed({ x: 372, y: 0, width: 408, height: 440 }, drawController())}<path stroke="${INK}" stroke-width="8" d="M372 0V440"/>`,
    say: morningWords(facts), note: asked || 'No question is open.',
  };
}

const STORY = [beginning, fault, repair, gate, drafts, morning];

/** The words of a panel. In a wide one the picture has the upper half. */
function wordsOf({ title, say, note, isWide, most = 6 }, number) {
  const places = isWide
    ? [{ x: 40, y: 270, tail: 'up' }, { x: 400, bottom: 416 }]
    : [{ x: 36, y: 90, room: 310, tail: 'right' }, { x: 36, bottom: 416, most }];
  return html`${words('heading', `${number}. ${title}`, { x: 22, y: 20, room: 420 })}${words('note', note, places[1])}${words('balloon', say, places[0])}`;
}

function panel(tell, index, night, facts) {
  const { height, slant, top, step } = PANEL;
  const [isRight, row] = [index % 2 === 1, Math.floor(index / 2)];
  const lean = row % 2 === 0 ? slant : -slant;
  const points = isRight ? `${lean},0 776,0 776,${height} ${-lean},${height}` : `0,0 ${760 + lean},0 ${760 - lean},${height} 0,${height}`;
  const scene = tell(night, facts);
  const [sky, dark, light] = scene.colours;
  const [area, print] = [`strip-panel-${index + 1}`, `strip-dots-${index + 1}`];
  return html`<g class="panel" transform="translate(${isRight ? 800 : 24} ${top + row * step})"><defs>${clipTo(area, points)}${dots(print, dark)}</defs>
<g clip-path="url(#${area})"><polygon points="${points}" fill="${sky}"/><path fill="url(#${print})" d="M-20 300L340 440H-20ZM796 0V200L420 0Z"/>${rushLines({ width: 776, top: 0, height, fill: dark, light })}${scene.art}</g>
${inkEdge(points, 8)}${wordsOf(scene, index + 1)}</g>`;
}

const TITLE = { x: 690, room: 870 };

/** Whose night it was, in one line, so that two lines of headline have room above it. Smaller letters come first, then the repository is left out. */
function ownerNote({ repo, time, sample }) {
  const mark = sample ? 'Sample. These flights are invented. ' : '';
  const sizeOf = (text) => Math.min(KINDS.note.size, Math.floor((TITLE.room - 2 * PAD.x) / widthOf(text)));
  const [full, short] = [flatten(`${mark}${repo}, ${time.day}`), `${mark}${time.day}`];
  const text = sizeOf(full) >= 16 ? full : short;
  return words('note', text, { ...TITLE, bottom: 165, size: sizeOf(text), most: 1 });
}

function titleBar(night) {
  const points = '24,24 1576,24 1576,170 24,170';
  return html`${clipTo('strip-title', points)}<g clip-path="url(#strip-title)"><polygon points="${points}" fill="#d6182f"/>${rushLines({ width: WIDTH, top: 24, height: 146, fill: '#5a0716', light: '#ff3b4e' })}</g>${inkEdge(points, 8)}
${drawWord('REDEYE', { x: 78, y: 52, size: 0.75 })}${words('balloon', night.headline, { ...TITLE, y: 31, size: 24, most: 2 })}${ownerNote(night)}`;
}

/** The strip of one night as the text of an SVG file. */
export function stripOf(night) {
  const facts = factsOf(night);
  const label = `${night.sample ? 'Sample: ' : ''}Redeye, the comic strip of ${night.time.day}`;
  const about = STORY.map((tell) => tell(night, facts)).map(({ title, say, note }) => `${title}: ${say} ${note}`).join(' ');
  return sheet(
    { width: WIDTH, height: HEIGHT, label: html`${label}` },
    html`<title>${label}</title><desc>${about}</desc>`,
    html`<rect width="${WIDTH}" height="${HEIGHT}" fill="#ffffff"/><g font-family="B612, Segoe UI, Helvetica, Arial, sans-serif" font-weight="700">${titleBar(night)}
${STORY.map((tell, index) => panel(tell, index, night, facts))}</g>`,
  );
}
