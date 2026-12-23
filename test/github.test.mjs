import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createGithub } from '../src/github.mjs';

const SHA = 'a1b2c3d4'.repeat(5);

// Answers each gh call with the next reply and records what was asked.
function fake(...replies) {
  const calls = [];
  const run = async (command, args, options) => {
    calls.push({ command, args, input: options.input });
    assert.ok(replies.length, `unexpected call: ${args.join(' ')}`);
    const reply = replies.shift();
    return typeof reply === 'string' ? reply : JSON.stringify(reply);
  };
  return { calls, github: createGithub({ repo: 'acme/app', base: 'main', run }) };
}

const checkRun = (name, conclusion, status = 'COMPLETED') => ({ __typename: 'CheckRun', name, status, conclusion });
const context = (name, state) => ({ __typename: 'StatusContext', context: name, state });
const pr = (number, checks, extra = {}) => ({
  number,
  title: `PR ${number}`,
  url: `https://github.com/acme/app/pull/${number}`,
  author: { login: 'dev' },
  headRefName: `feature-${number}`,
  headRefOid: SHA,
  isDraft: false,
  isCrossRepository: false,
  statusCheckRollup: checks,
  ...extra,
});

const red = [checkRun('unit', 'FAILURE')];

test('listFlights returns red, settled PRs oldest first', async () => {
  const { github, calls } = fake([
    pr(9, [checkRun('unit', 'TIMED_OUT'), context('ci/x', 'ERROR'), checkRun('lint', 'SUCCESS'), checkRun('unit', 'FAILURE')]),
    pr(3, red),
  ]);
  const flights = await github.listFlights();
  assert.deepEqual(flights.map((f) => f.number), [3, 9]);
  assert.deepEqual(flights[1], {
    id: 'pr9-a1b2c3d4',
    number: 9,
    title: 'PR 9',
    url: 'https://github.com/acme/app/pull/9',
    author: 'dev',
    branch: 'feature-9',
    sha: SHA,
    failedChecks: ['ci/x', 'unit'],
  });
  assert.equal(calls[0].command, 'gh');
  assert.equal(calls[0].args[calls[0].args.indexOf('--base') + 1], 'main');
});

test('listFlights counts every red conclusion and state', async () => {
  const checks = [
    checkRun('a', 'FAILURE'), checkRun('b', 'TIMED_OUT'), checkRun('c', 'STARTUP_FAILURE'),
    checkRun('d', 'ACTION_REQUIRED'), context('e', 'FAILURE'), context('f', 'ERROR'),
  ];
  const { github } = fake(checks.map((check, i) => pr(i + 1, [check])));
  assert.equal((await github.listFlights()).length, checks.length);
});

test('listFlights drops green, unsettled, redeye and fork PRs', async () => {
  const unsettled = [
    ...['QUEUED', 'IN_PROGRESS', 'WAITING', 'PENDING'].map((status) => checkRun('slow', '', status)),
    context('s', 'PENDING'),
    context('s', 'EXPECTED'),
  ];
  const { github } = fake([
    ...unsettled.map((check, i) => pr(i + 1, [...red, check])),
    pr(20, [checkRun('unit', 'SUCCESS'), checkRun('skip', 'SKIPPED'), checkRun('stop', 'CANCELLED')]),
    pr(21, []),
    pr(22, red, { headRefName: 'redeye/pr1-fix' }),
    pr(23, red, { isCrossRepository: true }),
  ]);
  assert.deepEqual(await github.listFlights(), []);
});

test('listFlights includes forks only when asked', async () => {
  const { github } = fake([pr(1, red, { isCrossRepository: true }), pr(2, red, { headRefName: 'redeye/x' })]);
  assert.deepEqual((await github.listFlights({ forks: true })).map((f) => f.number), [1]);
});

const fix = { flight: { id: 'pr1-a1b2c3d4' }, branch: 'redeye/pr1', title: 'Fix', body: 'why\n"quoted"' };

test('openFix returns an existing PR in any state without creating', async () => {
  const existing = { number: 5, url: 'u', state: 'CLOSED', isDraft: false, baseRefName: 'old', isCrossRepository: false };
  const { github, calls } = fake([existing]);
  assert.deepEqual(await github.openFix(fix), { number: 5, url: 'u', state: 'CLOSED', isDraft: false, base: 'old' });
  assert.equal(calls[0].args.at(-1), 'number,url,state,isDraft,baseRefName,isCrossRepository');
  assert.equal(calls.length, 1);
  assert.ok(calls[0].args.includes('all'));
});

test('openFix creates a draft with the body on stdin, ignoring a fork branch of the same name', async () => {
  const fork = { number: 4, url: 'u', state: 'OPEN', isCrossRepository: true };
  const { github, calls } = fake([fork], 'https://github.com/acme/app/pull/12\n');
  const opened = { number: 12, url: 'https://github.com/acme/app/pull/12', state: 'OPEN', isDraft: true, base: 'main' };
  assert.deepEqual(await github.openFix(fix), opened);
  const { args, input } = calls[1];
  assert.ok(args.includes('--draft'));
  assert.equal(args[args.indexOf('--body-file') + 1], '-');
  assert.equal(input, fix.body);
});

test('openFix rejects output without a PR URL', async () => {
  const { github } = fake([], 'nothing');
  await assert.rejects(github.openFix(fix), /no PR URL/);
});

const comment = (id, login, body) => ({ id, user: { login }, body, html_url: `c${id}` });
const note = { number: 7, marker: 'flight', body: 'hello' };
const me = { login: 'bot' };

test('commentOnce posts when only others or other markers quote it', async () => {
  const pagesOfComments = [
    [comment(1, 'eve', '<!-- redeye:flight -->\nhello')],
    [comment(2, 'bot', 'quoting <!-- redeye:flight -->'), comment(3, 'bot', '<!-- redeye:flight-2 -->\nhello')],
  ];
  const { github, calls } = fake(me, pagesOfComments, { html_url: 'new' });
  assert.equal(await github.commentOnce(note), 'new');
  assert.ok(calls[2].args.includes('POST'));
  assert.deepEqual(JSON.parse(calls[2].input), { body: '<!-- redeye:flight -->\nhello' });
});

test('commentOnce leaves an identical comment alone, even with CRLF line endings', async () => {
  const { github, calls } = fake(me, [[], [comment(4, 'bot', '<!-- redeye:flight -->\r\nhello')]]);
  assert.equal(await github.commentOnce(note), 'c4');
  assert.equal(calls.length, 2);
});

test('commentOnce edits its own comment when the body differs', async () => {
  const { github, calls } = fake(me, [[comment(4, 'bot', '<!-- redeye:flight -->\nold')]], { html_url: 'c4' });
  assert.equal(await github.commentOnce(note), 'c4');
  assert.ok(calls[2].args.includes('PATCH'));
  assert.ok(calls[2].args.includes('repos/acme/app/issues/comments/4'));
});

test('commentOnce rejects a bad number or marker before calling gh', async () => {
  const { github, calls } = fake();
  await assert.rejects(github.commentOnce({ ...note, number: '7/../8' }), /number/);
  await assert.rejects(github.commentOnce({ ...note, marker: 'a --> b' }), /marker/);
  assert.equal(calls.length, 0);
});

const runs = (...check_runs) => [{ check_runs }];
const statuses = (...list) => [{ statuses: list }];
const rest = (name, conclusion, status = 'completed') => ({ name, status, conclusion });

for (const [title, checkRuns, commitStatuses, expected] of [
  ['none', runs(), statuses(), { state: 'none', failed: [], names: [], answered: [] }],
  ['passed', runs(rest('a', 'success')), statuses({ context: 's', state: 'success' }), { state: 'passed', failed: [], names: ['a', 's'], answered: ['a', 's'] }],
  ['failed', runs(rest('b', 'failure')), statuses({ context: 'a', state: 'error' }), { state: 'failed', failed: ['a', 'b'], names: ['a', 'b'], answered: ['a', 'b'] }],
  ['pending run', runs(rest('b', 'failure'), rest('c', null, 'in_progress')), statuses(), { state: 'pending', failed: ['b'], names: ['b', 'c'], answered: ['b'] }],
  ['pending status', runs(), statuses({ context: 's', state: 'pending' }), { state: 'pending', failed: [], names: ['s'], answered: [] }],
]) {
  test(`checksFor reports ${title}`, async () => {
    const { github } = fake(checkRuns, commitStatuses);
    assert.deepEqual(await github.checksFor(SHA), { ...expected, silent: [] });
  });
}

test('checksFor tells the checks that ended without a result from those that passed', async () => {
  const ended = ['cancelled', 'skipped', 'neutral', 'stale', null].map((conclusion, i) => rest(`${i}`, conclusion));
  const { github } = fake(runs(...ended, rest('ok', 'success')), statuses());
  const { answered, silent } = await github.checksFor(SHA);
  assert.deepEqual(answered, ['ok']);
  assert.deepEqual(silent.map(({ outcome }) => outcome), ['cancelled', 'skipped', 'neutral', 'stale', '']);
});

test('of several runs of one check the newest counts, by its start or else by its id', async () => {
  const at = (id, conclusion, started_at, extra = {}) => ({ id, ...rest('a', conclusion), started_at, ...extra });
  const [early, late] = ['2026-12-21T16:30:00Z', '2026-12-21T17:30:00Z'];
  for (const [checks, state, silent] of [
    [[at(1, 'success', early), at(2, 'cancelled', late)], 'passed', 1],
    [[at(2, 'cancelled', early), at(1, 'success', late)], 'passed', 0],
    [[at(1, 'failure', early), at(2, 'success', early)], 'passed', 0],
    [[at(2, 'failure', null), at(1, 'success', early)], 'failed', 0],
    // The checks of two apps are two checks, also under one name.
    [[at(1, 'failure', early, { app: { id: 1 } }), at(2, 'success', late, { app: { id: 2 } })], 'failed', 0],
    [[at(1, 'success', early, { app: { id: 1 } }), at(2, 'skipped', late, { app: { id: 2 } })], 'passed', 0],
  ]) {
    const found = await fake(runs(...checks), statuses()).github.checksFor(SHA);
    assert.deepEqual([found.state, found.silent.length], [state, silent]);
  }
});

test('checksFor rejects anything but a 40 hex sha', async () => {
  const { github, calls } = fake();
  for (const sha of ['abc', `${SHA}0`, 'g'.repeat(40), '../x', undefined]) {
    await assert.rejects(github.checksFor(sha), /sha/);
  }
  assert.equal(calls.length, 0);
});

/** A GitHub whose checks are at the next of `polls` each time it is asked, and a clock that only moves in a sleep. */
function waiting(...polls) {
  const naps = [];
  let time = 0;
  const run = async (_, args) => {
    if (args.at(-1).includes('/status?')) return JSON.stringify(statuses());
    return JSON.stringify(runs(...(polls.length > 1 ? polls.shift() : polls[0])));
  };
  const sleep = async (ms) => {
    naps.push(ms);
    time += ms;
  };
  return { naps, github: createGithub({ repo: 'acme/app', base: 'main', run, sleep, now: () => time }) };
}

test('waitForChecks waits until every expected check has finished', async () => {
  const { naps, github } = waiting(
    [], [rest('lint', 'success')], [rest('lint', 'success'), rest('unit', null, 'in_progress')], [rest('lint', 'success'), rest('unit', 'failure')],
  );
  assert.deepEqual(await github.waitForChecks({ sha: SHA, expected: ['lint', 'unit'] }), { state: 'failed', failed: ['unit'], silent: [] });
  assert.deepEqual(naps, [15_000, 15_000, 15_000]);
});

test('waitForChecks takes no silence for a pass, and gives up in the end', async () => {
  for (const [poll, expected] of [[[], []], [[], ['unit']], [[rest('lint', 'success')], ['unit']], [[rest('unit', null, 'queued')], ['unit']]]) {
    const { naps, github } = waiting(poll);
    assert.deepEqual(await github.waitForChecks({ sha: SHA, expected, timeoutMs: 40_000 }), { state: 'timeout', failed: [] });
    assert.deepEqual(naps, [15_000, 15_000, 10_000]);
  }
});

test('waitForChecks passes at once when all is green, also with a check that the PR did not have', async () => {
  const { naps, github } = waiting([rest('lint', 'success'), rest('new', 'skipped')]);
  assert.deepEqual(await github.waitForChecks({ sha: SHA, expected: ['lint'] }), {
    state: 'passed', failed: [], silent: [{ name: 'new', outcome: 'skipped' }],
  });
  assert.deepEqual(naps, []);
});

const job = (id, name, conclusion = 'failure') => ({ id, ...rest(name, conclusion) });
const annotation = (message, annotation_level = 'failure') => ({ annotation_level, message, title: 'Error', path: '.github' });

test('failureNotes reads why the named red jobs failed, each job by itself', async () => {
  const { github, calls } = fake(
    runs(job(1, 'b'), job(2, 'a'), job(3, 'a', 'success'), job(4, 'other')),
    [[annotation('Node 16 is old', 'warning'), annotation('\n  3.8 was not\tfound \r\nat setup.js:1')], [annotation('3.7 was not found')]],
    [[annotation('3.9 was not found'), annotation(''), annotation(null)]],
  );
  const where = 'Error .github';
  assert.deepEqual([...await github.failureNotes({ sha: SHA, names: ['a', 'b', 'a status'] })], [
    ['a', [
      { line: '3.8 was not found', whole: '3.8 was not found at setup.js:1', where },
      { line: '3.7 was not found', whole: '3.7 was not found', where },
    ]],
    ['b', [{ line: '3.9 was not found', whole: '3.9 was not found', where }]],
    ['a status', []],
  ]);
  assert.deepEqual(calls.map(({ args }) => args.at(-1)), [
    `repos/acme/app/commits/${SHA}/check-runs?per_page=100`,
    'repos/acme/app/check-runs/2/annotations?per_page=100',
    'repos/acme/app/check-runs/1/annotations?per_page=100',
  ]);
});

test('failureNotes cuts the line that is shown, and keeps the whole note to compare it', async () => {
  const { github } = fake(runs(job(1, 'a')), [[annotation('x'.repeat(9000))]]);
  const [{ line, whole }] = (await github.failureNotes({ sha: SHA, names: ['a'] })).get('a');
  assert.deepEqual([line.length, whole.length], [500, 9000]);
});

test('failureNotes asks only the newest red run of a job', async () => {
  const { github, calls } = fake(runs(job(1, 'a'), job(2, 'a')), [[annotation('new')]]);
  assert.equal((await github.failureNotes({ sha: SHA, names: ['a'] })).get('a')[0].line, 'new');
  assert.match(calls[1].args.at(-1), /check-runs\/2\//);
});

test('failureNotes rejects a bad sha before calling gh, and passes a failure of gh on', async () => {
  const { github, calls } = fake();
  await assert.rejects(github.failureNotes({ sha: '../x', names: ['a'] }), /sha/);
  assert.equal(calls.length, 0);
  const offline = createGithub({ repo: 'acme/app', base: 'main', run: async () => { throw new Error('offline'); } });
  await assert.rejects(offline.failureNotes({ sha: SHA, names: ['a'] }), /offline/);
});

test('baseTip returns the commit of the base branch, also for a branch name with a slash', async () => {
  const { github, calls } = fake({ sha: SHA });
  assert.equal(await github.baseTip(), SHA);
  assert.deepEqual(calls[0].args, ['api', 'repos/acme/app/commits/main']);

  const slashed = [];
  const run = async (command, args) => {
    slashed.push(args.at(-1));
    return JSON.stringify({ message: 'Not Found' });
  };
  await assert.rejects(createGithub({ repo: 'acme/app', base: 'release/1', run }).baseTip(), /no commit for release\/1/);
  assert.deepEqual(slashed, ['repos/acme/app/commits/release%2F1']);
});

test('isCurrent holds only for an open PR at the same commit', async () => {
  const other = 'b'.repeat(40);
  const { github, calls } = fake(
    { state: 'OPEN', headRefOid: SHA }, { state: 'OPEN', headRefOid: other }, { state: 'CLOSED', headRefOid: SHA },
  );
  const answers = [];
  for (let i = 0; i < 3; i += 1) answers.push(await github.isCurrent({ number: 7, sha: SHA }));
  assert.deepEqual(answers, [true, false, false]);
  assert.deepEqual(calls[0].args, ['pr', 'view', '7', '--repo', 'acme/app', '--json', 'state,headRefOid']);
  await assert.rejects(github.isCurrent({ number: '--web', sha: SHA }), /number/);
});

test('isUntouched holds only for an open draft on our base at the same commit', async () => {
  const good = { state: 'OPEN', isDraft: true, baseRefName: 'main', headRefOid: SHA };
  const changes = [{}, { state: 'CLOSED' }, { isDraft: false }, { baseRefName: 'release' }, { headRefOid: 'b'.repeat(40) }];
  const { github, calls } = fake(...changes.map((change) => ({ ...good, ...change })));
  const answers = [];
  for (let i = 0; i < changes.length; i += 1) answers.push(await github.isUntouched({ number: 9, sha: SHA }));
  assert.deepEqual(answers, [true, false, false, false, false]);
  assert.deepEqual(calls[0].args, ['pr', 'view', '9', '--repo', 'acme/app', '--json', 'state,isDraft,baseRefName,headRefOid']);
  await assert.rejects(github.isUntouched({ number: '--web', sha: SHA }), /number/);
});

test('createGithub rejects a repo that is not owner/name', () => {
  for (const repo of ['app', 'a/b/c', '-a/b', 'a/..', 'a/b?x', 'a/ b', undefined]) {
    assert.throws(() => createGithub({ repo, base: 'main', run: async () => '' }), /owner\/name/);
  }
});
