import assert from 'node:assert/strict';
import { test } from 'node:test';
import { askDoctor, createSecretsScan } from '../src/tirion-checks.mjs';

const config = { tirion: { command: [process.execPath, 'tirion.mjs'], provider: null, model: null } };
const env = { PATH: 'bin', GH_TOKEN: 'keep-this-out', SONAR_TOKEN: 'keep-this-out' };
const FOUND = { path: 'src/a.mjs', rspec_key: 'S6689', name: 'GitHub Token', line: 2 };

/** Asks with a Tirion that gives this answer, as text or as the `data` of its JSON. */
function answering(answer) {
  const calls = [];
  const run = async (...call) => {
    calls.push(call);
    if (answer instanceof Error) throw answer;
    return typeof answer === 'string' ? answer : JSON.stringify({ data: answer });
  };
  return { calls, scan: createSecretsScan({ config, run, env }), doctor: () => askDoctor({ config, run, env }) };
}
const scan = (answer) => answering(answer).scan({ dir: 'tree', path: 'src/a.mjs' });

test('the scan gets one file as one argument that is no option, in the checkout, and no token', async () => {
  for (const path of ['src/a.mjs', '--help', '-x; echo $HOME && "y"', '@order.md']) {
    const { calls, scan: ask } = answering({ outcome: 'clean', complete: true, findings: [] });
    assert.deepEqual(await ask({ dir: 'tree', path }), []);
    const [[command, args, options]] = calls;
    assert.equal(command, process.execPath);
    assert.deepEqual(args, ['tirion.mjs', 'secrets', 'scan', `./${path}`, '--untracked', '--no-examples', '--json']);
    assert.deepEqual([options.cwd, options.env, options.okCodes], ['tree', { PATH: 'bin' }, [0, 1]]);
  }
});

test('a finding keeps its rule, name and line, and nothing else', async () => {
  const answer = { outcome: 'findings', complete: true, findings: [{ ...FOUND, value: 'keep-this-out' }] };
  assert.deepEqual(await scan(answer), [{ rule: 'S6689', name: 'GitHub Token', line: 2 }]);
});

test('anything else is no answer', async () => {
  for (const answer of [
    new Error('timed out'), '', 'null', '{}', { outcome: 'failed', complete: false }, { outcome: 'clean', complete: false }, { outcome: 'clean' },
    { outcome: 'findings', complete: false, findings: [FOUND] }, { outcome: 'findings', complete: true, findings: [] },
    { outcome: 'findings', complete: true }, { outcome: 'findings', complete: true, findings: [null] },
  ]) assert.equal(await scan(answer), null, JSON.stringify(answer));
});

test('the doctor of Tirion is asked without a model and without a token, and warnings pass', async () => {
  const { calls, doctor } = answering({ ok: true, checks: [{ name: 'sandbox', status: 'warn', detail: 'weak' }] });
  await doctor();
  const [[command, args, options]] = calls;
  assert.deepEqual([command, args, options.env], [process.execPath, ['tirion.mjs', 'doctor', '--json', '--no-repo-profile'], { PATH: 'bin' }]);
});

test('every failed check of the doctor is an error of its own', async () => {
  const checks = [
    { name: 'provider', status: 'fail', detail: 'not signed in' }, { name: 'sandbox', status: 'warn', detail: 'weak' },
    { name: 'storage', status: 'fail', detail: 'read-only' },
  ];
  await assert.rejects(answering({ ok: false, checks }).doctor(), ({ errors }) => {
    assert.deepEqual(errors.map(({ message }) => message), ['provider: not signed in', 'storage: read-only']);
    return true;
  });
});

test('a doctor that cannot be read, or fails without a reason, is a problem', async () => {
  for (const answer of ['', 'null', 'keep-this-out']) {
    await assert.rejects(answering(answer).doctor(), { message: 'Tirion gave no readable answer' });
  }
  for (const answer of ['{}', { ok: false }, { ok: 'true', checks: [] }]) await assert.rejects(answering(answer).doctor(), /names no failed check/);
  await assert.rejects(answering(new Error('no such program')).doctor(), /no such program/);
});
