import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { ART_FOLDER, drawArt, drawPlane, drawWord, writeArt } from '../nightdesk/art.mjs';

const SIZES = {
  'banner.svg': [1280, 480], 'act-1.svg': [1280, 150], 'act-2.svg': [1280, 150], 'act-3.svg': [1280, 150], 'act-4.svg': [1280, 150], 'planes.svg': [900, 160],
};
const NAMES = Object.keys(SIZES);
const files = new Map(drawArt());
const eachFile = (check) => NAMES.forEach((name) => check(files.get(name), name));

const ATTRIBUTES = /^(?:\s+[\w:-]+="[^"<]*")*\s*$/;

/** Reads the tags of a file and fails on the first one that an XML parser would refuse. */
function assertWellFormed(text, name) {
  const open = [];
  let last = 0;
  for (const { 0: tag, 1: close, 2: element, 3: rest, 4: self, index } of text.matchAll(/<(\/?)([a-zA-Z][\w-]*)([^<>]*?)(\/?)>/g)) {
    assert.doesNotMatch(text.slice(last, index), /[<>]/, `${name}: a loose bracket before ${tag}`);
    last = index + tag.length;
    if (close) {
      assert.equal(open.pop(), element, `${name}: ${tag} closes another element`);
      continue;
    }
    assert.match(rest, ATTRIBUTES, `${name}: ${tag}`);
    const keys = [...rest.matchAll(/([\w:-]+)="/g)].map(([, key]) => key);
    assert.equal(new Set(keys).size, keys.length, `${name}: an attribute stands twice in ${tag}`);
    if (!self) open.push(element);
  }
  assert.deepEqual(open, [], name);
  assert.equal(text.slice(last), '\n', name);
  assert.doesNotMatch(text, /&(?!(?:amp|lt|gt|quot|#\d+);)/, name);
}

test('the files in docs/art are what the script draws, byte for byte', () => {
  const folder = mkdtempSync(join(tmpdir(), 'redeye art '));
  try {
    writeArt(folder);
    assert.deepEqual(readdirSync(folder).toSorted(), NAMES.toSorted());
    assert.deepEqual(readdirSync(ART_FOLDER).toSorted(), NAMES.toSorted());
    for (const name of NAMES) assert.ok(readFileSync(join(folder, name)).equals(readFileSync(join(ART_FOLDER, name))), `${name} is old: npm run art`);
  } finally {
    rmSync(folder, { recursive: true, force: true, maxRetries: 5 });
  }
});

test('each picture is well formed, has its size and is below 120 KB', () => {
  eachFile((text, name) => {
    const [width, height] = SIZES[name];
    assertWellFormed(text, name);
    assert.ok(text.startsWith(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-label="`), name);
    assert.ok(Buffer.byteLength(text) < 120 * 1024, name);
    assert.doesNotMatch(text, /undefined|NaN|\[object/, name);
  });
});

test('no picture holds a script, a link, a font, a raster image or an outside address', () => {
  eachFile((text, name) => {
    assert.doesNotMatch(text, /<(?:script|a|image|use|foreignObject|text|iframe)\b/i, name);
    assert.doesNotMatch(text, /\s(?:on\w+|(?:xlink:)?href|src|style)=|@import|@font-face|javascript:|data:/i, name);
    assert.doesNotMatch(text.replaceAll('xmlns="http://www.w3.org/2000/svg"', ''), /\/\//, name);
    for (const [, target] of text.matchAll(/url\(([^)]*)\)/g)) assert.match(target, /^#[\w-]+$/, name);
  });
});

test('every id stands once, and every reference has its target', () => {
  eachFile((text, name) => {
    const ids = [...text.matchAll(/\sid="([^"]+)"/g)].map(([, id]) => id);
    assert.equal(new Set(ids).size, ids.length, name);
    for (const [, id] of text.matchAll(/url\(#([\w-]+)\)/g)) assert.ok(ids.includes(id), `${name}: ${id}`);
  });
});

test('nothing moves for a reader who wants no motion', () => {
  eachFile((text, name) => {
    const style = text.match(/<style>([\s\S]*?)<\/style>/)[1];
    const [still, moving, ...others] = style.split('@media (prefers-reduced-motion:no-preference){');
    assert.equal(others.length, 0, name);
    assert.doesNotMatch(still, /animation|transition|@keyframes/, name);
    assert.match(moving, /blink 6s/, name);
    assert.doesNotMatch(text, /<(?:animate|set)/, name);
  });
});

test('the banner shows the eyes, the controller, three planes and the logo on a white sheet', () => {
  const banner = files.get('banner.svg');
  for (const part of ['class="eyes"', 'class="controller"', 'class="kana"', 'class="wordmark"']) assert.equal(banner.split(part).length, 2, part);
  assert.equal(banner.split('class="bob"').length, 4);
  assert.match(banner, /<style>[^@]*\.zzz\{opacity:0\}[^@]*@media[\s\S]*<g class="zzz"/, 'no sleeping letters over open eyes');
  assert.match(banner, /<rect [^>]*width="1275" height="475" fill="#ffffff" stroke="#10162b"/);
});

test('the four strips and the three planes each have a face of their own', () => {
  assert.equal(new Set(NAMES.map((name) => files.get(name))).size, NAMES.length);
  const planes = ['asleep', 'smiling', 'awake'].map((mood) => String(drawPlane(mood, { x: 0, y: 0, size: 1 })));
  assert.equal(new Set(planes).size, 3);
  for (const plane of planes) assert.match(plane, /translate\(0 0\) scale\(1\)/);
});

test('a word is drawn from shapes, one for each letter of each layer', () => {
  const word = String(drawWord('REDEYE', { x: 1, y: 2, size: 1 }));
  assert.equal(word.match(/fill-rule="evenodd"/g).length, 18);
  assert.equal(word.match(/clip-rule="evenodd"/g).length, 6);
  assert.doesNotMatch(word, /undefined/);
});
