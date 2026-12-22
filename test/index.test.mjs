import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { loadConfig } from '../src/config.mjs';
import { describeFindings, examine } from '../src/doctor.mjs';
import { main, parseArguments } from '../src/index.mjs';
import { configOf, createWorld } from './fixtures/fake-world.mjs';

function setup(t, change = {}) {
  const root = mkdtempSync(join(tmpdir(), 'redeye index '));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 5 }));
  const file = join(root, 'redeye.config.json');
  writeFileSync(file, JSON.stringify({ ...configOf(root), ...change }));
  const said = [];
  const world = createWorld(root, { flights: [] });
  const start = (argv, options = {}) =>
    main(argv, { env: {}, file, print: (line) => said.push(line), connect: () => world.parts, ...options });
  return { root, file, said, world, start };
}

test('only the documented commands are understood', () => {
  assert.deepEqual(parseArguments(['watch']), { command: 'watch', pr: null });
  assert.deepEqual(parseArguments(['once', '--pr', '12']), { command: 'once', pr: 12 });
  for (const argv of [[], ['fly'], ['watch', '--pr', '1'], ['once', '--pr'], ['once', '--pr', '0'], ['once', '--pr', '1x'], ['once', '1'], ['once', '--pr', '1', '2']]) {
    assert.equal(parseArguments(argv), null, argv.join(' '));
  }
});

test('a wrong command prints the usage and exits with 2', async (t) => {
  const { said, start } = setup(t);
  assert.equal(await start(['fly']), 2);
  assert.match(said[0], /^Usage/);
});

test('once runs a shift, and report builds its report again', async (t) => {
  const { said, start } = setup(t);
  assert.equal(await start(['once']), 0);
  assert.match(said.at(-1), /^Report: .+-report\.html$/);
  assert.equal(await start(['report']), 0);
  assert.equal(said.at(-1), said.at(-2));
});

test('once --pr works, and a GitHub that is out of reach is exit code 1', async (t) => {
  const { said, world, start } = setup(t);
  assert.equal(await start(['once', '--pr', '4']), 0);
  world.plan.polls = [new Error('offline')];
  assert.equal(await start(['once']), 1);
  assert.match(said.at(-1), /could not be reached/);
});

test('the real parts fit together: a red PR goes from gh through git and docker to a report', async (t) => {
  // Omega encrypts its session store. With a key of its own the test leaves the home folder alone.
  process.env.OMEGA_STORE_KEY = randomBytes(32).toString('base64');
  const { root, said, start } = setup(t);
  const sha = 'a'.repeat(40);
  const pr = {
    number: 7, title: 'Change', url: 'https://github.com/acme/app/pull/7', author: { login: 'dev' }, headRefName: 'f', headRefOid: sha,
    isCrossRepository: false, statusCheckRollup: [{ name: 'unit', status: 'COMPLETED', conclusion: 'FAILURE' }],
  };
  const asked = [];
  let docker = { code: 125, stderr: 'no daemon' };
  const run = async (command, args) => {
    asked.push(command);
    if (command === 'gh') return JSON.stringify([pr]);
    if (command === 'docker') throw Object.assign(new Error('docker is off'), docker);
    // The first clone goes to a folder that is renamed when it is complete.
    if (args.includes('clone')) mkdirSync(join(args.at(-1), 'refs'), { recursive: true });
    return `${sha}\n`;
  };
  assert.equal(await start(['once'], { connect: undefined, run }), 0);
  assert.deepEqual([...new Set(asked)], ['gh', 'git', 'docker']);
  const results = () => {
    const name = readdirSync(join(root, 'runs')).find((entry) => entry.endsWith('-summary.json'));
    return JSON.parse(readFileSync(join(root, 'runs', name), 'utf8')).results;
  };
  assert.deepEqual(results(), [], 'the flight waits for docker');
  assert.ok(!existsSync(join(root, 'state', 'bases')));

  docker = { code: 1, stderr: 'no such script' };
  assert.equal(await start(['once'], { connect: undefined, run }), 0, said.at(-1));
  const [{ status, verdict, why }] = results();
  assert.deepEqual([status, verdict], ['diverted', 'cannot-run']);
  assert.match(why, /no such script/);
});

test('mistakes are told in one message without a stack', async (t) => {
  const { root, said, start } = setup(t);
  assert.equal(await start(['report']), 1);
  assert.match(said.at(-1), /^redeye: there is no shift to report on yet/);
  assert.equal(await start(['watch'], { file: join(root, 'missing.json') }), 1);
  assert.match(said.at(-1), /^redeye: invalid config/);
  assert.ok(said.every((line) => !/\n\s+at /.test(line)));
});

test('Ctrl+C stops at once, and the listener is gone afterwards', async (t) => {
  const { said, world, start } = setup(t);
  const before = process.listenerCount('SIGINT');
  const codes = [];
  const { listFlights } = world.parts.github;
  world.parts.github.listFlights = async () => {
    process.emit('SIGINT');
    return listFlights();
  };
  await start(['once'], { exit: (code) => codes.push(code) });
  assert.deepEqual(codes, [130]);
  assert.ok(said.some((line) => /^Stopped\. Run the same command/.test(line)));
  assert.equal(process.listenerCount('SIGINT'), before);
});

const good = (root) => ({
  loadConfig: () => ({ ...configOf(root), tirion: { command: [process.execPath, 'tirion.mjs'] } }),
  connectSonar: () => ({ gate: async () => ({ state: 'pending' }) }),
  env: {},
  version: 'v22.18.0',
});

test('doctor passes when everything answers', async () => {
  const asked = [];
  const findings = await examine({ ...good('x'), run: async (command, args) => { asked.push([command, ...args].join(' ')); } });
  assert.ok(findings.every(({ problem }) => problem === null));
  assert.deepEqual(asked, [
    'git --version', 'gh auth status', 'docker info --format {{.ServerVersion}}',
    'docker image inspect --format {{.Id}} node:22', `${process.execPath} tirion.mjs --version`,
  ]);
  assert.match(describeFindings(findings), /Ready for the night\.$/);
});

test('doctor prints a fix for every problem', async () => {
  const fail = async (command) => { throw new Error(`${command} is\nmissing`); };
  const findings = await examine({
    ...good('x'), version: 'v20.1.0', run: fail, connectSonar: () => ({ gate: async () => { throw new Error('status 404'); } }),
  });
  assert.equal(findings.filter(({ problem }) => problem !== null).length, findings.length - 1, 'only the config is fine');
  const text = describeFindings(findings);
  assert.match(text, /problem {2}GitHub sign-in: gh is missing\n {9}fix: .+gh auth login/);
  assert.match(text, /7 to fix\.$/);
});

test('doctor stops at a bad config, and wants a project only for publishing', async () => {
  const run = async () => '';
  const broken = await examine({ ...good('x'), run, loadConfig: () => { throw new Error('invalid config'); } });
  assert.deepEqual(broken.map(({ name }) => name), ['Node.js', 'Config', 'Git', 'GitHub sign-in']);

  const without = (publish) => ({
    ...good('x'), run, version: 'v24.0.0',
    loadConfig: () => ({ ...good('x').loadConfig(), publish, sonar: { project: null }, target: { sandbox: 'host' } }),
  });
  const problems = async (options) => (await examine(options)).filter(({ problem }) => problem !== null).map(({ name }) => name);
  assert.deepEqual(await problems(without(true)), ['SonarQube']);
  assert.deepEqual(await problems(without(false)), []);
});

test('the doctor command reports through its exit code', async (t) => {
  const { said, start } = setup(t, { sonar: { project: null }, publish: false, tirion: { command: [process.execPath] } });
  assert.equal(await start(['doctor'], { run: async () => '' }), 0);
  assert.equal(await start(['doctor'], { run: async () => { throw new Error('no'); } }), 1);
  assert.match(said.at(-1), /to fix/);
});

test('the example config is valid', () => {
  const config = loadConfig({ env: {}, file: 'redeye.config.example.json' });
  assert.equal(config.publish, false);
});
