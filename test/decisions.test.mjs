import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { groundStops } from '../src/decisions.mjs';

const OLD_TIP = 'b'.repeat(40);
const NEW_TIP = 'd'.repeat(40);
const missing = (version) => `The version '${version}' with architecture 'x64' was not found for Ubuntu 26.04.`;

const result = (number, extra = {}) => ({
  number, status: 'holding', failures: [], failedChecks: ['Python 3.8', 'Python 3.9'], base: OLD_TIP,
  notes: [missing('3.8'), missing('3.9')], ...extra,
});

/** The same tests for the small night below and for the recorded one. `load` runs inside each, so a lost file fails only those. */
function tellsOneCause(name, load) {
  test(`${name}: 22 pull requests held by one cause are one ground stop`, () => {
    const [stop, ...others] = groundStops(load());
    assert.equal(others.length, 0);
    assert.equal(stop.flights.length, 22);
    assert.match(stop.cause, /not found for Ubuntu 26\.04/);
  });

  test(`${name}: the group holds when the base branch moves during the night`, () => {
    const moved = load().map((flight, i) => (i % 2 ? { ...flight, base: NEW_TIP } : flight));
    assert.equal(groundStops(moved).length, 1);
  });

  test(`${name}: a held pull request without a note still belongs to a group, with no cause`, () => {
    assert.equal(groundStops(load().map((flight) => ({ ...flight, notes: [] })))[0].cause, null);
  });
}

tellsOneCause('sample', () => [
  ...Array.from({ length: 22 }, (_, i) => result(i + 1)),
  ...['diverted', 'turbulence', 'landed', 'cleared', 'rebooked'].map((status, i) => result(i + 23, { status })),
]);
tellsOneCause('recorded', () => JSON.parse(readFileSync(new URL('fixtures/arrow-night.json', import.meta.url), 'utf8')).results);

test('a ground stop names the checks, the pull requests and every base it was seen on', () => {
  assert.deepEqual(groundStops([result(4), result(9, { base: NEW_TIP }), result(5)]), [{
    cause: missing('3.8'), noun: 'check', names: ['Python 3.8', 'Python 3.9'], flights: [4, 9, 5], bases: [OLD_TIP, NEW_TIP],
  }]);
});

test('the order of names and notes does not split a group, and a pull request that flew twice counts once', () => {
  const turned = { failedChecks: ['Python 3.9', 'Python 3.8'], notes: [missing('3.9'), missing('3.8')] };
  const stops = groundStops([result(1), result(2, turned), result(2, { base: NEW_TIP })]);
  assert.deepEqual(stops.map(({ flights }) => flights), [[1, 2]]);
});

test('other names or another cause are another ground stop, and the biggest comes first', () => {
  const stops = groundStops([
    result(1, { failedChecks: ['lint'] }), result(2, { notes: ['No space left on device'] }), result(3, { notes: [] }), result(4), result(5),
  ]);
  assert.deepEqual(stops.map(({ flights }) => flights), [[4, 5], [1], [2], [3]]);
  assert.deepEqual(stops.map(({ cause }) => cause), [missing('3.8'), missing('3.8'), 'No space left on device', null]);
});

test('tests that fail on the base are named as tests, not as the checks they turned red', () => {
  const [stop] = groundStops([result(1, { failures: ['db > connects'], notes: [] })]);
  assert.deepEqual([stop.noun, stop.names, stop.cause], ['test', ['db > connects'], null]);
});

test('a result that an older Redeye saved, without notes or a base, is still counted', () => {
  assert.deepEqual(groundStops([{ number: 1, status: 'holding' }]), [{ cause: null, noun: 'check', names: [], flights: [1], bases: [] }]);
});

test('a night without a held pull request has no ground stop', () => {
  assert.deepEqual(groundStops([]), []);
  assert.deepEqual(groundStops([result(1, { status: 'landed' })]), []);
});
