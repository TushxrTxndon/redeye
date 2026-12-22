import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { agent, agentStep, createOmega, defineWorkflow } from '@future-agi/omega-core';
import { run } from '../src/exec.mjs';
import { createThinker } from '../src/thinker.mjs';
import { ProviderUnavailable } from '../src/tirion.mjs';

const FAKE = fileURLToPath(new URL('fixtures/fake-tirion.mjs', import.meta.url));

const configure = (tirion) => ({
  tirion: { command: [process.execPath], provider: null, model: null, effort: null, timeoutSeconds: 600, ...tirion },
});

// An Omega app whose only agent thinks through the stand-in.
function setup(t, mode, tirion) {
  const root = mkdtempSync(join(tmpdir(), 'redeye thinker '));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 5 }));
  const record = join(root, 'calls.jsonl');
  const dir = join(root, 'empty');
  let runs = 0;
  const thinker = createThinker({
    config: configure({ command: [process.execPath, FAKE, mode, record], ...tirion }),
    run: (...args) => {
      runs += 1;
      return run(...args);
    },
    dir,
    env: { ...process.env, GH_TOKEN: 'keep-this-out', SONAR_TOKEN: 'keep-this-out' },
  });
  const brief = agent({ id: 'brief', name: 'Brief', instructions: 'Write a work order.', model: 'tirion', tools: [] });
  const app = createOmega({ providers: [thinker], agents: [brief] });
  const call = () => JSON.parse(readFileSync(record, 'utf8'));
  return { app, brief, dir, call, runs: () => runs };
}

test('an Omega agent step gets its answer from Tirion, which has no tools and no tokens', async (t) => {
  const { app, brief, dir, call } = setup(t, 'work', { effort: 'low' });
  const workflow = defineWorkflow({ name: 'flight', steps: [agentStep('brief', brief)] });
  const result = await app.runWorkflow(workflow, 'add() returns the wrong sum.');
  assert.deepEqual([result.status, result.output], ['succeeded', 'All fixed.']);

  const { args, stdin, cwd, env } = call();
  assert.equal(stdin, 'Write a work order.\n\nadd() returns the wrong sum.');
  assert.deepEqual(args, [
    '--reasoning-effort', 'low', '--mode', 'ask', '--deny-tool', '*', '--no-subagents', '--no-memory-auto-save',
    '--ephemeral', '--format', 'result-json', '--prompt', '-',
  ]);
  assert.equal(cwd, realpathSync(dir));
  assert.doesNotMatch(JSON.stringify(env), /keep-this-out/);
});

test('generate sends every message in order and returns the answer with its tokens', async () => {
  let input;
  const answer = { outcome: { status: 'completed' }, final_text: 'ok', usage: { session: { input_tokens: 5, output_tokens: 1 } } };
  const fakeRun = async (command, args, options) => {
    input = options.input;
    return JSON.stringify(answer);
  };
  const thinker = createThinker({ config: configure(), run: fakeRun, dir: tmpdir(), env: {} });
  const messages = [
    { role: 'system', content: 'Rules.' },
    { role: 'user', content: [{ type: 'text', text: 'one' }, { type: 'text', text: 'two' }] },
  ];
  assert.deepEqual(await thinker.generate({ messages }), { content: 'ok', usage: { inputTokens: 5, outputTokens: 1 } });
  assert.equal(input, 'Rules.\n\none\ntwo');
});

test('what a run used is told before its answer or its failure', async () => {
  const resultOf = (status) => JSON.stringify({ outcome: { status }, usage: { session: { estimated_usd_micros: 1500 } } });
  const lost = Object.assign(new Error('tirion exited with 75'), { code: 75, stdout: '' });
  for (const [reply, used] of [[async () => resultOf('completed'), 1500], [async () => resultOf('failed'), 1500], [() => Promise.reject(lost), null]]) {
    const told = [];
    const thinker = createThinker({ config: configure(), run: reply, dir: tmpdir(), env: {} });
    await thinker.generate({ messages: [], onSpend: (usdMicros) => told.push(usdMicros) }).catch(() => {});
    assert.deepEqual(told, [used]);
  }
});

test('exit code 75 is ProviderUnavailable even without a result', async () => {
  const lost = Object.assign(new Error('tirion exited with 75'), { code: 75, stdout: '' });
  const thinker = createThinker({ config: configure(), run: () => Promise.reject(lost), dir: tmpdir(), env: {} });
  await assert.rejects(thinker.generate({ messages: [] }), ProviderUnavailable);
});

test('a program that is not on PATH is a clear error, and nothing is started', async () => {
  const thinker = createThinker({
    config: configure({ command: ['tirion'] }),
    run: () => assert.fail('started'),
    dir: tmpdir(),
    env: { PATH: '.' },
  });
  await assert.rejects(thinker.generate({ messages: [] }), /cannot find the program "tirion"/);
});

test('a usage limit reaches the caller as ProviderUnavailable, after one run', async (t) => {
  const { app, runs } = setup(t, 'limit');
  await assert.rejects(app.run('Hello'), (error) => {
    assert.ok(error instanceof ProviderUnavailable);
    assert.match(error.message, /limit is reached/);
    return true;
  });
  assert.equal(runs(), 1);
});

test('a failed or hanging run is a plain error, and is not started again', async (t) => {
  for (const [mode, tirion, message] of [['fail', {}, /gave up/], ['hang', { timeoutSeconds: 1 }, /timed out/]]) {
    const { app, runs } = setup(t, mode, tirion);
    await assert.rejects(app.run('Hello'), (error) => {
      assert.ok(!(error instanceof ProviderUnavailable));
      assert.match(error.message, message);
      return true;
    });
    assert.equal(runs(), 1);
  }
});
