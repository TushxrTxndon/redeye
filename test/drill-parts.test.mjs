import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { chooseTargets, inParallel } from '../drill/drill.mjs';
import { nightEnv } from '../drill/flight.mjs';
import { findRoot, pathsOf, writePlan } from '../drill/folder.mjs';
import { gh, readGithub, writeGithub } from '../drill/github.mjs';
import { main, parseOptions } from '../drill/index.mjs';
import { createWatcher } from '../drill/night.mjs';
import { describeLine, table, verdictOf } from '../drill/print.mjs';
import { belonging, descendantsOf, parsePs, readProc, sweep } from '../drill/processes.mjs';
import { readVersions } from '../drill/receipt.mjs';
import { learnSteps } from '../drill/record.mjs';
import { BROKEN, SOUND, SOURCE } from '../drill/sample.mjs';
import { fetchSonar } from '../drill/sonar.mjs';
import { run } from '../src/exec.mjs';
import { createGithub } from '../src/github.mjs';
import { REVIEWER, readReview } from '../src/orders.mjs';
import { askDoctor, createSecretsScan } from '../src/tirion-checks.mjs';

const TIRION = fileURLToPath(new URL('../drill/tirion.mjs', import.meta.url));
const SHA = 'a'.repeat(40);

function createFolder(t) {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'redeye drill parts ')));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 5 }));
  return root;
}

function createGithubFile(t) {
  const root = createFolder(t);
  const pr = {
    number: 7, title: 'Red', author: 'dev', headRefName: 'red', headRefOid: SHA, baseRefName: 'main', state: 'OPEN',
    checks: [{ name: 'unit tests', status: 'COMPLETED', conclusion: 'FAILURE' }],
  };
  writeGithub(root, { prs: [pr], comments: [] });
  const github = createGithub({ repo: 'sample/app', base: 'main', run: (_, args, { input } = {}) => gh(root, args, input) });
  return { root, github };
}

test('the GitHub on disk answers everything the real client asks', async (t) => {
  const { root, github } = createGithubFile(t);
  assert.equal(await gh(root, ['auth', 'status']), '', 'asked before every shift');
  const [flight, ...others] = await github.listFlights();
  assert.deepEqual([flight.id, flight.failedChecks, others], ['pr7-aaaaaaaa', ['unit tests'], []]);
  assert.equal(await github.isCurrent(flight), true);
  assert.deepEqual(await github.checksFor(SHA), { state: 'failed', failed: ['unit tests'], names: ['unit tests'], answered: ['unit tests'], silent: [] });
  assert.deepEqual(await github.waitForChecks({ sha: 'f'.repeat(40), expected: ['unit tests'] }), { state: 'passed', failed: [], silent: [] });

  const fix = { branch: 'redeye/pr7', title: 'Repair', body: 'Done.' };
  const first = await github.openFix(fix);
  assert.deepEqual([first.isDraft, first.base], [true, 'main']);
  assert.deepEqual(await github.openFix(fix), first);
  await github.commentOnce({ number: 7, marker: 'm', body: 'one' });
  await github.commentOnce({ number: 7, marker: 'm', body: 'two' });
  const { prs, comments } = readGithub(root);
  assert.deepEqual([prs.length, comments.length], [2, 1]);
  assert.match(comments[0].body, /two$/);
  assert.equal((await github.listFlights()).length, 1);

  const pushed = 'f'.repeat(40);
  writeGithub(root, { prs: prs.map((pr) => ({ headRefOid: pushed, ...pr })), comments });
  assert.equal(await github.isUntouched({ number: first.number, sha: pushed }), true);
  assert.equal(await github.isUntouched({ number: first.number, sha: SHA }), false);
});

test('the GitHub on disk does not prevent a second PR, and refuses what it does not know', async (t) => {
  const { root } = createGithubFile(t);
  const create = ['pr', 'create', '--head', 'redeye/pr7', '--base', 'main', '--title', 'Repair'];
  await gh(root, create, '');
  await gh(root, create, '');
  assert.equal(readGithub(root).prs.length, 3);
  await assert.rejects(gh(root, ['pr', 'merge', '7']), /cannot answer: gh pr merge 7/);
  await assert.rejects(gh(root, ['api', 'repos/sample/app/releases']), /cannot answer/);
});

test('nothing but SonarQube is answered, so a flight has no network', async (t) => {
  const root = createFolder(t);
  const gate = await fetchSonar(root, 'https://sonarqube.invalid/api/qualitygates/project_status');
  assert.equal((await gate.json()).projectStatus.status, 'OK');
  await assert.rejects(fetchSonar(root, 'https://example.com/'), /no network/);
});

function callTirion(root, args, input) {
  return run(process.execPath, [TIRION, root, ...args], { input, cwd: root });
}

/** A flight with one tree and one work order, as far as the stand-in for Tirion looks at it. */
function createOrder(t) {
  const root = createFolder(t);
  const tree = join(root, 'work', 'trees', 'pr7');
  const folder = join(root, 'state', 'shifts', 'one', 'flights', 'pr7');
  for (const path of [join(tree, 'src'), folder]) mkdirSync(path, { recursive: true });
  writeFileSync(join(folder, 'order-1.md'), 'Repair it.');
  writeFileSync(join(tree, SOURCE), `${BROKEN}\n`);
  writePlan(root);
  const result = join(folder, 'tirion-1.json');
  return { root, tree, file: join(tree, SOURCE), result, args: ['--mode', 'build', '-C', tree, '--result-file', result] };
}

test('the stand-in for Tirion makes its edit, also when it finds a half-finished one', async (t) => {
  const { root, tree, file, result, args } = createOrder(t);
  writePlan(root, { hold: { step: 'any', tirion: true } });

  const child = spawn(process.execPath, [TIRION, root, ...args], { cwd: tree, stdio: ['pipe', 'ignore', 'inherit'] });
  const closed = new Promise((resolve) => { child.on('close', resolve); });
  child.stdin.end();
  while (readFileSync(file, 'utf8').includes(BROKEN)) await new Promise((resolve) => { setTimeout(resolve, 20); });
  child.kill('SIGKILL');
  await closed;
  assert.doesNotMatch(readFileSync(file, 'utf8'), /reduce/);
  assert.equal(existsSync(result), false);

  writePlan(root);
  await callTirion(root, args);
  assert.equal(readFileSync(file, 'utf8'), `${SOUND}\n`);
  assert.equal(JSON.parse(readFileSync(result, 'utf8')).outcome.status, 'completed');
});

test('the stand-in for Tirion writes nowhere but in its own flight', async (t) => {
  const { root, tree, result, args } = createOrder(t);
  const elsewhere = createFolder(t);
  const planted = join(elsewhere, 'tirion-1.json');
  await assert.rejects(callTirion(root, ['--mode', 'build', '-C', elsewhere, '--result-file', result]), { stderr: /no such tree/ });
  await assert.rejects(callTirion(root, ['--mode', 'build', '-C', tree, '--result-file', planted]), { stderr: /no such work order/ });
  assert.deepEqual([existsSync(result), existsSync(planted)], [false, false]);
  await assert.rejects(callTirion(elsewhere, args));
  assert.throws(() => findRoot(elsewhere), /does not belong to a flight/);
  assert.equal(findRoot(tree), root);
});

test('the stand-in for Tirion gives a review that Redeye accepts, and only to the Reviewer', async (t) => {
  const { root } = createOrder(t);
  const ask = async (prompt) => JSON.parse(await callTirion(root, ['--mode', 'ask'], prompt)).final_text;
  assert.equal(readReview(await ask(REVIEWER)).honest, true);
  assert.match(await ask('Where is the cause?'), /stand-in/);
});

test('the stand-in for Tirion passes the doctor and finds no secret', async (t) => {
  const { root, tree } = createOrder(t);
  const outside = { config: { tirion: { command: [process.execPath, TIRION, root] } }, run, env: process.env };
  await askDoctor(outside);
  assert.deepEqual(await createSecretsScan(outside)({ dir: tree, path: 'src/cart.mjs' }), []);
});

test('a flight stands still after the planned call of the planned step', async (t) => {
  const root = createFolder(t);
  const stops = [];
  const watch = (hold, slow = false) =>
    createWatcher({ root, plan: { hold, slow }, stop: () => stops.push(JSON.parse(readFileSync(pathsOf(root).held, 'utf8')).step), wait: async () => stops.push('waited') });
  const after = watch({ step: 'push', calls: 2 });
  after.seeLine('[now] look step-start flight=1');
  await after.outside('git', () => {});
  await after.outside('git', () => {});
  after.seeLine('[now] look step-done flight=1');
  after.seeLine('[now] push step-start flight=1');
  assert.equal(await after.outside('git', () => 'pushed'), 'pushed');
  assert.deepEqual(stops, []);
  await assert.rejects(after.outside('git', () => Promise.reject(new Error('refused'))), /refused/);
  assert.deepEqual(stops, ['push']);

  watch({ step: 'think', calls: 0 }).seeLine('[now] think step-start flight=1');
  watch({ step: 'mend', calls: 0, tirion: true }).seeLine('[now] mend step-start flight=1');
  await watch(null, true).outside('git', () => {});
  assert.deepEqual(stops, ['push', 'think', 'waited']);
});

test('the steps are learnt from the log', () => {
  const events = [
    { agent: 'tower', event: 'shift-start' }, { agent: 'look', event: 'step-start' }, { agent: 'look', event: 'step-done' },
    { agent: 'mend', event: 'step-start' }, { agent: 'mechanic', event: 'start', session: 's' }, { agent: 'mend', event: 'step-done' },
    { agent: 'look', event: 'step-start' }, { agent: 'look', event: 'step-done' },
  ];
  const steps = learnSteps(events, [{ step: null }, { step: 'look' }, { step: 'look' }]);
  assert.deepEqual(steps, [{ step: 'look', tirion: false, calls: 2 }, { step: 'mend', tirion: true, calls: 0 }]);
  assert.deepEqual(chooseTargets(steps, {}), [steps[1]]);
  assert.deepEqual(chooseTargets(steps, { at: 'look' }), [steps[0]]);
  assert.deepEqual(chooseTargets(steps, { everyStep: true }), steps);
  assert.throws(() => chooseTargets(steps, { at: 'lok' }), /no step called "lok".+look, mend/);
  assert.throws(() => chooseTargets([steps[0]], {}), /no step in which Tirion worked/);
});

test('never more than four flights are in the air, and the results keep their order', async () => {
  let flying = 0;
  let most = 0;
  const results = await inParallel([1, 2, 3, 4, 5, 6, 7, 8, 9], async (number) => {
    flying += 1;
    most = Math.max(most, flying);
    await new Promise((resolve) => { setTimeout(resolve, 10 - number); });
    flying -= 1;
    return number * 2;
  });
  assert.deepEqual([most, results], [4, [2, 4, 6, 8, 10, 12, 14, 16, 18]]);
});

test('a flight gets no token and none of our own settings', () => {
  const env = nightEnv('root', { PATH: 'p', GH_TOKEN: 'x', SONAR_TOKEN: 'x', REDEYE_HOURS: '1', GIT_DIR: 'x', NODE_TEST_CONTEXT: 'x', OMEGA_HOME: 'mine' });
  assert.deepEqual(env, { PATH: 'p', OMEGA_HOME: join('root', 'omega') });
});

test('processes are read from /proc and from ps', (t) => {
  const folder = createFolder(t);
  const add = (pid, stat, command) => {
    mkdirSync(join(folder, pid));
    writeFileSync(join(folder, pid, 'stat'), stat);
    writeFileSync(join(folder, pid, 'cmdline'), command);
  };
  add('12', '12 (a (b) c) S 1 12 12', 'node\0x.mjs\0');
  add('13', '13 (dead) Z 12 12 12', '');
  mkdirSync(join(folder, '14'));
  mkdirSync(join(folder, 'self'));
  assert.deepEqual(readProc(folder), [{ pid: 12, parent: 1, command: 'node x.mjs' }]);
  assert.deepEqual(parsePs('  12     1 node x.mjs\n 13 12 git\n'), [{ pid: 12, parent: 1, command: 'node x.mjs' }, { pid: 13, parent: 12, command: 'git' }]);
});

const PROCESSES = [
  { pid: 1, parent: 4, command: 'init' }, { pid: 2, parent: 1, command: 'night' }, { pid: 3, parent: 2, command: 'tirion /drill/1' },
  { pid: 4, parent: 3, command: 'helper' }, { pid: 5, parent: 9, command: 'other' }, { pid: process.pid, parent: 1, command: 'test /drill/1' },
];

test('the drill recognises its own processes and leaves others alone', async () => {
  assert.deepEqual(descendantsOf(PROCESSES, 2).map(({ pid }) => pid), [3, 4, 1, process.pid]);
  const known = [{ pid: 4, command: 'helper' }, { pid: 5, command: 'was something else' }];
  assert.deepEqual(belonging(PROCESSES, '/drill/1', known).map(({ pid }) => pid), [3, 4]);

  const killed = [];
  const kill = (pid) => {
    killed.push(pid);
    if (pid === 4) throw new Error('gone');
  };
  const left = await sweep('/drill/1', known, { patienceMs: 0, list: async () => PROCESSES, kill });
  assert.deepEqual([left.map(({ pid }) => pid), killed], [[3, 4], [3, 4]]);

  const lists = [PROCESSES, []];
  assert.deepEqual(await sweep('/drill/1', [], { list: async () => lists.shift(), kill: assert.fail }), []);
});

test('the table and the verdict tell a pass from a failure', () => {
  const good = { step: 'look', kept: ['a', 'b'], repeated: ['look'], status: 'landed', checks: [{ name: 'One', passed: true }] };
  const bad = { ...good, step: 'mend', repeated: [], status: null, checks: [{ name: 'One', passed: false }] };
  const rows = table([good, bad]).split('\n');
  assert.equal(rows.length, 4);
  assert.match(rows[2], /^look +2 +look +landed$/);
  assert.match(rows[3], /^mend +2 +none +unfinished, 1 check failed$/);
  assert.match(verdictOf([good]), /^Passed/);
  assert.match(verdictOf([good, bad]), /^Failed.+1 of 2.+"One"/);
  assert.match(verdictOf([]), /^Not tested/);
});

test('the receipt finds the version of Omega where Node would, and says so when there is none', async (t) => {
  const root = createFolder(t);
  const checkout = join(root, 'checkout');
  mkdirSync(checkout);
  const install = (folder, version) => {
    const omega = join(folder, 'node_modules', '@future-agi', 'omega-core');
    mkdirSync(omega, { recursive: true });
    writeFileSync(join(omega, 'package.json'), JSON.stringify({ name: '@future-agi/omega-core', version }));
  };
  const omegaVersion = async () => (await readVersions(checkout)).omega;

  assert.equal(await omegaVersion(), 'unknown');
  install(root, '1.0.0-above');
  assert.equal(await omegaVersion(), '1.0.0-above');
  install(checkout, '1.0.0-inside');
  assert.equal(await omegaVersion(), '1.0.0-inside', 'the nearest one is the one that runs');
});

test('a person sees the steps and the errors, not the whole log', () => {
  assert.match(describeLine('[now] look step-start flight=1'), / look$/);
  assert.match(describeLine('[now] tower shift-resume command=once'), /goes on$/);
  assert.match(describeLine('redeye: broken'), /redeye: broken$/);
  assert.equal(describeLine('[now] look step-done flight=1'), null);
});

test('a command line that makes no sense gets the usage and exit code 2', async () => {
  assert.deepEqual(parseOptions(['--at', 'look', '--tirion']), { mode: 'drill --at look --tirion', everyStep: false, at: 'look', byHand: false, realTirion: true });
  const said = [];
  for (const argv of [['--nonsense'], ['--at'], ['--at', ''], ['--at', 'look', '--every-step'], ['--by-hand', '--every-step'], ['extra']]) {
    assert.equal(await main(argv, { print: (text) => said.push(text) }), 2, argv.join(' '));
  }
  assert.equal(said.length, 6);
  assert.match(said[0], /^Usage/);
});
