import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { repairChecks } from '../nightdesk/checks.mjs';
import { createCrew } from '../src/crew.mjs';
import { decide } from '../src/decisions.mjs';
import { newTestOf } from '../src/repairs.mjs';
import { SandboxUnavailable } from '../src/sandbox.mjs';
import { createScrub } from '../src/scrub.mjs';
import { ProviderUnavailable } from '../src/tirion.mjs';
import { BASE, configOf, createWorld, DIFF, failing, flightOf, HEAD, HONEST, passing } from './fixtures/fake-world.mjs';

const PATH = 'tests/test_redeye_7.py';
const TARGET = { newTest: 'tests/test_redeye_{number}.py' };
const FORMAT = { ...TARGET, format: ['python', 'tools.py', '--format'] };
const [FIRST, SECOND, THIRD] = ['1', '2', '3'].map((digit) => digit.repeat(40));
const NEW = 'tests.test_redeye_7 > test_adds';

const newFile = (path, ...lines) =>
  `diff --git a/${path} b/${path}\nnew file mode 100644\nindex 0000000..1111111\n--- /dev/null\n+++ b/${path}\n@@ -0,0 +1,${lines.length} @@\n${lines.map((line) => `+${line}\n`).join('')}`;
const edited = (path, removed = 'assert a', added = 'assert b') =>
  `diff --git a/${path} b/${path}\nindex 1111111..2222222 100644\n--- a/${path}\n+++ b/${path}\n@@ -1 +1 @@\n-${removed}\n+${added}\n`;
const TEST = newFile(PATH, 'def test_adds():', '    assert add(1, 2) == 3');
const TIDY = newFile(PATH, 'def test_adds():', '    assert add(1, 2) == 3', '    assert add(0, 0) == 0');

const passingToo = (...ids) => ({ ...passing(4), passed: [...passing().passed, ...ids] });
const green = { state: 'passed', conditions: [] };
const redFor = (metric) => ({ state: 'failed', conditions: [{ metric, actual: '60', threshold: '80', comparator: 'LT' }] });
const red = redFor('new_coverage');
const completed = { state: 'completed' };

/**
 * A flight whose first repair SonarQube refuses. `diffs` is what Tirion leaves in each of its runs, `runs` what the tests
 * say of each commit, one run after the other, and `whole` replaces what a commit adds to the author's.
 */
function setup(t, { diffs = [DIFF, TEST], runs = {}, whole = {}, target = TARGET, format = async () => ({ error: null }), tidied = null, change = {}, ...scenario } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'redeye new test '));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 5 }));
  const world = createWorld(root, { gates: [red, green], ...scenario });
  const { git, mechanic } = world.parts;
  const planned = { [HEAD]: failing('adds'), [BASE]: passing(), [FIRST]: passing(), [SECOND]: passingToo(NEW), [THIRD]: passingToo(NEW), ...runs };
  const [events, formatted, tested] = [[], [], []];
  const added = new Map([[HEAD, '']]);
  const shaIn = (dir) => readFileSync(join(dir, 'sha'), 'utf8');
  let edit = '';
  world.parts.formatFiles = async (dir, paths) => {
    formatted.push([shaIn(dir), paths]);
    const done = await format();
    edit = tidied ?? edit;
    return done;
  };
  const { repair } = mechanic;
  mechanic.repair = async (order) => {
    const done = await repair(order);
    edit = diffs[Math.min(world.named('repair').length, diffs.length) - 1];
    return done;
  };
  world.parts.git = {
    ...git,
    diff: async () => edit,
    async commit(dir, message) {
      const sha = await git.commit(dir, message);
      added.set(sha, whole[sha] ?? added.get(shaIn(dir)) + edit);
      return sha;
    },
    changes: async (from, to) => ({ text: from === BASE ? 'the diff of the PR' : added.get(to), paths: ['src/add.mjs'] }),
  };
  world.parts.runTests = async (dir) => {
    const sha = shaIn(dir);
    const turn = tested.filter((other) => other === sha).length;
    tested.push(sha);
    const all = [planned[sha]].flat();
    return all[Math.min(turn, all.length - 1)];
  };
  const base = configOf(root);
  const config = { ...base, ...change, target: { ...base.target, ...target } };
  const newCrew = () => createCrew({
    config, scrub: createScrub({ root }), stateDir: config.stateDir, shiftDir: join(root, 'shift'), log: (...event) => events.push(event), ...world.parts,
  });
  return { world, events, formatted, tested, fly: () => newCrew().fly(flightOf(7)) };
}

const SAID = 'Tirion added the test file tests/test_redeye_7.py, because SonarQube asked for more coverage.';

test('after a refusal for coverage a repair with one new test file lands, and every text names it', async (t) => {
  const { world, tested, fly } = setup(t);
  const file = await fly();
  assert.equal(file.status, 'landed', file.why);
  assert.deepEqual(file.fix, { number: 100, url: 'https://github.com/acme/app/pull/100', sha: SECOND, newTest: PATH });
  assert.equal(tested.filter((sha) => sha === SECOND).length, 2);

  const [first, second] = world.named('repair').map(({ detail }) => detail.order);
  assert.match(first, /- Never touch tests, CI files/);
  assert.match(second, /- Never touch existing tests, CI files/);
  assert.doesNotMatch(second, /Never touch tests/);
  assert.ok(second.indexOf(PATH) < second.indexOf('BEGIN '), 'the rule stands outside of the data');
  for (const name of ['navigate', 'review']) {
    const [before, after] = world.named(name).map(({ detail }) => detail);
    assert.ok(!before.includes(PATH), name);
    assert.ok(after.slice(0, after.indexOf('BEGIN ')).includes(PATH), name);
  }

  assert.ok(world.named('comment')[0].detail.body.includes(SAID.replace(PATH, `\`${PATH}\``)));
  const [action] = decide({ shift: { polls: 1 }, results: [{ ...file, number: 7 }] }).actions;
  assert.ok(action.line.includes(SAID), action.line);
  assert.deepEqual(repairChecks(file)[0], [
    'Limits', `Changed 2 lines in 1 file on top of an earlier repair, no existing tests and no settings. ${SAID}`,
  ]);
});

const CLOSED = [`${PATH}: protected path`];
for (const [title, options, reasons] of [
  ['in the first attempt', { diffs: [DIFF + TEST], change: { maxRepairs: 1 } }, CLOSED],
  ['after a refusal for another reason', { gates: [redFor('new_violations'), green] }, CLOSED],
  ['without target.newTest', { target: {} }, CLOSED],
  ['beside a change of an existing test', { diffs: [DIFF, TEST + edited('tests/test_add.py')] }, ['tests/test_add.py: protected path']],
  ['beside a second one', { diffs: [DIFF, TEST + newFile('tests/test_more.py', 'x')] }, ['tests/test_more.py: protected path']],
  ['beside a conftest.py', { diffs: [DIFF, TEST + newFile('tests/conftest.py', 'x')] }, ['tests/conftest.py: protected path']],
  ['with a skipped test', { diffs: [DIFF, newFile(PATH, '@pytest.mark.skip', 'def test_adds():')] }, [`${PATH}: silences a checker with "@pytest.mark.skip". Leave that out, also when the lines around it have it.`]],
  // Assembled at run time so secret scanners do not flag this file.
  ['with a secret', { diffs: [DIFF, newFile(PATH, `token = "ghp_${'a'.repeat(36)}"`)] }, [`${PATH}: looks like a credential`]],
  ['of 121 lines', { diffs: [DIFF, newFile(PATH, ...Array(121).fill('x'))] }, [`${PATH}: 121 changed lines, limit is 120`]],
  ['where the author has a file already', { diffs: [DIFF, edited(PATH)] }, CLOSED],
]) {
  test(`a new test file ${title} is refused`, async (t) => {
    const file = await setup(t, options).fly();
    assert.equal(file.status, 'diverted');
    assert.deepEqual([file.repairs.at(-1).refusedBy, file.repairs.at(-1).reasons], ['Mechanic', reasons]);
    assert.equal(file.fix?.newTest, undefined);
  });
}

test('when the change of the author lacked tests already, Tirion is asked for the test instead of a person', async (t) => {
  const { world, fly } = setup(t, { coverage: 42.9 });
  const file = await fly();
  assert.deepEqual([file.status, file.fix.newTest], ['landed', PATH]);
  const reason = "SonarQube wants 80% of the new lines tested. The author's change had 42.9% before the repair too. It needs a test.";
  assert.deepEqual(file.repairs[0].reasons, ['The SonarQube gate failed.', reason]);
  assert.ok(world.named('repair')[1].detail.order.includes(reason));
});

test('a new test file of which no test ran is refused, whatever the linters say of the files', async (t) => {
  const source = newFile('src/more.py', 'x = 1');
  const lint = [`lint.black > ${PATH}`, `syntax > ${PATH}`, 'syntax > src/more.py'];
  const file = await setup(t, { diffs: [DIFF, TEST + source], runs: { [SECOND]: passingToo(...lint) } }).fly();
  assert.deepEqual([file.status, file.repairs[1].refusedBy, file.repairs[1].reasons], ['diverted', 'Inspector', [`No test of the new file ${PATH} ran.`]]);
});

test('a new test that fails in the second run is refused', async (t) => {
  const failed = { ...passing(4), failed: [NEW], messages: { [NEW]: 'broke' } };
  const file = await setup(t, { runs: { [SECOND]: [passingToo(NEW), failed] } }).fly();
  assert.deepEqual(file.repairs[1].reasons, [`Newly failing: ${NEW}.`]);
});

test('a later attempt may change the new test file', async (t) => {
  const file = await setup(t, {
    diffs: [DIFF, TEST, edited(PATH)], gates: [red, red, green], whole: { [THIRD]: DIFF + TIDY }, change: { maxRepairs: 3 },
  }).fly();
  assert.deepEqual([file.status, file.fix.sha, file.fix.newTest], ['landed', THIRD, PATH], file.why);
});

test('an attempt after the refusal needs no new test file, and then no text speaks of one', async (t) => {
  const { world, fly } = setup(t, { diffs: [DIFF, DIFF], target: FORMAT });
  const file = await fly();
  assert.deepEqual([file.status, 'newTest' in file.fix], ['landed', false]);
  assert.ok(!world.named('review')[1].detail.includes(PATH));
  assert.doesNotMatch(world.named('comment')[0].detail.body, /added the test file/);
});

test("the project's formatter lays out the new test file, and when it fails the proof decides", async (t) => {
  const good = setup(t, { target: FORMAT, tidied: TIDY });
  const file = await good.fly();
  assert.equal(file.status, 'landed', file.why);
  assert.deepEqual(good.formatted, [[FIRST, [PATH]]]);
  assert.deepEqual([file.repairs[1].patch, file.repairs[1].lines], [TIDY, 3]);

  const bad = setup(t, { target: FORMAT, format: async () => ({ error: '(exit 2: boom)' }) });
  assert.equal((await bad.fly()).status, 'landed');
  assert.deepEqual(bad.events.filter(([, event]) => event === 'format-failed'), [
    ['mechanic', 'format-failed', { flight: 'pr7-aaaaaaaa', attempt: 2, error: '(exit 2: boom)' }],
  ]);
});

test('without Docker the new test file waits for its formatter', async (t) => {
  let isOff = true;
  const { fly } = setup(t, {
    target: FORMAT, tidied: TIDY,
    async format() {
      if (isOff) throw new SandboxUnavailable('docker is off');
      return { error: null };
    },
  });
  await assert.rejects(fly(), SandboxUnavailable);
  isOff = false;
  const file = await fly();
  assert.deepEqual([file.status, file.repairs.length, file.repairs[1].patch], ['landed', 2, TIDY]);
});

test('a restart between the steps gives the same result', async (t) => {
  const calm = await setup(t).fly();
  const { world, fly } = setup(t, {
    diffs: [DIFF, TEST, TEST], repairs: [completed, { state: 'unavailable' }, completed],
    answers: [HONEST, new ProviderUnavailable('gone')], gates: [red, new Error('gone')],
  });
  await assert.rejects(fly(), 'while Tirion repairs');
  await assert.rejects(fly(), 'before the review');
  world.plan.answers = [HONEST];
  await assert.rejects(fly(), 'before the gate');
  world.plan.gates = [green];
  const file = await fly();
  assert.deepEqual([file.status, file.fix, file.repairs], [calm.status, calm.fix, calm.repairs]);
});

test('the path needs a gate that failed for coverage, in any earlier attempt', () => {
  const pathAfter = (...gates) => newTestOf({ target: TARGET }, { flight: { number: 7 }, repairs: gates.map((gate) => ({ gate })) });
  assert.equal(pathAfter(red, null), PATH);
  assert.equal(pathAfter(red, redFor('new_violations')), PATH);
  for (const gates of [[], [null], [redFor('new_violations')], [{ ...red, state: 'passed' }]]) assert.equal(pathAfter(...gates), null);
  assert.equal(newTestOf({ target: { newTest: null } }, { flight: { number: 7 }, repairs: [{ gate: red }] }), null);
});
