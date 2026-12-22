import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join, relative } from 'node:path';
import { test } from 'node:test';
import { readResult, resolveCommand, tirionEnv } from '../src/tirion.mjs';

const WINDOWS = process.platform === 'win32';
const EXE = WINDOWS ? '.exe' : '';

const configure = (tirion) => ({ tirion: { provider: null, model: null, ...tirion } });
const read = (result, code = 1) => readResult({ text: JSON.stringify(result), code });
const failure = (error, kind = 'failure') => ({ outcome: { status: 'failed' }, exit_classification: kind, error });

// Two folders with programs, and a checkout as the working directory.
function folders(t) {
  const root = mkdtempSync(join(tmpdir(), 'redeye tirion '));
  const home = process.cwd();
  t.after(() => {
    process.chdir(home);
    rmSync(root, { recursive: true, force: true, maxRetries: 5 });
  });
  const [checkout, first, second] = ['checkout', 'first', 'second'].map((name) => join(root, name));
  [checkout, first, second].forEach((dir) => mkdirSync(dir));
  process.chdir(checkout);
  const plant = (dir, name) => {
    writeFileSync(join(dir, name), '', { mode: 0o755 });
    return join(dir, name);
  };
  return { checkout, first, second, plant };
}

const pathOf = (...entries) => ({ Path: entries.join(delimiter), PATHEXT: '.exe;.cmd' });

test('resolveCommand finds the first program on PATH, never one in the checkout', (t) => {
  const { checkout, first, second, plant } = folders(t);
  plant(checkout, `tool${EXE}`);
  const relatives = ['', '.', relative(checkout, first), '..'];
  plant(first, `tool${EXE}`);
  assert.throws(() => resolveCommand('tool', pathOf(...relatives)), /cannot find the program "tool"/);
  const wanted = plant(second, `tool${EXE}`);
  assert.equal(resolveCommand('tool', pathOf(...relatives, second, first)), wanted);
});

test('resolveCommand keeps an absolute path and refuses a relative one', (t) => {
  const { checkout, first, plant } = folders(t);
  assert.equal(resolveCommand(join(first, 'gone'), {}), join(first, 'gone'));
  plant(checkout, `tool${EXE}`);
  assert.throws(() => resolveCommand('./tool', pathOf(checkout)), /cannot find the program/);
});

test('resolveCommand skips folders and says so when nothing is found', (t) => {
  const { first } = folders(t);
  mkdirSync(join(first, `tool${EXE}`));
  for (const env of [pathOf(first), {}]) assert.throws(() => resolveCommand('tool', env), /cannot find the program "tool"/);
});

test('resolveCommand follows the Windows rules for names', { skip: !WINDOWS }, (t) => {
  const { first, second, plant } = folders(t);
  const script = plant(first, 'tool.cmd');
  // The shell script that npm puts next to tool.cmd is no Windows program.
  plant(first, 'tool');
  assert.equal(resolveCommand('tool', pathOf(first)), script);
  const program = plant(second, 'tool.exe');
  assert.equal(resolveCommand('tool', pathOf(first, `"${second}"`)), program);
  assert.equal(resolveCommand('tool.exe', { PATH: second }), program);
});

test('tirionEnv passes what Tirion needs, however it is spelled, and nothing else', () => {
  const env = {
    Path: 'bin',
    systemroot: 'C:\\Windows',
    LANG: 'C',
    HOME: undefined,
    GH_TOKEN: 'secret',
    GITHUB_TOKEN: 'secret',
    SONAR_TOKEN: 'secret',
    ANTHROPIC_API_KEY: 'secret',
    TIRION_BUILD_BASE_MODEL: 'inherited',
  };
  assert.deepEqual(tirionEnv(configure(), env), { PATH: 'bin', SystemRoot: 'C:\\Windows', LANG: 'C' });
  assert.deepEqual(tirionEnv(configure(), { Path: 'other', PATH: 'exact' }), { PATH: 'exact' });
});

test('tirionEnv names the provider and the model from the config', () => {
  assert.deepEqual(tirionEnv(configure({ provider: 'claude-plan', model: 'opus' }), {}), {
    TIRION_BUILD_PROVIDER_PROFILE: 'claude-plan',
    TIRION_BUILD_BASE_MODEL: 'opus',
  });
});

test('readResult reads a completed run', () => {
  const result = {
    session_id: 'sess_1',
    outcome: { status: 'completed' },
    exit_classification: 'success',
    final_text: 'Retries no longer hit the rate limit.',
    error: null,
    tools: { calls: 4 },
    usage: { session: { input_tokens: 10, output_tokens: 2 } },
    effective_model: 'opus',
  };
  assert.deepEqual(read(result, 0), {
    state: 'completed',
    session: 'sess_1',
    text: 'Retries no longer hit the rate limit.',
    error: null,
    model: 'opus',
    toolCalls: 4,
    tokens: { input: 10, output: 2 },
  });
});

test('trouble on the provider side is unavailable', () => {
  const errors = [
    "Your Claude plan's limit is reached · try again once it resets",
    "Your Claude plan's extra usage limit is reached · resets in 2h",
    'monthly_usage_limit',
    'openai is rate limiting requests',
    'RateLimitError',
    'quota exhausted; resets in 3h',
    'overloaded_error',
    "Claude's service didn't take the request · try again in a moment (service at capacity)",
    'provider request failed: 429',
    'provider request failed: 503',
    'provider request failed: 529',
    'provider stream failed: connection reset',
    "The provider's reply stopped early",
    "Claude Code isn't signed in · sign in with `claude auth login`",
    'openai needs sign-in',
    'openai rejected the credential',
    'HTTP 401 Unauthorized',
  ];
  for (const error of errors) assert.equal(read(failure(error)).state, 'unavailable', error);
});

test('a lost connection is unavailable, even when the result says otherwise or is missing', () => {
  assert.equal(read(failure('no route to host', 'connection_lost')).state, 'unavailable');
  assert.equal(read({ outcome: { status: 'cancelled' }, exit_classification: 'cancelled' }, 75).state, 'unavailable');
  assert.equal(readResult({ text: '', code: 75 }).state, 'unavailable');
});

test('every other end is failed, with the reason', () => {
  const cases = [
    [failure('the prompt exceeds the limit of 200000 tokens'), 'the prompt exceeds the limit of 200000 tokens'],
    [failure('the session cost cap is reached', 'budget_cap'), 'the session cost cap is reached'],
    [failure('refused: read docs.example/rate-limit', 'permission_fail'), 'refused: read docs.example/rate-limit'],
    [{ outcome: { status: 'incomplete' }, exit_classification: 'incomplete', error: null }, 'incomplete'],
  ];
  for (const [result, reason] of cases) {
    const { state, error } = read(result);
    assert.deepEqual([state, error], ['failed', reason]);
  }
});

test('an empty or torn result is failed', () => {
  for (const text of ['', '{"outcome":{"status":"completed"', 'null', '42', undefined]) {
    const { state, error, ...rest } = readResult({ text, code: 0 });
    assert.equal(state, 'failed', text);
    assert.ok(error);
    assert.deepEqual(rest, { session: null, text: '', model: null, toolCalls: 0, tokens: { input: 0, output: 0 } });
  }
});
