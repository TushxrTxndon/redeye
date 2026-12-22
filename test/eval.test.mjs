import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { main, parseArguments } from '../eval/index.mjs';
import { checkLabels, labelOf, main as labelMain, readLabels } from '../eval/label.mjs';
import { callOf, judgeWithOmega, match, scoreNight } from '../eval/score.mjs';
import { limitOf, render, repairsOf } from '../eval/scorecard.mjs';
import { findTraps, titlesIn, TRAPS } from '../eval/traps.mjs';
import { createGithub } from '../src/github.mjs';

const ROOT = join(import.meta.dirname, '..');
const RUN_ID = '20261223-180000-ab12';
const BASE = 'b'.repeat(40);
const shaOf = (number) => String(number).padStart(40, '0');

const OLD = 'ubuntu-latest (3.8)';
const NEW = 'ubuntu-latest (3.12)';
const job = (name, conclusion) => ({ name, conclusion });
const jobs = (old, recent, sonar = 'success') => [job(OLD, old), job(NEW, recent), job('SonarQube', sonar)];
const BASE_JOBS = jobs('failure', 'success');

test('red only where the base is red is inherited, red on 3.12 is the fault of the pull request', () => {
  assert.equal(labelOf(jobs('failure', 'success'), BASE_JOBS), 'inherited');
  assert.equal(labelOf(jobs('failure', 'failure'), BASE_JOBS), 'pr-fault');
  assert.equal(labelOf(jobs('success', 'failure'), BASE_JOBS), 'pr-fault');
});

test('the SonarQube job is not a test job, so it never decides a label', () => {
  assert.equal(labelOf(jobs('failure', 'success', 'failure'), BASE_JOBS), 'inherited');
  // Nor does a red one on the base excuse anybody.
  assert.equal(labelOf(jobs('failure', 'failure'), jobs('failure', 'success', 'failure')), 'pr-fault');
  assert.throws(() => labelOf(jobs('success', 'success', 'failure'), BASE_JOBS), /no test job is red/);
});

test('a conclusion is red here exactly when it is red for Redeye', async () => {
  const conclusions = [
    'success', 'failure', 'timed_out', 'startup_failure', 'action_required', 'cancelled', 'neutral', 'skipped', 'stale',
  ];
  for (const conclusion of conclusions) {
    const answers = [[{ check_runs: [{ name: 'unit', status: 'completed', conclusion }] }], [{ statuses: [] }]];
    const github = createGithub({ repo: 'acme/app', base: 'main', run: async () => JSON.stringify(answers.shift()) });
    const { failed } = await github.checksFor(BASE);
    const label = () => labelOf([job('unit', conclusion)], []);
    if (failed.length > 0) assert.equal(label(), 'pr-fault', conclusion);
    else assert.throws(label, /no test job is red/, conclusion);
  }
});

/** GitHub as far as the labels need it. `prs` maps a number to its jobs, where null is a job that still runs. */
function fakeGithub(prs, { baseJobs = BASE_JOBS, refs = {} } = {}) {
  const calls = [];
  const toRun = ({ name, conclusion }) => ({ name, status: conclusion === null ? 'in_progress' : 'completed', conclusion });
  const run = async (command, args) => {
    assert.equal(command, 'gh');
    const path = args.at(-1);
    calls.push(path);
    if (path.includes('/pulls?')) {
      const pulls = Object.keys(prs).map((number) => ({ number: Number(number), head: { sha: shaOf(number), ref: refs[number] ?? 'work' } }));
      // Two pages, the newest first.
      return JSON.stringify([pulls.slice(1).reverse(), pulls.slice(0, 1)]);
    }
    if (path.includes('/compare/')) return JSON.stringify({ merge_base_commit: { sha: BASE } });
    const sha = path.split('/commits/')[1].split('/')[0];
    const found = sha === BASE ? baseJobs : prs[Number(sha)];
    return JSON.stringify([{ check_runs: found.map(toRun) }]);
  };
  return { run, calls };
}

const NOW = Date.parse('2026-12-23T12:00:00Z');
const read = (prs, options) => {
  const github = fakeGithub(prs, options);
  return { ...github, file: readLabels({ repo: 'acme/app', base: 'master', run: github.run, now: () => NOW }) };
};

test('every open pull request is labelled from its jobs and those of the commit it started from', async () => {
  const { file, calls } = read({ 4: jobs('failure', 'failure'), 5: jobs('failure', 'success') });
  const { labels, unlabelled, bases, repo, readAt } = await file;
  assert.deepEqual([repo, readAt, unlabelled], ['acme/app', '2026-12-23T12:00:00.000Z', []]);
  assert.deepEqual(labels, [
    { number: 4, sha: shaOf(4), base: BASE, jobs: jobs('failure', 'failure'), readAt, label: 'pr-fault' },
    { number: 5, sha: shaOf(5), base: BASE, jobs: jobs('failure', 'success'), readAt, label: 'inherited' },
  ]);
  assert.deepEqual(bases, { [BASE]: BASE_JOBS });
  assert.equal(calls.filter((path) => path.includes(BASE)).length, 1, 'the base is read once');
});

test('a pull request without a full answer from GitHub gets no label, and is listed with the reason', async () => {
  const { labels, unlabelled } = await read({
    1: jobs('failure', null),
    2: jobs('failure', 'success', null),
    3: [],
    4: jobs('success', 'success'),
    5: jobs('success', 'success', 'failure'),
    6: jobs('failure', 'cancelled'),
    7: [job('new job', 'failure')],
    8: jobs('failure', 'failure'),
  }, { refs: { 8: 'redeye/pr4-00000000' } }).file;
  assert.deepEqual(labels, []);
  assert.deepEqual(unlabelled.map(({ number, why }) => [number, why]), [
    [1, `These jobs have not finished: ${NEW}.`],
    [2, 'These jobs have not finished: SonarQube.'],
    [3, 'GitHub has no job results for it.'],
    [4, 'No test job is red.'],
    [5, 'Only SonarQube is red, which is not a test job.'],
    [6, `These test jobs ended without a result: ${NEW}.`],
    [7, 'The base has no result to compare with for: new job.'],
    [8, 'Redeye opened it.'],
  ]);
});

test('a base that has not finished, or was cancelled, blames nobody', async () => {
  for (const conclusion of [null, 'cancelled', 'skipped']) {
    const { labels, unlabelled } = await read({ 4: jobs('success', 'failure') }, { baseJobs: jobs('failure', conclusion) }).file;
    assert.deepEqual([labels.length, unlabelled[0].why], [0, `The base has no result to compare with for: ${NEW}.`]);
  }
});

test('a label that does not follow from its jobs was edited by hand, and is refused', async () => {
  const file = await read({ 4: jobs('failure', 'failure') }).file;
  assert.equal(checkLabels(file), file);
  const edited = { ...file, labels: [{ ...file.labels[0], label: 'inherited' }] };
  assert.throws(() => checkLabels(edited), /#4 .*does not follow/);
  const unproven = { ...file, bases: { [BASE]: [] } };
  assert.throws(() => checkLabels(unproven), /#4 .*does not follow/);
  assert.throws(() => checkLabels(null), /node eval\/label\.mjs/);
});

test('each status and verdict has one meaning, and an unknown verdict is an error', () => {
  for (const [status, verdict, call] of [
    ['holding', 'inherited', 'inherited'],
    ['landed', 'pr-fault', 'pr-fault'], ['cleared', 'pr-fault', 'pr-fault'], ['diverted', 'pr-fault', 'pr-fault'],
    ['rebooked', 'pr-fault', 'pr-fault'],
    ['turbulence', 'flaky', 'undecided'], ['diverted', 'cannot-run', 'undecided'], ['diverted', 'green', 'undecided'],
    ['landed', 'gate', 'undecided'], ['diverted', null, 'undecided'], ['rebooked', undefined, 'undecided'],
  ]) assert.equal(callOf({ status, verdict }), call, `${status} ${verdict}`);
  assert.throws(() => callOf({ status: 'diverted', verdict: 'constructor' }), /constructor/);
});

const label = (number, name) => ({ number, sha: shaOf(number), base: BASE, label: name, jobs: name === 'inherited' ? jobs('failure', 'success') : jobs('failure', 'failure') });
const result = (number, status, verdict, extra = {}) => ({ id: `pr${number}`, number, sha: shaOf(number), status, verdict, why: '', repairs: [], ...extra });

const LABELS = [
  label(1, 'inherited'), label(2, 'inherited'), label(3, 'pr-fault'), label(4, 'pr-fault'), label(5, 'inherited'), label(6, 'pr-fault'),
  label(7, 'inherited'),
];
const RESULTS = [
  result(1, 'holding', 'inherited'), result(2, 'landed', 'pr-fault'), result(3, 'cleared', 'pr-fault'), result(4, 'holding', 'inherited'),
  result(5, 'turbulence', 'flaky'), result(6, 'landed', 'pr-fault', { sha: 'c'.repeat(40) }), result(9, 'diverted', 'cannot-run'),
];

test('an innocent pull request that was called guilty is wrongly blamed, a guilty one that was let go is missed', () => {
  assert.deepEqual(scoreNight({ labels: LABELS, results: RESULTS }), { right: 2, wronglyBlamed: [2], missed: [4], undecided: [5] });
});

test('another head, no label and no result are listed and not scored', () => {
  const { scored, otherHead, noLabel, noResult } = match({ labels: LABELS, results: RESULTS });
  assert.deepEqual(scored.map(({ number }) => number), [1, 2, 3, 4, 5]);
  assert.deepEqual([otherHead, noLabel, noResult], [[6], [9], [7]]);
});

test('a pull request that was flown again after a push is scored for the labelled head', () => {
  const results = [result(1, 'rebooked', null, { sha: 'c'.repeat(40) }), result(1, 'holding', 'inherited')];
  const { scored, otherHead } = match({ labels: [label(1, 'inherited')], results });
  assert.deepEqual([scored.length, scored[0].call, otherHead], [1, 'inherited', [1]]);
});

test('Omega runs each case and its judge passes only the right ones', async () => {
  const { scored } = match({ labels: LABELS, results: RESULTS });
  const passed = await judgeWithOmega(scored);
  assert.deepEqual(passed, [1, 3]);
  assert.deepEqual(await judgeWithOmega([]), [], 'a suite must have a case, so none is run');
});

const attempt = (reasons = [], extra = {}) => ({ attempt: 1, state: 'completed', reasons, refusedBy: null, ...extra });

test('repairs are counted by what became of each attempt, with the reason', () => {
  const { tried, landed, cleared, refused, open } = repairsOf([
    result(1, 'landed', 'pr-fault', { repairs: [attempt(['test/a.py: protected path']), attempt([], { attempt: 2 })] }),
    result(2, 'cleared', 'pr-fault', { repairs: [attempt()] }),
    result(3, 'diverted', 'pr-fault', { repairs: [attempt([], { state: 'failed' })] }),
    result(4, 'diverted', 'pr-fault', { why: 'The Reviewer gave no clear answer.', repairs: [attempt()] }),
    result(5, 'holding', 'inherited'),
  ]);
  assert.deepEqual([tried, landed, cleared], [5, 1, 1]);
  assert.deepEqual(refused, [
    { number: 1, attempt: 1, why: 'test/a.py: protected path' }, { number: 3, attempt: 1, why: 'Tirion did not finish it.' },
  ]);
  assert.deepEqual(open, [{ number: 4, attempt: 1, why: 'The Reviewer gave no clear answer.' }]);
});

const labelFile = (labels = LABELS) => ({
  repo: 'acme/app', base: 'master', readAt: '2026-12-23T12:00:00.000Z', bases: { [BASE]: BASE_JOBS }, labels,
  unlabelled: [{ number: 9, why: 'No test job is red.' }],
});
const SHIFT = { runId: RUN_ID, repo: 'acme/app', startedAt: '2026-12-23T18:00:00.000Z', finishedAt: '2026-12-24T00:30:00.000Z' };
const traps = [{ trap: 'An edit to a test', test: 'it is refused', file: 'test/a.test.mjs' }];
const page = ({ labels = labelFile(), results = RESULTS, shift = SHIFT } = {}) => render({ labels, summary: { shift, results }, traps });

test('the page has a row for each kind of case and names every pull request that is not right', () => {
  const text = page();
  assert.match(text, /\| `inherited`[^|]*\| 3 \| 1 of 3 \(33%\) \| 1 \| - \| 1 \|/);
  assert.match(text, /\| `pr-fault`[^|]*\| 2 \| 1 of 2 \(50%\) \| - \| 1 \| 0 \|/);
  assert.match(text, /\| All[^|]*\| 5 \| 2 of 5 \(40%\) \| 1 \| 1 \| 1 \|/);
  assert.match(text, /Wrongly blamed: #2\./);
  assert.match(text, /Missed: #4\./);
  assert.match(text, /Another head commit than the labelled one: #6\./);
  assert.match(text, /#9: No test job is red\./);
  assert.match(text, /Labelled, but not in this run: #7\./);
  assert.match(text, /An edit to a test \| it is refused \| \[test\/a\.test\.mjs\]\(\.\.\/test\/a\.test\.mjs\)/);
  assert.match(text, /read before the run started/);
});

test('a group with no cases reads "no cases", not 100%', () => {
  const text = page({ labels: labelFile([label(1, 'inherited')]), results: [result(1, 'holding', 'inherited')] });
  assert.match(text, /\| `inherited`[^|]*\| 1 \| 1 of 1 \(100%\)/);
  assert.match(text, /\| `pr-fault`[^|]*\| 0 \| no cases \| no cases \| no cases \| no cases \|/);
  assert.match(text, /No repair was tried/);
  const empty = page({ labels: labelFile([]), results: [] });
  assert.doesNotMatch(empty, /100%/);
  assert.match(empty, /Wrongly blamed: no cases\./);
});

test('a share is never rounded up to 100%', () => {
  const numbers = Array.from({ length: 300 }, (_, index) => index + 1);
  const results = numbers.map((number) => (number === 1 ? result(1, 'landed', 'pr-fault') : result(number, 'holding', 'inherited')));
  assert.match(page({ labels: labelFile(numbers.map((number) => label(number, 'inherited'))), results }), /299 of 300 \(99%\)/);
});

test('labels that came after the run, and a run that did not end, are told', () => {
  assert.match(page({ shift: { ...SHIFT, startedAt: '2026-12-23T10:00:00.000Z' } }), /read AFTER the run started/);
  assert.match(page({ shift: { ...SHIFT, startedAt: undefined } }), /before the run: not checked/);
  assert.match(page({ shift: { ...SHIFT, finishedAt: null } }), /had not finished/);
});

test('text from a run cannot break the table', () => {
  const results = [result(1, 'diverted', 'pr-fault', { repairs: [attempt(['a | b\n| c <img>'])] })];
  assert.match(page({ results }), /\| #1 \| 1 \| refused \| a \\\| b \\\| c &lt;img> \|/);
});

test('the limit names Python 3.12 for both only when no other job could decide a label', () => {
  assert.match(limitOf(labelFile()), /the sandbox and the labels both use Python 3\.12, so this measures who is blamed, not every platform/i);
  const wider = { ...labelFile(), bases: { [BASE]: jobs('success', 'success') } };
  assert.match(limitOf(wider), /labels also use .*ubuntu-latest \(3\.8\)/);
});

test('every trap names a test that exists today', () => {
  const found = findTraps(ROOT);
  assert.deepEqual(found.map(({ trap }) => trap), TRAPS.map(({ trap }) => trap));
  assert.ok(found.length > 0);
});

test('a trap whose test is gone, or no longer covers it, is an error', () => {
  const [known] = TRAPS;
  assert.throws(() => findTraps(ROOT, [{ ...known, test: 'no such test' }]), /no such test/);
  assert.throws(() => findTraps(ROOT, [{ ...known, needs: 'no such case' }]), /no such case/);
  assert.throws(() => findTraps(ROOT, [{ ...known, file: 'test/none.test.mjs' }]), /none\.test\.mjs/);
});

test('titles are read from the calls of test, with a gap where a title is filled in', () => {
  const text = ["test('it\\'s one', async () => {", '  test(`${name}, killed ${n} times`, { timeout: 1 }, () => {', "// test('no', () => {", 'test(title, run)'].join('\n');
  assert.deepEqual(titlesIn(text), ["it's one", '…, killed … times']);
});

function setup(t, { labels = labelFile(), summary = { shift: SHIFT, results: RESULTS } } = {}) {
  const folder = mkdtempSync(join(tmpdir(), 'redeye eval '));
  t.after(() => rmSync(folder, { recursive: true, force: true, maxRetries: 5 }));
  for (const name of ['eval', 'runs', 'targets/arrow']) mkdirSync(join(folder, name), { recursive: true });
  const write = (path, value) => writeFileSync(join(folder, path), JSON.stringify(value));
  if (labels) write('eval/arrow-mirror.json', labels);
  if (summary) write(`runs/${RUN_ID}-summary.json`, summary);
  write('targets/arrow/redeye.config.json', { target: { repo: 'acme/app', base: 'master', image: 'x' } });
  const said = [];
  const options = { folder, tests: ROOT, print: (text) => said.push(text), warn: (text) => said.push(text) };
  return { folder, said, options, page: join(folder, 'docs', 'SCORECARD.md') };
}

const SUMMARY = `runs/${RUN_ID}-summary.json`;

test('the command prints the page, or writes it where it belongs', async (t) => {
  const { said, options, page: path } = setup(t);
  assert.equal(await main([SUMMARY], options), 0);
  assert.match(said[0], /^# Scorecard/);
  assert.equal(existsSync(path), false);
  assert.equal(await main([SUMMARY, '--write', 'docs/SCORECARD.md'], options), 0);
  assert.equal(readFileSync(path, 'utf8'), `${said[0]}\n`);
  assert.match(said[1], /right 2 of 5 \(40%\), wrongly blamed 1, missed 1, undecided 1/i);
});

test('missing labels, a missing run and a run of another repository are errors', async (t) => {
  for (const [change, message] of [
    [{ labels: null }, /node eval\/label\.mjs/],
    [{ summary: null }, /no summary/],
    [{ summary: { shift: { ...SHIFT, repo: 'acme/other' }, results: [] } }, /acme\/other/],
    [{ summary: { shift: SHIFT } }, /not in the form/],
  ]) {
    const { said, options, page: path } = setup(t, change);
    assert.equal(await main([SUMMARY, '--write', 'docs/SCORECARD.md'], options), 1);
    assert.match(said.join('\n'), message);
    assert.equal(existsSync(path), false);
  }
});

test('no typed path is opened or written: only a night in runs and the one page', async (t) => {
  assert.deepEqual(parseArguments([SUMMARY]), { runId: RUN_ID, write: false });
  const { said, options } = setup(t);
  for (const args of [[], [SUMMARY, SUMMARY], ['../secret.json'], [SUMMARY, '--write', 'src/index.mjs'], [SUMMARY, '--write'], ['--nope']]) {
    assert.equal(parseArguments(args), null, args.join(' '));
  }
  assert.equal(await main([], options), 2);
  assert.match(said[0], /^Usage/);
});

test('the label command writes the labels, and leaves the old ones when GitHub fails', async (t) => {
  const { folder, said, options } = setup(t, { labels: null });
  const path = join(folder, 'eval', 'arrow-mirror.json');
  const { run } = fakeGithub({ 4: jobs('failure', 'failure'), 5: jobs('failure', null) });
  assert.equal(await labelMain([], { ...options, run, now: () => NOW }), 0);
  const text = readFileSync(path, 'utf8');
  assert.deepEqual(JSON.parse(text).labels.map(({ number, label: name }) => [number, name]), [[4, 'pr-fault']]);
  assert.match(said[0], /1 labelled, 1 without a label/);

  const token = `ghp_${'a'.repeat(20)}`;
  const down = async () => { throw new Error(`gh failed with ${token}`); };
  assert.equal(await labelMain([], { ...options, run: down }), 1);
  assert.doesNotMatch(said[1], /ghp_/);
  assert.equal(readFileSync(path, 'utf8'), text);
  assert.equal(await labelMain(['other.json'], options), 2);
});
