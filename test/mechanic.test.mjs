import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, delimiter, dirname, join, sep } from 'node:path';
import { test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { FileSubagentSessionStore } from '@future-agi/omega-core';
import { Unreachable } from '../src/flight.mjs';
import { createMechanic, createReaper } from '../src/mechanic.mjs';

const FAKE = fileURLToPath(new URL('fixtures/fake-tirion.mjs', import.meta.url));
const ALIAS = 'redeye-pr7-0123abcd-1';

// Omega encrypts its session store. With a key of their own the tests leave the home folder alone.
process.env.OMEGA_STORE_KEY = randomBytes(32).toString('base64');

const valueOf = ({ args }, flag) => args[args.indexOf(flag) + 1];

function setup(t) {
  const root = mkdtempSync(join(tmpdir(), 'redeye mechanic '));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 5 }));
  const workDir = join(root, 'work');
  const dir = join(workDir, 'trees', 'pr7-0123abcd');
  mkdirSync(dir, { recursive: true });
  const stateDir = join(root, 'state');
  const record = join(root, 'calls.jsonl');
  const work = { flight: { id: 'pr7-0123abcd' }, attempt: 1, dir, order: 'Fix add().' };
  const events = [];

  const configure = (mode, tirion) => ({
    workDir,
    tirion: {
      command: [process.execPath, FAKE, mode, record],
      provider: null,
      model: null,
      effort: null,
      timeoutSeconds: 600,
      ...tirion,
    },
  });
  // The real reaper lists the processes of the whole computer; test/resume.test.mjs covers it.
  const create = (mode, { env = process.env, reap = async () => 0, ...tirion } = {}) =>
    createMechanic({ config: configure(mode, tirion), stateDir, log: (...event) => events.push(event), env, reap });
  async function repair(mode, options) {
    const mechanic = create(mode, options);
    try {
      return await mechanic.repair(work);
    } finally {
      await mechanic.dispose();
    }
  }
  function calls() {
    const lines = existsSync(record) ? readFileSync(record, 'utf8').split('\n') : [''];
    return lines.slice(0, -1).map((line) => JSON.parse(line));
  }
  const sessions = () => new FileSubagentSessionStore(join(stateDir, 'tirion-sessions.json')).list();
  return { dir, stateDir, work, events, configure, create, repair, calls, sessions };
}

test('Tirion works on the worktree within the limits, and the result comes from its file', async (t) => {
  const { dir, stateDir, repair, calls, events, sessions } = setup(t);
  const { seconds, ...result } = await repair('work');
  const tokens = { input: 1200, output: 340 };
  assert.deepEqual(result, { state: 'completed', session: 'sess_fake', model: 'fake-model', tokens, usdMicros: 120_000, text: 'All fixed.' });
  assert.equal(readFileSync(join(dir, 'fixed.txt'), 'utf8'), 'fixed');

  const [call] = calls();
  const folder = join(stateDir, 'flights', 'pr7-0123abcd');
  assert.deepEqual(call.args, [
    '-C', dir, '--mode', 'build', '--access', 'workspace', '--prompt-permission-mode', 'fail-on-ask',
    '--deny-tool', 'shell', '--no-subagents', '--no-memory-auto-save', '--session-id', ALIAS, '--resume-existing',
    '--format', 'result-json', '--result-file', join(folder, 'tirion-1.json'), '--timeout', '600', '--max-model-requests', '60',
    '--prompt', `@${join(folder, 'order-1.md')}`,
  ]);
  assert.deepEqual([call.order, call.stdin], ['Fix add().', '']);
  assert.equal((await sessions())[0].budget.maxDurationMs, 660_000);

  const flight = { flight: 'pr7-0123abcd', attempt: 1 };
  assert.deepEqual(events, [
    ['mechanic', 'start', { ...flight, session: ALIAS, resumed: false }],
    ['mechanic', 'finish', { ...flight, session: 'sess_fake', state: 'completed', seconds, tokens, error: null }],
  ]);
});

test('Tirion gets the chosen provider, model and effort, but no token', async (t) => {
  const { repair, calls } = setup(t);
  const tokens = { GH_TOKEN: 'keep-this-out', GITHUB_TOKEN: 'keep-this-out', SONAR_TOKEN: 'keep-this-out' };
  // In our own environment too, which Omega's sandbox could pass on.
  Object.assign(process.env, tokens);
  t.after(() => Object.keys(tokens).forEach((name) => delete process.env[name]));
  await repair('work', { env: { ...process.env }, provider: 'claude-plan', model: 'opus', effort: 'high' });

  const [call] = calls();
  assert.doesNotMatch(JSON.stringify(call), /keep-this-out/);
  assert.equal(call.env.TIRION_BUILD_PROVIDER_PROFILE, 'claude-plan');
  assert.equal(call.env.TIRION_BUILD_BASE_MODEL, 'opus');
  assert.equal(valueOf(call, '--reasoning-effort'), 'high');
});

test('a program planted in the checkout is never started', async (t) => {
  const { dir, stateDir, work, configure, repair, calls, events } = setup(t);
  writeFileSync(join(dir, basename(process.execPath)), 'planted', { mode: 0o755 });
  const [, ...rest] = configure('work').tirion.command;
  const command = ['node', ...rest];
  const env = { ...process.env, PATH: '.' };
  await assert.rejects(repair('work', { env, command }), /cannot find the program "node"/);
  assert.deepEqual([calls(), events], [[], []]);
  assert.equal(existsSync(join(stateDir, 'flights', work.flight.id)), false);

  env.PATH = ['.', dirname(process.execPath)].join(delimiter);
  assert.equal((await repair('work', { env, command })).state, 'completed');
});

test('a usage limit is unavailable and any other failure is failed', async (t) => {
  const { repair, events } = setup(t);
  assert.equal((await repair('limit')).state, 'unavailable');
  assert.match(events.at(-1)[2].error, /limit is reached/);
  assert.equal((await repair('fail')).state, 'failed');
});

test('a run that ends at the limit of requests is failed, whatever it says about itself', async (t) => {
  const { stateDir, repair, events } = setup(t);
  const script = join(dirname(stateDir), 'stopped.mjs');
  writeFileSync(script, `
    import { writeFileSync } from 'node:fs';
    const [result, ...args] = process.argv.slice(2);
    writeFileSync(args[args.indexOf('--result-file') + 1], result);
    process.exitCode = 1;
  `);
  const endings = [
    { outcome: { status: 'incomplete', reason: 'step_limit' }, exit_classification: 'incomplete', error: null },
    { outcome: { status: 'completed' }, exit_classification: 'success', error: null },
  ];
  for (const ending of endings) {
    const { state } = await repair('work', { command: [process.execPath, script, JSON.stringify(ending)] });
    assert.equal(state, 'failed', ending.outcome.status);
    assert.ok(events.at(-1)[2].error);
  }
});

test('a run without a result does not get the one an earlier run left', async (t) => {
  const { repair } = setup(t);
  await repair('work');
  const { state, session, text, usdMicros } = await repair('crash');
  assert.deepEqual([state, session, text, usdMicros], ['failed', ALIAS, '', null]);
});

test('a killed night leaves a record, and the next one reopens the same session', async (t) => {
  const { stateDir, work, configure, repair, calls, sessions, events } = setup(t);
  const script = `
    import { createMechanic } from ${JSON.stringify(new URL('../src/mechanic.mjs', import.meta.url))};
    const options = ${JSON.stringify({ config: configure('hang'), stateDir })};
    await createMechanic({ ...options, log() {}, env: process.env, reap: async () => 0 }).repair(${JSON.stringify(work)});
  `;
  const night = spawn(process.execPath, ['--input-type=module', '-e', script], { stdio: ['ignore', 'ignore', 'inherit'] });
  while (calls().length === 0) {
    assert.equal(night.exitCode, null, 'the night ended before it called Tirion');
    await sleep(50);
  }
  night.kill('SIGKILL');
  await once(night, 'exit');
  const [first] = calls();
  // Windows ends Tirion together with the night; elsewhere it lives on.
  try {
    process.kill(first.pid);
  } catch (error) {
    assert.equal(error.code, 'ESRCH');
  }
  assert.equal((await sessions())[0].status, 'running');

  assert.equal((await repair('work')).state, 'completed');
  const second = calls()[1];
  assert.equal(first.order, 'Fix add().');
  assert.match(second.order, /^The previous run was interrupted\. .+\n\nFix add\(\)\.$/);
  assert.equal(valueOf(first, '--session-id'), ALIAS);
  assert.equal(valueOf(second, '--session-id'), ALIAS);
  assert.ok(second.args.includes('--resume-existing'));
  const records = (await sessions()).map(({ task, status }) => [task, status]);
  assert.deepEqual(records, [[ALIAS, 'failed'], [ALIAS, 'succeeded']]);
  assert.equal(events[0][2].resumed, true);
});

test('dispose ends the Tirion that is running', async (t) => {
  const { work, create, calls, sessions } = setup(t);
  const mechanic = create('hang');
  const repair = mechanic.repair(work);
  while (calls().length === 0) await sleep(50);
  await mechanic.dispose();
  assert.equal((await repair).state, 'failed');
  assert.equal((await sessions())[0].status, 'cancelled');
});

test('a session lock that a killed night never signed is cleared', async (t) => {
  const { stateDir, repair } = setup(t);
  mkdirSync(join(stateDir, 'tirion-sessions.json.lock'), { recursive: true });
  assert.equal((await repair('work')).state, 'completed');
});

test('no repair starts while another Tirion may be at work', async (t) => {
  const { stateDir, repair, calls, events } = setup(t);
  const reap = async () => { throw new Error('no process list'); };
  await assert.rejects(repair('work', { reap }), (error) => error instanceof Unreachable && /no process list/.test(error.message));
  assert.deepEqual([calls(), events, existsSync(join(stateDir, 'flights'))], [[], [], false]);

  const found = [2, 0];
  assert.equal((await repair('work', { reap: async () => found.shift() })).state, 'completed');
  assert.deepEqual(events[0], ['mechanic', 'leftovers-ended', { ended: 2 }]);
  assert.equal(events[1][2].resumed, false);
});

const TREES = join(tmpdir(), 'night shift', 'trees');
const lineOf = (id, trees = TREES, session = ALIAS) => `${id} tirion -C "${trees}${sep}pr7-0123abcd" --session-id ${session}`;

/** A reaper on a computer with these processes, on which a killed one is gone from the next list. */
function reaperOn(platform, lines, { immortal = false } = {}) {
  let alive = lines;
  const ended = [];
  const end = (id) => {
    ended.push(id);
    if (!immortal) alive = alive.filter((line) => Number.parseInt(line, 10) !== id);
    // As when it was gone already.
    throw new Error('not found');
  };
  const run = async (program, args) => {
    if (/taskkill\.exe$/.test(program)) end(Number(args.at(-1)));
    assert.match(program, platform === 'win32' ? /powershell\.exe$/ : /^\/bin\/ps$/);
    return alive.join('\n');
  };
  const reap = createReaper({ trees: TREES, platform, run, kill: (id, signal) => end(signal === 'SIGKILL' ? -id : NaN), wait: async () => {} });
  return { reap, ended };
}

for (const platform of ['win32', 'linux']) {
  test(`on ${platform} only a Tirion that repairs one of our trees is ended`, async () => {
    const strangers = [
      '20 node src/index.mjs watch', lineOf(21, join(tmpdir(), 'other', 'trees')), lineOf(22, TREES, 'mine'), `23 tail -f ${TREES}${sep}log`, lineOf(1),
    ];
    // A launcher and the program it started can share a process group.
    const { reap, ended } = reaperOn(platform, [...strangers, ` ${lineOf(40)}`, ` ${lineOf(40)}`, lineOf(41)]);
    assert.equal(await reap(), 2);
    assert.deepEqual(ended, [40, 41]);
    assert.equal(await reap(), 0);
  });
}

test('a Tirion that survives every kill is an error', async () => {
  const { reap } = reaperOn('linux', [lineOf(40)], { immortal: true });
  await assert.rejects(reap(), /does not end/);
});
