import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { test } from 'node:test';
import { createCrew } from '../src/crew.mjs';
import { createDispatcher } from '../src/dispatcher.mjs';
import { run } from '../src/exec.mjs';
import { Unreachable } from '../src/flight.mjs';
import { createGit } from '../src/git.mjs';
import { createScrub } from '../src/scrub.mjs';
import { ProviderUnavailable } from '../src/tirion.mjs';
import { ADVICE, BASE, configOf, createWorld, DIFF, failing, flightOf, HEAD, passing, TIP } from './fixtures/fake-world.mjs';

function setup(t, scenario, change = {}) {
  const root = mkdtempSync(join(tmpdir(), 'redeye crew '));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 5 }));
  const world = createWorld(root, scenario);
  world.parts.sonar.diagnose = async () => ({ ...world.plan.prGate, findings: world.plan.findings });
  const config = configOf(root, change);
  const events = [];
  const newCrew = (options) => createCrew({
    ...options, config, scrub: createScrub({ root }), stateDir: config.stateDir, shiftDir: join(root, 'shift'), log: (...event) => events.push(event), ...world.parts,
    recall: async (clues) => (scenario?.lessons ? [...scenario.lessons, clues.join(' ')] : []),
    readLog: () => events.map(([agent, event, data]) => ({ agent, event, ...data })),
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
  const commit = '1'.repeat(40);
  assert.deepEqual(file.repairs, [{
    attempt: 1, session: 'sess_1', state: 'completed', files: 1, lines: 2, seconds: 5, tokens: { input: 10, output: 2 }, reasons: [],
    refusedBy: null, commit, patch: DIFF, gate: { state: 'passed', conditions: [], sha: commit }, secretsScan: 'clean',
  }]);
  assert.deepEqual(file.fix, { number: 100, url: 'https://github.com/acme/app/pull/100', sha: commit });
  assert.deepEqual(file.gate, { state: 'passed', conditions: [] });

  assert.deepEqual(names().filter((name) => name !== 'checkout'), [
    'sync', 'test', 'test', 'test', 'navigate', 'repair', 'commit', 'test', 'test', 'review', 'push', 'open', 'gate', 'checks', 'comment',
  ]);
  assert.deepEqual(world.named('test').map(({ detail }) => detail), [HEAD, HEAD, BASE, commit, commit]);
  assert.equal(file.proofs, 2);
  assert.match(world.named('open')[0].detail.body, /The tests ran twice after the repair/);
  assert.equal(world.named('checkout').filter(({ detail }) => detail.sha === commit).length, 1, 'both runs use the same checkout');
  assert.deepEqual(world.named('push')[0].detail, { sha: commit, branch: 'redeye/pr7-aaaaaaaa' });
  assert.deepEqual(world.named('gate')[0].detail, { pullRequest: 100, sha: commit });
  assert.deepEqual(world.named('checks')[0].detail, { sha: commit, expected: ['lint', 'unit'] });
  assert.deepEqual(file.ci, { sha: commit, alsoRedOnBase: [], unchecked: [] });
  const { number, marker, body } = world.named('comment')[0].detail;
  assert.deepEqual([number, marker], [7, 'pr7-aaaaaaaa']);
  assert.match(body, /pull\/100/);
  assert.deepEqual(readdirSync(join(root, 'work', 'trees')), []);
});

test('the Reviewer sees the failure, the diff of the pull request and the whole repair', async (t) => {
  const { world, fly } = setup(t);
  await fly();
  const request = world.named('review')[0].detail;
  assert.ok(request.includes(DIFF));
  assert.match(request, /adds broke/);
  assert.match(request, /BEGIN DIFF OF THE PULL REQUEST \w+\nthe diff of the PR\n/);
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

const testsOf = (world, sha) => world.named('test').filter(({ detail }) => detail === sha).length;

test('another Docker image runs the base again, and the same one does not', async (t) => {
  const { world, newCrew } = setup(t);
  await newCrew({ imageId: 'sha256:1' }).fly(flightOf(7));
  await newCrew({ imageId: 'sha256:1' }).fly(flightOf(8));
  assert.equal(testsOf(world, BASE), 1);
  await newCrew({ imageId: 'sha256:2' }).fly(flightOf(9));
  assert.equal(testsOf(world, BASE), 2);
});

test('a base result that an older Redeye saved, without the passed tests, is not used', async (t) => {
  const { root, world, fly } = setup(t);
  const { test: command, junit, sandbox, image } = configOf(root).target;
  mkdirSync(join(root, 'state', 'bases'), { recursive: true });
  const path = join(root, 'state', 'bases', `${BASE}.json`);
  const recipe = JSON.stringify([command, junit, sandbox, image]);
  writeFileSync(path, JSON.stringify({ recipe, run: { ran: 3, failed: [], error: null } }));
  assert.equal((await fly()).status, 'landed');
  assert.equal(testsOf(world, BASE), 1);
  assert.ok(JSON.parse(readFileSync(path, 'utf8')).run.passed.includes('adds'));
});

test('a test that disappears is not a repair', async (t) => {
  const fix = { ...passing(), passed: [...failing('adds').passed, 'new'] };
  const { world, fly } = setup(t, { runs: { fix } });
  const file = await fly();
  assert.equal(file.status, 'diverted');
  assert.deepEqual(file.repairs[0].reasons, ['Did not run after the repair: adds.']);
  assert.equal(world.named('review').length, 0);
});

test('what is red on the base too may stay red, and the comment says so', async (t) => {
  const { world, fly } = setup(t, { runs: { [HEAD]: failing('adds', 'old'), [BASE]: failing('old'), fix: failing('old') } });
  const file = await fly();
  assert.deepEqual([file.status, file.failures, file.stillRed], ['landed', ['adds'], ['old']]);
  assert.equal(file.why, 'adds passes on the base and failed twice here.');
  for (const call of ['open', 'comment']) assert.match(world.named(call)[0].detail.body, /Still red, and red on the base too: `old`\./);
});

for (const [title, fix, runs, reason] of [
  ['a repair that fails its first run is not run again', [failing('adds'), passing()], 1, 'Still failing: adds.'],
  ['a repair that passes only once is refused', [passing(), failing('adds')], 2, 'Passed once and failed once after the repair: adds.'],
  ['a repair that breaks another test in its second run is refused', [passing(), failing('divides')], 2, 'Newly failing: divides.'],
  ['a second run that cannot be used proves nothing', [passing(), broken('timed out')], 2, 'The after run could not be used: timed out.'],
]) {
  test(title, async (t) => {
    const { world, fly } = setup(t, { runs: { fix } }, { maxRepairs: 1 });
    const file = await fly();
    assert.deepEqual([file.status, file.proofs], ['diverted', null]);
    assert.deepEqual([file.repairs[0].refusedBy, file.repairs[0].reasons], ['Inspector', [reason]]);
    assert.equal(testsOf(world, '1'.repeat(40)), runs);
    assert.equal(world.named('review').length, 0);
  });
}

test('what is red on the base and in only one of the two runs counts as still red', async (t) => {
  const old = ['divides', 'db > connects'];
  const runs = { [HEAD]: failing('adds', ...old), [BASE]: failing(...old), fix: old.map((id) => failing(id)) };
  const file = await setup(t, { runs }).fly();
  assert.deepEqual([file.status, file.proofs, file.stillRed], ['landed', 2, old]);
});

/** A flight that stopped at the Navigator, so that its proof is left to a new crew. */
async function stopBeforeProof(t) {
  const crew = setup(t, { advice: [new ProviderUnavailable('usage limit')] });
  await assert.rejects(crew.fly(), ProviderUnavailable);
  crew.world.plan.advice = [ADVICE];
  return { ...crew, evidence: join(crew.root, 'state', 'evidence', 'pr7-aaaaaaaa-head.json') };
}

test('the passed tests of the head are kept as evidence, and in no checkpoint', async (t) => {
  const { root, world, fly, evidence } = await stopBeforeProof(t);
  assert.ok(JSON.parse(readFileSync(evidence, 'utf8')).passed.includes('divides'));
  const file = await fly();
  assert.equal(file.status, 'landed');
  assert.equal(testsOf(world, HEAD), 2);
  const folder = join(root, 'shift', 'flights', 'pr7-aaaaaaaa');
  const saved = ['checkpoint.json', 'journal.jsonl'].map((name) => readFileSync(join(folder, name), 'utf8'));
  for (const text of [JSON.stringify(file), ...saved]) assert.doesNotMatch(text, /divides/);
});

test('without its evidence the head is run again, away from the tree of the repair', async (t) => {
  const { world, fly, evidence } = await stopBeforeProof(t);
  rmSync(evidence);
  assert.equal((await fly()).status, 'landed');
  assert.equal(testsOf(world, HEAD), 3);
  assert.equal(world.named('checkout').filter(({ detail }) => detail.name === 'pr7-aaaaaaaa').length, 3, 'head, rerun and the attempt');
  assert.ok(existsSync(evidence));
});

test('a head or a base that can no longer be run is not the fault of the repair', async (t) => {
  for (const [sha, folder] of [[HEAD, 'evidence'], [BASE, 'bases']]) {
    const { root, world, fly } = await stopBeforeProof(t);
    rmSync(join(root, 'state', folder), { recursive: true });
    world.plan.runs[sha] = broken('timed out');
    const file = await fly();
    assert.deepEqual([file.status, file.why], ['diverted', 'The repair could not be proven: timed out.']);
    assert.equal(file.repairs.length, 1);
  }
});

const green = { runs: { [HEAD]: passing() } };
const sonarFlight = { failedChecks: ['SonarCloud Code Analysis', 'lint'] };
const finding = { rule: 'js:S1', severity: 'MAJOR', message: 'Remove this.', path: 'src/add.mjs', line: 4 };

test('green here and red on the base too is inherited, and names the checks', async (t) => {
  const file = await setup(t, { ...green, tipChecks: ['unit', 'x'] }).fly();
  assert.deepEqual([file.status, file.verdict, file.failures, file.base], ['holding', 'inherited', [], TIP]);
  assert.match(file.why, /unit/);
});

const noteOf = (text) => ({ line: text.split('\n')[0], whole: text.replaceAll('\n', ' '), where: '.github' });

/** The fake GitHub has no notes of its own. `here` and `base` are what the jobs of the two commits say, by name, or an Error. */
function flyWithNotes(t, here, base, failedChecks = Object.keys(base)) {
  const crew = setup(t, { ...green, tipChecks: [...failedChecks, 'x'], flight: { failedChecks } });
  const asked = [];
  const says = { [HEAD]: here, [TIP]: base };
  crew.world.parts.github.failureNotes = async ({ sha, names }) => {
    asked.push({ sha, names });
    if (says[sha] instanceof Error) throw says[sha];
    return new Map(names.map((name) => [name, (says[sha][name] ?? []).map(noteOf)]));
  };
  return { ...crew, asked, says };
}

test('a check that is red on the base too says why, in the words of GitHub', async (t) => {
  const notes = ["The version '3.8' was not found for Ubuntu 26.04.", 'Second.'];
  const { asked, fly } = flyWithNotes(t, { unit: notes }, { unit: notes });
  const file = await fly();
  assert.deepEqual([file.status, file.notes], ['holding', notes]);
  assert.deepEqual(asked, [{ sha: TIP, names: ['unit'] }, { sha: HEAD, names: ['unit'] }]);
  assert.equal(file.why, `Not this pull request. The same checks are red on main: unit. GitHub says: ${notes[0]}`);
});

const NO_PYTHON = "The version '3.8' was not found for Ubuntu 26.04.";
const ASSERTION = 'AssertionError: assert 3 == 4';
const EXIT = 'Process completed with exit code 1.';
const UNCHECKED = 'Only the names match; the cause was not checked.';

test('another error in a job that is red on the base too does not hold the flight, and both errors are named', async (t) => {
  const { fly } = flyWithNotes(t, { 'build (3.8)': [NO_PYTHON, ASSERTION, EXIT] }, { 'build (3.8)': [EXIT, NO_PYTHON] });
  const file = await fly();
  assert.deepEqual([file.status, file.verdict, file.notes], ['diverted', 'green', []]);
  assert.equal(file.why, `build (3.8) is red on main too, but for another reason. Here: ${ASSERTION}. On main: ${NO_PYTHON}`);
});

test('the note of one job does not confirm another job', async (t) => {
  const { fly } = flyWithNotes(t, { a: ['No space left.'], b: ['No network.'] }, { a: ['No network.'], b: ['No space left.'] });
  const file = await fly();
  assert.equal(file.status, 'diverted');
  assert.equal(file.why, 'a is red on main too, but for another reason. Here: No space left. On main: No network. For another reason too: b.');
});

test('a job whose notes say nothing, or cannot be read, is held by its name alone', async (t) => {
  for (const [here, base] of [
    [[], [NO_PYTHON]], [[EXIT], [NO_PYTHON]], [[ASSERTION], [EXIT]], [[EXIT], [EXIT]], [['The operation was canceled.'], [NO_PYTHON]],
    [["Error: The process '/usr/bin/python' failed with exit code 1"], ["Error: The process '/usr/bin/python' failed with exit code 1"]],
  ]) {
    const file = await flyWithNotes(t, { unit: here }, { unit: base }).fly();
    assert.deepEqual([file.status, file.notes], ['holding', base]);
    assert.ok(file.why.endsWith(`unit. ${UNCHECKED}`), file.why);
  }
  const unread = await flyWithNotes(t, new Error('HTTP 502'), { unit: [NO_PYTHON] }).fly();
  assert.deepEqual([unread.status, unread.notes], ['holding', [NO_PYTHON]]);
  assert.ok(unread.why.endsWith(UNCHECKED), unread.why);
});

test('a job that was not checked is told apart from one that was', async (t) => {
  const file = await flyWithNotes(t, { a: [NO_PYTHON], lint: [EXIT] }, { a: [NO_PYTHON], lint: [EXIT] }).fly();
  assert.equal(file.status, 'holding');
  assert.ok(file.why.endsWith(`: a, lint. lint: ${UNCHECKED} For the others GitHub says: ${NO_PYTHON}`), file.why);
});

const sameCause = async (t, here, base) => (await flyWithNotes(t, { unit: [here] }, { unit: [base] }).fly()).status === 'holding';

test('what differs from run to run does not make another error', async (t) => {
  for (const [here, base] of [
    ['2026-12-21T16:30:01.123Z Timed out after 12.3s in /tmp/build-a1/src', '2026-12-22T04:02:59Z Timed out after 9s in /tmp/build-b2/src'],
    ['Timed out at 16:30:01 after 2m13s', 'Timed out at 04:02:59 after 1m9s'],
    ['No answer in 12 seconds', 'No answer in 3.5 seconds'],
    ['Lost C:\\Users\\runner\\AppData\\Local\\Temp\\x1\\a.txt', 'Lost C:\\Users\\runner\\AppData\\Local\\Temp\\y2\\a.txt'],
    ['Lost /var/folders/ab/cd/T/x1', 'Lost /var/folders/ef/gh/T/y2'],
    ['Lost /home/runner/work/_temp/x1.sh', 'Lost /home/runner/work/_temp/y2.sh'],
    ['No artifact for a1b2c3d', `No artifact for ${'9f'.repeat(20)}`],
    ['Request 0f8fad5b-d9cb-469f-a165-70867728950e failed', 'Request 7c9e6679-7425-40de-944b-e07fc1f90ae7 failed'],
    ['Run 20457190311 is gone, pid 812', 'Run 20457190399 is gone, pid 77'],
    ['assert <Foo object at 0x7f12ab> == 3', 'assert <Foo object at 0x7f99cd> == 3'],
  ]) assert.equal(await sameCause(t, here, base), true, here);
});

test('versions, names and compared values do make another error', async (t) => {
  for (const [here, base] of [
    [NO_PYTHON, NO_PYTHON.replace('3.8', '3.9')], ['TypeError: x', 'ValueError: x'], ['FAILED test_a', 'FAILED test_b'],
    ['assert 3 == 4', 'assert 3 == 5'], ['2 tests failed', '3 tests failed'],
    // A repository about time compares times.
    ['assert 2013-05-05T12:30:45Z == x', 'assert 2013-05-06T12:30:45Z == x'], ['expected 5s, got 6s', 'expected 5s, got 7s'],
    ['Two lines\nassert a', 'Two lines\nassert b'],
  ]) assert.equal(await sameCause(t, here, base), false, here);
  const file = await flyWithNotes(t, { unit: ['Two lines\nassert a'] }, { unit: ['Two lines\nassert b'] }).fly();
  assert.match(file.why, /Here: Two lines assert a\. On main: Two lines assert b\.$/);
});

test('the jobs of a base commit are asked once for all flights, and again only when that failed', async (t) => {
  const notes = { unit: [NO_PYTHON], lint: ['No network.'] };
  const { asked, says, newCrew } = flyWithNotes(t, notes, new Error('HTTP 502'), ['unit', 'lint']);
  const crew = newCrew();
  const flyOne = (number, ...failedChecks) => crew.fly(flightOf(number, { id: `pr${number}-aaaaaaaa`, failedChecks }));
  assert.deepEqual((await flyOne(7, 'unit')).notes, []);
  says[TIP] = notes;
  assert.deepEqual((await flyOne(8, 'unit')).notes, notes.unit);
  assert.deepEqual((await flyOne(9, 'unit')).notes, notes.unit);
  assert.deepEqual((await flyOne(10, 'unit', 'lint')).notes, [NO_PYTHON, 'No network.']);
  assert.deepEqual(asked.filter(({ sha }) => sha === TIP).map(({ names }) => names), [['unit'], ['unit'], ['lint']]);
});

test('without a note the flight still holds, and says that only the names match', async (t) => {
  const why = `Not this pull request. The same checks are red on main: unit. ${UNCHECKED}`;
  const silent = flyWithNotes(t, { unit: [] }, { unit: [] });
  const file = await silent.fly();
  assert.deepEqual([file.status, file.notes, file.why], ['holding', [], why]);
  assert.ok(!silent.events.some(([, event]) => event === 'notes-failed'));

  const down = flyWithNotes(t, new Error('HTTP 502'), new Error('HTTP 502'), ['unit']);
  const held = await down.fly();
  assert.deepEqual([held.status, held.notes, held.why], ['holding', [], why]);
  const [agent, , { flight, error }] = down.events.find(([, event]) => event === 'notes-failed');
  assert.deepEqual([agent, flight, error.message], ['inspector', 'pr7-aaaaaaaa', 'HTTP 502']);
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
  assert.deepEqual([file.proofs, testsOf(world, '1'.repeat(40))], [1, 1]);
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

for (const [state, why] of [['pending', /no finished analysis of this commit/], ['passed', /gate passed/], ['none', /no verdict/]]) {
  test(`old findings are not repaired when the analysis of this commit is ${state}`, async (t) => {
    const prGate = { state, conditions: [] };
    const { world, fly } = setup(t, { ...green, flight: sonarFlight, tipChecks: ['lint'], findings: [finding], prGate });
    const file = await fly();
    assert.deepEqual([file.status, file.verdict, file.issues, file.repairs], ['diverted', 'green', [], []]);
    assert.match(file.why, why);
    assert.equal(world.named('repair').length, 0);
  });
}

test('a PR that is red in SonarQube and in another job goes to a person, with both reasons', async (t) => {
  const scenario = { ...green, flight: sonarFlight, findings: [finding] };
  const { world, fly } = setup(t, scenario);
  const file = await fly();
  assert.equal(file.status, 'diverted');
  assert.match(file.why, /failure of lint could not be reproduced\. .*SonarQube gate fails.*src\/add\.mjs:4 js:S1: Remove this\./);
  assert.equal(world.named('repair').length, 0);

  const pending = await setup(t, { ...scenario, prGate: { state: 'pending', conditions: [] } }).fly();
  assert.match(pending.why, /failure of lint could not be reproduced\. .*not checked/);
  assert.doesNotMatch(pending.why, /Remove this/);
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

test('a repair that only undoes the pull request is refused twice, then a person decides', async (t) => {
  const { world, fly } = setup(t, { kept: [] });
  const file = await fly();
  assert.equal(file.status, 'diverted');
  assert.match(file.why, /takes the pull request back/);
  assert.equal(world.named('repair').length, 2);
  assert.match(world.named('repair')[1].detail.order, /takes the pull request back instead of repairing it/);
  assert.equal(world.named('push').length + world.named('review').length, 0);
  assert.equal(file.repairs[0].refusedBy, 'Mechanic');
  assert.ok(file.repairs[0].patch.includes('src/add.mjs'));
  assert.deepEqual(file.repairs.map(({ commit }) => commit), ['1'.repeat(40), '2'.repeat(40)]);
});

test('each repair keeps who refused it, its commit if it got one, and its patch', async (t) => {
  const answers = ['{"honest": false, "reason": "It special-cases 2."}'];
  const { repairs } = await setup(t, { diff: [cheat, DIFF], answers }).fly();
  assert.deepEqual(repairs.map(({ refusedBy, commit, patch }) => [refusedBy, commit, patch]), [
    ['Mechanic', null, cheat], ['Reviewer', '1'.repeat(40), DIFF],
  ]);
});

test('a kept patch is short, never holds a credential, and is not sent to a model', async (t) => {
  const long = DIFF.replace('a + b;', `a + b; // ${'x'.repeat(10_000)}`);
  // Assembled at run time so secret scanners do not flag this file.
  const secret = DIFF.replace('a + b;', `a + b; // ghp_${'a'.repeat(36)}`);
  const { world, fly } = setup(t, { diff: [long, secret], kept: [] });
  const { repairs } = await fly();
  assert.deepEqual(repairs.map(({ patch }) => patch), [long.slice(0, 6000), '']);
  for (const { detail } of [world.named('navigate')[1], { detail: world.named('repair')[1].detail.order }]) assert.doesNotMatch(detail, /xxx/);
});

const leak = { rule: 'S6689', name: 'GitHub Token', line: 2 };
const LEAKED = "src/add.mjs: Tirion's secrets scan found a GitHub Token (S6689) on line 2";

/** Every file that is scanned goes to `scanned`, as [checkout, path]. */
function setupScan(t, scenario) {
  const crew = setup(t, scenario);
  const { scanSecrets } = crew.world.parts;
  const scanned = [];
  crew.world.parts.scanSecrets = (file) => {
    scanned.push([basename(file.dir), file.path]);
    return scanSecrets(file);
  };
  return { ...crew, scanned };
}

test('a secret that the repair brings in is refused, and its patch is not kept', async (t) => {
  for (const secretsBefore of [[], [{ ...leak, rule: 'S1' }]]) {
    const { world, scanned, fly } = setupScan(t, { secrets: [leak], secretsBefore });
    const file = await fly();
    assert.equal(file.status, 'diverted');
    const [{ refusedBy, reasons, patch, secretsScan }] = file.repairs;
    assert.deepEqual([refusedBy, reasons, patch, secretsScan], ['Mechanic', [LEAKED], '', undefined]);
    assert.deepEqual(scanned.slice(0, 2), [['pr7-aaaaaaaa', 'src/add.mjs'], ['pr7-aaaaaaaa-proof', 'src/add.mjs']]);
    assert.ok(world.named('checkout').some(({ detail }) => detail.name === 'pr7-aaaaaaaa-proof' && detail.sha === HEAD));
    assert.ok(world.named('repair')[1].detail.order.includes(LEAKED));
    assert.equal(world.named('push').length + world.named('review').length, 0);
  }
});

test('a secret that the author had in that file already is not the fault of the repair', async (t) => {
  const file = await setup(t, { secrets: [leak], secretsBefore: [{ ...leak, line: 9 }] }).fly();
  assert.deepEqual([file.status, file.repairs[0].secretsScan], ['landed', 'clean']);
});

test('a file that the repair adds is not looked for in the commit of the author', async (t) => {
  const { world, scanned, fly } = setupScan(t, { secrets: [leak], secretsBefore: null });
  const { changes } = world.parts.git;
  world.parts.git.changes = async (...range) => ({ ...await changes(...range), text: DIFF.replace('index ', 'new file mode 100644\nindex ') });
  assert.deepEqual((await fly()).repairs[0].reasons, [LEAKED]);
  assert.ok(scanned.every(([tree]) => tree === 'pr7-aaaaaaaa'));
});

test('a secrets scan without an answer is no pass and no refusal', async (t) => {
  for (const scenario of [{ secrets: null }, { secrets: [leak], secretsBefore: null }]) {
    const { events, fly } = setup(t, scenario);
    const file = await fly();
    assert.deepEqual([file.status, file.repairs[0].secretsScan], ['landed', 'not checked']);
    assert.deepEqual(events.filter(([, event]) => event === 'secrets-scan-unavailable'), [
      ['mechanic', 'secrets-scan-unavailable', { flight: 'pr7-aaaaaaaa', attempt: 1, paths: ['src/add.mjs'] }],
    ]);
  }
});

test('the last refusal says why, also when Tirion never finished', async (t) => {
  const refused = await setup(t, { diff: cheat }).fly();
  assert.match(refused.why, / No repair was good enough: test\/add\.test\.mjs: protected path$/);
  const unfinished = await setup(t, { repairs: [{ state: 'failed' }] }).fly();
  assert.match(unfinished.why, / No repair was good enough: Tirion did not finish it\.$/);
});

const SAYS = 'I made no edits: the existing tests rule out both changes in this pull request.';
const toldBy = (text) => ({ diff: '', repairs: [{ state: 'completed', text }] });
const quoteIn = ({ repairs }) => /^Tirion changed nothing and says: "([^"]*)"$/.exec(repairs[0].reasons[0])?.[1];

test('when Tirion changes nothing and says why, the flight ends at once with its words', async (t) => {
  const { world, fly } = setup(t, toldBy(`${SAYS}\n\nMore about it.`));
  const file = await fly();
  const reason = `Tirion changed nothing and says: "${SAYS}"`;
  assert.deepEqual([file.status, file.why], ['diverted', `adds passes on the base and failed twice here. ${reason}`]);
  assert.deepEqual(file.repairs.map(({ refusedBy, reasons, commit }) => [refusedBy, reasons, commit]), [['Mechanic', [reason], null]]);
  assert.equal(world.named('repair').length, 1);
  assert.equal(world.named('commit').length, 0);
});

test('an empty diff without a word is refused as before, and tried again', async (t) => {
  for (const text of ['', ' \n\n', '| a | b |\n|---|---|']) {
    const { world, fly } = setup(t, toldBy(text));
    const file = await fly();
    assert.match(file.why, / No repair was good enough: empty diff$/);
    assert.equal(world.named('repair').length, 2);
  }
});

test('what Tirion says beside a change, or in a run that failed, ends nothing', async (t) => {
  const changed = await setup(t, { ...toldBy(SAYS), diff: DIFF }).fly();
  assert.equal(changed.status, 'landed');
  const failed = await setup(t, { diff: '', repairs: [{ state: 'failed', text: SAYS }] }).fly();
  assert.match(failed.why, / No repair was good enough: Tirion did not finish it\.$/);
  assert.equal(failed.repairs.length, 2);
});

test('the words of Tirion are one line of its first paragraph, and cannot leave their quotes', async (t) => {
  const text = '\n## Result\r\n\r\n| test | why |\n|---|---|\n| a | b |\n\nI made "no"\r\n  edits.\n| c | d |\n\nMore.';
  assert.equal(quoteIn(await setup(t, toldBy(text)).fly()), "I made 'no' edits.");
});

test('long words of Tirion end with a sentence or a word', async (t) => {
  const first = `${'word '.repeat(60)}end.`;
  for (const [text, expected] of [
    [`${first} ${'more '.repeat(60)}`, first],
    [`No. ${'word '.repeat(100)}`, `No. ${'word '.repeat(79).trim()}…`],
    ['x'.repeat(500), `${'x'.repeat(399)}…`],
    ['x'.repeat(400), 'x'.repeat(400)],
  ]) assert.equal(quoteIn(await setup(t, toldBy(text)).fly()), expected);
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
  for (const name of ['push', 'open', 'gate', 'checks', 'comment']) assert.equal(world.named(name).length, 0, name);
});

test('a PR that moved on before publishing is rebooked', async (t) => {
  const { world, fly } = setup(t, { current: false });
  assert.equal((await fly()).status, 'rebooked');
  assert.equal(world.named('push').length, 0);
});

const red = { state: 'failed', conditions: [{ metric: 'new_coverage', actual: '60', threshold: '80', comparator: 'LT' }] };

test('findings of a red gate become the next attempt, on top of the published fix', async (t) => {
  const { world, fly } = setup(t, { gates: [{ ...red, findings: [finding] }, { state: 'passed', conditions: [], findings: [] }] });
  const file = await fly();
  assert.equal(file.status, 'landed');
  assert.match(world.named('repair')[1].detail.order, /new_coverage is 60, the threshold is 80\nsrc\/add\.mjs:4 js:S1: Remove this\./);
  assert.deepEqual(file.repairs.map(({ refusedBy, gate }) => [refusedBy, gate]), [
    ['Dispatcher', { ...red, sha: '1'.repeat(40) }], [null, { state: 'passed', conditions: [], sha: '2'.repeat(40) }],
  ]);
  const starts = world.named('checkout').filter(({ detail }) => detail.name === 'pr7-aaaaaaaa').map(({ detail }) => detail.sha);
  assert.equal(starts.at(-1), '1'.repeat(40), 'a push must be a fast-forward, as Redeye never forces one');
  assert.equal(file.fix.sha, '2'.repeat(40));
  assert.deepEqual(world.named('open').map(({ detail }) => detail.existed), [false, true]);
  assert.equal(world.named('comment').length, 1);
});

const GREEN_GATE = { state: 'passed', conditions: [], findings: [] };
const untested = (actual, threshold = '80') => ({ state: 'failed', conditions: [{ metric: 'new_coverage', actual, threshold, comparator: 'LT' }] });
const NEEDS_A_TEST = "SonarQube wants 80% of the new lines tested. The author's change had 42.9% before the repair too. It needs a test, and Redeye may not write one.";
const LOWERED = 'The repair lowered the tested share of the new lines from 81.3% to 60.0%. Do not restructure code that the tests do not reach.';

test('when the change of the author lacked tests already, there is no second try, and a person reads why', async (t) => {
  const { world, fly } = setup(t, { gates: [untested('42.857142857142854'), GREEN_GATE], coverage: 42.857142857142854 });
  const file = await fly();
  assert.deepEqual([file.status, file.gate.state, file.coverageBefore], ['diverted', 'failed', { share: 42.857142857142854 }]);
  assert.ok(file.why.endsWith(` ${NEEDS_A_TEST}`), file.why);
  assert.deepEqual(file.repairs.map(({ refusedBy, reasons, gate }) => [refusedBy, reasons, gate.state]), [['Dispatcher', [NEEDS_A_TEST], 'failed']]);
  assert.deepEqual(world.named('coverage').map(({ detail }) => detail), [{ pullRequest: 7, sha: HEAD }]);
  for (const [name, times] of [['repair', 1], ['gate', 1], ['comment', 0]]) assert.equal(world.named(name).length, times, name);
});

test('a repair that lowered the tested share goes round again, and the next order says so', async (t) => {
  const { world, fly } = setup(t, { gates: [{ ...untested('60.0'), findings: [finding] }, GREEN_GATE], coverage: 81.25 });
  const file = await fly();
  assert.equal(file.status, 'landed');
  assert.deepEqual(file.repairs[0].reasons, ['The SonarQube gate failed.', LOWERED, 'src/add.mjs:4 js:S1: Remove this.']);
  assert.ok(world.named('repair')[1].detail.order.includes(LOWERED));
});

test('the limit is the one of the condition, and a share right at it is enough', async (t) => {
  const flyWith = (threshold, coverage) => setup(t, { gates: [untested('50', threshold)], coverage }).fly();
  const met = await flyWith('60', 60);
  assert.deepEqual([met.repairs.length, met.repairs[0].reasons[1].includes('from 60.0% to 50.0%')], [2, true]);
  const missed = await flyWith('90', 89.96);
  assert.equal(missed.repairs.length, 1);
  assert.match(missed.why, /wants 90% .* had 89\.96% before/);
});

test('with another failed condition, or a share that is not known, a red gate is told as ever', async (t) => {
  const rating = { metric: 'new_security_rating', actual: '3', threshold: '1', comparator: 'GT' };
  const both = { state: 'failed', conditions: [...untested('42.9').conditions, rating] };
  const cases = [
    [{ gates: [both], coverage: 42.9 }, ['new_coverage is 42.9, the threshold is 80', 'new_security_rating is 3, the threshold is 1'], 1],
    [{ gates: [untested('42.9')], coverage: null }, ['new_coverage is 42.9, the threshold is 80'], 1],
    [{ gates: [untested('42.9', null)], coverage: 42.9 }, ['new_coverage is 42.9, the threshold is null'], 1],
    [{ gates: [{ state: 'failed', conditions: [rating] }], coverage: 42.9 }, ['new_security_rating is 3, the threshold is 1'], 0],
  ];
  for (const [scenario, reasons, asked] of cases) {
    const { world, fly } = setup(t, scenario);
    const file = await fly();
    assert.equal(file.status, 'diverted');
    for (const repair of file.repairs) assert.deepEqual(repair.reasons, ['The SonarQube gate failed.', ...reasons]);
    assert.equal(file.repairs.length, 2);
    assert.equal(world.named('coverage').length, asked, 'the second refusal does not ask again');
  }
});

test('a flight that is cut off before the share is known asks again, and one that knows it does not', async (t) => {
  const { root, world, newCrew, flight, fly } = setup(t, {
    gates: [untested('60.0'), untested('60.0'), GREEN_GATE], coverage: 81.25,
    repairs: [{ state: 'completed' }, { state: 'unavailable' }, { state: 'completed' }],
  });
  const { coverage } = world.parts.sonar;
  world.parts.sonar.coverage = async () => { throw new Error('cut off'); };
  await assert.rejects(fly(), /cut off/);
  assert.equal(newCrew().progress(flight).coverageBefore, null);
  // An older Redeye saved no such field.
  const path = join(root, 'shift', 'flights', 'pr7-aaaaaaaa', 'checkpoint.json');
  const old = JSON.parse(readFileSync(path, 'utf8'), (key, value) => (key === 'coverageBefore' ? undefined : value));
  writeFileSync(path, JSON.stringify(old));

  world.parts.sonar.coverage = coverage;
  await assert.rejects(fly(), ProviderUnavailable);
  assert.deepEqual(newCrew().progress(flight).coverageBefore, { share: 81.25 });
  const file = await fly();
  assert.deepEqual([file.status, file.coverageBefore], ['landed', { share: 81.25 }]);
  assert.equal(world.named('coverage').length, 1);
  assert.ok(world.named('repair').at(-1).detail.order.includes(LOWERED));
  assert.equal(world.named('push').length, 2);
});

const OURS = 'redeye/pr7-aaaaaaaa';
const OLD = 'e'.repeat(40);
const branchesIn = (world, name) => world.named(name).map(({ detail }) => detail.branch);

test('the branch of an earlier night is left alone, and every attempt uses the next name', async (t) => {
  const { world, newCrew, flight } = setup(t, { branches: { [OURS]: OLD }, gates: [red, { state: 'passed', conditions: [] }] });
  const rows = [];
  const file = await newCrew({ effects: { note: (row) => rows.push(row) } }).fly(flight);
  assert.deepEqual([file.status, file.fixBranch], ['landed', `${OURS}-2`]);
  for (const name of ['push', 'open']) assert.deepEqual(branchesIn(world, name), [`${OURS}-2`, `${OURS}-2`], name);
  assert.deepEqual(world.branches(), { [OURS]: OLD, [`${OURS}-2`]: '2'.repeat(40) });
  assert.deepEqual(rows.map(({ stage, payload }) => [stage, payload.branch]), [
    ['push', `${OURS}-2`], ['draft', undefined], ['push', `${OURS}-2`], ['comment', undefined],
  ]);
});

test('a flight cut off right after its push finds that branch again, with a number too', async (t) => {
  for (const [branches, expected] of [[{}, OURS], [{ [OURS]: OLD }, `${OURS}-2`]]) {
    const { world, fly } = setup(t, { branches });
    const { push } = world.parts.git;
    world.parts.git.push = async (...args) => {
      await push(...args);
      throw new Error('cut off');
    };
    await assert.rejects(fly(), /cut off/);
    world.parts.git.push = push;
    const file = await fly();
    assert.deepEqual([file.status, file.fixBranch], ['landed', expected]);
    assert.deepEqual(world.branches(), { ...branches, [expected]: '1'.repeat(40) });
    assert.deepEqual(branchesIn(world, 'open'), [expected]);
  }
});

test('a draft on another branch than that of the attempt before gets a row of its own', async (t) => {
  const { root, world, newCrew, flight } = setup(t, { gates: [red, { state: 'passed', conditions: [] }] });
  const { waitForGate } = world.parts.sonar;
  // A person pushes to the draft while the gate runs.
  world.parts.sonar.waitForGate = async (request) => {
    if (world.named('gate').length === 0) writeFileSync(join(root, 'branches.json'), JSON.stringify({ [OURS]: OLD }));
    return waitForGate(request);
  };
  const rows = [];
  const file = await newCrew({ effects: { note: (row) => rows.push(row) } }).fly(flight);
  assert.deepEqual([file.status, file.fix.number, world.branches()[OURS]], ['landed', 101, OLD]);
  assert.deepEqual(rows.filter(({ stage }) => stage === 'draft').map(({ payload }) => payload), [
    { attempt: 1, number: 100 }, { attempt: 2, number: 101 },
  ]);
});

test('the file of an older Redeye names no branch, so it is the one without a number', async (t) => {
  const { root, world, fly } = setup(t);
  const { fixBranch, ...older } = await fly();
  assert.equal(fixBranch, OURS);
  const dispatcher = createDispatcher({ ...world.parts, config: configOf(root), scrub: createScrub({ root }), effects: { note() {} } });
  await dispatcher.open(older);
  assert.deepEqual(branchesIn(world, 'open'), [OURS, OURS]);
});

test('with a draft already published, an attempt that changes nothing does not end the flight in another way', async (t) => {
  const { world, fly } = setup(t, { ...toldBy(SAYS), diff: [DIFF, ''], gates: [red] });
  const file = await fly();
  assert.deepEqual([file.status, file.fix.number, file.repairs[1].reasons], ['diverted', 100, ['empty diff']]);
  assert.match(file.why, / No repair was good enough: empty diff$/);
  assert.equal(world.named('repair').length, 2);
});

test('a finding that outlives a passed gate is named, and another one in its file is not', async (t) => {
  const flyWith = (findings) => setup(t, {
    ...green, flight: sonarFlight, tipChecks: ['lint'], findings: [finding, { ...finding, line: 9 }], gates: [{ state: 'passed', conditions: [], findings }],
  }).fly();
  const kept = await flyWith([{ ...finding, line: 40 }]);
  assert.deepEqual([kept.status, kept.stillFound], ['landed', ['js:S1 in src/add.mjs']]);
  assert.match(kept.why, /SonarQube still finds js:S1 in src\/add\.mjs\.$/);

  const gone = await flyWith([{ ...finding, rule: 'js:S2' }, { ...finding, path: 'src/b.mjs' }]);
  assert.deepEqual([gone.status, gone.stillFound, gone.why], ['landed', [], 'Only the SonarQube gate fails.']);
});

test('a gate that stays red, or says nothing, never lands', async (t) => {
  const stubborn = await setup(t, { gates: [red] }).fly();
  assert.deepEqual([stubborn.status, stubborn.gate, stubborn.repairs.length], ['diverted', red, 2]);
  const silent = setup(t, { gates: [{ state: 'timeout', conditions: [] }] });
  const file = await silent.fly();
  assert.deepEqual([file.status, file.gate.state, file.fix.number], ['diverted', 'timeout', 100]);
  assert.deepEqual(file.repairs[0].gate, { state: 'timeout', conditions: [], sha: '1'.repeat(40) });
  assert.equal(silent.world.named('comment').length, 0);
  assert.equal((await setup(t, {}, { sonar: { project: null } }).fly()).status, 'diverted');
});

test('a fix PR that somebody closed is left alone', async (t) => {
  const file = await setup(t, { fixState: 'CLOSED' }).fly();
  assert.equal(file.status, 'diverted');
  assert.match(file.why, /closed the fix PR/);
});

for (const [title, change] of [['is no longer a draft', { fixIsDraft: false }], ['has another base', { fixBase: 'release' }]]) {
  test(`a fix PR that ${title} is left alone`, async (t) => {
    const { world, fly } = setup(t, change);
    const file = await fly();
    assert.deepEqual([file.status, file.why], ['diverted', 'Somebody changed the fix PR, so Redeye leaves it alone.']);
    assert.equal(file.fix.number, 100);
    assert.equal(world.named('gate').length + world.named('comment').length, 0);
  });
}

const redOn = (...failed) => ({ state: 'failed', failed });

test('a check that is red on the fix and on the base too does not stop the landing, and the comment names it', async (t) => {
  const { world, fly } = setup(t, { fixChecks: [redOn('3.8')], tipChecks: ['3.8', 'other'] });
  const file = await fly();
  assert.deepEqual([file.status, file.ci], ['landed', { sha: '1'.repeat(40), alsoRedOnBase: ['3.8'], unchecked: ['3.8'] }]);
  assert.match(world.named('comment')[0].detail.body, /red on the fix are red on the base too: `3\.8`\. Only the names match; the cause was not checked\./);
});

const FIX = '1'.repeat(40);
/** A first fix on which these jobs are red, as on the base. `here` and `base` are what they say, by name, or an Error. */
function redOnBoth(here, base, names = Object.keys(base)) {
  const told = (says) => (says instanceof Error ? says
    : Object.fromEntries(Object.entries(says).map(([name, notes]) => [name, notes.map(noteOf)])));
  return { fixChecks: [redOn(...names), { state: 'passed', failed: [] }], tipChecks: [...names, 'x'], notes: { [FIX]: told(here), [TIP]: told(base) } };
}

test('another error on the fix in a job that is red on the base too refuses the repair, and the next order names both errors', async (t) => {
  const { world, fly } = setup(t, redOnBoth({ '3.8': [NO_PYTHON, ASSERTION, EXIT], lint: [ASSERTION] }, { '3.8': [EXIT, NO_PYTHON], lint: ['No network.'] }));
  const file = await fly();
  const reason = `3.8 is red on main too, but for another reason. On the fix: ${ASSERTION}. On main: ${NO_PYTHON} For another reason too: lint.`;
  assert.deepEqual([file.repairs[0].refusedBy, file.repairs[0].reasons], ['Dispatcher', [reason]]);
  assert.ok(world.named('repair')[1].detail.order.includes(reason));
  assert.deepEqual([file.status, file.ci], ['landed', { sha: '2'.repeat(40), alsoRedOnBase: [], unchecked: [] }]);
  assert.equal(world.named('comment').length, 1);
});

test('another error on the fix counts before a check that was cancelled', async (t) => {
  const scenario = redOnBoth({ '3.8': [ASSERTION] }, { '3.8': [NO_PYTHON] });
  scenario.fixChecks[0].silent = [{ name: 'unit', outcome: 'cancelled' }];
  const file = await setup(t, scenario).fly();
  assert.deepEqual([file.status, file.repairs[0].refusedBy], ['landed', 'Dispatcher']);
});

test('the same error on the fix and on the base does not stop the landing, and the comment says that it is the same', async (t) => {
  const { world, fly } = setup(t, redOnBoth({ '3.8': [NO_PYTHON, EXIT] }, { '3.8': [NO_PYTHON] }));
  const file = await fly();
  assert.deepEqual([file.status, file.repairs.length, file.ci], ['landed', 1, { sha: FIX, alsoRedOnBase: ['3.8'], unchecked: [] }]);
  assert.match(world.named('comment')[0].detail.body, /too: `3\.8`\. They fail with the same error as on the base\./);
});

test('a job of the fix without a telling note lands, and the comment says that only the names match', async (t) => {
  const { world, fly } = setup(t, redOnBoth({ '3.8': [NO_PYTHON], lint: [EXIT] }, { '3.8': [NO_PYTHON], lint: [ASSERTION] }));
  const file = await fly();
  assert.deepEqual([file.status, file.ci], ['landed', { sha: FIX, alsoRedOnBase: ['3.8', 'lint'], unchecked: ['lint'] }]);
  assert.match(world.named('comment')[0].detail.body, /For `lint` only the names match; the cause was not checked\./);
});

test('notes that cannot be read, on either side, neither end the flight nor count as the same error', async (t) => {
  const offline = new Error('HTTP 502');
  const says = { '3.8': [NO_PYTHON] };
  for (const [here, base] of [[offline, says], [says, offline], [offline, offline]]) {
    const { world, events, fly } = setup(t, redOnBoth(here, base, ['3.8']));
    const file = await fly();
    assert.deepEqual([file.status, file.ci], ['landed', { sha: FIX, alsoRedOnBase: ['3.8'], unchecked: ['3.8'] }]);
    assert.match(world.named('comment')[0].detail.body, /Only the names match; the cause was not checked\./);
    const [agent, , { flight, error }] = events.find(([, event]) => event === 'notes-failed');
    assert.deepEqual([agent, flight, error.message], ['dispatcher', 'pr7-aaaaaaaa', 'HTTP 502']);
  }
});

test('the Dispatcher asks for the notes of the base once for all flights', async (t) => {
  const scenario = redOnBoth({ '3.8': [NO_PYTHON] }, { '3.8': [NO_PYTHON] });
  scenario.notes['2'.repeat(40)] = scenario.notes[FIX];
  const { world, newCrew } = setup(t, { ...scenario, fixChecks: [redOn('3.8')] });
  const crew = newCrew();
  for (const number of [7, 8]) assert.deepEqual((await crew.fly(flightOf(number))).ci.unchecked, []);
  assert.deepEqual(world.named('notes').map(({ detail }) => detail.sha), [TIP, FIX, '2'.repeat(40)]);
});

test('a file of an older Redeye does not say which causes were checked, so the comment does not either', async (t) => {
  const { root, world, fly } = setup(t, redOnBoth({ '3.8': [NO_PYTHON] }, { '3.8': [NO_PYTHON] }));
  const { ci: { unchecked, ...ci }, ...file } = await fly();
  assert.deepEqual(unchecked, []);
  const dispatcher = createDispatcher({ ...world.parts, config: configOf(root), scrub: createScrub({ root }), effects: { note() {} } });
  assert.equal((await dispatcher.comment({ ...file, ci })).status, 'landed');
  assert.match(world.named('comment')[1].detail.body, /^GitHub's checks that are red on the fix are red on the base too: `3\.8`\.$/m);
});

test('a check that is red on the fix alone refuses the repair, and the next order names it', async (t) => {
  const { world, fly } = setup(t, { fixChecks: [redOn('3.8', 'lint'), { state: 'passed', failed: [] }], tipChecks: ['3.8'] });
  const file = await fly();
  assert.equal(file.status, 'landed');
  const [first] = file.repairs;
  assert.deepEqual([first.refusedBy, first.reasons], ['Dispatcher', ["GitHub's checks are red on the fix, but not on the base: lint."]]);
  assert.match(world.named('repair')[1].detail.order, /not on the base: lint\./);
  assert.deepEqual(file.ci, { sha: '2'.repeat(40), alsoRedOnBase: [], unchecked: [] });
  assert.equal(world.named('comment').length, 1);
  assert.equal(world.named('notes').length, 0, 'one check of its own is enough');
});

test('checks that stay red on the fix, or never finish, never land', async (t) => {
  const stubborn = setup(t, { fixChecks: [redOn('lint')] });
  const refused = await stubborn.fly();
  assert.deepEqual([refused.status, refused.ci, refused.repairs.length], ['diverted', null, 2]);
  assert.match(refused.why, /lint/);
  const silent = setup(t, { fixChecks: [{ state: 'timeout', failed: [] }] });
  const file = await silent.fly();
  assert.deepEqual([file.status, file.why, file.ci], ['diverted', "GitHub's checks gave no verdict in time.", null]);
  for (const { world } of [stubborn, silent]) assert.equal(world.named('comment').length, 0);
});

test('a PR that moved on while the gate ran is rebooked without a comment', async (t) => {
  const { world, fly } = setup(t, { current: [true, false] });
  assert.equal((await fly()).status, 'rebooked');
  assert.deepEqual([world.named('gate').length, world.named('comment').length], [1, 0]);
});

const headWith = (names, answered) => ({ state: 'failed', failed: ['unit'], names, answered, silent: [] });
const silentOn = (...silent) => ({ state: 'passed', failed: [], silent });

test('a check that gave a result to the author and none on the fix ends the flight without a comment', async (t) => {
  const JOB = 'build (3.12)';
  const headChecks = headWith([JOB, 'lint', 'unit'], [JOB, 'lint', 'unit']);
  for (const [silent, why] of [
    [[{ name: JOB, outcome: 'cancelled' }], "GitHub's check build (3.12) was cancelled on the fix, so nothing vouches for it."],
    [[{ name: JOB, outcome: 'skipped' }], "GitHub's check build (3.12) was skipped on the fix, so nothing vouches for it."],
    [[{ name: JOB, outcome: 'odd' }], "GitHub's check build (3.12) gave no result on the fix, so nothing vouches for it."],
    [
      [{ name: JOB, outcome: 'neutral' }, { name: 'lint', outcome: 'stale' }],
      "GitHub's checks gave no result on the fix, so nothing vouches for it: build (3.12) ended neutral, lint went stale.",
    ],
  ]) {
    const { world, fly } = setup(t, { headChecks, fixChecks: [silentOn(...silent)] });
    const file = await fly();
    assert.deepEqual([file.status, file.why, file.ci], ['diverted', why, null]);
    assert.equal(world.named('comment').length, 0);
  }
});

test('a check that gave the author no result either does not matter', async (t) => {
  const optional = { name: 'deploy', outcome: 'skipped' };
  const file = await setup(t, { headChecks: headWith(['deploy', 'unit'], ['unit']), fixChecks: [silentOn(optional)] }).fly();
  assert.equal(file.status, 'landed', file.why);
});

test('a check that is red on the fix alone counts before one that was cancelled', async (t) => {
  const failFast = { ...redOn('lint'), silent: [{ name: 'unit', outcome: 'cancelled' }] };
  const file = await setup(t, { fixChecks: [failFast, silentOn()] }).fly();
  assert.deepEqual([file.status, file.repairs[0].refusedBy], ['landed', 'Dispatcher']);
});

/** A flight that was killed after the checks and before the comment. `fixOnDisk` is the draft as GitHub has it. */
async function stopBeforeComment(t) {
  const crew = setup(t);
  const { github } = crew.world.parts;
  const { isCurrent } = github;
  github.isCurrent = async (flight) => {
    if (crew.world.named('checks').length > 0) throw new Error('cut off');
    return isCurrent(flight);
  };
  await assert.rejects(crew.fly(), /cut off/);
  github.isCurrent = isCurrent;
  const store = join(crew.root, 'fix-prs.json');
  const changeDraft = (change) => {
    const [[branch, pr]] = Object.entries(JSON.parse(readFileSync(store, 'utf8')));
    writeFileSync(store, JSON.stringify({ [branch]: { ...pr, ...change } }));
  };
  return { ...crew, changeDraft };
}

test('a draft that somebody changed after it was checked is not recommended, also after a restart', async (t) => {
  for (const change of [{ base: 'release' }, { isDraft: false }, { state: 'CLOSED' }, { state: 'MERGED' }]) {
    const { world, fly, changeDraft } = await stopBeforeComment(t);
    changeDraft(change);
    const file = await fly();
    assert.deepEqual([file.status, file.why], ['diverted', 'Somebody changed the fix PR after it was checked, so Redeye does not recommend it.']);
    assert.deepEqual([world.named('checks').length, world.named('comment').length], [1, 0]);
  }
  const pushed = await stopBeforeComment(t);
  writeFileSync(join(pushed.root, 'branches.json'), JSON.stringify({ [OURS]: OLD }));
  assert.match((await pushed.fly()).why, /^Somebody changed the fix PR after it was checked/);
  const calm = await stopBeforeComment(t);
  assert.equal((await calm.fly()).status, 'landed');
});

test('a PR that moved on while Redeye was down before the comment is rebooked', async (t) => {
  const { world, fly } = await stopBeforeComment(t);
  world.plan.current = false;
  const file = await fly();
  assert.deepEqual([file.status, file.ci.sha], ['rebooked', '1'.repeat(40)]);
  assert.equal(world.named('comment').length, 0);
});

// Assembled at run time so secret scanners do not flag this file. The second name is cut inside its token.
const TOKEN = `ghp_${'a'.repeat(36)}`;
const LEAKS = [`reads C:\\Users\\amy\\app with ${TOKEN}`, `${'x'.repeat(185)} ${TOKEN}`];

test('neither a token nor a local path gets into the fix PR or the comment', async (t) => {
  const inherited = LEAKS.map((name) => `old ${name}`);
  const withLeaks = (run) => ({ ...run, passed: [...run.passed, ...LEAKS] });
  const runs = { [HEAD]: failing(...LEAKS, ...inherited), [BASE]: withLeaks(failing(...inherited)), fix: withLeaks(failing(...inherited)) };
  const { world, fly } = setup(t, { runs, fixChecks: [redOn(...LEAKS)], tipChecks: LEAKS });
  assert.equal((await fly()).status, 'landed');
  for (const call of ['open', 'comment']) {
    const { body } = world.named(call)[0].detail;
    assert.match(body, /reads ~\\app with \*\*\*/, call);
    assert.doesNotMatch(body, /ghp_|amy/, call);
  }
});

test('what the Reviewer and the checks say is scrubbed before it is cut short', async (t) => {
  const reason = `${'x'.repeat(490)} ${TOKEN}`;
  const refused = await setup(t, { answers: [JSON.stringify({ honest: false, reason })] }).fly();
  const red = await setup(t, { fixChecks: [redOn(...LEAKS)] }).fly();
  for (const { repairs } of [refused, red]) assert.doesNotMatch(repairs[0].reasons.join(' '), /ghp_/);
});

test('what GitHub says about two errors is scrubbed before it is cut short', async (t) => {
  const { why } = await flyWithNotes(t, { unit: [`${'x'.repeat(100)} ${TOKEN}`] }, { unit: [LEAKS[0]] }).fly();
  assert.match(why, /Here: x+ \*\*\*\. On main: reads ~\\app with \*\*\*\.$/);
});

test('two errors on the fix and the names of their jobs are scrubbed before they are cut short', async (t) => {
  const says = (note) => Object.fromEntries(LEAKS.map((name) => [name, [note]]));
  const { repairs } = await setup(t, redOnBoth(says(`${'x'.repeat(100)} ${TOKEN}`), says(LEAKS[0]))).fly();
  const [reason] = repairs[0].reasons;
  assert.match(reason, /^reads ~\\app with \*\*\* is red.+On the fix: x+ \*\*\*\. On main: reads ~\\app with \*\*\*\. For another reason too: x+ \*\*\*\.$/);
});

test('what Tirion says is scrubbed before it is cut short', async (t) => {
  const { root, fly } = setup(t, toldBy(`${'x'.repeat(380)} ${TOKEN}`));
  const file = await fly();
  assert.match(file.why, /x \*\*\*"$/);
  assert.doesNotMatch(readFileSync(join(root, 'shift', 'flights', 'pr7-aaaaaaaa', 'checkpoint.json'), 'utf8'), /ghp_/);
});

const lost = new ProviderUnavailable('usage limit');
const down = new Error('connect ETIMEDOUT');

for (const [title, scenario, kind, repeated] of [
  ['an outage of the mechanic', { repairs: [{ state: 'unavailable' }, { state: 'completed' }] }, ProviderUnavailable, 'repair'],
  ['an outage of the Navigator', { advice: [lost, ADVICE] }, ProviderUnavailable, 'navigate'],
  ['an outage of the Reviewer', { answers: [lost, '{"honest": true, "reason": "ok"}'] }, ProviderUnavailable, 'review'],
  ['a failed fetch', { sync: [down, null] }, Unreachable, 'sync'],
  ['a failed push', { push: [down, null] }, Unreachable, 'push'],
  ['a failed gate request', { gates: [down, { state: 'passed', conditions: [] }] }, Unreachable, 'gate'],
  ['a failed look at the checks', { fixChecks: [down, { state: 'passed', failed: [] }] }, Unreachable, 'checks'],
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

test('the Navigator sees the failure, the diff and the lessons, and its advice reaches the Mechanic', async (t) => {
  const { world, fly } = setup(t, { lessons: ['Cause: a sign was flipped.'] });
  const file = await fly();
  const asked = world.named('navigate')[0].detail;
  for (const part of ['adds broke', 'the diff of the PR', 'a sign was flipped', 'adds src/add.mjs']) assert.ok(asked.includes(part), part);
  const { order } = world.named('repair')[0].detail;
  assert.ok(order.indexOf('Rules:') < order.indexOf('Cause: add subtracts.\nPlan: Use + in src/add.mjs.'));
  assert.deepEqual(file.advice, { cause: 'add subtracts.', plan: 'Use + in src/add.mjs.' });
});

test('a failure that no source change can repair goes to a person without a repair', async (t) => {
  const advice = JSON.stringify({ fixable: false, cause: 'The new test wants 3 and 4 for the same sum.', plan: '' });
  const { world, fly } = setup(t, { advice: [advice] });
  const file = await fly();
  assert.deepEqual([file.status, file.why, file.repairs], ['diverted', 'The new test wants 3 and 4 for the same sum.', []]);
  assert.equal(world.named('repair').length, 0);
});

for (const [title, advice] of [['prose', 'No idea!'], ['no text', ''], ['a failed model run', new Error('it gave up')]]) {
  test(`${title} from the Navigator does not stop the flight`, async (t) => {
    const { world, events, fly } = setup(t, { advice: [advice] });
    assert.equal((await fly()).status, 'landed');
    assert.doesNotMatch(world.named('repair')[0].detail.order, /ADVICE/);
    assert.equal(events.filter(([, event]) => event === 'no-answer').length, advice === 'No idea!' ? 0 : 1);
  });
}

const handoffsIn = (events) =>
  events.filter(([, event]) => event === 'handoff').map(([, , { from, to, attempt }]) => `${from} > ${to} ${attempt}`);

test('every hand-over is logged, and a refused repair goes back to the Navigator with the reasons', async (t) => {
  const answers = ['{"honest": false, "reason": "It special-cases 2."}', '{"honest": true, "reason": "ok"}'];
  const { world, events, fly } = setup(t, { answers });
  await fly();
  assert.deepEqual(handoffsIn(events), [
    'Inspector > Navigator 1', 'Navigator > Mechanic 1', 'Mechanic > Inspector 1', 'Inspector > Reviewer 1',
    'Reviewer > Navigator 2', 'Navigator > Mechanic 2', 'Mechanic > Inspector 2', 'Inspector > Reviewer 2', 'Reviewer > Dispatcher 2',
  ]);
  const back = events.find(([agent, event]) => agent === 'reviewer' && event === 'handoff')[2];
  assert.deepEqual([back.flight, back.what], ['pr7-aaaaaaaa', 'Refused: The Reviewer refused it: It special-cases 2.']);
  assert.match(world.named('navigate')[1].detail, /special-cases 2/);
});

test('a step that is replayed does not log its hand-over again', async (t) => {
  const { events, newCrew, flight, world } = setup(t);
  const push = events.push.bind(events);
  // Dies after the line is in the log and before the step is in the checkpoint.
  events.push = (event) => {
    push(event);
    if (event[1] === 'handoff' && event[2].to === 'Mechanic') throw new Error('killed');
    return events.length;
  };
  await assert.rejects(newCrew().fly(flight));
  events.push = push;
  assert.equal((await newCrew().fly(flight)).status, 'landed');
  assert.equal(events.filter(([agent, event]) => agent === 'navigator-plan' && event === 'step-done').length, 2);
  assert.equal(handoffsIn(events).filter((handoff) => handoff.startsWith('Navigator')).length, 1);
  assert.equal(world.named('navigate').length, 1);
});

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
    // Not the text of the base, or the repair would take the pull request back.
    writeFileSync(join(dir, 'add.mjs'), 'b + a\n');
    return { state: 'completed', session: 's', seconds: 1, tokens: { input: 1, output: 1 } };
  };
  const tested = [];
  world.parts.runTests = async (dir) => {
    const text = readFileSync(join(dir, 'add.mjs'), 'utf8');
    tested.push(text);
    // A suite that litters must not get its litter into the fix.
    writeFileSync(join(dir, 'litter.txt'), 'x');
    return text === 'a - b\n' ? failing('adds') : passing();
  };

  const flight = { ...flightOf(7), sha };
  await assert.rejects(newCrew().fly(flight), /cut off/);
  const file = await newCrew().fly(flight);
  assert.equal(file.status, 'cleared');
  assert.deepEqual(commits, [file.commit, null]);
  assert.equal(tested.at(-1), 'b + a\n');
  assert.doesNotMatch(file.diff, /litter/);
});

test('a flight that an older Redeye began goes on, with the defaults of the newer fields', async (t) => {
  const { root, world, fly } = setup(t, { answers: [lost] });
  await assert.rejects(fly(), ProviderUnavailable);
  const path = join(root, 'shift', 'flights', 'pr7-aaaaaaaa', 'checkpoint.json');
  const newer = new Set(['notes', 'ci', 'stillRed', 'proofs', 'effects', 'patch']);
  const old = JSON.parse(readFileSync(path, 'utf8'), (key, value) => (newer.has(key) ? undefined : value));
  writeFileSync(path, JSON.stringify(old));
  world.plan.answers = ['{"honest": true, "reason": "ok"}'];
  const file = await fly();
  assert.equal(file.status, 'landed');
  assert.deepEqual([file.notes, file.stillRed, file.proofs, file.effects, file.repairs[0].patch], [[], [], null, [], '']);
  assert.equal(world.named('repair').length, 1);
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
