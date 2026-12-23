import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { loadConfig } from '../src/config.mjs';
import { describeFindings, examine } from '../src/doctor.mjs';
import { main, parseArguments } from '../src/index.mjs';
import { ProviderUnavailable } from '../src/tirion.mjs';
import { configOf, createWorld, flightOf, HONEST } from './fixtures/fake-world.mjs';

const IMAGE_ID = `sha256:${'d'.repeat(64)}`;
const isInspect = (command, args) => command === 'docker' && args[0] === 'image';
const doctorSays = (data) => JSON.stringify({ data });
/** Every program that is asked before a shift answers. */
const ready = async (command, args) => {
  if (args.includes('doctor')) return doctorSays({ ok: true, checks: [] });
  return isInspect(command, args) ? `${IMAGE_ID}\n` : '';
};

function setup(t, change = {}) {
  const root = mkdtempSync(join(tmpdir(), 'redeye index '));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 5 }));
  const file = join(root, 'redeye.config.json');
  writeFileSync(file, JSON.stringify({ ...configOf(root), tirion: { command: [process.execPath] }, ...change }));
  t.mock.method(globalThis, 'fetch', async () => Response.json({ pullRequests: [] }));
  const said = [];
  const world = createWorld(root, { flights: [] });
  const start = (argv, options = {}) =>
    main(argv, { env: {}, file, print: (line) => said.push(line), connect: () => world.parts, run: ready, ...options });
  const state = () => readFileSync(join(root, 'state', 'shift.json'), 'utf8');
  return { root, file, said, world, start, state };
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

test('without the Docker image nothing is started', async (t) => {
  const { root, said, world, start } = setup(t);
  world.plan.flights = [flightOf(7)];
  const run = async (command, args) => {
    if (isInspect(command, args)) throw new Error('No such image: node:22');
    return ready(command, args);
  };
  for (const command of ['once', 'watch']) assert.equal(await start([command], { run }), 1);
  assert.deepEqual(world.calls(), [], 'neither the Mechanic nor the thinker, nor anything else');
  assert.match(said.at(-1), /problem {2}Docker image node:22: No such image: node:22\n {9}fix: .+docker pull node:22[^]+1 to fix\.\nNothing was started/);
  assert.ok(!existsSync(join(root, 'state')));
});

test('an outage at the start leaves an open shift as it is, and the next start goes on with it', async (t) => {
  const { said, world, start, state } = setup(t);
  Object.assign(world.plan, { flights: [flightOf(7)], answers: [new ProviderUnavailable('usage limit')] });
  assert.equal(await start(['once']), 0);
  const before = state();
  const calls = world.calls().length;

  const offline = async (command, args) => {
    if (command === 'gh') throw new Error('error connecting to api.github.com');
    return ready(command, args);
  };
  assert.equal(await start(['once'], { run: offline }), 1);
  assert.match(said.at(-1), /GitHub sign-in: error connecting/);
  globalThis.fetch.mock.mockImplementationOnce(async () => { throw new Error('fetch failed'); });
  assert.equal(await start(['once']), 1);
  assert.match(said.at(-1), /SonarQube project acme_app: fetch failed/);
  assert.deepEqual([state(), world.calls().length], [before, calls]);

  world.plan.answers = [HONEST];
  assert.equal(await start(['once']), 0);
  const { shift, flights: [{ result }] } = JSON.parse(state());
  assert.deepEqual([shift.runId, shift.restarts, result.status], [JSON.parse(before).shift.runId, 1, 'landed']);
});

test('once --pr works, and a GitHub that is out of reach is exit code 1', async (t) => {
  const { said, world, start } = setup(t);
  assert.equal(await start(['once', '--pr', '4']), 0);
  world.plan.polls = [new Error('offline')];
  assert.equal(await start(['once']), 1);
  assert.match(said.at(-1), /could not be reached/);
});

/** The programs behind the real parts: one red PR, and a docker of which `run` fails as `outside.docker` says. */
function createOutside(answerImage = ready) {
  // Omega encrypts its session store. With a key of its own the test leaves the home folder alone.
  process.env.OMEGA_STORE_KEY = randomBytes(32).toString('base64');
  const sha = 'a'.repeat(40);
  const pr = {
    number: 7, title: 'Change', url: 'https://github.com/acme/app/pull/7', author: { login: 'dev' }, headRefName: 'f', headRefOid: sha,
    isCrossRepository: false, statusCheckRollup: [{ name: 'unit', status: 'COMPLETED', conclusion: 'FAILURE' }],
  };
  const outside = { asked: new Set(), images: new Set(), docker: { code: 125, stderr: 'no daemon' } };
  outside.run = async (command, args) => {
    outside.asked.add(command);
    if (command === 'gh') return JSON.stringify([pr]);
    if (command === 'docker' && args[0] !== 'run') return answerImage(command, args);
    if (command === 'docker') {
      outside.images.add(args[args.indexOf('-w') + 2]);
      throw Object.assign(new Error('docker is off'), outside.docker);
    }
    if (command === process.execPath) return ready(command, args);
    // The first clone goes to a folder that is renamed when it is complete.
    if (args.includes('clone')) mkdirSync(join(args.at(-1), 'refs'), { recursive: true });
    return `${sha}\n`;
  };
  return outside;
}

test('the real parts fit together: a red PR goes from gh through git and docker to a report', async (t) => {
  const { root, said, start } = setup(t);
  const outside = createOutside();
  const { run } = outside;
  assert.equal(await start(['once'], { connect: undefined, run }), 0);
  assert.deepEqual([...outside.asked], ['git', 'gh', 'docker', process.execPath]);
  const summary = () => {
    const name = readdirSync(join(root, 'runs')).find((entry) => entry.endsWith('-summary.json'));
    return JSON.parse(readFileSync(join(root, 'runs', name), 'utf8'));
  };
  assert.deepEqual(summary().results, [], 'the flight waits for docker');
  assert.ok(!existsSync(join(root, 'state', 'bases')));

  outside.docker = { code: 1, stderr: 'no such script' };
  assert.equal(await start(['once'], { connect: undefined, run }), 0, said.at(-1));
  const { shift, results: [{ status, verdict, why }] } = summary();
  assert.deepEqual([shift.command, shift.baseBranch, shift.imageId, shift.restarts], ['once', 'main', IMAGE_ID, 1]);
  assert.deepEqual([status, verdict], ['diverted', 'cannot-run']);
  assert.match(why, /no such script/);
});

test('the tests run in the image by the id that the doctor found, and by its name when there is no id', async (t) => {
  const lostName = async (command, args) => {
    if (args[1] === 'inspect') throw new Error('No such image: node:22');
    return ready(command, args);
  };
  for (const [answerImage, image] of [[ready, IMAGE_ID], [lostName, IMAGE_ID], [async () => '', 'node:22']]) {
    const { said, start } = setup(t);
    const { run, images } = createOutside(answerImage);
    assert.equal(await start(['once'], { connect: undefined, run }), 0, said.at(-1));
    assert.deepEqual([...images], [image]);
  }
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
  const run = async (command, args) => {
    asked.push([command, ...args].join(' '));
    return ready(command, args);
  };
  const findings = await examine({ ...good('x'), run });
  assert.ok(findings.every(({ problem }) => problem === null));
  assert.deepEqual(asked, [
    'git --version', 'gh auth status', 'docker info --format {{.ServerVersion}}',
    'docker image inspect --format {{.Id}} node:22', `${process.execPath} tirion.mjs doctor --json --no-repo-profile`,
  ]);
  assert.match(describeFindings(findings), /Ready for the night\.$/);
});

test('doctor looks an image up in the list when docker does not find it by its name', async () => {
  const other = `sha256:${'e'.repeat(64)}`;
  const lookUp = async (list) => {
    const asked = [];
    const ids = [];
    const run = async (command, args) => {
      if (!isInspect(command, args)) return '';
      asked.push(args.join(' '));
      if (args[1] === 'inspect') throw new Error('No such image: node:22');
      return list();
    };
    const findings = await examine({ ...good('x'), run, onImage: (id) => ids.push(id) });
    assert.deepEqual(asked, ['image inspect --format {{.Id}} node:22', 'image ls --no-trunc --quiet node:22']);
    return { ids, problem: findings.find(({ name }) => name === 'Docker image node:22').problem };
  };
  for (const answer of [`${IMAGE_ID}\n`, `${IMAGE_ID}\r\n${IMAGE_ID}\r\n`]) {
    assert.deepEqual(await lookUp(() => answer), { ids: [IMAGE_ID], problem: null });
  }
  for (const list of [() => '', () => '\n', () => `${IMAGE_ID}\n${other}\n`, () => { throw new Error('no daemon'); }]) {
    assert.deepEqual(await lookUp(list), { ids: [], problem: 'No such image: node:22' });
  }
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

test('doctor names each check that fails for Tirion on a line of its own', async () => {
  const tirionSays = async (answer) => {
    const run = async (command, args) => (args.includes('doctor') ? answer : ready(command, args));
    return describeFindings(await examine({ ...good('x'), run }));
  };
  const checks = [
    { name: 'provider', status: 'fail', detail: 'not\nsigned in' }, { name: 'sandbox', status: 'warn', detail: 'weak' },
    { name: 'storage', status: 'fail', detail: 'read-only' },
  ];
  const text = await tirionSays(doctorSays({ ok: false, checks }));
  assert.match(text, /problem {2}Tirion: provider: not signed in\n {9}storage: read-only\n {9}fix: .+\n/);
  assert.match(text, /1 to fix\.$/);
  assert.doesNotMatch(text, /weak/);
  assert.match(await tirionSays('oops'), /problem {2}Tirion: Tirion gave no readable answer\n/);
});

test('doctor stops at a bad config, and wants a project only for publishing', async () => {
  const run = ready;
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
  assert.equal(await start(['doctor']), 0);
  assert.equal(await start(['doctor'], { run: async () => { throw new Error('no'); } }), 1);
  assert.match(said.at(-1), /to fix/);
});

test('the config for Arrow is valid, and publishing is off', () => {
  const { target, sonar, runsDir, publish } = loadConfig({ env: {}, file: 'targets/arrow/redeye.config.json' });
  assert.deepEqual([target.repo, target.base, target.sandbox, target.image], ['TushxrTxndon/arrow-mirror', 'master', 'docker', 'redeye-arrow-checks']);
  assert.deepEqual(target.test.slice(-2), ['--junit', target.junit]);
  assert.deepEqual(target.format, ['python', '/opt/redeye/tools.py', '--format']);
  assert.deepEqual([sonar.project, runsDir, publish], ['TushxrTxndon_arrow-mirror', '../../runs', false]);
});

test('the example config is valid', () => {
  const config = loadConfig({ env: {}, file: 'redeye.config.example.json' });
  assert.equal(config.publish, false);
});
