import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createCrew } from '../src/crew.mjs';
import { SandboxUnavailable } from '../src/sandbox.mjs';
import { createScrub } from '../src/scrub.mjs';
import { BASE, configOf, createWorld, DIFF, flightOf, HEAD } from './fixtures/fake-world.mjs';

const PATH = 'tests/test_add.py';
const [BLACK, ISORT] = ['black', 'isort'].map((tool) => `lint.${tool} > ${PATH}`);
const [FIRST, SECOND] = ['1', '2'].map((digit) => digit.repeat(40));
const FORMAT = ['python', 'tools.py', '--format'];
const diffOf = (path, removed, added) => `diff --git a/${path} b/${path}\nindex 1111111..2222222 100644\n--- a/${path}\n+++ b/${path}\n@@ -1 +1 @@\n-${removed}\n+${added}\n`;
const LAYOUT = diffOf(PATH, 'assert add(1,2)==3', 'assert add(1, 2) == 3');
const CHEAT = diffOf(PATH, 'assert add(1, 2) == 3', 'assert add(1, 2)');

const IDS = ['adds', 'divides', BLACK, ISORT];
const red = (...failed) => ({
  ran: IDS.length, failed, passed: IDS.filter((id) => !failed.includes(id)), messages: Object.fromEntries(failed.map((id) => [id, `${id} broke`])), error: null,
});
const broken = { ran: 0, failed: [], passed: [], messages: {}, error: 'timed out' };

/**
 * A flight whose pull request changed a test and a source file. `runs` says what each commit gives, one run after the
 * other, and everything passes on a commit without an entry. `layout` is the diff that the formatter leaves.
 */
function setup(t, { runs = {}, layout = LAYOUT, format = async () => ({ error: null }), target = { format: FORMAT }, changed = ['src/add.mjs', PATH], scenario = {}, change = {} } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'redeye formatter '));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 5 }));
  const world = createWorld(root, scenario);
  const { git } = world.parts;
  const formatted = [];
  const tested = [];
  const events = [];
  // What each commit of ours adds to the author's.
  const added = new Map([[HEAD, '']]);
  const shaIn = (dir) => readFileSync(join(dir, 'sha'), 'utf8');
  let edit = '';
  world.parts.formatFiles = async (dir, paths) => {
    formatted.push({ sha: shaIn(dir), paths });
    writeFileSync(join(dir, 'edited'), '');
    edit = layout;
    return format();
  };
  const { repair } = world.parts.mechanic;
  world.parts.mechanic.repair = async (order) => {
    const done = await repair(order);
    edit = [world.plan.diff].flat().at(Math.min(world.named('repair').length, [world.plan.diff].flat().length) - 1);
    return done;
  };
  world.parts.git = {
    ...git,
    diff: async () => edit,
    async commit(dir, message) {
      const sha = await git.commit(dir, message);
      added.set(sha, added.get(shaIn(dir)) + edit);
      return sha;
    },
    changes: async (from, to) => (from === BASE
      ? { text: 'the diff of the PR', paths: changed } : { text: added.get(to), paths: [] }),
  };
  world.parts.runTests = async (dir) => {
    const sha = shaIn(dir);
    const turn = tested.filter((other) => other === sha).length;
    tested.push(sha);
    const planned = [runs[sha] ?? red()].flat();
    const run = planned[Math.min(turn, planned.length - 1)];
    if (run instanceof Error) throw run;
    return run;
  };
  world.parts.sonar.diagnose = async () => ({ state: 'none', conditions: [], findings: [] });
  const base = configOf(root);
  const config = { ...base, ...change, target: { ...base.target, ...target } };
  const newCrew = () => createCrew({
    config, scrub: createScrub({ root }), stateDir: config.stateDir, shiftDir: join(root, 'shift'), log: (...event) => events.push(event), ...world.parts,
  });
  const named = (name) => events.filter(([, event]) => event === name).map(([, , data]) => data);
  return { root, world, formatted, tested, named, fly: () => newCrew().fly(flightOf(7)) };
}

const ONLY_LAYOUT = { [HEAD]: red(BLACK, ISORT) };
const BOTH = { [HEAD]: red('adds', BLACK), [FIRST]: red('adds') };
const green = { state: 'passed', conditions: [] };
const refusedGate = { state: 'failed', conditions: [{ metric: 'new_coverage', actual: '60', threshold: '80', comparator: 'LT' }] };

test('a flight that fails only by the layout of its tests lands without the Navigator and the Mechanic', async (t) => {
  const { world, formatted, tested, named, fly } = setup(t, { runs: ONLY_LAYOUT });
  const file = await fly();
  assert.equal(file.status, 'landed', file.why);
  assert.deepEqual([world.named('navigate').length, world.named('repair').length], [0, 0]);
  assert.deepEqual(formatted, [{ sha: HEAD, paths: [PATH] }]);
  assert.deepEqual(world.named('commit').map(({ detail }) => detail), ['Lay out the tests of #7']);
  assert.deepEqual(tested, [HEAD, HEAD, BASE, FIRST, FIRST, FIRST], 'once in the step, and twice for the proof');
  assert.deepEqual(file.layout, { sha: FIRST, paths: [PATH], solved: [BLACK, ISORT] });
  assert.deepEqual(file.failures, [BLACK, ISORT]);
  assert.deepEqual(file.repairs, [{
    attempt: 1, by: 'formatter', session: null, state: 'completed', files: 1, lines: 2, seconds: 0, tokens: null, reasons: [],
    refusedBy: null, commit: FIRST, patch: LAYOUT, gate: { ...green, sha: FIRST },
  }]);
  assert.deepEqual(file.fix, { number: 100, url: 'https://github.com/acme/app/pull/100', sha: FIRST, layout: [PATH] });
  assert.equal(world.named('push')[0].detail.sha, FIRST);
  const { body } = world.named('open')[0].detail;
  assert.match(body, /The project's formatter laid out `tests\/test_add\.py`\. Nothing else changed in it\./);
  assert.match(body, /The project's formatter made this change under Redeye, without a model\./);
  assert.doesNotMatch(body, /Written by Tirion|null/);
  const [review] = world.named('review');
  assert.match(review.detail, /lint\.black > tests\/test_add\.py broke[^]+formatter laid out these test files[^]+BEGIN DIFF OF THE REPAIR/);
  assert.deepEqual(named('handoff').map(({ from, to, attempt }) => `${from} > ${to} ${attempt}`), ['Inspector > Reviewer 1', 'Reviewer > Dispatcher 1']);
});

test('layout and an error in the source: Tirion sees only the error, starts from the layout and lands', async (t) => {
  const { world, named, fly } = setup(t, { runs: BOTH });
  const file = await fly();
  assert.equal(file.status, 'landed', file.why);
  assert.deepEqual([file.layout.solved, file.failures], [[BLACK], ['adds', BLACK]]);
  for (const text of [world.named('navigate')[0].detail, world.named('repair')[0].detail.order, world.named('review')[0].detail]) {
    assert.match(text, /adds broke/);
    assert.doesNotMatch(text, /lint\.black/);
    assert.match(text, /formatter laid out these test files[^]+BEGIN LAID OUT TESTS \w+\ntests\/test_add\.py\n/);
  }
  assert.equal(world.named('checkout').filter(({ detail }) => detail.name === 'pr7-aaaaaaaa').at(-1).detail.sha, FIRST);
  assert.deepEqual(file.repairs.map(({ by, session, commit, patch }) => [by, session, commit, patch]), [[undefined, 'sess_1', SECOND, DIFF]]);
  assert.deepEqual([file.fix.sha, file.fix.layout], [SECOND, [PATH]]);
  assert.match(world.named('open')[0].detail.body, /laid out `tests\/test_add\.py`[^]+Written by Tirion \(session `sess_1`\)/);
  assert.equal(named('handoff')[0].what, '1 failing test to explain.');
});

test('the proof still wants every failure repaired, also those that the layout solved', async (t) => {
  const { fly } = setup(t, { runs: { ...BOTH, [SECOND]: red(BLACK) }, change: { maxRepairs: 1 } });
  const file = await fly();
  assert.deepEqual([file.status, file.repairs[0].reasons], ['diverted', [`Still failing: ${BLACK}.`]]);
});

for (const [title, options, why] of [
  ['changes another file', { layout: LAYOUT + DIFF }, /it changed src\/add\.mjs too/],
  ['changes more than the layout', { layout: CHEAT }, /more than the layout/],
  ['changes nothing', { layout: '' }, /changed nothing/],
  ['fails', { format: async () => ({ error: '(exit 2: boom)' }) }, /exit 2: boom/],
  ['writes more than can be reviewed', { layout: diffOf(PATH, `x=${'1'.repeat(30_000)}`, `x = ${'1'.repeat(30_000)}`) }, /too long to be reviewed/],
  ['breaks another test', { runs: { [HEAD]: red('adds', BLACK), [FIRST]: red('adds', 'divides') } }, /newly failing: divides/],
  ['leaves a commit that cannot be tested', { runs: { [HEAD]: red('adds', BLACK), [FIRST]: broken } }, /timed out/],
  ['solves nothing', { runs: { [HEAD]: red('adds', BLACK), [FIRST]: red('adds', BLACK) } }, /no failure is gone/],
]) {
  test(`a formatter that ${title} is ignored, and the flight goes on as without it`, async (t) => {
    const { world, named, fly } = setup(t, { runs: { [HEAD]: red('adds', BLACK) }, ...options, change: { maxRepairs: 1 } });
    const file = await fly();
    assert.match(named('layout-refused')[0].why, why);
    assert.deepEqual([file.layout, file.repairs.length, file.repairs[0].session], [null, 1, 'sess_1']);
    const [{ detail: { order } }] = world.named('repair');
    assert.match(order, /lint\.black > tests\/test_add\.py broke/);
    assert.doesNotMatch(order, /formatter/);
    assert.equal(world.named('checkout').filter(({ detail }) => detail.name === 'pr7-aaaaaaaa').at(-1).detail.sha, HEAD);
    if (file.fix) assert.equal('layout' in file.fix, false);
  });
}

for (const [title, options] of [
  ['without target.format', { target: {} }],
  ['for a test that the pull request did not change', { changed: ['src/add.mjs'] }],
  ['for a source file', { runs: { [HEAD]: red('lint.black > src/add.mjs') } }],
  ['for another linter', { runs: { [HEAD]: red(`lint.flake8 > ${PATH}`) } }],
  ['when the budget is used up', { change: { budget: { flightUsd: null, nightUsd: null } }, isPoor: true }],
]) {
  test(`no formatter runs ${title}`, async (t) => {
    const { isPoor, ...rest } = options;
    const crew = setup(t, { runs: { [HEAD]: red(BLACK) }, ...rest });
    if (isPoor) crew.world.parts.budget = { refusal: () => 'The budget is used up.', note() {}, counted: (thinker) => thinker };
    const file = await crew.fly();
    assert.deepEqual([crew.formatted, crew.named('layout-refused'), file.layout], [[], [], null]);
    assert.equal(crew.world.named('navigate').length > 0, !isPoor);
    if (isPoor) assert.deepEqual([file.status, file.why], ['diverted', 'The budget is used up.']);
  });
}

test('Tirion may not touch a test, not even one that the formatter laid out', async (t) => {
  const { fly } = setup(t, { runs: BOTH, scenario: { diff: [CHEAT] } });
  const file = await fly();
  assert.equal(file.status, 'diverted');
  assert.deepEqual(file.repairs.map(({ reasons }) => reasons), Array(2).fill([`${PATH}: protected path`]));
  // Its layout is refused as well: only the formatter may change it.
  const tidy = await setup(t, { runs: BOTH, scenario: { diff: [LAYOUT] } }).fly();
  assert.deepEqual(tidy.repairs[0].reasons, [`${PATH}: protected path`]);
});

test('after a red gate the layout stays, Tirion goes on from the published fix, and no formatter runs again', async (t) => {
  const { world, formatted, fly } = setup(t, { runs: ONLY_LAYOUT, scenario: { gates: [refusedGate, green] } });
  const file = await fly();
  assert.equal(file.status, 'landed', file.why);
  assert.equal(formatted.length, 1);
  assert.deepEqual(file.repairs.map(({ attempt, by, refusedBy }) => [attempt, by, refusedBy]), [[1, 'formatter', 'Dispatcher'], [2, undefined, null]]);
  assert.match(world.named('navigate')[0].detail, /new_coverage is 60/);
  assert.equal(world.named('checkout').filter(({ detail }) => detail.name === 'pr7-aaaaaaaa').at(-1).detail.sha, FIRST);
  assert.deepEqual([file.fix.sha, file.fix.layout], [SECOND, [PATH]]);
});

test('a layout that is refused before it was published is dropped, and Tirion gets the flight as it was', async (t) => {
  const answers = ['{"honest": false, "reason": "No."}', '{"honest": true, "reason": "ok"}'];
  const { world, formatted, fly } = setup(t, { runs: ONLY_LAYOUT, scenario: { answers } });
  const file = await fly();
  assert.deepEqual([file.repairs[0].refusedBy, file.layout, formatted.length], ['Reviewer', null, 1]);
  assert.match(world.named('repair')[0].detail.order, /lint\.black[^]+The Reviewer refused it: No\./);
  assert.equal(world.named('checkout').filter(({ detail }) => detail.name === 'pr7-aaaaaaaa').at(-1).detail.sha, HEAD);
});

test('a restart in the middle of the step goes on with the commit that was made, without the formatter', async (t) => {
  const runs = { ...ONLY_LAYOUT, [FIRST]: [new SandboxUnavailable('docker is off'), red()] };
  const { root, world, formatted, fly } = setup(t, { runs });
  await assert.rejects(fly(), SandboxUnavailable);
  assert.ok(existsSync(join(root, 'shift', 'flights', 'pr7-aaaaaaaa', 'layout.json')));
  const file = await fly();
  assert.deepEqual([file.status, file.layout.sha, formatted.length, world.named('commit').length], ['landed', FIRST, 1, 1]);
});

test('without publishing a flight with only layout is cleared', async (t) => {
  const file = await setup(t, { runs: ONLY_LAYOUT, change: { publish: false } }).fly();
  assert.deepEqual([file.status, file.fix, file.repairs[0].by], ['cleared', null, 'formatter']);
});
