import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { drawController } from '../nightdesk/controller.mjs';
import { html } from '../nightdesk/text.mjs';

const LAYERS = ['tc-sky', 'tc-sun', 'tc-clouds', 'tc-hair-back', 'tc-body', 'tc-head', 'tc-face', 'tc-iris', 'tc-lids', 'tc-hair-front', 'tc-headset', 'tc-petals'];
const svg = String(drawController());
const all = (pattern) => [...svg.matchAll(pattern)].map(([, found]) => found);

/** Every element closes in the order it was opened, and no text stands between them. Returns the depth-first list of names. */
function elementsOf(markup) {
  const open = [];
  const names = [];
  const rest = markup.replaceAll(/<(\/?)([a-zA-Z]+)((?: [a-zA-Z][\w-]*="[^"<>&]*")*)(\/?)>/g, (_, closing, name, attributes, alone) => {
    if (closing) assert.equal(open.pop(), name, `</${name}> closes the last open element`);
    else names.push(name);
    if (!closing && !alone) open.push(name);
    const keys = [...attributes.matchAll(/ ([\w-]+)=/g)].map(([, key]) => key);
    assert.equal(new Set(keys).size, keys.length, `<${name}> has each attribute once`);
    return '';
  });
  assert.equal(rest.trim(), '', 'nothing but well formed elements');
  assert.deepEqual(open, [], 'every element is closed');
  return names;
}

test('the controller is one well formed picture that a screen reader skips', () => {
  const names = elementsOf(svg);
  assert.equal(names.filter((name) => name === 'svg').length, 1);
  const [start] = /^<svg [^>]*>/.exec(svg);
  for (const part of ['class="controller"', 'viewBox="0 0 640 760"', 'preserveAspectRatio="xMidYMin slice"', 'aria-hidden="true"']) assert.ok(start.includes(part), part);
  assert.equal(String(html`<div>${drawController()}</div>`), `<div>${svg}</div>`, 'the page puts it in as markup');
});

test('the controller has nothing that the security policy of the page forbids', () => {
  const drawn = new Set(elementsOf(svg));
  const known = new Set(['svg', 'defs', 'linearGradient', 'stop', 'pattern', 'clipPath', 'g', 'path', 'rect', 'circle', 'ellipse']);
  assert.deepEqual([...drawn].filter((name) => !known.has(name)), []);
  assert.doesNotMatch(svg, /\s(?:style|on\w+|href|src)=|https?:|data:/i);
});

test('the ids of the controller are its own, and each one is used and exists', () => {
  const ids = all(/ id="([^"]*)"/g);
  assert.equal(new Set(ids).size, ids.length);
  assert.deepEqual(ids.filter((id) => !id.startsWith('tc-')), []);
  assert.deepEqual([...new Set(all(/url\(#([^)]*)\)/g))].sort(), [...ids].sort());
});

test('the layers of the controller stand from back to front, each one once', () => {
  assert.deepEqual(all(/<g class="([^"]*)"/g).filter((name) => !name.startsWith('ak-')), LAYERS);
  assert.match(svg, /<g clip-path="url\(#tc-eye-clip\)"><g class="tc-iris">/, 'the irises move inside the eyes');
});

const layer = (name) => svg.slice(svg.indexOf(`class="${name}"`)).split('<g class="tc-')[0];
const BREATH = '<g class="ak-head" transform-origin="346 430">';

test('every part of the head leans by the same 5 degrees', () => {
  const lean = '<g transform="translate(342 284) rotate(-5) scale(1.08)">';
  for (const name of ['tc-head', 'tc-face', 'tc-lids', 'tc-hair-front', 'tc-headset']) assert.ok(layer(name).startsWith(`class="${name}">${BREATH}${lean}`), name);
  assert.ok(svg.includes(`${BREATH}${lean}<g clip-path="url(#tc-eye-clip)"><g class="tc-iris">`), 'the irises lean with it');
});

test('one eye is the mirror image of the other, but both look and shine the same way', () => {
  const [left, right] = ['translate(-40 0) scale(-1.04 .96)', 'translate(40 0) scale(1.04 .96)'].map((place) => layer('tc-lids').split(`<g transform="${place}">`)[1].split('</g>').slice(0, 2).join('</g>'));
  assert.equal(left, right);
  assert.ok(left.includes('<path '));
  const irises = [...layer('tc-iris').matchAll(/<g transform="translate\((-?[\d.]+) 0\)">(.*?)<\/g>/g)];
  assert.equal(irises.length, 2);
  assert.equal(Number(irises[0][1]), -Number(irises[1][1]));
  assert.equal(irises[0][2], irises[1][2]);
});

test('each of the 11 locks of the fringe and the 2 strands at the side has its own cut of the band of light', () => {
  assert.equal(layer('tc-hair-front').split('fill="#7c8be0"').length - 1, 13);
});

test('the sun has 16 rays, and 12 things blow past, 4 of them behind her', () => {
  assert.equal(layer('tc-sun').split('<path ').length - 1, 16);
  const drifting = (name) => [...layer(name).matchAll(/<g class="ak-(?:fall|rise)" transform-origin="(\d+ \d+)"><g transform="translate\((\d+ \d+)\) rotate/g)];
  assert.deepEqual(['tc-clouds', 'tc-petals'].map((name) => drifting(name).length), [4, 8]);
  for (const [, origin, place] of [...drifting('tc-clouds'), ...drifting('tc-petals')]) assert.equal(origin, place, 'each turns around itself');
});

test('what the style sheet moves has a point to turn around, and none of it is a layer that follows the pointer', () => {
  const groups = all(/<g class="(ak-\w+)" transform-origin="-?[\d.]+ -?[\d.]+">/g);
  assert.equal(groups.length, all(/<g class="(ak-[^"]*)"/g).length);
  const count = (name) => groups.filter((group) => group === name).length;
  assert.deepEqual(['ak-head', 'ak-lock', 'ak-strand', 'ak-lash'].map(count), [7, 5 + 9 + 4, 13, 2]);
  assert.equal(all(/(<path class="ak-lid" transform-origin="0 -18" opacity="0" )/g).length, 2, 'without motion no lid is seen');
  const breathing = ['tc-hair-back', 'tc-head', 'tc-face', 'tc-lids', 'tc-hair-front', 'tc-headset'];
  for (const name of breathing) assert.ok(layer(name).startsWith(`class="${name}">${BREATH}`), name);
});

test('the hair swings, the head breathes and she blinks, all of it in one block of the style sheet', () => {
  const css = readFileSync(new URL('../nightdesk/style.css', import.meta.url), 'utf8');
  const [, block] = /\n\/\* Akane, start \*\/\n(.*?)\n\/\* Akane, end \*\//s.exec(css);
  const [rules, frames] = block.split('\n}\n');
  assert.match(rules, /@media screen and \(prefers-reduced-motion: no-preference\) \{/);
  assert.doesNotMatch(css.replace(block, ''), /\bak-/);
  const locks = [...rules.matchAll(/\.ak-lock:nth-child\(\d\) \{ animation-duration: ([\d.]+)s; animation-delay: (-?[\d.]+)s; \}/g)].map(([, ...times]) => times.map(Number));
  assert.equal(locks.length, 9);
  assert.equal(new Set(locks.map(([duration]) => duration)).size, 9, 'no two swing alike');
  for (const [duration, delay] of locks) assert.ok(duration >= 2.6 && duration <= 4.4 && delay < 0);
  for (const [, swing] of rules.matchAll(/--swing: ([\d.]+)deg/g)) assert.ok(swing >= 1.5 && swing <= 3);
  assert.match(rules, /\.ak-head \{ animation: ak-breathe 5s /);
  for (const part of ['lash', 'lid']) assert.match(rules, new RegExp(`\\.ak-${part} \\{ animation: ak-${part} 4\\.6s `));
  assert.match(frames, /@keyframes ak-breathe \{ 50% \{ transform: translateY\(-3px\) rotate\(1deg\); \} \}/);
});

test('the controller is small, always the same, and every number in it is a number', () => {
  assert.ok(Buffer.byteLength(svg) <= 45 * 1024, `${Buffer.byteLength(svg)} bytes`);
  assert.equal(String(drawController()), svg);
  assert.doesNotMatch(svg, /NaN|undefined|Infinity|null|\[object/);
});
