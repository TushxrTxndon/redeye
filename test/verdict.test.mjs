import { test } from 'node:test';
import assert from 'node:assert/strict';
import { judge, proves } from '../src/verdict.mjs';

const run = (failed = [], ran = 5, error = null) => ({ ran, failed, error });
const broken = run([], 0, 'no tests reported');

const check = (input, verdict, failures = []) => {
  const actual = judge({ rerun: null, base: null, ...input });
  assert.equal(actual.verdict, verdict);
  assert.deepEqual(actual.failures, failures);
  assert.ok(actual.why);
};

test('a head that cannot run or passes is decided without other runs', () => {
  check({ head: broken }, 'cannot-run');
  check({ head: run() }, 'green');
});

test('a failing head needs a usable rerun', () => {
  check({ head: run(['a']) }, 'cannot-run');
  check({ head: run(['a']), rerun: broken, base: run() }, 'cannot-run');
});

test('no failure in both runs is flaky, even without a base', () => {
  check({ head: run(['b']), rerun: run(['a']) }, 'flaky', ['a', 'b']);
  check({ head: run(['a']), rerun: run() }, 'flaky', ['a']);
});

test('failures are listed by code unit, whatever the locale', () => {
  check({ head: run(['é', 'a', 'a9']), rerun: run(['Z', 'a10']) }, 'flaky', ['Z', 'a', 'a10', 'a9', 'é']);
});

test('stable failures need a usable base to be blamed', () => {
  check({ head: run(['a']), rerun: run(['a']) }, 'cannot-run');
  check({ head: run(['a']), rerun: run(['a']), base: broken }, 'cannot-run');
});

test('pr-fault lists only the new stable failures', () => {
  const head = run(['flaky', 'new', 'old']);
  check({ head, rerun: run(['new', 'old']), base: run(['old']) }, 'pr-fault', ['new']);
});

test('stable failures that all fail on the base are inherited', () => {
  const head = run(['a', 'b']);
  check({ head, rerun: run(['a', 'b']), base: run(['a', 'b', 'c']) }, 'inherited', ['a', 'b']);
});

test('a repair that removes the target and runs as many tests is proven', () => {
  const actual = proves({ before: run(['a', 'old']), after: run(['old']), target: ['a'] });
  assert.deepEqual(actual, { ok: true, reasons: [] });
});

test('a repair is rejected for each way it can fall short', () => {
  const before = run(['a']);
  const cases = [run(['a']), run(['b']), run([], 4), broken];
  for (const after of cases) {
    const actual = proves({ before, after, target: ['a'] });
    assert.equal(actual.ok, false);
    assert.equal(actual.reasons.length, 1);
  }
  assert.equal(proves({ before, after: run(['a', 'b'], 4), target: ['a'] }).reasons.length, 3);
});

test('nothing is proven against a head run that could not be used', () => {
  assert.equal(proves({ before: broken, after: run(), target: [] }).ok, false);
});
