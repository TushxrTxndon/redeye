import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { countFacts, createAnnouncer, readAnnouncement } from '../src/announcer.mjs';
import { ProviderUnavailable } from '../src/tirion.mjs';

const RESULTS = [
  { number: 12, status: 'landed', title: 'Add\nsums', why: 'x'.repeat(500) },
  { number: 15, status: 'diverted', title: 'Dates', why: 'It broke 3 tests.' },
];
const facts = countFacts(RESULTS);
const answer = (headline, handover = 'All is well.') => JSON.stringify({ headline, handover });

test('the facts are counts, numbers and short texts', () => {
  assert.deepEqual([facts.flights, facts.statuses.landed, facts.statuses.holding], [2, 1, 0]);
  assert.deepEqual(Object.keys(facts.pullRequests[0]), ['number', 'status', 'title', 'why']);
  assert.deepEqual([facts.pullRequests[0].title, facts.pullRequests[0].why.length], ['Add sums', 240]);
});

test('a text is kept only when it is short and its numbers are facts', () => {
  const headline = (text) => readAnnouncement(answer(text), facts).headline;
  assert.equal(headline('1 of 2 landed.\nPR 15 needs you: it broke three tests.'), '1 of 2 landed. PR 15 needs you: it broke three tests.');
  for (const text of ['4 PRs landed.', 'Twelve and forty landed.', '1.5 PRs landed.', '100% landed.', '٤ landed.', 'PR 151 landed.', ' ', 'x'.repeat(141)]) {
    assert.equal(headline(text), null, text);
  }
  assert.equal(headline('x'.repeat(140)).length, 140);
  const handover = (words) => readAnnouncement(answer('Fine.', Array(words).fill('word').join(' ')), facts).handover;
  assert.deepEqual([handover(90) !== null, handover(91)], [true, null]);
});

test('a success that was none is refused', () => {
  const one = countFacts([{ number: 1, status: 'diverted', title: 'Dates', why: 'It broke 1 test.' }]);
  const lie = '1 draft is ready for review, all gates green.';
  assert.deepEqual(readAnnouncement(answer(lie, lie), one), { headline: null, handover: null });
  assert.equal(readAnnouncement(answer('PR 12 was merged.'), facts).headline, null);
  assert.equal(readAnnouncement(answer('PR 12 is repaired and its gate passed.'), facts).headline, 'PR 12 is repaired and its gate passed.');
});

test('the facts name the cause of a ground stop, and count a pull request that flew twice once', () => {
  const held = (number) => ({ number, status: 'holding', failedChecks: ['a'], notes: ['Python 3.8 was not found.'] });
  const { flights, statuses, groundStops } = countFacts([{ number: 1, status: 'landed' }, held(1), held(2)]);
  assert.deepEqual([flights, statuses.landed, statuses.holding], [2, 0, 2]);
  assert.deepEqual(groundStops, [{ heldFlights: 2, cause: 'Python 3.8 was not found.' }]);
});

test('one bad text does not take the other with it, and a wrong form is silence', () => {
  assert.deepEqual(readAnnouncement(answer('9 landed.', 'PR 12 landed.'), facts), { headline: null, handover: 'PR 12 landed.' });
  for (const text of ['', 'Good morning!', '{"headline": "Fine."}', '{"headline": 1, "handover": "Fine."}', '{"headline": "Fine.", "handover": null}']) {
    assert.deepEqual(readAnnouncement(text, facts), { headline: null, handover: null }, text);
  }
});

function setup(t, generate) {
  const shiftDir = mkdtempSync(join(tmpdir(), 'redeye announcer '));
  t.after(() => rmSync(shiftDir, { recursive: true, force: true, maxRetries: 5 }));
  const events = [];
  const asked = [];
  const thinker = {
    id: 'tirion',
    supports: ['text'],
    async generate({ messages }) {
      asked.push(messages.at(-1).content);
      return { content: generate(), usage: { inputTokens: 1, outputTokens: 1 } };
    },
  };
  // A new one each time, as after a restart.
  const announce = (results) => createAnnouncer({ shiftDir, thinker, log: (...event) => events.push(event) })(results);
  return { shiftDir, asked, events, announce };
}

test('the same facts are announced once, other facts again', async (t) => {
  const { asked, announce } = setup(t, () => answer('PR 12 landed.'));
  const words = { headline: 'PR 12 landed.', handover: 'All is well.' };
  assert.deepEqual([await announce(RESULTS), await announce(RESULTS)], [words, words]);
  assert.equal(asked.length, 1);
  await announce(RESULTS.slice(0, 1));
  assert.equal(asked.length, 2);
});

test('a model that is out of reach, or a folder that cannot be used, is silence', async (t) => {
  const silence = { headline: null, handover: null };
  const away = setup(t, () => { throw new ProviderUnavailable('usage limit'); });
  assert.deepEqual([await away.announce(RESULTS), await away.announce(RESULTS)], [silence, silence]);
  assert.deepEqual([away.asked.length, away.events[0][1]], [1, 'no-answer']);

  const stuck = setup(t, () => answer('Fine.'));
  const blocked = join(stuck.shiftDir, 'file');
  writeFileSync(blocked, '');
  const events = [];
  const announce = createAnnouncer({ shiftDir: blocked, thinker: { id: 'tirion', supports: ['text'], generate: async () => ({ content: '' }) }, log: (...event) => events.push(event) });
  assert.deepEqual(await announce(RESULTS), silence);
  assert.equal(events.at(-1)[1], 'failed');
});
