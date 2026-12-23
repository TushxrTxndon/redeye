import assert from 'node:assert/strict';
import { test } from 'node:test';
import { inOneLine, tellGate, tellReasons, tellSonar } from '../nightdesk/sonar.mjs';
import { brokenOf } from '../nightdesk/words.mjs';
import { describeCondition, describeIssue, nameSome } from '../src/orders.mjs';

const RATING = { metric: 'new_security_rating', actual: '5', threshold: '1', comparator: 'GT' };
const COVERAGE = { metric: 'new_coverage', actual: '0.0', threshold: '80', comparator: 'LT' };
const issue = (line) => ({ path: 'recipes/arrow/Dockerfile', line, rule: 'docker:S8541', message: 'Omitting "--only-binary :all:", as here, is a risk. Make sure it is safe.' });
const wordsOf = (metric, actual, threshold, comparator) => tellGate({ state: 'failed', conditions: [{ metric, actual, threshold, comparator }] }).text;

test('conditions become sentences, and the record keeps its own words', () => {
  const { text, record } = tellGate({ state: 'failed', conditions: [RATING, COVERAGE] });
  assert.equal(text, 'SonarQube refused it: the new code has a security rating of E and A is required; 0% of the new lines are tested and 80% are required.');
  assert.equal(record, 'new_security_rating is 5, the threshold is 1; new_coverage is 0.0, the threshold is 80.');
  assert.match(tellGate({ state: 'passed', conditions: [] }).text, /passed/);
  assert.equal(tellGate(null).ran, false);
});

test('the usual metrics are known, and any other is shown as it is', () => {
  assert.match(wordsOf('new_reliability_rating', '3', '2'), /reliability rating of C and at least B is required/);
  assert.match(wordsOf('sqale_rating', '2', '1'), /the code has a maintainability rating of B/);
  assert.match(wordsOf('new_duplicated_lines_density', '7.456', '3', 'GT'), /7\.46% of the new lines are duplicated and at most 3% are allowed/);
  assert.match(wordsOf('new_security_hotspots_reviewed', '50', '100', 'LT'), /50% of the new security hotspots are reviewed and 100% are required/);
  assert.match(wordsOf('new_violations', '1', '0', 'GT'), /has 1 issue and none is allowed/);
  assert.match(wordsOf('bugs', '4', '1', 'GT'), /has 4 bugs and at most 1 is allowed/);
  assert.match(wordsOf('new_coverage', '79.999', '80', 'LT'), /79\.999%/, 'a missed threshold never looks met');
  for (const odd of [['new_moon', '1', '2'], ['new_coverage', 'much', '80'], ['new_security_rating', '9', '1'], ['new_coverage', '90', '80', 'GT']]) {
    assert.ok(wordsOf(...odd).includes(`${odd[0]} is ${odd[1]}, the threshold is ${odd[2]}`), odd[0]);
  }
});

test('a reason as Redeye writes it is told in words, with three findings at most', () => {
  const said = (issues) => `The tests pass here. The SonarQube gate fails too: ${nameSome([describeCondition(RATING), describeCondition(COVERAGE), ...issues.map(describeIssue)], 3)}`;
  const { text, findings } = tellSonar(said([issue(9), issue(12), issue(20)]));
  assert.equal(text, 'The tests pass here. SonarQube refused it: the new code has a security rating of E and A is required; 0% of the new lines are tested and 80% are required.');
  assert.equal(findings.length, 2);
  assert.match(findings[0], /^recipes\/arrow\/Dockerfile, line 9: docker:S8541, Omitting .*safe\.$/);
  assert.equal(findings[1], 'and 2 more');
  assert.match(inOneLine({ text, findings }), /required\. recipes.*and 2 more\.$/);
});

test('the reasons of a refusal are one sentence and a short list', () => {
  const reasons = ['The SonarQube gate failed.', describeCondition(COVERAGE), ...[1, 2, 3, 4, 5].map((line) => describeIssue(issue(line)))];
  const told = tellReasons(reasons);
  assert.deepEqual(told.reasons, ['SonarQube refused it: 0% of the new lines are tested and 80% are required.']);
  assert.equal(told.findings.length, 4);
  assert.equal(told.findings.at(-1), 'and 2 more');
});

test('a text that is not about SonarQube stays as it is', () => {
  for (const text of ['test/a.mjs: protected path', 'a > b passes on the base and failed twice here.', '']) assert.deepEqual(tellSonar(text), { text, findings: [] });
  assert.deepEqual(tellReasons(['test/a.mjs: protected path']), { reasons: ['test/a.mjs: protected path'], findings: [], isSonar: false });
  assert.deepEqual(tellReasons(undefined).reasons, []);
});

test('hostile input takes no long time', () => {
  const start = performance.now();
  for (const part of ['a_', 'a:', ', ', 'x is 1, the threshold is ', 'a b:c ']) tellSonar(`The SonarQube gate failed: ${part.repeat(20_000)}`);
  assert.ok(performance.now() - start < 2000);
});

test('what was broken is said as a sentence', () => {
  assert.equal(brokenOf({ failures: ['prices > rounds half up'] }), 'The test that failed: rounds half up.');
  assert.equal(brokenOf({ failures: ['a > b', 'c'] }), '2 tests failed, the first: b.');
  assert.equal(brokenOf({ failures: [], failedChecks: ['lint', 'unit'] }), '2 checks were red, the first: lint.');
  assert.equal(brokenOf({}), '');
});
