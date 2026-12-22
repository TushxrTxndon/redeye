import { test } from 'node:test';
import assert from 'node:assert/strict';
import { judge, proves } from '../src/verdict.mjs';

const run = (failed = [], ran = 5, error = null) => ({ ran, failed, passed: [], error });
const suite = (passed, failed = []) => ({ ran: passed.length + failed.length, failed, passed, error: null });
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

test('the blame names the first test and says whether the base has it', () => {
  const why = (failed, passed) => judge({ head: run(failed), rerun: run(failed), base: suite(passed) }).why;
  assert.equal(why(['cart.total'], ['cart.total']), 'cart.total passes on the base and failed twice here.');
  assert.equal(why(['a', 'b', 'c'], ['a', 'b', 'c']), 'a and 2 more pass on the base and failed twice here.');
  assert.equal(why(['a'], []), 'a is new in this pull request and failed twice.');
  assert.equal(why(['a', 'b', 'c'], ['b']), 'b passes on the base and failed twice here. a and 1 more are new in this pull request and failed twice.');
  check({ head: run(['a']), rerun: run(['a']), base: suite([]) }, 'pr-fault', ['a']);
});

for (const [title, before, after, baseFailed, expected] of [
  ['the target passes and the rest is as before', suite(['C'], ['A']), suite(['A', 'C']), [], { ok: true, reasons: [], stillRed: [] }],
  ['the target is gone', suite(['C'], ['A']), suite(['C', 'D']), [], { ok: false, reasons: ['Did not run after the repair: A.'], stillRed: [] }],
  ['a test that passed is gone', suite(['C'], ['A']), suite(['A', 'D']), [], { ok: false, reasons: ['No longer runs: C.'], stillRed: [] }],
  ['another red test is gone', suite([], ['A', 'B']), suite(['A', 'D']), ['B'], { ok: false, reasons: ['No longer runs: B.'], stillRed: [] }],
  ['a test is still red, and red on the base', suite([], ['A', 'B']), suite(['A'], ['B']), ['B'], { ok: true, reasons: [], stillRed: ['B'] }],
  [
    'a test is still red, and not on the base', suite([], ['A', 'B']), suite(['A'], ['B']), [],
    { ok: false, reasons: ['Red before and after, but not on the base: B.'], stillRed: [] },
  ],
]) {
  test(`a repair after which ${title} is ${expected.ok ? 'proven' : 'refused'}`, () => {
    assert.deepEqual(proves({ before, after, target: ['A'], baseFailed }), expected);
  });
}

test('a long list of names in a reason is cut', () => {
  const ids = Array.from({ length: 1904 }, (_, i) => `t${i}`);
  const { reasons } = proves({ before: suite(ids, ['A']), after: suite(['A']), target: ['A'], baseFailed: [] });
  assert.deepEqual(reasons, ['No longer runs: t0, t1, t2, t3, t4 and 1899 more.']);
});

test('a repair is rejected for each way it can fall short', () => {
  const before = { ...run(['a']), passed: ['b'] };
  const cases = [
    { ...run(['a']), passed: ['b'] }, { ...run(['b']), passed: ['a'] }, { ...run([], 4), passed: ['a', 'b'] }, broken,
  ];
  for (const after of cases) {
    const actual = proves({ before, after, target: ['a'], baseFailed: [] });
    assert.equal(actual.ok, false);
    assert.equal(actual.reasons.length, 1);
  }
  assert.equal(proves({ before, after: run(['a', 'b'], 4), target: ['a'], baseFailed: [] }).reasons.length, 3);
});

test('nothing is proven against a head run that could not be used', () => {
  assert.equal(proves({ before: broken, after: run(), target: [], baseFailed: [] }).ok, false);
});
