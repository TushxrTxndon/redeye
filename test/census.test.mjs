import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { main, parseArguments, render } from '../whose/census.mjs';
import { createRepository } from '../whose/github.mjs';

const NOW = Date.parse('2026-12-23T04:26:00Z');
const LIST = 'eval/projects.txt';
const sha = (n) => n.toString(16).padStart(40, '0');
const BASE = sha(0xba5e);
const job = (name, conclusion) => ({ name, status: 'completed', conclusion });
const red = (name) => job(name, 'failure');
const green = (name) => job(name, 'success');
const pull = (number) => ({
  number, title: `Secret title ${number}`, state: 'open', user: { login: 'somebody' }, html_url: 'https://github.com/x',
  head: { sha: sha(number), repo: null }, base: { ref: 'main', repo: null },
});

/** GitHub as a table of projects, each with `pulls`, `jobs` by commit and the newest `commits`. */
function github(projects, change = () => null) {
  const asked = [];
  const answer = ({ pathname, searchParams }) => {
    const [owner, name, kind, id, what] = pathname.split('/').slice(2);
    const project = projects[`${owner}/${name}`];
    if (!project) return null;
    if (kind === 'pulls') return project.pulls;
    if (kind === 'compare') return { merge_base_commit: { sha: project.starts?.[id.split('...')[1]] ?? BASE } };
    if (!id) return (project.commits ?? []).map((one) => ({ sha: one }));
    if (what === 'status') return { statuses: [] };
    const start = (Number(searchParams.get('page')) - 1) * 100;
    return { check_runs: (project.jobs[id] ?? []).slice(start, start + 100) };
  };
  const fetch = async (url, options) => {
    asked.push({ url, options });
    const body = answer(new URL(url));
    return change(url, asked.length) ?? new Response(JSON.stringify(body ?? {}), { status: body ? 200 : 404 });
  };
  return { fetch, asked };
}

function folderWith(t, list) {
  const folder = mkdtempSync(join(tmpdir(), 'census-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  mkdirSync(join(folder, 'eval'));
  if (list !== undefined) writeFileSync(join(folder, LIST), list);
  return folder;
}

async function run(folder, args, { fetch = () => assert.fail('it asked GitHub'), env = {} } = {}) {
  const out = [];
  const errors = [];
  const code = await main(args, { folder, env, fetch, now: () => NOW, print: (text) => out.push(text), warn: (text) => errors.push(text) });
  return { code, text: out.join('\n'), error: errors.join('\n') };
}

const saved = (folder) => JSON.parse(readFileSync(join(folder, 'eval', 'census.json'), 'utf8'));
const page = (folder) => readFileSync(join(folder, 'docs', 'CENSUS.md'), 'utf8');
const rowsOf = (text) => text.split('\n').filter((line) => line.startsWith('| `'));

/** Three red ones, one of each verdict, and a green one. */
const MIXED = {
  pulls: [pull(4), pull(3), pull(2), pull(1)],
  jobs: { [BASE]: [green('test'), red('build')], [sha(4)]: [red('test'), red('build')], [sha(3)]: [red('build')], [sha(2)]: [red('new')], [sha(1)]: [green('test')] },
};
const INHERITED = { pulls: [pull(1)], jobs: { [BASE]: [red('build')], [sha(1)]: [red('build')] } };
const QUIET = { pulls: [], jobs: {} };

test('the answers of many projects are saved as numbers and written as one page', async (t) => {
  const folder = folderWith(t, '\uFEFF# ours\r\n\r\nacme/quiet\r\n  acme/mixed  \r\nacme/gone\r\nzoo/one\r\nacme/one\r\nAcme/One\r\n');
  const world = github({ 'acme/quiet': QUIET, 'acme/mixed': MIXED, 'zoo/one': INHERITED, 'acme/one': INHERITED });
  const { code, text } = await run(folder, [LIST, '--write'], world);
  assert.equal(code, 0);
  assert.match(text, /docs\/CENSUS\.md/);

  const { readAt, projects } = saved(folder);
  assert.equal(readAt, '2026-12-23T04:26:00.000Z');
  assert.deepEqual(projects.map(({ project }) => project), ['acme/quiet', 'acme/mixed', 'acme/gone', 'zoo/one', 'acme/one']);
  const none = { own: [], shared: [], missing: [], unclear: [], silent: [], isStandIn: false };
  assert.deepEqual(projects[1], {
    project: 'acme/mixed', why: null, lookedAt: 4, red: 3, pulls: [
      { ...none, number: 4, verdict: 'own', own: ['test'], shared: ['build'] },
      { ...none, number: 3, verdict: 'inherited', shared: ['build'] },
      { ...none, number: 2, verdict: 'unknown', missing: ['new'] },
    ],
  });
  assert.deepEqual([projects[2].lookedAt, projects[2].red, projects[2].pulls], [null, null, []]);
  assert.doesNotMatch(JSON.stringify(projects), /Secret|somebody|https?:/);

  const written = page(folder);
  assert.match(written, /^\*\*5 red pull requests in 4 projects\. For 3 of them \(60%\) every red check was red on the base already: probably not their fault\.\*\*$/m);
  assert.match(written, /Broken by the pull request itself: 1 \(20%\)\. Cannot tell: 1 \(20%\)\./);
  assert.match(written, /1 of the 5 projects on the list was not checked/);
  assert.deepEqual(rowsOf(written), [
    '| `acme/mixed` | 4 | 3 | 1 | 1 | 1 |',
    '| `acme/one` | 1 | 1 | 1 | 0 | 0 |',
    '| `zoo/one` | 1 | 1 | 1 | 0 | 0 |',
    '| `acme/quiet` | 0 | 0 | 0 | 0 | 0 |',
    '| `acme/gone` | not checked: GitHub shows no such record: it does not exist or is not public (404). | - | - | - | - |',
  ]);
  for (const part of [/## How to read this/, /\(\.\.\/whose\/README\.md\)/, /did not run the tests/, /10 newest red/, /no random sample/, /2026-12-23 04:26:00 UTC/]) {
    assert.match(written, part);
  }
  assert.ok(!written.includes('@'));
});

test('the page is made again from the saved answers without asking GitHub', async (t) => {
  const folder = folderWith(t, 'acme/mixed');
  const first = await run(folder, [LIST], github({ 'acme/mixed': MIXED }));
  assert.match(first.text, /^# /);
  assert.ok(!existsSync(join(folder, 'docs')), 'without --write no page is written');
  assert.equal((await run(folder, ['--write'])).code, 0);
  assert.equal(page(folder), `${first.text}\n`);
  assert.equal((await run(folder, [])).text, first.text);
});

test('when the limit of GitHub is used up, the rest is not checked and not asked', async (t) => {
  const folder = folderWith(t, 'acme/one\nacme/two\nacme/three');
  const spent = () => new Response('', { status: 403, headers: { 'x-ratelimit-remaining': '0' } });
  const world = github({ 'acme/one': INHERITED }, (url) => (url.includes('/two/') ? spent() : null));
  const { code } = await run(folder, [LIST, '--write'], world);
  assert.equal(code, 0);
  assert.ok(!world.asked.some(({ url }) => url.includes('/three/')));
  assert.deepEqual(rowsOf(page(folder)), [
    '| `acme/one` | 1 | 1 | 1 | 0 | 0 |',
    "| `acme/three` | not checked: GitHub's limit was used up. | - | - | - | - |",
    "| `acme/two` | not checked: GitHub's limit was used up. | - | - | - | - |",
  ]);
});

test('a project that needs more than 100 requests is named, and the next one is still read', async (t) => {
  const folder = folderWith(t, 'acme/big\nacme/one');
  const numbers = Array.from({ length: 30 }, (_, i) => 30 - i);
  // Seven pages of jobs for each head make the ten red ones cost more than 100 requests.
  const many = Array.from({ length: 650 }, (_, i) => green(`b${i}`));
  const big = {
    pulls: numbers.map(pull),
    jobs: Object.fromEntries(numbers.flatMap((n) => [[sha(n), [red('a'), ...many]], [sha(n + 5000), [green('a')]]])),
    starts: Object.fromEntries(numbers.map((n) => [sha(n), sha(n + 5000)])),
  };
  const world = github({ 'acme/big': big, 'acme/one': INHERITED });
  // Without a token the reader stops at the 60 that GitHub allows.
  await run(folder, [LIST, '--write'], { fetch: world.fetch, env: { GITHUB_TOKEN: 'a-private-token' } });
  assert.equal(world.asked.filter(({ url }) => url.includes('/big/')).length, 100);
  const [first, second] = saved(folder).projects;
  assert.ok(first.lookedAt > 0 && first.pulls[0].verdict === 'own');
  assert.equal(second.lookedAt, 1);
  assert.match(page(folder), /^- Stopped after 100 requests, the most for one project\. 1 project: `acme\/big`$/m);
});

test('a repository stops after 40 requests, or after as many as it is given, and names that number', async () => {
  for (const [options, most] of [[{}, 40], [{ maxRequests: 3 }, 3]]) {
    const world = github({ 'acme/app': QUIET });
    const repository = createRepository({ fetch: world.fetch, token: '', owner: 'acme', name: 'app', ...options });
    for (let number = 1; number <= most; number += 1) await repository.pull(number);
    await assert.rejects(repository.pull(most + 1), new RegExp(`Stopped after ${most} requests`));
    assert.equal(world.asked.length, most);
    assert.ok(repository.isSpent());
  }
});

/** A saved project with one pull request for each `[verdict, missing]`. */
const savedProject = (project, why, pulls) => ({
  project, why, lookedAt: pulls.length, red: pulls.length, pulls: pulls.map(([verdict, missing], at) => ({ number: at + 1, verdict, missing, isStandIn: false })),
});
const rendered = (...projects) => render({ readAt: new Date(NOW).toISOString(), projects });

test('the page says how often it cannot tell because a red check does not run on the base', () => {
  const why = /has no result on the base, so there is nothing/;
  const text = rendered(
    savedProject('acme/a', null, [['unknown', ['cla', 'label']], ['unknown', []], ['own', ['cla']]]),
    savedProject('acme/b', null, [['unknown', ['cla']]]),
  );
  assert.match(text, /Cannot tell: 3 \(75%\)\. For 2 of these, a red check has no result on the base, so there is nothing to compare it with\.$/m);
  const without = rendered(savedProject('acme/a', null, [['unknown', []], ['own', ['cla']]]));
  assert.match(without, /Cannot tell: 1 \(50%\)\.$/m);
  assert.doesNotMatch(without, why);
  assert.doesNotMatch(rendered(savedProject('acme/a', null, [['unknown', undefined]])), why);
});

test('what could not be read is one line for each reason, with its projects', () => {
  const text = rendered(
    savedProject('acme/c', 'Too many.', []),
    savedProject('acme/a', 'Too many.', []),
    savedProject('acme/b', 'No *answer*.', []),
    savedProject('acme/d', null, []),
  );
  assert.deepEqual(text.split('\n').filter((line) => line.includes('project') && line.startsWith('- ') && line.includes('`acme/')), [
    '- Too many. 2 projects: `acme/a`, `acme/c`',
    String.raw`- No \*answer\*. 1 project: ${'`acme/b`'}`,
  ]);
});

test('at most ten red ones count, a stand-in is told, and names of checks are cleaned and stay in the JSON', async (t) => {
  const folder = folderWith(t, 'acme/app');
  const nasty = '\u001B[31m@everyone\u202E\r\n| x';
  const pulls = Array.from({ length: 12 }, (_, i) => pull(12 - i));
  const jobs = { [sha(0xc1)]: [red(nasty)], ...Object.fromEntries(pulls.map(({ head }) => [head.sha, [red(nasty)]])) };
  await run(folder, [LIST, '--write'], github({ 'acme/app': { pulls, jobs, commits: [sha(0xc1)] } }));
  const [{ red: count, pulls: found }] = saved(folder).projects;
  assert.deepEqual([count, found.length], [10, 10]);
  assert.deepEqual([found[0].shared, found[0].isStandIn], [['@everyone | x'], true]);
  assert.doesNotMatch(page(folder), /everyone/);
  assert.match(page(folder), /That was so for 10 of the red ones/);
});

test('there is no percentage without red ones, and nothing read is exit code 1', async (t) => {
  const quiet = folderWith(t, 'acme/quiet');
  const { code, text } = await run(quiet, [LIST], github({ 'acme/quiet': QUIET }));
  assert.equal(code, 0);
  assert.match(text, /\*\*No red pull requests in 1 project\.\*\*/);
  assert.ok(!text.includes('%'));
  const gone = folderWith(t, 'acme/gone');
  const none = await run(gone, [LIST], github({}));
  assert.equal(none.code, 1);
  assert.match(none.text, /\*\*No project could be checked\.\*\*/);
  assert.equal(saved(gone).projects.length, 1);
});

test('only GET goes out, only to api.github.com, and the token is told to nobody else', async (t) => {
  const folder = folderWith(t, 'acme/one');
  const world = github({ 'acme/one': INHERITED });
  const { text } = await run(folder, [LIST], { fetch: world.fetch, env: { GITHUB_TOKEN: ' a-private-token ' } });
  for (const { url, options } of world.asked) {
    assert.deepEqual([new URL(url).origin, options.method, options.headers.Authorization], ['https://api.github.com', 'GET', 'Bearer a-private-token']);
  }
  assert.ok(!text.includes('a-private-token') && !JSON.stringify(saved(folder)).includes('a-private-token'));
});

test('only the name of a file in eval/ is taken from the command line', async (t) => {
  assert.deepEqual(parseArguments([LIST, '--write']), { list: 'projects.txt', write: true });
  assert.deepEqual(parseArguments([String.raw`eval\projects.txt`]), { list: 'projects.txt', write: false });
  assert.deepEqual(parseArguments(['--write']), { list: null, write: true });
  for (const args of [['projects.txt'], ['eval/'], ['eval/../x'], ['../eval/x'], ['/eval/x'], ['eval/a/b'], ['eval/x', 'eval/y'], ['--force'], ['']]) {
    assert.equal(parseArguments(args), null, JSON.stringify(args));
  }
  const folder = folderWith(t);
  mkdirSync(join(folder, 'eval', 'sub'));
  const wrong = await run(folder, ['../x']);
  assert.equal(wrong.code, 2);
  assert.match(wrong.error, /^Usage/);
  for (const name of ['eval/missing.txt', 'eval/sub', 'eval/..']) {
    const { code, error } = await run(folder, [name]);
    assert.equal(code, 1);
    assert.match(error, /no such file in eval\//);
  }
});

test('a wrong line or an empty list ends the run before anybody is asked', async (t) => {
  for (const line of ['acme', 'acme/..', 'acme/a b', 'acme/app/pull/1', 'https://github.com/acme/app/pull/1', 'https://evil.example/a/b']) {
    const folder = folderWith(t, `acme/app\n${line}\n`);
    const { code, error } = await run(folder, [LIST]);
    assert.equal(code, 1);
    assert.match(error, /line 2 .*owner\/repo/);
    assert.ok(!existsSync(join(folder, 'eval', 'census.json')));
  }
  assert.match((await run(folderWith(t, '# nobody\n'), [LIST])).error, /names no project/);
});

test('saved answers that are missing or damaged make no page', async (t) => {
  const folder = folderWith(t);
  assert.match((await run(folder, ['--write'])).error, /eval\/census\.json/);
  const good = { project: 'acme/app', why: null, lookedAt: 1, red: 1, pulls: [{ number: 1, verdict: 'own', isStandIn: false }] };
  const readAt = new Date(NOW).toISOString();
  assert.match(render({ readAt, projects: [good] }), /acme\/app/);
  for (const change of [{ project: '@acme/`app`' }, { project: 7 }, { red: 2 }, { lookedAt: -1 }, { lookedAt: null }, { pulls: null }, { pulls: [{ verdict: 'guilty' }] }]) {
    assert.throws(() => render({ readAt, projects: [{ ...good, ...change }] }), /not in the form/, JSON.stringify(change));
  }
  assert.throws(() => render({ readAt: 'yesterday', projects: [good] }), /not in the form/);
  writeFileSync(join(folder, 'eval', 'census.json'), JSON.stringify({ readAt, projects: [{ ...good, red: 2 }] }));
  const { code } = await run(folder, ['--write']);
  assert.equal(code, 1);
  assert.ok(!existsSync(join(folder, 'docs')));
});

test('a mistake of ours is not taken for an unreadable project', async (t) => {
  const { code, error } = await run(folderWith(t, 'acme/app'), [LIST], github({ 'acme/app': { pulls: [null], jobs: {} } }));
  assert.equal(code, 1);
  assert.match(error, /^census: /);
});
