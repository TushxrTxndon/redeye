import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { readEvents } from '../src/log.mjs';
import { SandboxUnavailable } from '../src/sandbox.mjs';
import { ProviderUnavailable } from '../src/tirion.mjs';
import { BASE, configOf, createClock, createWorld, failing, flightOf, NEWS, passing, shift, HEAD } from './fixtures/fake-world.mjs';

const HOUR = 3_600_000;

function setup(t, scenario) {
  const root = mkdtempSync(join(tmpdir(), 'redeye tower '));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 5 }));
  const world = createWorld(root, scenario);
  const clock = createClock();
  const start = (command = 'watch', { run, config } = {}) =>
    shift(root, world, { config, run: { command, now: clock.now, sleep: clock.sleep, ...run } });
  const state = () => JSON.parse(readFileSync(join(root, 'state', 'shift.json'), 'utf8'));
  const statuses = () => state().flights.map(({ result }) => result?.status);
  const events = () => readEvents(join(root, 'runs', `${state().shift.runId}.jsonl`));
  const file = (ending) => readFileSync(join(root, 'runs', `${state().shift.runId}${ending}`), 'utf8');
  return { root, world, clock, start, state, statuses, events, file };
}

const quick = { runs: { [HEAD]: [failing('adds'), passing()] } };

test('watch polls until the hours are over, with a heartbeat each time', async (t) => {
  const { start, state, statuses, events, clock } = setup(t);
  const begin = clock.now();
  const { reached } = await start();
  assert.equal(reached, true);
  const { shift: done } = state();
  assert.equal(clock.now() - begin, 6.5 * HOUR);
  assert.deepEqual([done.polls, done.restarts, done.repo, done.sonarProject], [39, 0, 'acme/app', 'acme_app']);
  assert.equal(Date.parse(done.endsAt) - Date.parse(done.startedAt), 6.5 * HOUR);
  assert.equal(done.finishedAt, done.endsAt);
  const beats = events().filter(({ event }) => event === 'heartbeat');
  assert.equal(beats.length, 39);
  assert.deepEqual([beats[0].minutesLeft, beats.at(-1).done], [390, 1]);
  assert.deepEqual(statuses(), ['landed']);
});

test('flights are handled one at a time, oldest first, and reported', async (t) => {
  const { start, state, events, file } = setup(t, { ...quick, flights: [flightOf(3), flightOf(9)] });
  await start('once');
  const order = events().filter(({ event }) => event === 'flight-start' || event === 'flight-done').map(({ flight }) => flight);
  assert.deepEqual(order, ['pr3-aaaaaaaa', 'pr3-aaaaaaaa', 'pr9-aaaaaaaa', 'pr9-aaaaaaaa']);
  const summary = JSON.parse(file('-summary.json'));
  assert.deepEqual(summary.results.map(({ number }) => number), [3, 9]);
  assert.deepEqual(Object.keys(summary.results[0]), [
    'id', 'number', 'title', 'url', 'author', 'sha', 'status', 'verdict', 'why', 'failures', 'failedChecks', 'base', 'ran',
    'repairs', 'fix', 'gate', 'notes', 'ci', 'stillRed', 'proofs', 'effects', 'startedAt', 'finishedAt', 'resumes',
  ]);
  const [{ notes, ci, stillRed, proofs, effects }] = summary.results;
  assert.deepEqual({ notes, ci, stillRed, proofs, effects }, { notes: [], ci: null, stillRed: [], proofs: null, effects: [] });
  assert.deepEqual(Object.keys(summary.shift), [
    'runId', 'repo', 'startedAt', 'endsAt', 'finishedAt', 'polls', 'restarts', 'sonarProject', 'headline',
    'command', 'baseBranch', 'only', 'imageId', 'budget', 'spend',
  ]);
  assert.match(file('-report.html'), /Change 9/);
  assert.match(file('-report.md'), /Change 3/);
  assert.notEqual(state().shift.finishedAt, null);
});

test('a new commit is a new flight', async (t) => {
  const next = flightOf(7, { id: 'pr7-dddddddd' });
  const runs = { [HEAD]: [failing('adds'), passing(), failing('adds'), passing()] };
  const { start, state } = setup(t, { runs, polls: [[flightOf(7)], [next]] });
  await start();
  assert.deepEqual(state().flights.map(({ flight, result }) => [flight.id, result.status]), [
    ['pr7-aaaaaaaa', 'turbulence'], ['pr7-dddddddd', 'turbulence'],
  ]);
});

test('an outage keeps the flight, and a later poll goes on with it', async (t) => {
  const { world, clock, start, state } = setup(t, { answers: [new ProviderUnavailable('usage limit')] });
  let naps = 0;
  const sleep = async (ms) => {
    naps += 1;
    if (naps === 10) world.plan.answers = ['{"honest": true, "reason": "ok"}'];
    await clock.sleep(ms);
  };
  await start('watch', { run: { sleep } });
  const [{ result }] = state().flights;
  assert.deepEqual([result.status, result.resumes, result.repairs.length, result.proofs], ['landed', 10, 1, 2]);
  assert.equal(world.named('repair').length, 1);
});

test('while docker is down the flight waits at its step, however long it takes', async (t) => {
  const { root, world, clock, start, state } = setup(t, { runs: { [BASE]: new SandboxUnavailable('no daemon') } });
  let naps = 0;
  const sleep = async (ms) => {
    naps += 1;
    if (naps === 20) {
      assert.ok(!existsSync(join(root, 'state', 'bases')), 'an outage is not a result of the base');
      world.plan.runs[BASE] = passing();
    }
    await clock.sleep(ms);
  };
  await start('watch', { run: { sleep } });
  const [entry] = state().flights;
  assert.deepEqual([entry.result.status, entry.result.resumes, entry.failures], ['landed', 20, 0]);
  assert.equal(world.named('test').filter(({ detail }) => detail === HEAD).length, 2, 'the steps before it are not repeated');
});

const newsOf = (headline, handover) => [JSON.stringify({ headline, handover })];

test('the Announcer gets the counted facts, and its words are in the report', async (t) => {
  const { world, start, state, file } = setup(t, { news: newsOf('1 PR landed: PR 7.', 'Good morning. PR 7 is ready for you.') });
  await start('once');
  const [{ detail }] = world.named('announce');
  assert.match(detail, /"landed": 1[^]+"number": 7[^]+"title": "Change 7"/);
  assert.equal(state().shift.headline, '1 PR landed: PR 7.');
  assert.match(file('-report.md'), /^## 1 red pull request\. 1 repaired, 1 needs you\.[^]+The Announcer, a model: 1 PR landed: PR 7\./);
  assert.equal(file('-handover.txt'), 'Good morning. PR 7 is ready for you.\n');
});

test('without an Announcer that can be trusted the handover is written from the decisions', async (t) => {
  for (const news of [newsOf('4 PRs landed.', 'Four landed.'), newsOf('PR 7 was merged.', 'PR 7 was approved.'), [new ProviderUnavailable('usage limit')], [new Error('it gave up')]]) {
    const { world, start, state, file } = setup(t, { news });
    await start('once');
    const { headline, finishedAt } = state().shift;
    assert.deepEqual([headline, finishedAt !== null], [null, true]);
    assert.match(file('-report.md'), /^## 1 red pull request\. 1 repaired, 1 needs you\./);
    assert.equal(file('-handover.txt'), 'Good morning. 1 red pull request. 1 repaired, 1 needs you. Waiting for you: PR 7.\n');
    assert.ok(world.named('announce').length <= 1);
  }
});

test('the voice and Discord get the same morning, once, after the shift is closed', async (t) => {
  const { start, state, events } = setup(t, { flights: [flightOf(3), flightOf(9)], runs: { [HEAD]: [failing('adds'), passing(), failing('adds'), failing('adds')] } });
  const heard = [];
  const speak = async ({ text, out }) => { heard.push(['voice', text, out.endsWith(`${state().shift.runId}-handover.wav`), state().shift.finishedAt !== null]); return true; };
  const post = async ({ webhook, message: { embeds: [{ title, description }] } }) => { heard.push(['discord', webhook, title, description]); return false; };
  const config = { voice: true, discord: { webhook: 'https://discord.test/x' }, reportUrl: 'https://example.org/' };
  await start('once', { config, run: { speak, post } });
  const [voice, discord, ...more] = heard;
  assert.deepEqual([voice, more], [['voice', JSON.parse(NEWS).handover, true, true], []]);
  assert.deepEqual(discord.slice(0, 3), ['discord', 'https://discord.test/x', '2 red pull requests. 1 repaired, 1 needs you.']);
  assert.match(discord[3], /\*\*Review\*\* \[#9\][^]+Draft #100[^]+Read the whole report/);
  assert.doesNotMatch(discord[3], /#3/, 'nobody has to act on two runs that differed');
  const told = events().find(({ event }) => event === 'morning-told');
  assert.deepEqual([told.voice, told.discord], [true, false]);
});

test('nothing is spoken or posted unless it is set up', async (t) => {
  const { start, events } = setup(t, quick);
  const never = async () => { throw new Error('called'); };
  await start('once', { run: { speak: never, post: never } });
  assert.ok(!events().some(({ event }) => event === 'morning-told'));
});

test('what one shift learned is recalled in the next', async (t) => {
  const { world, start } = setup(t, { polls: [[flightOf(7)], [flightOf(8)]] });
  await start('once');
  await start('once');
  const [first, second] = world.named('navigate').map(({ detail }) => detail);
  assert.doesNotMatch(first, /LESSONS/);
  assert.match(second, /BEGIN LESSONS[^]+Repository: acme\/app[^]+Cause: add subtracts\.[^]+Status: landed/);
});

test('a broken lesson store is logged and stops nothing', async (t) => {
  const { root, start, statuses, events } = setup(t);
  mkdirSync(join(root, 'state'));
  writeFileSync(join(root, 'state', 'lessons.db'), 'not a database'.repeat(500));
  await start('once');
  assert.deepEqual(statuses(), ['landed']);
  const names = events().map(({ event }) => event);
  assert.deepEqual([names.includes('recall-failed'), names.includes('lesson-lost')], [true, true]);
});

test('a waiting flight whose PR got a new commit is rebooked', async (t) => {
  const polls = [[flightOf(7)], [flightOf(7, { id: 'pr7-dddddddd' })]];
  const { start, statuses } = setup(t, { polls, answers: [new ProviderUnavailable('usage limit')] });
  await start();
  assert.deepEqual(statuses(), ['rebooked', 'diverted']);
});

test('a flight that is still waiting when the hours are over needs a person', async (t) => {
  const { start, state } = setup(t, { answers: [new ProviderUnavailable('usage limit')] });
  await start();
  const [{ result }] = state().flights;
  assert.equal(result.status, 'diverted');
  assert.match(result.why, /shift ended/);
  assert.equal(result.repairs.length, 1, 'what was done is in the report');
});

test('GitHub being down does not end the night', async (t) => {
  const { world, start, state, events, file } = setup(t, { polls: [new Error('connect ETIMEDOUT')] });
  await start();
  assert.equal(state().shift.polls, 0);
  assert.equal(world.named('announce').length, 0, 'a model would call it a quiet night');
  assert.match(file('-handover.txt'), /could not see GitHub/);
  assert.equal(events().filter(({ event }) => event === 'heartbeat').length, 39);
  assert.equal(events().filter(({ event }) => event === 'poll-failed').length, 39);
});

test('a step that never gets through ends its own flight only', async (t) => {
  const { world, start, state } = setup(t, { flights: [flightOf(3), flightOf(9)], push: [new Error('permission denied')] });
  await start();
  const results = state().flights.map(({ result }) => result);
  assert.deepEqual(results.map(({ status, resumes }) => [status, resumes]), [['diverted', 5], ['diverted', 5]]);
  assert.match(results[0].why, /permission denied/);
  assert.equal(world.named('repair').length, 2);
});

test('an unexpected error diverts that flight, and the next one flies', async (t) => {
  const { world, start, statuses } = setup(t, { flights: [flightOf(3), flightOf(9)] });
  const { mergeBase } = world.parts.git;
  let calls = 0;
  world.parts.git.mergeBase = async (...args) => {
    calls += 1;
    if (calls === 1) throw new Error('fatal: bad object');
    return mergeBase(...args);
  };
  await start('once');
  assert.deepEqual(statuses(), ['diverted', 'landed']);
});

test('on the host only trusted authors have their tests run', async (t) => {
  const { world, start, statuses } = setup(t, { ...quick, flights: [flightOf(3), flightOf(9, { author: 'amy' })] });
  const target = { repo: 'acme/app', base: 'main', test: ['node'], junit: 'j.xml', sandbox: 'host', image: null, trustedAuthors: ['amy'] };
  await start('once', { config: { target } });
  assert.deepEqual(statuses(), ['diverted', 'turbulence']);
  assert.ok(world.named('checkout').every(({ detail }) => detail.name.startsWith('pr9')));
});

test('once --pr handles only that PR', async (t) => {
  const { start, state, events } = setup(t, { ...quick, flights: [flightOf(3), flightOf(9)] });
  await start('once --pr 9', { run: { pr: 9 } });
  assert.deepEqual(state().flights.map(({ flight }) => flight.number), [9]);
  await start('once --pr 5', { run: { pr: 5 } });
  assert.ok(events().some(({ event }) => event === 'nothing-to-do'));
});

const onlyThese = (...only) => ({ target: { ...configOf('').target, only } });

test('with target.only the other red PRs are neither booked nor counted', async (t) => {
  const { start, state, events, file } = setup(t, { ...quick, flights: [flightOf(3), flightOf(9), flightOf(11)] });
  await start('once', { config: onlyThese(9, 5) });
  assert.deepEqual(state().flights.map(({ flight }) => flight.number), [9]);
  assert.deepEqual(events().filter(({ event }) => event === 'flight-booked').map(({ flight }) => flight), ['pr9-aaaaaaaa']);
  assert.deepEqual(JSON.parse(file('-summary.json')).shift.only, [9, 5]);
  assert.match(file('-report.md'), /^## 1 red pull request\.[^]+Redeye was told to look only at these pull requests: 9, 5\./);
  await start('once --pr 3', { config: onlyThese(9), run: { pr: 3 } });
  assert.deepEqual(state().flights, []);
  assert.match(events().find(({ event }) => event === 'nothing-to-do').why, /target\.only/);
  await start('once');
  assert.equal(state().shift.only, null);
});

test('target.only holds after a restart too', async (t) => {
  const { world, start, state } = setup(t, { flights: [flightOf(3), flightOf(9)], answers: [new ProviderUnavailable('usage limit')] });
  await start('once', { config: onlyThese(9) });
  world.plan.answers = ['{"honest": true, "reason": "ok"}'];
  await start('once', { config: onlyThese(9) });
  assert.deepEqual([state().shift.restarts, state().shift.only, state().flights.map(({ flight }) => flight.number)], [1, [9], [9]]);
});

test('once goes on with a flight that had to wait', async (t) => {
  const { world, start, state, statuses } = setup(t, { answers: [new ProviderUnavailable('usage limit')] });
  await start('once');
  assert.equal(state().shift.finishedAt, null);
  const { runId } = state().shift;
  world.plan.answers = ['{"honest": true, "reason": "ok"}'];
  await start('once');
  assert.deepEqual([state().shift.runId, state().shift.restarts, statuses()], [runId, 1, ['landed']]);
});

test('once reports that GitHub was out of reach', async (t) => {
  const { start } = setup(t, { polls: [new Error('offline')] });
  assert.equal((await start('once')).reached, false);
});

test('the next watch is a new shift, which leaves flights with a fix PR alone', async (t) => {
  const { world, start, state } = setup(t);
  await start();
  const { runId } = state().shift;
  await start();
  assert.notEqual(state().shift.runId, runId);
  assert.deepEqual(state().flights, []);
  assert.equal(world.named('repair').length, 1);
});

test('a shift found after its hours is closed before the next one starts', async (t) => {
  const { root, clock, start, state } = setup(t, { ...quick, answers: [] });
  const stop = new Error('killed');
  await assert.rejects(start('watch', { run: { sleep: async () => { throw stop; } } }), stop);
  const { runId, finishedAt } = state().shift;
  assert.equal(finishedAt, null);
  clock.advance(9 * HOUR);
  await start('once');
  assert.notEqual(state().shift.runId, runId);
  const old = JSON.parse(readFileSync(join(root, 'runs', `${runId}-summary.json`), 'utf8'));
  assert.notEqual(old.shift.finishedAt, null);
  assert.equal(old.shift.headline, JSON.parse(NEWS).headline);
});

/** Counts the Mechanics that are alive, of which Omega allows one. */
function countCrews(world) {
  const crews = { made: 0, alive: 0, most: 0 };
  const connect = () => {
    crews.made += 1;
    crews.alive += 1;
    crews.most = Math.max(crews.most, crews.alive);
    const dispose = async () => {
      await new Promise(setImmediate);
      crews.alive -= 1;
    };
    return { ...world.parts, mechanic: { ...world.parts.mechanic, dispose } };
  };
  return { crews, connect };
}

test('a resumed shift has one crew, and an old one is gone before the next shift has its own', async (t) => {
  const { world, clock, start } = setup(t, { answers: [new ProviderUnavailable('usage limit')] });
  const { crews, connect } = countCrews(world);
  await start('once', { run: { connect } });
  await start('once', { run: { connect } });
  assert.deepEqual(crews, { made: 2, alive: 0, most: 1 });
  clock.advance(9 * HOUR);
  await start('once', { run: { connect } });
  assert.deepEqual(crews, { made: 4, alive: 0, most: 1 });
});

test('the crew is disposed of when a shift cannot be closed or cannot begin', async (t) => {
  const { root, world, clock, start, state } = setup(t, { answers: [new ProviderUnavailable('usage limit')] });
  const { crews, connect } = countCrews(world);
  await start('once', { run: { connect } });
  // A folder where the report has to go.
  const report = join(root, 'runs', `${state().shift.runId}-report.html`);
  rmSync(report);
  mkdirSync(report);
  clock.advance(9 * HOUR);
  await assert.rejects(start('once', { run: { connect } }));
  assert.deepEqual(crews, { made: 2, alive: 0, most: 1 });

  const broken = () => ({ ...connect(), get github() { throw new Error('no crew'); } });
  await assert.rejects(start('once', { run: { connect: broken } }), /no crew/);
  assert.deepEqual(crews, { made: 3, alive: 0, most: 1 });
});

test('no checkout is touched before the Mechanic is ready', async (t) => {
  const { world, start } = setup(t);
  let calls;
  const ready = new Promise((resolve) => { setTimeout(resolve, 50); }).then(() => { calls = world.calls().length; });
  await start('once', { run: { connect: () => ({ ...world.parts, mechanic: { ...world.parts.mechanic, ready } }) } });
  assert.equal(calls, 0);
});

test('once does not take over an open watch, but watch takes over an open once', async (t) => {
  const watching = setup(t, quick);
  await assert.rejects(watching.start('watch', { run: { sleep: async () => { throw new Error('killed'); } } }), /killed/);
  await assert.rejects(watching.start('once'), /run "watch" to go on/);

  const waiting = setup(t, { answers: [new ProviderUnavailable('usage limit')] });
  await waiting.start('once');
  const { runId } = waiting.state().shift;
  await waiting.start('watch');
  assert.notEqual(waiting.state().shift.runId, runId);
});

const DISHONEST = '{"honest": false, "reason": "It special-cases 2."}';
const USED_UP = 'The budget for one pull request is used up: about $5.10 of $5.00, estimated at list prices.';
const withLimits = (flightUsd, nightUsd) => ({ config: { budget: { flightUsd, nightUsd } } });
const callsOf = (world, ...names) => names.map((name) => world.named(name).length);

test('a flight that used up its budget gets no further attempt, but the running one is finished', async (t) => {
  const used = { navigate: 0, repair: 5_100_000, review: 0 };
  const { world, start, state } = setup(t, { used, answers: [DISHONEST] });
  await start('once', withLimits(5, 30));
  const [{ result }] = state().flights;
  assert.deepEqual([result.status, result.why, result.repairs.length], ['diverted', USED_UP, 1]);
  assert.deepEqual(callsOf(world, 'navigate', 'repair', 'review', 'announce'), [1, 1, 1, 1]);
});

test('a repair does not start when the Navigator used up the budget', async (t) => {
  const { world, start, state } = setup(t, { used: { navigate: 5_100_000 } });
  await start('once', withLimits(5, null));
  const [{ result }] = state().flights;
  assert.deepEqual([result.status, result.why], ['diverted', USED_UP]);
  assert.deepEqual(callsOf(world, 'navigate', 'repair'), [1, 0]);
});

test('when the budget of the night is used up, only what needs a repair is diverted', async (t) => {
  const [red, flaky, held] = ['d', 'e', 'f'].map((digit) => digit.repeat(40));
  const flights = [flightOf(3), ...[[9, red], [11, flaky], [12, held]].map(([number, sha]) => flightOf(number, { id: `pr${number}-${sha.slice(0, 8)}`, sha }))];
  const runs = { [BASE]: failing('old'), [red]: failing('adds'), [flaky]: [failing('adds'), passing()], [held]: failing('old') };
  const { world, start, state, statuses, file } = setup(t, { flights, runs, used: { navigate: 0, repair: 30_100_000, review: 0, announce: 0 } });
  await start('once', withLimits(null, 30));
  assert.deepEqual(statuses(), ['landed', 'diverted', 'turbulence', 'holding']);
  assert.equal(state().flights[1].result.why, 'The budget for the night is used up: about $30.10 of $30.00, estimated at list prices.');
  assert.deepEqual(callsOf(world, 'navigate', 'repair', 'announce'), [1, 1, 1]);
  assert.match(file('-report.html'), /Used by the models<\/dt><dd><p>about \$30\.10 of \$30\.00, estimated at list prices</);
});

test('what was used before a cut still counts, and a resumed session counts once', async (t) => {
  const used = { navigate: 100_000, repair: [2_000_000, 5_000_000], review: 0, announce: 0 };
  const { world, start, state, file } = setup(t, { used, answers: [DISHONEST] });
  const { diff } = world.parts.git;
  // After Tirion's result is noted and before the step is in the checkpoint.
  world.parts.git.diff = async () => { throw new ProviderUnavailable('cut off'); };
  await start('once', withLimits(5, 30));
  assert.deepEqual(state().shift.spend.map(({ usdMicros }) => usdMicros), [100_000, 2_000_000]);
  world.parts.git.diff = diff;
  await start('once', withLimits(5, 30));
  const [{ result }] = state().flights;
  assert.deepEqual([result.status, result.why], ['diverted', USED_UP]);
  assert.deepEqual(callsOf(world, 'navigate', 'repair'), [1, 2]);
  assert.match(file('-report.html'), /about \$5\.10 of \$30\.00/);
});

test('results without an estimate stop no flight, and each is logged once', async (t) => {
  const { start, statuses, events, file } = setup(t, { used: { navigate: null, repair: null, review: null, announce: null } });
  await start('once', withLimits(0.01, 0.01));
  assert.deepEqual(statuses(), ['landed']);
  assert.equal(events().filter(({ event }) => event === 'spend-unknown').length, 4);
  assert.match(file('-report.html'), /about \$0\.00 of \$0\.01, estimated at list prices, not known for 4 of 4 runs/);
});

test('without limits no flight is stopped, whatever was used', async (t) => {
  const { world, start } = setup(t, { used: { navigate: 1e9, repair: 1e9 }, answers: [DISHONEST] });
  await start('once');
  assert.deepEqual(callsOf(world, 'navigate', 'repair', 'review'), [2, 2, 2]);
});

test('no secret and no local path gets into the run files', async (t) => {
  const token = `ghp_${'x'.repeat(36)}`;
  const { world, start, file } = setup(t);
  world.parts.git.mergeBase = async () => { throw new Error(`cannot read ${join(homedir(), 'keys')} with ${token}`); };
  await start('once');
  for (const ending of ['.jsonl', '.log', '-report.html', '-report.md', '-summary.json']) {
    const text = file(ending);
    assert.ok(!text.includes(token), ending);
    assert.ok(!text.replaceAll('\\\\', '\\').includes(homedir()), ending);
  }
  assert.match(file('-summary.json'), /cannot read ~/);
});
