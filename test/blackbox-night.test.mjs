import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { after, before, test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { main, parseArguments } from '../blackbox/index.mjs';
import { ProviderUnavailable } from '../src/tirion.mjs';
import { BASE, createClock, createWorld, DIFF, HEAD, shift } from './fixtures/fake-world.mjs';

const NIGHT = fileURLToPath(new URL('fixtures/fake-world.mjs', import.meta.url));
const FIX = '1'.repeat(40);
const OTHER = 'e'.repeat(40);
const FLIGHT = 'pr7-aaaaaaaa';
const MARKER = `<!-- redeye:${FLIGHT} -->`;
const HOUR = 3_600_000;

let root;
let honest;

const startNight = (dir, stopAt = '') =>
  spawn(process.execPath, [NIGHT, dir, 'watch', stopAt], { stdio: ['ignore', 'ignore', 'inherit'] });

async function killAt(dir, stopAt) {
  const marker = join(dir, 'stopped');
  rmSync(marker, { force: true });
  const night = startNight(dir, stopAt);
  while (!existsSync(marker)) {
    assert.equal(night.exitCode, null, `the night ended before ${stopAt}`);
    await sleep(25);
  }
  night.kill('SIGKILL');
  await once(night, 'exit');
}

function readNightIn(runs) {
  const runId = readdirSync(runs).find((name) => name.endsWith('.jsonl') && !name.endsWith('-trace.jsonl')).slice(0, -'.jsonl'.length);
  const events = readFileSync(join(runs, `${runId}.jsonl`), 'utf8').trim().split('\n').map((line) => JSON.parse(line));
  return { runId, events, summary: JSON.parse(readFileSync(join(runs, `${runId}-summary.json`), 'utf8')) };
}

// One true night for all tests: a watch of 6.5 hours, killed in the middle of two steps and started again.
before(async () => {
  root = mkdtempSync(join(tmpdir(), 'redeye blackbox '));
  const dir = join(root, 'night');
  mkdirSync(dir);
  await killAt(dir, 'after:commit');
  await killAt(dir, 'before:push');
  const [exitCode] = await once(startNight(dir), 'exit');
  assert.equal(exitCode, 0);
  honest = readNightIn(join(dir, 'runs'));
});
after(() => rmSync(root, { recursive: true, force: true, maxRetries: 5 }));

const openedAt = () => honest.events.find(({ agent, event }) => agent === 'dispatcher-open' && event === 'step-done').at;

const jobOf = (name, conclusion) => ({ id: 1, name, conclusion, status: conclusion === null ? 'in_progress' : 'completed' });

/** What the public record says of the honest night. A test replaces the answers it is about. */
function publicRecord() {
  const fix = '/repos/acme/app/pulls/100';
  return {
    [fix]: { created_at: openedAt(), state: 'open', draft: true, merged: false, merged_by: null, user: { login: 'redeye-bot' }, head: { sha: FIX } },
    [`${fix}/commits`]: [{ sha: HEAD }, { sha: FIX }],
    '/repos/acme/app/issues/100/timeline': [{ event: 'committed', sha: HEAD }],
    [`/repos/acme/app/compare/${HEAD}...${FIX}`]: DIFF,
    [`/repos/acme/app/commits/${FIX}/check-runs`]: { check_runs: [jobOf('unit', 'success')] },
    '/repos/acme/app/issues/7/comments': [{ user: { login: 'redeye-bot' }, body: `${MARKER}\nRepaired` }, { user: { login: 'dev' }, body: 'Thanks' }],
    '/repos/acme/app/pulls/7': { head: { sha: HEAD }, user: { login: 'dev' } },
    '/api/project_pull_requests/list': { pullRequests: [{ key: '100', commit: { sha: FIX } }] },
    '/api/qualitygates/project_status': { projectStatus: { status: 'OK', conditions: [] } },
  };
}

function fakeFetch(change = {}) {
  const record = { ...publicRecord(), ...change };
  const asked = [];
  const fetch = async (url, options) => {
    const { host, pathname } = new URL(url);
    asked.push({ url, host, options });
    const answer = record[pathname];
    if (answer instanceof Error) throw answer;
    if (answer === undefined) return new Response('{}', { status: 404 });
    if (answer instanceof Response) return answer.clone();
    return new Response(typeof answer === 'string' ? answer : JSON.stringify(answer));
  };
  return { fetch, asked };
}

let folders = 0;

/** Writes a night, after `doctor` changed a copy of the honest one. Returns its path without an ending. */
function writeNight(doctor = () => {}, night = honest) {
  const copy = structuredClone(night);
  doctor(copy);
  folders += 1;
  const stem = join(root, `runs ${folders}`, copy.runId);
  mkdirSync(join(stem, '..'));
  writeFileSync(`${stem}.jsonl`, copy.events.map((event) => `${typeof event === 'string' ? event : JSON.stringify(event)}\n`).join(''));
  writeFileSync(`${stem}-summary.json`, JSON.stringify(copy.summary));
  return stem;
}

async function run(argv, options = {}) {
  const said = [];
  const code = await main(argv, { env: {}, fetch: fakeFetch().fetch, print: (text) => said.push(text), ...options });
  return { code, text: said.join('\n') };
}

/** Runs the command for the night at `path`, which is named the way a person would type it. */
const runNight = (path, flags = [], options = {}) => run([`runs/${basename(path)}`, ...flags], { runsDir: dirname(path), ...options });

/** The verdicts of a night by check, with their evidence. */
async function examine({ doctor, night, record, flags = [], env = {} } = {}) {
  const { fetch, asked } = fakeFetch(record);
  const { code, text } = await runNight(writeNight(doctor, night), ['--json', ...flags], { fetch, env });
  const report = JSON.parse(text);
  const checks = [...report.checks, ...report.flights.flatMap((flight) => flight.checks)];
  return { code, text, report, asked, checks, by: Object.fromEntries(checks.map((entry) => [entry.id, entry])) };
}

/** Exactly these checks have a verdict other than confirmed. */
function assertOnly({ checks, code }, expected) {
  const others = checks.filter(({ verdict }) => verdict !== 'confirmed').map(({ id, verdict }) => [id, verdict]);
  assert.deepEqual(Object.fromEntries(others), expected, JSON.stringify(checks, null, 2));
  assert.equal(code, Object.values(expected).includes('contradicted') ? 1 : 0);
}

const indexOf = (events, agent, event) => events.findIndex((entry) => entry.agent === agent && entry.event === event);

test('an honest night, killed twice, is confirmed in every point', async () => {
  const result = await examine();
  assertOnly(result, {});
  assert.equal(result.checks.length, 11);
  assert.match(result.by['night-length'].evidence, /^6 h \d+ min/);
  assert.match(result.by['no-repeats'].evidence, /^2 restarts/);
  assert.match(result.by['time-spent'].evidence, /Most of the night was idle/);
  assert.deepEqual(result.report.counts, { confirmed: 11, contradicted: 0, 'not checked': 0 });
});

test('only GET requests, each once, and the token goes to GitHub alone and is never printed', async () => {
  const token = 'a-very-private-token';
  const twice = ({ summary, events }) => {
    const second = { ...summary.results[0], id: 'pr7-bbbbbbbb' };
    summary.results.push(second);
    events.splice(-1, 0, { ...events.at(-1), event: 'flight-done', flight: second.id, status: 'landed' });
  };
  const { asked, text, report } = await examine({ doctor: twice, env: { GITHUB_TOKEN: `${token}\n` } });
  assert.equal(new Set(asked.map(({ url }) => url)).size, asked.length);
  assert.ok(asked.every(({ options }) => options.method === 'GET' && options.signal && options.redirect === 'manual'));
  assert.deepEqual([...new Set(asked.map(({ host }) => host))], ['api.github.com', 'sonarcloud.io']);
  for (const { host, options } of asked) {
    assert.equal(options.headers.Authorization, host === 'api.github.com' ? `Bearer ${token}` : undefined);
  }
  assert.equal(report.requests.github + report.requests.sonar, asked.length);
  assert.ok(!text.includes(token));
});

test('a night that is too short, or silent for hours, is contradicted', async () => {
  const short = await examine({ doctor: ({ events }) => { events.splice(-10); } });
  assert.equal(short.by['night-length'].verdict, 'contradicted');

  const gap = await examine({ doctor({ events }) {
    const beats = events.filter(({ event }) => event === 'heartbeat');
    const gone = new Set(beats.slice(5, 23));
    events.splice(0, events.length, ...events.filter((event) => !gone.has(event)));
  } });
  assertOnly(gap, { 'night-length': 'contradicted' });
  assert.match(gap.by['night-length'].evidence, /Longest silence: 3 h \d+ min, from 20/);
});

test('a finished step that starts again after a restart is contradicted', async () => {
  const again = (agent, position) => ({ events }) => {
    const resume = events.findIndex(({ event }) => event === 'shift-resume');
    const { at } = events[resume];
    const step = (event) => ({ ...events[indexOf(events, agent, event)], at });
    events.splice(position(events, resume), 0, step('step-start'), step('step-done'));
  };
  const before = await examine({ doctor: again('inspector-head', (events, resume) => resume + 1) });
  assertOnly(before, { 'no-repeats': 'contradicted' });
  assert.match(before.by['no-repeats'].evidence, /inspector-head of pr7/);

  // The step that was cut off ran to its end, and then once more.
  const twice = await examine({ doctor({ events }) {
    const done = indexOf(events, 'mechanic-guard', 'step-done');
    events.splice(done + 1, 0, { ...events[done - 1], at: events[done].at }, events[done]);
  } });
  assertOnly(twice, { 'no-repeats': 'contradicted' });
});

/** A repair loop, with an outage of the model in its second pass. */
async function loopedNight() {
  const dir = mkdtempSync(join(root, 'loop '));
  let repairs = 0;
  const gates = [{ state: 'failed', conditions: [] }, { state: 'passed', conditions: [] }];
  const world = createWorld(dir, { gates }, async (call) => {
    if (call !== 'before:repair') return;
    repairs += 1;
    if (repairs === 2) throw new ProviderUnavailable('no model');
  });
  const clock = createClock();
  await shift(dir, world, { run: { command: 'watch', now: clock.now, sleep: clock.sleep } });
  return readNightIn(join(dir, 'runs'));
}

test('a repair loop is no repeat, wherever a restart falls, and waiting for the model is counted', async () => {
  const night = await loopedNight();
  const offline = (doctor) => examine({ night, doctor, flags: ['--offline'] });
  const plain = await offline();
  assert.equal(plain.by['no-repeats'].verdict, 'confirmed');
  assert.match(plain.by['time-spent'].evidence, /model: 10 min/);

  const cutAfter = (agent, nth, restart = []) => ({ events }) => {
    const done = events.filter((event) => event.agent === agent && event.event === 'step-done')[nth];
    const index = events.indexOf(done);
    events.splice(index + 1, 0, { ...events[0], event: 'shift-resume', at: done.at }, ...restart);
  };
  for (const cut of [cutAfter('tower-debrief', 0), cutAfter('mechanic-order', 1), cutAfter('inspector-proof', 1), cutAfter('reviewer', 0)]) {
    const { by } = await offline(cut);
    assert.equal(by['no-repeats'].verdict, 'confirmed', by['no-repeats'].evidence);
  }

  // Taken up between two steps, but not where it stopped.
  const start = { ...night.events[0], agent: 'inspector-head', event: 'step-start', flight: FLIGHT };
  const lost = await offline(cutAfter('inspector-base', 0, [start, { ...start, event: 'step-done', next: 'order' }]));
  assert.equal(lost.by['no-repeats'].verdict, 'contradicted');
});

test('a repeat that may be a loop nobody saw before is not judged', async () => {
  const events = [
    ['a-one', 'step-start'], ['a-one', 'step-done', 'two'], ['a-two', 'step-start'], ['a-two', 'step-done', 'mystery'],
    ['tower', 'shift-resume'], ['a-one', 'step-start'], ['a-one', 'step-done', 'done'],
  ].map(([agent, event, next]) => ({ at: '2026-12-21T16:30:00.000Z', agent, event, next, flight: event === 'shift-resume' ? undefined : 'x' }));
  const { by } = await examine({ doctor: (night) => { night.events = events; } });
  assert.equal(by['no-repeats'].verdict, 'not checked');
});

test('a flight that is missing on one side, or ended otherwise, is contradicted', async () => {
  const missingInLog = await examine({ doctor: ({ events }) => {
    events.splice(0, events.length, ...events.filter(({ flight }) => flight === undefined));
  } });
  assert.equal(missingInLog.by['same-flights'].verdict, 'contradicted');
  assertOnly(await examine({ doctor: ({ summary }) => { summary.results = []; } }), { 'same-flights': 'contradicted' });
  assertOnly(await examine({ doctor: ({ summary }) => { summary.results[0].status = 'diverted'; } }), { 'same-flights': 'contradicted' });
  const never = await examine({ doctor: ({ events }) => { events[1].flight = 'pr8-cccccccc'; } });
  assertOnly(never, { 'same-flights': 'contradicted' });
});

test('a flight without an end in the log is not checked', async () => {
  const cut = ({ events }) => { events.splice(indexOf(events, 'tower', 'flight-done'), 1); };
  assertOnly(await examine({ doctor: cut }), { 'same-flights': 'not checked' });
  const underWay = await examine({ doctor(night) {
    cut(night);
    night.events.pop();
    night.summary.results = [];
  } });
  assert.equal(underWay.by['same-flights'].verdict, 'not checked');
});

test('a line that cannot be read, or a time that runs backwards, is contradicted', async () => {
  for (const line of ['{"at":', '[]', '{"at":"yesterday","agent":"a","event":"b"}']) {
    const broken = await examine({ doctor: ({ events }) => { events.splice(3, 0, line); } });
    assertOnly(broken, { 'sound-log': 'contradicted', 'same-flights': 'not checked', 'no-repeats': 'not checked' });
    assert.match(broken.by['sound-log'].evidence, /line 4\.$/);
  }
  const backwards = await examine({ doctor({ events }) {
    events.at(-3).at = new Date(Date.parse(events.at(-3).at) - HOUR / 2).toISOString();
  } });
  assertOnly(backwards, { 'sound-log': 'contradicted' });
});

test('a write that was cut off at the very end is no broken line', async () => {
  const stem = writeNight();
  writeFileSync(`${stem}.jsonl`, `${readFileSync(`${stem}.jsonl`, 'utf8')}{"at":"20`);
  const { code, text } = await runNight(`${stem}.jsonl`);
  assert.equal(code, 0);
  assert.match(text, /last write was cut off/);
});

const fixWith = (change) => ({ '/repos/acme/app/pulls/100': { ...publicRecord()['/repos/acme/app/pulls/100'], ...change } });
const mergedBy = (login, type = 'User') => fixWith({ draft: false, merged: true, state: 'closed', merged_by: { login, type } });

test('the fix PR has to be from that night, and may be merged only by a person who did not open it', async () => {
  assertOnly(await examine({ record: mergedBy('dev') }), {});
  for (const record of [
    mergedBy('redeye-bot'), mergedBy('other[bot]', 'Bot'), fixWith({ draft: false }), fixWith({ created_at: '2020-01-01T00:00:00Z' }),
  ]) assertOnly(await examine({ record }), { 'fix-pr': 'contradicted' });
  assertOnly(await examine({ record: fixWith({ draft: false, merged: true, merged_by: null }) }), { 'fix-pr': 'not checked' });
  assertOnly(await examine({ record: fixWith({ created_at: null }) }), { 'fix-pr': 'not checked' });
});

test('the fix commit has to be a commit of the fix PR, now or before a push', async () => {
  const commits = '/repos/acme/app/pulls/100/commits';
  const timeline = '/repos/acme/app/issues/100/timeline';
  const record = { [commits]: [{ sha: HEAD }, { sha: OTHER }] };
  assertOnly(await examine({ record }), { 'fix-commit': 'contradicted' });
  // A commit that only mentions the PR was never in it.
  assertOnly(await examine({ record: { ...record, [timeline]: [{ event: 'referenced', commit_id: FIX }] } }), { 'fix-commit': 'contradicted' });
  assertOnly(await examine({ record: { ...record, [timeline]: [{ event: 'committed', sha: FIX }] } }), {});
  assertOnly(await examine({ record: { ...record, [timeline]: [{ event: 'head_ref_force_pushed', commit_id: OTHER }] } }), { 'fix-commit': 'not checked' });
  assertOnly(await examine({ record: { ...record, [timeline]: undefined } }), { 'fix-commit': 'not checked' });
  const many = Array.from({ length: 250 }, () => ({ sha: OTHER }));
  const paged = fakeFetch(record);
  const fetch = async (url, options) => {
    const { pathname, searchParams } = new URL(url);
    if (pathname !== commits) return paged.fetch(url, options);
    const page = Number(searchParams.get('page'));
    return new Response(JSON.stringify(many.slice((page - 1) * 100, page * 100)));
  };
  const { text } = await runNight(writeNight(), ['--json'], { fetch });
  assert.match(text, /not all of its commits could be read/);
});

test('a fix that edits a test, a CI file or nothing is contradicted by the guards', async () => {
  const compare = `/repos/acme/app/compare/${HEAD}...${FIX}`;
  for (const diff of [DIFF.replaceAll('src/add.mjs', 'test/add.test.mjs'), DIFF.replaceAll('src/add.mjs', '.github/workflows/ci.yml'), '']) {
    assertOnly(await examine({ record: { [compare]: diff } }), { 'fix-diff': 'contradicted' });
  }
  assertOnly(await examine({ record: { [compare]: '<html>' } }), { 'fix-diff': 'not checked' });
});

test('a fix may lay out a test, and the evidence says that nothing else in it changed', async () => {
  const compare = `/repos/acme/app/compare/${HEAD}...${FIX}`;
  const inTest = (removed, added) => DIFF.replaceAll('src/add.mjs', 'tests/test_add.py').replace(/^-export.*$/m, `-${removed}`).replace(/^\+export.*$/m, `+${added}`);
  const laid = inTest('assert add(1,2)==3', 'assert add(1, 2) == 3');
  const both = await examine({ record: { [compare]: DIFF + laid } });
  assertOnly(both, {});
  assert.match(both.by['fix-diff'].evidence, /^2 files changed from \w+ to \w+: src\/add\.mjs, tests\/test_add\.py\. In tests\/test_add\.py only the layout changed\.$/);
  assertOnly(await examine({ record: { [compare]: laid } }), {});
  assertOnly(await examine({ record: { [compare]: DIFF + inTest('assert add(1, 2) == 3', 'assert add(1, 2)') } }), { 'fix-diff': 'contradicted' });
  assert.doesNotMatch((await examine()).by['fix-diff'].evidence, /layout/);
});

test('a fix may add a test file only where the record names it, and the evidence says so', async () => {
  const compare = `/repos/acme/app/compare/${HEAD}...${FIX}`;
  const path = 'tests/test_redeye_7.py';
  const edited = DIFF.replaceAll('src/add.mjs', path);
  const added = edited.replace('index ', 'new file mode 100644\nindex ');
  const naming = (newTest) => ({ summary }) => { summary.results[0].fix.newTest = newTest; };
  const good = await examine({ doctor: naming(path), record: { [compare]: DIFF + added } });
  assertOnly(good, {});
  assert.match(good.by['fix-diff'].evidence, /tests\/test_redeye_7\.py\. It adds the test file tests\/test_redeye_7\.py\.$/);
  for (const [doctor, diff] of [
    [undefined, DIFF + added], [naming('tests/test_other.py'), DIFF + added], [naming([path]), DIFF + added], [naming(path), DIFF + edited],
    [naming(path), DIFF + added + added.replaceAll(path, 'tests/test_more.py')],
  ]) assertOnly(await examine({ doctor, record: { [compare]: diff } }), { 'fix-diff': 'contradicted' });
});

test('the gate has to have passed, and for the fix commit', async () => {
  const status = '/api/qualitygates/project_status';
  const list = '/api/project_pull_requests/list';
  const failed = { projectStatus: { status: 'ERROR', conditions: [{ status: 'ERROR', metricKey: 'new_coverage' }, { status: 'OK', metricKey: 'x' }] } };
  const analysed = (commit) => ({ [list]: { pullRequests: [{ key: '100', commit }] } });
  const bad = await examine({ record: { [status]: failed } });
  assertOnly(bad, { gate: 'contradicted' });
  assert.match(bad.by.gate.evidence, /new_coverage/);
  assertOnly(await examine({ record: { [status]: failed, ...analysed(undefined) } }), { gate: 'contradicted' });
  for (const record of [
    analysed(undefined), analysed({ sha: OTHER }), { [list]: undefined }, { [status]: undefined },
    { [status]: failed, ...analysed({ sha: OTHER }) }, { [status]: { projectStatus: { status: 'NONE' } } },
  ]) assertOnly(await examine({ record }), { gate: 'not checked' });
});

test('a red check on the fix has to be red on the base too', async () => {
  const runs = (sha, ...jobs) => ({ [`/repos/acme/app/commits/${sha}/check-runs`]: { check_runs: jobs } });
  const red = jobOf('unit', 'failure');
  const green = jobOf('unit', 'success');
  const inCi = (...alsoRedOnBase) => ({ summary }) => { summary.results[0].ci = { sha: FIX, alsoRedOnBase }; };
  assertOnly(await examine({ record: { ...runs(FIX, red), ...runs(BASE, red) } }), {});
  const bad = await examine({ record: { ...runs(FIX, red), ...runs(BASE, green) } });
  assertOnly(bad, { 'fix-checks': 'contradicted' });
  assert.match(bad.by['fix-checks'].evidence, /unit/);
  // The base branch had moved on when Redeye compared, and the summary does not name that commit.
  assertOnly(await examine({ doctor: inCi('unit'), record: { ...runs(FIX, red), ...runs(BASE, green) } }), { 'fix-checks': 'not checked' });
  for (const record of [
    runs(FIX), runs(FIX, jobOf('unit', null)), runs(FIX, red), { ...runs(FIX, red), ...runs(BASE, jobOf('unit', null)) },
    { ...runs(FIX, red, jobOf('lint', null)), ...runs(BASE, red) },
  ]) assertOnly(await examine({ record }), { 'fix-checks': 'not checked' });
});

test('the original PR has one comment of ours, not two and not none', async () => {
  const path = '/repos/acme/app/issues/7/comments';
  const ours = { user: { login: 'redeye-bot' }, body: `${MARKER}\nRepaired` };
  const copy = { user: { login: 'stranger' }, body: MARKER };
  assertOnly(await examine({ record: { [path]: [ours, copy] } }), {});
  for (const comments of [[ours, ours], [copy], []]) {
    assertOnly(await examine({ record: { [path]: comments } }), { 'original-pr': 'contradicted' });
  }
  assertOnly(await examine({ record: { [path]: { not: 'a list' } } }), { 'original-pr': 'not checked' });
});

test('the branch of the author may only be moved by somebody else', async () => {
  const moved = (commit, head = OTHER) => ({
    '/repos/acme/app/pulls/7': { head: { sha: head }, user: { login: 'dev' } }, [`/repos/acme/app/commits/${head}`]: commit,
  });
  const by = (login, email = 'x@example.com') => ({ author: login && { login }, commit: { author: { name: login }, committer: { email } } });
  assertOnly(await examine({ record: moved(by('dev')) }), {});
  for (const record of [moved(by('redeye-bot')), moved(by(null, 'redeye@redeye.invalid')), moved(by('dev'), FIX)]) {
    assertOnly(await examine({ record }), { 'original-pr': 'contradicted' });
  }
  for (const record of [moved(undefined), moved(by(null)), { '/repos/acme/app/pulls/7': {} }, { '/repos/acme/app/pulls/7': undefined }]) {
    assertOnly(await examine({ record }), { 'original-pr': 'not checked' });
  }
});

test('what the network does not tell is not checked, and never confirmed', async () => {
  const silent = Object.fromEntries(Object.keys(publicRecord()).map((path) => [path, new Error('down')]));
  const missing = Object.fromEntries(Object.keys(publicRecord()).map((path) => [path, undefined]));
  const open = {
    'fix-pr': 'not checked', 'fix-commit': 'not checked', 'fix-diff': 'not checked', gate: 'not checked', 'fix-checks': 'not checked', 'original-pr': 'not checked',
  };
  assertOnly(await examine({ record: silent }), open);
  assertOnly(await examine({ record: missing }), open);
  const offline = await examine({ flags: ['--offline'] });
  assertOnly(offline, open);
  assert.equal(offline.asked.length, 0);
});

test('a claim that is not usable never gets into a request', async () => {
  const { asked, by, report } = await examine({ doctor({ summary }) {
    summary.shift.repo = '../../evil';
    summary.shift.sonarProject = null;
    summary.results[0].fix = null;
  } });
  assert.equal(asked.length, 0);
  assert.match(by['fix-pr'].evidence, /names no usable/);
  assert.deepEqual(report.flights[0].links, {});
});

test('a night with a missing file is checked as far as it goes', async () => {
  const noLog = writeNight();
  rmSync(`${noLog}.jsonl`);
  const first = JSON.parse((await runNight(noLog, ['--json'])).text);
  assert.ok(first.checks.every(({ verdict }) => verdict === 'not checked'));
  assert.equal(first.flights[0].checks.find(({ id }) => id === 'fix-pr').verdict, 'not checked');

  const noSummary = writeNight();
  writeFileSync(`${noSummary}-summary.json`, '{"shift":{},"results":[{}]}');
  const { code, text } = await runNight(noSummary, ['--json']);
  const second = JSON.parse(text);
  assert.equal(code, 0);
  assert.ok(second.flights[0].checks.every(({ verdict }) => verdict === 'not checked'));

  const empty = writeNight(({ events }) => { events.length = 0; });
  const third = JSON.parse((await runNight(empty, ['--json'])).text);
  // The summary has a flight, and an empty log does not.
  assert.deepEqual(third.checks.filter(({ verdict }) => verdict !== 'not checked').map(({ id }) => id), ['same-flights']);
});

test('the text ends with the counts, and codes from a log do not reach the terminal', async () => {
  const stem = writeNight(({ events, summary }) => {
    const nasty = 'pr8-\u001b[31mred\u202e\nx';
    events.splice(-1, 0, { ...events.at(-1), event: 'flight-done', flight: nasty, status: 'landed' });
    summary.results.push({ ...summary.results[0], id: nasty, number: 'x' });
  });
  for (const flags of [[], ['--markdown'], ['--json']]) {
    const { text } = await runNight(stem, flags);
    assert.doesNotMatch(text.replaceAll('\n', ''), /[\p{Cc}\u202e]/u);
    if (flags[0] !== '--json') assert.match(text.split('\n').at(-1), /^\d+ confirmed, \d+ contradicted, \d+ not checked$/);
  }
});

test('the Markdown is one table with links to the PRs and the gate', async () => {
  const { text } = await runNight(writeNight(({ summary }) => { summary.results[0].status = 'landed'; }), ['--markdown']);
  const rows = text.split('\n').filter((line) => line.startsWith('|'));
  assert.equal(rows.length, 13);
  assert.ok(rows.every((row) => row.replaceAll(String.raw`\|`, '').split('|').length === 6));
  assert.match(rows.at(-1), /\[PR\]\(https:\/\/github\.com\/acme\/app\/pull\/7\)/);
  assert.match(rows.at(-1), /\[gate\]\(https:\/\/sonarcloud\.io\/dashboard\?id=acme_app&pullRequest=100\)/);
});

test('without an argument the longest night is taken', async () => {
  const runsDir = join(root, 'many');
  mkdirSync(runsDir);
  const put = (stem, name) => ['.jsonl', '-summary.json'].forEach((ending) => cpSync(`${stem}${ending}`, join(runsDir, `${name}${ending}`)));
  put(writeNight(({ events }) => { events.splice(-20); }), 'z-short');
  put(writeNight(), 'm-long');
  put(writeNight(({ events }) => { events.length = 0; }), 'a-empty');
  const { text } = await run(['--json', '--offline'], { runsDir });
  assert.equal(JSON.parse(text).runId, 'm-long');
});

test('a command that makes no sense, or no night at all, is exit code 2', async () => {
  for (const argv of [['--fast'], ['a', 'b'], ['--json', '--markdown']]) assert.equal(parseArguments(argv), null);
  assert.match((await run(['--fast'])).text, /^Usage/);
  assert.equal((await run([], { runsDir: join(root, 'nowhere') })).code, 2);
  assert.equal((await run([join(root, 'nowhere', 'x')])).code, 2);
});

test('a night is found by its id, however it is typed', async () => {
  const stem = writeNight();
  const { runId } = honest;
  for (const start of ['', 'runs/', 'runs\\']) {
    for (const ending of ['', '.jsonl', '-summary.json', '\\']) {
      const { code, text } = await run([`${start}${runId}${ending}`, '--json', '--offline'], { runsDir: dirname(stem) });
      assert.equal(code, 0, `${start}${runId}${ending}`);
      assert.equal(JSON.parse(text).runId, runId);
    }
  }
});

test('anything but the id of a night in the runs folder gets the usage and exit code 2', async () => {
  const stem = writeNight();
  const { runId } = honest;
  const runsDir = dirname(stem);
  const refused = [
    stem, `${stem}.jsonl`, `../${basename(runsDir)}/${runId}`, `runs/../${runId}`, `..\\${runId}`, `../${runId}`,
    `/${runId}`, `C:\\runs\\${runId}`, `${runId}\0`, `${runId}\0.jsonl`, `runs/\0${runId}`, `${runId}\n`,
    '../', '..', 'runs/', '', `${runId}.jsonl.jsonl`, runId.toUpperCase().replace(/.{4}$/, 'ABCD'),
  ];
  for (const typed of refused) {
    const { code, text } = await run([typed], { runsDir });
    assert.equal(code, 2, JSON.stringify(typed));
    assert.match(text, /^Usage/, JSON.stringify(typed));
  }
  for (const dir of [runsDir, join(root, 'nowhere')]) {
    const { code, text } = await run(['20000101-000000-0000'], { runsDir: dir });
    assert.equal(code, 2);
    assert.match(text, /^Usage/m);
  }
});

test('a night whose files cannot be read is exit code 2', async () => {
  const runsDir = join(root, 'unreadable');
  mkdirSync(join(runsDir, `${honest.runId}.jsonl`), { recursive: true });
  assert.equal((await run([honest.runId], { runsDir })).code, 2);
});

test('a night without a landing asks nobody', async () => {
  const { asked, code } = await examine({ doctor({ events, summary }) {
    events[indexOf(events, 'tower', 'flight-done')].status = 'diverted';
    summary.results[0].status = 'diverted';
  } });
  assert.deepEqual([asked.length, code], [0, 0]);
});
