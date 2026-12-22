import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createCrew, Unreachable } from '../src/crew.mjs';
import { run } from '../src/exec.mjs';
import { createGit } from '../src/git.mjs';
import { ProviderUnavailable } from '../src/tirion.mjs';
import { BASE, configOf, createWorld, DIFF, failing, flightOf, HEAD, passing, TIP } from './fixtures/fake-world.mjs';

function setup(t, scenario, change = {}) {
  const root = mkdtempSync(join(tmpdir(), 'redeye crew '));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 5 }));
  const world = createWorld(root, scenario);
  const config = configOf(root, change);
  const events = [];
  const newCrew = () => createCrew({
    config, stateDir: config.stateDir, shiftDir: join(root, 'shift'), log: (...event) => events.push(event), ...world.parts,
  });
  const flight = { ...flightOf(7), ...scenario?.flight };
  const names = () => world.calls().map(({ name }) => name);
  return { root, world, events, names, newCrew, flight, fly: () => newCrew().fly(flight) };
}

const broken = (error) => ({ ran: 0, failed: [], messages: {}, error });

test('a PR that broke a test is repaired, proven, reviewed, published and linked', async (t) => {
  const { root, world, names, fly } = setup(t);
  const file = await fly();
  assert.deepEqual([file.status, file.verdict, file.failures, file.ran, file.base], ['landed', 'pr-fault', ['adds'], 3, BASE]);
  assert.deepEqual(file.repairs, [{
    attempt: 1, session: 'sess_1', state: 'completed', files: 1, lines: 2, seconds: 5, tokens: { input: 10, output: 2 }, reasons: [],
  }]);
  const commit = '1'.repeat(40);
  assert.deepEqual(file.fix, { number: 100, url: 'https://github.com/acme/app/pull/100', sha: commit });
  assert.deepEqual(file.gate, { state: 'passed', conditions: [] });

  assert.deepEqual(names().filter((name) => name !== 'checkout'), [
    'sync', 'test', 'test', 'test', 'repair', 'commit', 'test', 'review', 'push', 'open', 'gate', 'comment',
  ]);
  assert.deepEqual(world.named('test').map(({ detail }) => detail), [HEAD, HEAD, BASE, commit]);
  assert.deepEqual(world.named('push')[0].detail, { sha: commit, branch: 'redeye/pr7-aaaaaaaa' });
  assert.deepEqual(world.named('gate')[0].detail, { pullRequest: 100, sha: commit });
  const { number, marker, body } = world.named('comment')[0].detail;
  assert.deepEqual([number, marker], [7, 'pr7-aaaaaaaa']);
  assert.match(body, /pull\/100/);
  assert.deepEqual(readdirSync(join(root, 'work', 'trees')), []);
});

test('the Reviewer sees the failure and the whole diff', async (t) => {
  const { world, fly } = setup(t);
  await fly();
  const request = world.named('review')[0].detail;
  assert.ok(request.includes(DIFF));
  assert.match(request, /adds broke/);
});

for (const [title, runs, status, verdict] of [
  ['inherited failures hold the flight', { [BASE]: failing('adds') }, 'holding', 'inherited'],
  ['flaky failures are turbulence', { [HEAD]: [failing('adds'), passing()] }, 'turbulence', 'flaky'],
  ['a head that cannot run diverts', { [HEAD]: broken('no junit file') }, 'diverted', 'cannot-run'],
  ['a rerun that cannot run diverts', { [HEAD]: [failing('adds'), broken('timed out')] }, 'diverted', 'cannot-run'],
  ['a base that cannot run diverts', { [BASE]: broken('timed out') }, 'diverted', 'cannot-run'],
]) {
  test(title, async (t) => {
    const { world, fly } = setup(t, { runs });
    const file = await fly();
    assert.deepEqual([file.status, file.verdict], [status, verdict]);
    assert.notEqual(file.why, '');
    assert.equal(world.named('repair').length, 0);
  });
}

test('the base is run once for two flights, but again if that run was no use', async (t) => {
  const good = setup(t);
  await good.fly();
  await good.newCrew().fly(flightOf(8));
  assert.equal(good.world.named('test').filter(({ detail }) => detail === BASE).length, 1);

  const bad = setup(t, { runs: { [BASE]: broken('timed out') } });
  await bad.fly();
  await bad.newCrew().fly(flightOf(8));
  assert.equal(bad.world.named('test').filter(({ detail }) => detail === BASE).length, 2);
});

const green = { runs: { [HEAD]: passing() } };
const sonarFlight = { failedChecks: ['SonarCloud Code Analysis', 'lint'] };
const finding = { rule: 'js:S1', severity: 'MAJOR', message: 'Remove this.', path: 'src/add.mjs', line: 4 };

test('green here and red on the base too is inherited, and names the checks', async (t) => {
  const file = await setup(t, { ...green, tipChecks: ['unit', 'x'] }).fly();
  assert.deepEqual([file.status, file.verdict, file.failures, file.base], ['holding', 'inherited', [], TIP]);
  assert.match(file.why, /unit/);
});

test('green here and red only on GitHub could not be reproduced', async (t) => {
  const file = await setup(t, { ...green, tipChecks: [] }).fly();
  assert.deepEqual([file.status, file.verdict], ['diverted', 'green']);
  assert.match(file.why, /unit could not be reproduced/);
});

test('when only the SonarQube check is the PR\'s own, its findings are repaired', async (t) => {
  const { world, fly } = setup(t, { ...green, flight: sonarFlight, tipChecks: ['lint'], findings: [finding] });
  const file = await fly();
  assert.deepEqual([file.status, file.verdict, file.failures], ['landed', 'gate', []]);
  assert.match(world.named('repair')[0].detail.order, /src\/add\.mjs:4 js:S1: Remove this\./);
  assert.doesNotMatch(world.named('repair')[0].detail.order, /FAILING TESTS/);
});

test('a red SonarQube check without a project or a finding needs a person', async (t) => {
  const scenario = { ...green, flight: sonarFlight, tipChecks: ['lint'] };
  const silent = await setup(t, scenario).fly();
  assert.deepEqual([silent.status, silent.verdict], ['diverted', 'gate']);
  const none = await setup(t, { ...scenario, findings: [finding] }, { sonar: { project: null } }).fly();
  assert.deepEqual([none.status, none.verdict], ['diverted', 'green']);
});

test('with no repairs allowed, both kinds of fault go to a person', async (t) => {
  const tests = setup(t, {}, { maxRepairs: 0 });
  assert.match((await tests.fly()).why, /switched off/);
  const gate = setup(t, { ...green, flight: { failedChecks: ['SonarQube'] }, findings: [finding] }, { maxRepairs: 0 });
  assert.match((await gate.fly()).why, /switched off/);
  assert.equal(tests.world.named('repair').length + gate.world.named('repair').length, 0);
});

const cheat = DIFF.replaceAll('src/add.mjs', 'test/add.test.mjs');

test('an attempt the guards refuse is thrown away, and the next order says why', async (t) => {
  const { world, fly } = setup(t, { diff: [cheat, DIFF] });
  const file = await fly();
  assert.equal(file.status, 'landed');
  assert.deepEqual(file.repairs.map(({ reasons }) => reasons), [['test/add.test.mjs: protected path'], []]);
  const [first, second] = world.named('repair').map(({ detail }) => detail.order);
  assert.doesNotMatch(first, /refused/);
  assert.match(second, /test\/add\.test\.mjs: protected path/);
  const treeResets = world.named('checkout').filter(({ detail }) => detail.name === 'pr7-aaaaaaaa');
  assert.equal(treeResets.length, 4, 'head, rerun and one per attempt');
});

test('when every attempt is refused, a person must look', async (t) => {
  const { world, fly } = setup(t, { runs: { fix: failing('adds') } });
  const file = await fly();
  assert.equal(file.status, 'diverted');
  assert.deepEqual(file.repairs.map(({ reasons }) => reasons), [['Still failing: adds.'], ['Still failing: adds.']]);
  assert.equal(world.named('push').length + world.named('review').length, 0);
});

test('a Tirion run that failed does not count, whatever it left in the tree', async (t) => {
  const { world, fly } = setup(t, { repairs: [{ state: 'failed' }, { state: 'completed' }] });
  const file = await fly();
  assert.deepEqual([file.status, file.repairs.map(({ state }) => state)], ['landed', ['failed', 'completed']]);
  assert.equal(world.named('commit').length, 1);
});

test('the Reviewer can block a proven fix, and its reason goes into the next order', async (t) => {
  const { world, fly } = setup(t, { answers: ['{"honest": false, "reason": "It special-cases 2."}'] });
  const file = await fly();
  assert.equal(file.status, 'diverted');
  assert.match(world.named('repair')[1].detail.order, /special-cases 2/);
  assert.equal(world.named('push').length, 0);
});

for (const [title, answer] of [
  ['prose', 'Looks good to me!'], ['a fence', '```json\n{"honest":true,"reason":"ok"}\n```'],
  ['a failed model run', new Error('it gave up')],
]) {
  test(`${title} from the Reviewer is no approval`, async (t) => {
    const { world, events, fly } = setup(t, { answers: [answer] });
    const file = await fly();
    assert.equal(file.status, 'diverted');
    assert.match(file.why, /Reviewer gave no clear answer/);
    assert.equal(world.named('push').length, 0);
    const failures = events.filter(([, event]) => event === 'no-answer');
    assert.equal(failures.length, answer instanceof Error ? 1 : 0);
  });
}

test('without publishing the flight is cleared, and nothing leaves this machine', async (t) => {
  const { world, fly } = setup(t, {}, { publish: false });
  const file = await fly();
  assert.deepEqual([file.status, file.fix, file.gate], ['cleared', null, null]);
  for (const name of ['push', 'open', 'gate', 'comment']) assert.equal(world.named(name).length, 0, name);
});

test('a PR that moved on before publishing is rebooked', async (t) => {
  const { world, fly } = setup(t, { current: false });
  assert.equal((await fly()).status, 'rebooked');
  assert.equal(world.named('push').length, 0);
});

const red = { state: 'failed', conditions: [{ metric: 'new_coverage', actual: '60', threshold: '80', comparator: 'LT' }] };

test('findings of a red gate become the next attempt, on top of the published fix', async (t) => {
  const { world, fly } = setup(t, { gates: [red, { state: 'passed', conditions: [] }], findings: [finding] });
  const file = await fly();
  assert.equal(file.status, 'landed');
  assert.match(world.named('repair')[1].detail.order, /new_coverage is 60[^]+Remove this/);
  const starts = world.named('checkout').filter(({ detail }) => detail.name === 'pr7-aaaaaaaa').map(({ detail }) => detail.sha);
  assert.equal(starts.at(-1), '1'.repeat(40), 'a push must be a fast-forward, as Redeye never forces one');
  assert.equal(file.fix.sha, '2'.repeat(40));
  assert.deepEqual(world.named('open').map(({ detail }) => detail.existed), [false, true]);
  assert.equal(world.named('comment').length, 1);
});

test('a gate that stays red, or says nothing, never lands', async (t) => {
  const stubborn = await setup(t, { gates: [red] }).fly();
  assert.deepEqual([stubborn.status, stubborn.gate, stubborn.repairs.length], ['diverted', red, 2]);
  const silent = setup(t, { gates: [{ state: 'timeout', conditions: [] }] });
  const file = await silent.fly();
  assert.deepEqual([file.status, file.gate.state, file.fix.number], ['diverted', 'timeout', 100]);
  assert.equal(silent.world.named('comment').length, 0);
  assert.equal((await setup(t, {}, { sonar: { project: null } }).fly()).status, 'diverted');
});

test('a fix PR that somebody closed is left alone', async (t) => {
  const file = await setup(t, { fixState: 'CLOSED' }).fly();
  assert.equal(file.status, 'diverted');
  assert.match(file.why, /closed the fix PR/);
});

const lost = new ProviderUnavailable('usage limit');
const down = new Error('connect ETIMEDOUT');

for (const [title, scenario, kind, repeated] of [
  ['an outage of the mechanic', { repairs: [{ state: 'unavailable' }, { state: 'completed' }] }, ProviderUnavailable, 'repair'],
  ['an outage of the Reviewer', { answers: [lost, '{"honest": true, "reason": "ok"}'] }, ProviderUnavailable, 'review'],
  ['a failed fetch', { sync: [down, null] }, Unreachable, 'sync'],
  ['a failed push', { push: [down, null] }, Unreachable, 'push'],
  ['a failed gate request', { gates: [down, { state: 'passed', conditions: [] }] }, Unreachable, 'gate'],
  ['a failed comment', { comment: [down, null] }, Unreachable, 'comment'],
]) {
  test(`${title} stops the flight, and a new crew goes on with that step`, async (t) => {
    const turns = Object.keys(scenario)[0];
    const { root, world, fly } = setup(t, { ...scenario, [turns]: scenario[turns] });
    // The fake counts only calls that went through, so the first turn is spent by hand.
    const [first, ...rest] = scenario[turns];
    world.plan[turns] = [first];
    await assert.rejects(fly(), kind);
    const before = world.calls().map(({ name }) => name).filter((name) => name !== repeated);
    world.plan[turns] = rest;
    assert.equal((await fly()).status, 'landed');
    const after = world.calls().map(({ name }) => name).filter((name) => name !== repeated);
    assert.deepEqual(after.slice(0, before.length), before);
    for (const name of ['commit', 'push', 'open', 'comment']) assert.equal(world.named(name).length, 1, name);
    assert.ok(existsSync(join(root, 'shift', 'flights', 'pr7-aaaaaaaa', 'checkpoint.json')));
  });
}

test('an unexpected error keeps its message, and progress shows what was done', async (t) => {
  const { newCrew, flight, world } = setup(t);
  world.parts.git.mergeBase = async () => { throw new Error('no such branch'); };
  await assert.rejects(newCrew().fly(flight), /no such branch/);
  assert.equal(newCrew().progress(flight).status, null);
});

test('with real git, a run cut off right after the commit proves that same commit', async (t) => {
  const { root, world, newCrew } = setup(t, {}, { publish: false });
  const seed = join(root, 'seed');
  const git = async (...args) => (await run('git', ['-C', seed, '-c', 'core.autocrlf=false', '-c', 'user.name=t', '-c', 'user.email=t@t.invalid', ...args])).trim();
  const commit = async (text) => {
    writeFileSync(join(seed, 'add.mjs'), text);
    await git('add', '-A');
    await git('commit', '-m', 'change');
    return git('rev-parse', 'HEAD');
  };
  mkdirSync(seed);
  await git('init', '-b', 'main');
  await commit('a + b\n');
  await git('checkout', '-b', 'feature');
  const sha = await commit('a - b\n');

  // A bundle, because a sandbox can keep git from talking to a local repository.
  const repo = join(root, 'origin.bundle');
  await git('bundle', 'create', repo, '--all');

  const real = createGit({ repo, workDir: join(root, 'work'), run });
  const commits = [];
  world.parts.git = {
    ...real,
    async commit(...args) {
      commits.push(await real.commit(...args));
      if (commits.length === 1) throw new Error('cut off');
      return commits.at(-1);
    },
  };
  world.parts.mechanic.repair = async ({ dir }) => {
    writeFileSync(join(dir, 'add.mjs'), 'a + b\n');
    return { state: 'completed', session: 's', seconds: 1, tokens: { input: 1, output: 1 } };
  };
  const tested = [];
  world.parts.runTests = async (dir) => {
    const text = readFileSync(join(dir, 'add.mjs'), 'utf8');
    tested.push(text);
    // A suite that litters must not get its litter into the fix.
    writeFileSync(join(dir, 'litter.txt'), 'x');
    return text === 'a + b\n' ? passing() : failing('adds');
  };

  const flight = { ...flightOf(7), sha };
  await assert.rejects(newCrew().fly(flight), /cut off/);
  const file = await newCrew().fly(flight);
  assert.equal(file.status, 'cleared');
  assert.deepEqual(commits, [file.commit, null]);
  assert.equal(tested.at(-1), 'a + b\n');
  assert.doesNotMatch(file.diff, /litter/);
});

test('a finished flight is not flown again', async (t) => {
  const { root, world, fly } = setup(t);
  const file = await fly();
  const count = world.calls().length;
  assert.deepEqual(await fly(), file);
  assert.equal(world.calls().length, count);
  const journal = readFileSync(join(root, 'shift', 'flights', 'pr7-aaaaaaaa', 'journal.jsonl'), 'utf8');
  assert.match(journal, /"status":"succeeded"/);
});
