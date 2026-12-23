import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, delimiter, dirname, join } from 'node:path';
import { test } from 'node:test';
import { run as realRun } from '../src/exec.mjs';
import { createFormat, createSandbox, SandboxUnavailable } from '../src/sandbox.mjs';
import { resolveCommand } from '../src/tirion.mjs';

const HOST = { sandbox: 'host', test: ['node', '--test'], junit: 'junit.xml', image: null };
const DOCKER = { ...HOST, sandbox: 'docker', image: 'img' };
const parseJunit = (xml) => ({ ran: 1, failed: [], error: null, xml });
const failWith = (code) => Object.assign(new Error(`failed with ${code}`), { code, stderr: 'boom' });

async function workTree(t) {
  const dir = await mkdtemp(join(tmpdir(), 'redeye-sandbox-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

// A fake `run` that records calls, then writes a report and/or throws.
function fake(dir, { report, error } = {}) {
  const calls = [];
  const run = async (command, args, options) => {
    calls.push({ command, args, options, stale: existsSync(join(dir, 'junit.xml')) });
    if (args[0] === 'rm' || args[0] === 'image') return '';
    if (report) await writeFile(join(dir, 'junit.xml'), report);
    if (error) throw error;
    return '';
  };
  return { calls, run };
}

test('host mode runs in the checkout without tokens and reads a fresh report', async (t) => {
  const dir = await workTree(t);
  await writeFile(join(dir, 'junit.xml'), 'old');
  process.env.GH_TOKEN_REDEYE_TEST = 'secret';
  t.after(() => delete process.env.GH_TOKEN_REDEYE_TEST);
  const { calls, run } = fake(dir, { report: 'new', error: failWith(1) });
  const result = await createSandbox({ target: HOST, run, parseJunit })(dir);

  assert.equal(result.xml, 'new');
  const [{ command, args, options, stale }] = calls;
  assert.deepEqual([command, args, options.cwd, stale], [resolveCommand('node', process.env), ['--test'], dir, false]);
  assert.equal(options.env.CI, '1');
  const allowed = new Set(['PATH', 'SystemRoot', 'TEMP', 'TMP', 'HOME', 'CI']);
  assert.deepEqual(Object.keys(options.env).filter((key) => !allowed.has(key)), []);
  assert.equal(existsSync(join(dir, 'junit.xml')), false);
});

test('host mode never starts a program planted in the checkout by its bare name', async (t) => {
  const dir = await workTree(t);
  await writeFile(join(dir, basename(process.execPath)), 'planted', { mode: 0o755 });
  const { PATH } = process.env;
  t.after(() => { process.env.PATH = PATH; });
  const script = 'require("node:fs").writeFileSync("junit.xml", "real")';
  const runTests = createSandbox({ target: { ...HOST, test: ['node', '-e', script] }, run: realRun, parseJunit });

  process.env.PATH = ['.', dirname(process.execPath)].join(delimiter);
  assert.equal((await runTests(dir)).xml, 'real');
  process.env.PATH = '.';
  assert.match((await runTests(dir)).error, /cannot find the program "node"/);
});

test('host mode still starts a program of the checkout that is named by its path', async (t) => {
  const dir = await workTree(t);
  const { calls, run } = fake(dir, { report: 'ok' });
  await createSandbox({ target: { ...HOST, test: ['./gradlew', 'test'] }, run, parseJunit })(dir);
  assert.equal(calls[0].command, './gradlew');
});

test('a missing report is an error, not a result left from before', async (t) => {
  const dir = await workTree(t);
  await writeFile(join(dir, 'junit.xml'), 'old');
  for (const error of [undefined, failWith(2)]) {
    const { run } = fake(dir, { error });
    const result = await createSandbox({ target: HOST, run, parseJunit })(dir);
    assert.deepEqual([result.ran, result.failed], [0, []]);
    assert.match(result.error, /no junit file/);
  }
});

test('a timeout or a program that cannot start is an error even with a report', async (t) => {
  const dir = await workTree(t);
  for (const code of ['ETIMEDOUT', 'ENOENT', 'SIGKILL']) {
    const { calls, run } = fake(dir, { report: 'partial', error: failWith(code) });
    const result = await createSandbox({ target: HOST, run, parseJunit })(dir);
    assert.equal(result.error, `failed with ${code}`);
    assert.equal(calls.length, 1);
  }
});

test('a red exit without a failed test in the report is not green', async (t) => {
  const dir = await workTree(t);
  const { run } = fake(dir, { report: 'x', error: failWith(1) });
  const result = await createSandbox({ target: HOST, run, parseJunit })(dir);
  assert.match(result.error, /exit 1: boom/);
  const named = () => ({ ran: 1, failed: ['a'], messages: { a: 'why' }, error: null });
  assert.deepEqual(await createSandbox({ target: HOST, run, parseJunit: named })(dir), named());
});

test('docker mode isolates the run and names each container', async (t) => {
  const dir = await workTree(t);
  const { calls, run } = fake(dir, { report: 'ok' });
  const runTests = createSandbox({ target: DOCKER, run, parseJunit });
  await runTests(dir);
  await runTests(dir);

  const [first, second] = calls.map((call) => call.args);
  const name = first[first.indexOf('--name') + 1];
  const idFile = first[first.indexOf('--cidfile') + 1];
  assert.deepEqual([basename(idFile), idFile.startsWith(dir)], [`${name}.cid`, false]);
  assert.match(name, /^redeye-[0-9a-f]+$/);
  assert.notEqual(name, second[second.indexOf('--name') + 1]);
  assert.equal(calls[0].command, 'docker');
  assert.deepEqual(first, [
    'run', '--rm', '--init', '--network', 'none', '--memory', '2g', '--cpus', '2', '--pids-limit', '512',
    '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges', '--name', name, '--cidfile', idFile,
    '-v', `${dir}:/deps/work`, '-w', '/deps/work', 'img', 'node', '--test',
  ]);
});

/** A docker of which `run` fails with `code`, after it made a container or not, and which then answers or not. */
function fakeDocker(dir, { code, created, ready, report = '' }) {
  const asked = [];
  const run = async (command, args) => {
    asked.push(args[0]);
    if (args[0] === 'image' && !ready) throw failWith(1);
    if (args[0] !== 'run') return '';
    if (created) await writeFile(args[args.indexOf('--cidfile') + 1], 'id');
    if (report) await writeFile(join(dir, 'junit.xml'), report);
    run.idFile = args[args.indexOf('--cidfile') + 1];
    throw failWith(code);
  };
  return { asked, run };
}

test('a docker that is missing, down or without the image is an outage and not a result', async (t) => {
  const dir = await workTree(t);
  for (const scenario of [
    { code: 'ENOENT' }, { code: 125 }, { code: 125, ready: true },
    { code: 125, created: true }, { code: 'ETIMEDOUT' }, { code: 'ETIMEDOUT', created: true },
  ]) {
    const { run } = fakeDocker(dir, scenario);
    await assert.rejects(createSandbox({ target: DOCKER, run, parseJunit })(dir), SandboxUnavailable, JSON.stringify(scenario));
    await assert.rejects(readFile(run.idFile), { code: 'ENOENT' });
  }
});

test('whether docker is ready is asked of the image that was run', async (t) => {
  const dir = await workTree(t);
  const image = `sha256:${'d'.repeat(64)}`;
  const { calls, run } = fake(dir, { error: failWith('ETIMEDOUT') });
  await createSandbox({ target: { ...DOCKER, image }, run, parseJunit })(dir);
  const [started, , inspected] = calls.map(({ args }) => args);
  assert.equal(started[started.indexOf('-w') + 2], image);
  assert.deepEqual(inspected, ['image', 'inspect', '--format', '{{.Id}}', image]);
});

test('the exit code of a suite is never an outage, not even 125', async (t) => {
  const dir = await workTree(t);
  const named = () => ({ ran: 1, failed: ['a'], messages: { a: 'why' }, error: null });
  for (const code of [1, 125, 127]) {
    const { run } = fakeDocker(dir, { code, created: true, ready: true, report: 'x' });
    assert.deepEqual(await createSandbox({ target: DOCKER, run, parseJunit: named })(dir), named());
    const silent = fakeDocker(dir, { code, created: true, ready: true });
    assert.match((await createSandbox({ target: DOCKER, run: silent.run, parseJunit })(dir)).error, /no junit file/);
  }
  const host = fake(dir, { error: failWith(125) });
  assert.match((await createSandbox({ target: HOST, run: host.run, parseJunit })(dir)).error, /exit 125/);
});

const FORMAT = { format: ['black', '--'] };

test('the formatter gets its files at the end of its command, in the same container as the tests', async (t) => {
  const dir = await workTree(t);
  const { calls, run } = fake(dir);
  const target = { ...DOCKER, ...FORMAT };
  assert.deepEqual(await createFormat({ target, run })(dir, ['tests/a.py', '--b.py']), { error: null });
  await createSandbox({ target, run, parseJunit })(dir);
  const [format, tests] = calls.map(({ args, options }) => ({ args: args.map((arg) => arg.replace(/redeye-[0-9a-f]+/, 'NAME')), options }));
  const image = format.args.indexOf('img');
  assert.deepEqual(format.args.slice(image), ['img', 'black', '--', './tests/a.py', './--b.py']);
  assert.deepEqual([format.args.slice(0, image), format.options], [tests.args.slice(0, image), tests.options]);
});

test('a formatter that fails says why, and one without docker is an outage', async (t) => {
  const dir = await workTree(t);
  for (const target of [{ ...DOCKER, ...FORMAT }, { ...HOST, format: ['node', 'format.mjs'] }]) {
    assert.match((await createFormat({ target, run: fake(dir, { error: failWith(2) }).run })(dir, ['a.py'])).error, /exit 2: boom/);
    assert.equal((await createFormat({ target, run: fake(dir, { error: failWith('ETIMEDOUT') }).run })(dir, ['a.py'])).error, 'failed with ETIMEDOUT');
  }
  const { run } = fakeDocker(dir, { code: 125 });
  await assert.rejects(createFormat({ target: { ...DOCKER, ...FORMAT }, run })(dir, ['a.py']), SandboxUnavailable);
});

test('docker mode removes the container whenever its client was cut off', async (t) => {
  const dir = await workTree(t);
  for (const code of ['ETIMEDOUT', 'ENOBUFS', 'SIGKILL']) {
    const { calls, run } = fake(dir, { error: failWith(code) });
    const result = await createSandbox({ target: DOCKER, run, parseJunit })(dir);
    const name = calls[0].args[calls[0].args.indexOf('--name') + 1];
    assert.deepEqual(calls[1].args, ['rm', '-f', name]);
    assert.ok(result.error.includes(code));
  }
});
