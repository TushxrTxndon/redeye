import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadConfig } from '../src/config.mjs';

const TARGET = { repo: 'owner/name', sandbox: 'docker', image: 'node:22' };

function load(t, content, env = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'redeye-config-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'redeye.config.json');
  if (content !== undefined) writeFileSync(file, JSON.stringify(content));
  return loadConfig({ env, file });
}

test('defaults are merged under the file, section by section', (t) => {
  const config = load(t, { target: TARGET, tirion: { model: 'm' } });
  assert.deepEqual(config.target.test, ['node', '--test']);
  assert.equal(config.target.base, 'main');
  assert.deepEqual(config.tirion, { command: ['tirion'], provider: null, model: 'm', effort: null, timeoutSeconds: 600 });
  assert.deepEqual(config.sonar, { project: null, host: 'https://sonarcloud.io', token: null });
  assert.deepEqual([config.hours, config.pollMinutes, config.maxRepairs, config.publish], [6.5, 10, 2, false]);
});

test('the Sonar token comes only from env', (t) => {
  const file = { target: TARGET, sonar: { token: 'from-file' } };
  assert.equal(load(t, file).sonar.token, null);
  assert.equal(load(t, file, { SONAR_TOKEN: 'from-env' }).sonar.token, 'from-env');
});

test('the voice is off at first, and the Discord address comes only from env', (t) => {
  const file = { target: TARGET, discord: { webhook: 'from-file' } };
  const { voice, reportUrl, discord } = load(t, file);
  assert.deepEqual([voice, reportUrl, discord], [false, null, { webhook: null }]);
  assert.equal(load(t, file, { DISCORD_WEBHOOK: 'from-env' }).discord.webhook, 'from-env');
  assert.equal(load(t, { target: TARGET, voice: true, reportUrl: 'https://example.org/' }).voice, true);
  assert.throws(() => load(t, { target: TARGET, voice: 'yes' }), /voice must be/);
  assert.throws(() => load(t, { target: TARGET, reportUrl: 'http://example.org/' }), /reportUrl must be/);
});

test('REDEYE_HOURS and REDEYE_PUBLISH override the file', (t) => {
  const sonar = { project: 'owner_name' };
  const file = { target: TARGET, sonar, hours: 2, publish: true };
  const config = load(t, file, { REDEYE_HOURS: '0.5', REDEYE_PUBLISH: 'false' });
  assert.equal(config.hours, 0.5);
  assert.equal(config.publish, false);
  assert.equal(load(t, { target: TARGET, sonar }, { REDEYE_PUBLISH: '1' }).publish, true);
  assert.throws(() => load(t, file, { REDEYE_HOURS: 'soon' }), /hours/);
  assert.throws(() => load(t, file, { REDEYE_PUBLISH: 'maybe' }), /REDEYE_PUBLISH/);
});

test('publishing needs a SonarQube project', (t) => {
  for (const sonar of [undefined, {}, { project: '' }, { project: 42 }]) {
    assert.throws(() => load(t, { target: TARGET, publish: true, sonar }), /publishing needs sonar\.project/);
  }
  assert.throws(() => load(t, { target: TARGET }, { REDEYE_PUBLISH: 'true' }), /publishing needs sonar\.project/);
  assert.equal(load(t, { target: TARGET, publish: true }, { REDEYE_PUBLISH: 'false' }).publish, false);
  assert.equal(load(t, { target: TARGET, publish: true, sonar: { project: 'owner_name' } }).publish, true);
});

test('every problem is reported in one error', (t) => {
  const bad = {
    target: { repo: 'nope', test: [], sandbox: 'docker' },
    hours: 0,
    pollMinutes: -1,
    maxRepairs: 4,
    publish: 'false',
    sonar: 'x',
  };
  assert.throws(() => load(t, bad), (error) => {
    for (const name of ['target.repo', 'target.test', 'target.image', 'hours', 'pollMinutes', 'maxRepairs', 'publish', 'sonar']) {
      assert.ok(error.message.includes(name), name);
    }
    return true;
  });
});

test('a missing file is validated like an empty one', (t) => {
  assert.throws(() => load(t), /target\.repo/);
  assert.throws(() => load(t, []), /JSON object/);
});

test('repo must be owner/name', (t) => {
  for (const repo of ['name', 'a/b/c', '/b', 'a/', 'a/..', 'a b/c', 42]) {
    assert.throws(() => load(t, { target: { ...TARGET, repo } }), /target\.repo/, String(repo));
  }
  assert.equal(load(t, { target: { ...TARGET, repo: 'future-agi/.github' } }).target.repo, 'future-agi/.github');
});

test('the formatter is off at first, and otherwise a command', (t) => {
  assert.equal(load(t, { target: TARGET }).target.format, null);
  const format = ['python', 'tools.py', '--format'];
  assert.deepEqual(load(t, { target: { ...TARGET, format } }).target.format, format);
  for (const bad of [[], [''], 'black', false, ['black', 1]]) {
    assert.throws(() => load(t, { target: { ...TARGET, format: bad } }), /target\.format/, JSON.stringify(bad));
  }
});

test('target.newTest is null or the path of a test file with the number in it once', (t) => {
  assert.equal(load(t, { target: TARGET }).target.newTest, null);
  for (const newTest of [null, 'tests/test_redeye_{number}.py', 'src/redeye-{number}.test.mjs']) {
    assert.equal(load(t, { target: { ...TARGET, newTest } }).target.newTest, newTest);
  }
  for (const newTest of [
    '', 7, false, ['tests/test_{number}.py'], 'tests/test_redeye.py', 'tests/{number}/test_{number}.py', 'src/redeye_{number}.py',
    '/tests/test_{number}.py', 'C:/tests/test_{number}.py', 'tests/../test_{number}.py', './tests/test_{number}.py', 'tests//test_{number}.py',
    'tests/test_{number}.py/', String.raw`tests\test_{number}.py`, 'tests/test {number}.py', 'tests/test_{number}.py\n', 'tests/test_{number}`.py',
    '.github/tests/test_{number}.py', 'tests/{number}.lock',
  ]) assert.throws(() => load(t, { target: { ...TARGET, newTest } }), /target\.newTest/, JSON.stringify(newTest));
});

test('both configs for Arrow name the new test file', () => {
  for (const path of ['recipes/arrow/redeye.config.example.json', 'targets/arrow/redeye.config.json']) {
    const { target } = loadConfig({ env: {}, file: fileURLToPath(new URL(`../${path}`, import.meta.url)) });
    assert.equal(target.newTest, 'tests/test_redeye_{number}.py', path);
  }
});

test('host mode needs trusted authors and no image', (t) => {
  const host = { repo: 'owner/name', sandbox: 'host' };
  assert.throws(() => load(t, { target: host }), /trustedAuthors/);
  assert.throws(() => load(t, { target: { ...host, trustedAuthors: 'me' } }), /trustedAuthors/);
  assert.deepEqual(load(t, { target: { ...host, trustedAuthors: ['me'] } }).target.trustedAuthors, ['me']);
  assert.throws(() => load(t, { target: { ...TARGET, sandbox: 'none' } }), /target\.sandbox/);
});

test('target.only is null or a list of pull request numbers', (t) => {
  assert.equal(load(t, { target: TARGET }).target.only, null);
  for (const only of [null, [7], [7, 12]]) assert.deepEqual(load(t, { target: { ...TARGET, only } }).target.only, only);
  for (const only of [[], 7, '7', ['7'], [0], [-1], [1.5], [7, null], {}, false]) {
    assert.throws(() => load(t, { target: { ...TARGET, only } }), /target\.only/, JSON.stringify(only));
  }
});

test('tirion command, effort and timeoutSeconds are validated', (t) => {
  const tirion = { command: ['node', 'fake.mjs'], effort: 'high', timeoutSeconds: 1.5 };
  assert.deepEqual(load(t, { target: TARGET, tirion }).tirion, { provider: null, model: null, ...tirion });
  const bad = { command: ['tirion', [], [''], null], effort: ['', 3], timeoutSeconds: [0, -1, '600', null] };
  for (const [key, values] of Object.entries(bad)) {
    for (const value of values) {
      assert.throws(() => load(t, { target: TARGET, tirion: { [key]: value } }), new RegExp(`tirion\\.${key}`));
    }
  }
});

test('each limit of the budget is a positive number, or null for none', (t) => {
  assert.deepEqual(load(t, { target: TARGET }).budget, { flightUsd: 5, nightUsd: 30 });
  assert.deepEqual(load(t, { target: TARGET, budget: { flightUsd: null } }).budget, { flightUsd: null, nightUsd: 30 });
  assert.deepEqual(load(t, { target: TARGET, budget: { flightUsd: 0.5, nightUsd: null } }).budget, { flightUsd: 0.5, nightUsd: null });
  for (const key of ['flightUsd', 'nightUsd']) {
    for (const value of [0, -1, '5', false]) {
      assert.throws(() => load(t, { target: TARGET, budget: { [key]: value } }), new RegExp(`budget\\.${key}`));
    }
  }
  assert.throws(() => load(t, { target: TARGET, budget: 5 }), /budget must be an object/);
});

test('maxRepairs accepts only integers from 0 to 3', (t) => {
  for (const maxRepairs of [0, 3]) assert.equal(load(t, { target: TARGET, maxRepairs }).maxRepairs, maxRepairs);
  for (const maxRepairs of [-1, 1.5, '2', null]) {
    assert.throws(() => load(t, { target: TARGET, maxRepairs }), /maxRepairs/);
  }
});
