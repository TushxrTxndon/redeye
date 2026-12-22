import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, delimiter, dirname, join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { FileSubagentSessionStore } from '@future-agi/omega-core';
import { createMechanic } from '../src/mechanic.mjs';

const FAKE = fileURLToPath(new URL('fixtures/fake-tirion.mjs', import.meta.url));
const ALIAS = 'redeye-pr7-0123abcd-1';

// Omega encrypts its session store. With a key of their own the tests leave the home folder alone.
process.env.OMEGA_STORE_KEY = randomBytes(32).toString('base64');

const valueOf = ({ args }, flag) => args[args.indexOf(flag) + 1];

function setup(t) {
  const root = mkdtempSync(join(tmpdir(), 'redeye mechanic '));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 5 }));
  const dir = join(root, 'tree');
  mkdirSync(dir);
  const stateDir = join(root, 'state');
  const record = join(root, 'calls.jsonl');
  const work = { flight: { id: 'pr7-0123abcd' }, attempt: 1, dir, order: 'Fix add().' };
  const events = [];

  const configure = (mode, tirion) => ({
    tirion: {
      command: [process.execPath, FAKE, mode, record],
      provider: null,
      model: null,
      effort: null,
      timeoutSeconds: 600,
      ...tirion,
    },
  });
  async function repair(mode, { env = process.env, ...tirion } = {}) {
    const log = (...event) => events.push(event);
    const mechanic = createMechanic({ config: configure(mode, tirion), stateDir, log, env });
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
  return { dir, stateDir, work, events, configure, repair, calls, sessions };
}

test('Tirion works on the worktree within the limits, and the result comes from its file', async (t) => {
  const { dir, stateDir, repair, calls, events, sessions } = setup(t);
  const { seconds, ...result } = await repair('work');
  const tokens = { input: 1200, output: 340 };
  assert.deepEqual(result, { state: 'completed', session: 'sess_fake', model: 'fake-model', tokens, text: 'All fixed.' });
  assert.equal(readFileSync(join(dir, 'fixed.txt'), 'utf8'), 'fixed');

  const [call] = calls();
  const folder = join(stateDir, 'flights', 'pr7-0123abcd');
  assert.deepEqual(call.args, [
    '-C', dir, '--mode', 'build', '--access', 'workspace', '--prompt-permission-mode', 'fail-on-ask',
    '--deny-tool', 'shell', '--no-subagents', '--no-memory-auto-save', '--session-id', ALIAS, '--resume-existing',
    '--format', 'result-json', '--result-file', join(folder, 'tirion-1.json'), '--timeout', '600',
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

test('a run without a result does not get the one an earlier run left', async (t) => {
  const { repair } = setup(t);
  await repair('work');
  const { state, session, text } = await repair('crash');
  assert.deepEqual([state, session, text], ['failed', ALIAS, '']);
});

test('a killed night leaves a record, and the next one reopens the same session', async (t) => {
  const { stateDir, work, configure, repair, calls, sessions, events } = setup(t);
  const script = `
    import { createMechanic } from ${JSON.stringify(new URL('../src/mechanic.mjs', import.meta.url))};
    const options = ${JSON.stringify({ config: configure('hang'), stateDir })};
    await createMechanic({ ...options, log() {}, env: process.env }).repair(${JSON.stringify(work)});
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
