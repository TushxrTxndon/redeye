import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseArguments } from '../whose/ask.mjs';
import { main } from '../whose/index.mjs';
import { fit } from '../whose/print.mjs';

const RESET = '1798000000'; // 2026-12-23, 04:26 UTC
const sha = (n) => n.toString(16).padStart(40, '0');
const BASE = sha(0xba5e);
const job = (name, conclusion) => ({ name, status: conclusion ? 'completed' : 'in_progress', conclusion });
const red = (name) => job(name, 'failure');
const green = (name) => job(name, 'success');

function pull(number, { ref = 'main', fork = false, ...more } = {}) {
  const repo = { full_name: 'acme/app' };
  return {
    number, title: `Change ${number}`, state: 'open', draft: false,
    head: { sha: sha(number), repo: fork ? null : repo }, base: { ref, repo }, ...more,
  };
}

/** GitHub as a table: `jobs` and `statuses` by commit, `starts` by the head of a pull request. */
function github({ pulls = [], jobs = {}, statuses = {}, starts = {}, commits = [], headers = {}, change = () => null }) {
  const asked = [];
  let running = 0;
  const seen = { most: 0 };
  const answer = ({ pathname, searchParams }) => {
    const path = pathname.replace('/repos/acme/app/', '');
    const [kind, id, what] = path.split('/');
    if (kind === 'pulls') return id ? pulls.find(({ number }) => String(number) === id) : pulls;
    if (kind === 'compare') {
      const head = id.split('...')[1];
      return { merge_base_commit: { sha: starts[head] ?? BASE } };
    }
    if (!id) return commits.map((one) => ({ sha: one }));
    const start = (Number(searchParams.get('page')) - 1) * 100;
    const page = (all = []) => all.slice(start, start + 100);
    return what === 'status' ? { statuses: page(statuses[id]) } : { check_runs: page(jobs[id]) };
  };
  const fetch = async (url, options) => {
    const address = new URL(url);
    asked.push({ url, address, options });
    running += 1;
    seen.most = Math.max(seen.most, running);
    await new Promise((resolve) => { setImmediate(resolve); });
    running -= 1;
    const changed = change(address, asked.length);
    if (changed) return changed;
    const body = answer(address);
    return new Response(JSON.stringify(body ?? {}), { status: body ? 200 : 404, headers });
  };
  return { fetch, asked, seen };
}

async function ask(world, args = ['acme/app'], env = {}) {
  const out = [];
  const errors = [];
  const { fetch, asked, seen } = typeof world === 'function' ? { fetch: world } : github(world);
  const code = await main(args, { env, fetch, print: (text) => out.push(text), warn: (text) => errors.push(text) });
  const text = out.join('\n');
  for (const line of text.split('\n')) assert.ok([...line].length <= 80, line);
  return { code, text, error: errors.join('\n'), asked, seen };
}

/** The heading, the title and the reason of one pull request, in one line. */
function rowOf(text, number) {
  for (const [heading, ...lines] of text.split('\n\n').map((block) => block.split('\n'))) {
    const at = lines.findIndex((line) => line.startsWith(`  PR ${number} `));
    if (at < 0) continue;
    const end = lines.findIndex((line, i) => i > at && !line.startsWith('      '));
    return [heading, ...lines.slice(at, end < 0 ? undefined : end).map((line) => line.trim())].join(' ');
  }
  return '';
}

test('the groups, titles and reasons are laid out like the example', async () => {
  const pythons = ['ubuntu-latest (3.8)', 'ubuntu-latest (3.9)'];
  const title = 'Fix dehumanize not recognizing "week" in some locales';
  const { text } = await ask({
    pulls: [pull(53), pull(52, { title }), pull(45, { title: 'long '.repeat(30) }), pull(7)],
    jobs: {
      [BASE]: [green('Linting'), ...pythons.map(red)], [sha(53)]: pythons.map(red),
      [sha(52)]: [red('Linting'), ...pythons.map(red)], [sha(45)]: [red('Linting')], [sha(7)]: [red('new')],
    },
    starts: { [sha(45)]: sha(0xdead) },
  });
  assert.equal(text, `4 open pull requests looked at, 4 are red.

Not their fault, 1. main fails in the same way: repair it there, once.
  PR 53  Change 53
         ubuntu-latest (3.8), ubuntu-latest (3.9)

Broken by the pull request itself, 1.
  PR 52  Fix dehumanize not recognizing "week" in some locales
         Linting. Also red on main: ubuntu-latest (3.8), ubuntu-latest (3.9)

Cannot tell, 2.
  PR 45  ${'long '.repeat(14)}…
         its base was never tested
  PR 7   Change 7
         main has no result for new

This is what GitHub's results say. Redeye runs the tests itself before it blames
anybody.`.replace(' …', '…'));
});

test('a list of checks takes two lines at most and counts the rest', async () => {
  const names = Array.from({ length: 12 }, (_, i) => `ubuntu-latest (3.${i + 10})`);
  const other = names.map((name) => name.replace('ubuntu', 'windows'));
  const jobs = { [BASE]: [...names.map(green), ...other.map(red)], [sha(1)]: [...names, ...other].map(red) };
  const { text } = await ask({ pulls: [pull(1)], jobs });
  const reasons = text.split('\n').filter((line) => line.startsWith('        '));
  assert.equal(reasons.length, 4);
  for (const [list, all] of [[reasons.slice(0, 2), names], [reasons.slice(2), other]]) {
    const shown = all.filter((name) => list.some((line) => line.includes(name))).length;
    assert.match(list[1], new RegExp(`and ${all.length - shown} more\\.?$`));
    assert.ok(shown > 3);
  }
});

test('each red pull request gets its own answer', async () => {
  const { code, text } = await ask({
    pulls: [pull(4), pull(3), pull(2), pull(1)],
    jobs: {
      [BASE]: [green('test'), red('build')],
      [sha(4)]: [red('test'), red('build')], [sha(3)]: [red('build'), green('test')],
      [sha(2)]: [red('new job')], [sha(1)]: [green('test')],
    },
  });
  assert.equal(code, 0);
  assert.match(text, /^4 open pull requests looked at, 3 are red\.\n\nNot their fault, 1\. main fails in the same way/);
  assert.match(rowOf(text, 4), /^Broken by .* test\. Also red on main: build$/);
  assert.match(rowOf(text, 3), /^Not their fault.* Change 3 build$/);
  assert.match(rowOf(text, 2), /^Cannot tell.* main has no result for new job$/);
  assert.equal(rowOf(text, 1), '');
});

test('a check without a result never decides, neither here nor on the base', async () => {
  for (const conclusion of [null, 'cancelled', 'stale']) {
    const { text } = await ask({
      pulls: [pull(1), pull(2)],
      jobs: { [BASE]: [red('build'), job('lint', conclusion)], [sha(1)]: [red('build'), job('lint', conclusion)], [sha(2)]: [red('lint')] },
    });
    assert.match(rowOf(text, 1), /^Cannot tell.* 1 check gave no result\. Also red on main: build$/);
    assert.match(rowOf(text, 2), /^Cannot tell/);
    assert.doesNotMatch(text, /Not their fault|Broken by/);
  }
  const skipped = await ask({ pulls: [pull(1)], jobs: { [BASE]: [red('build')], [sha(1)]: [red('build'), job('lint', 'skipped')] } });
  assert.match(skipped.text, /Not their fault, 1\./);
});

test('a base that is green and red under one name, or red at SonarQube, excuses nobody', async () => {
  const { text } = await ask({
    pulls: [pull(1), pull(2), pull(3)],
    jobs: {
      [BASE]: [red('build'), green('build'), red('SonarCloud'), green('Sonar gate')],
      [sha(1)]: [red('build')], [sha(2)]: [red('SonarCloud')], [sha(3)]: [red('Sonar gate')],
    },
  });
  assert.match(rowOf(text, 1), /^Cannot tell/);
  assert.match(rowOf(text, 2), /^Cannot tell/);
  assert.match(rowOf(text, 3), /^Broken by/);
});

test('commit statuses count like jobs', async () => {
  const { text } = await ask({
    pulls: [pull(1), pull(2)],
    statuses: {
      [BASE]: [{ context: 'ci/a', state: 'error' }, { context: 'ci/b', state: 'success' }],
      [sha(1)]: [{ context: 'ci/a', state: 'failure' }],
      [sha(2)]: [{ context: 'ci/b', state: 'failure' }, { context: 'ci/a', state: 'pending' }],
    },
  });
  assert.match(rowOf(text, 1), /^Not their fault.* ci\/a$/);
  assert.match(rowOf(text, 2), /^Broken by.* ci\/b$/);
});

test('an untested base is replaced by the newest tested commit, and that is said', async () => {
  const commits = [sha(0xc1), sha(0xc2), sha(0xc3)];
  const jobs = { [sha(1)]: [red('build')], [sha(0xc1)]: [job('build', null)], [sha(0xc2)]: [red('build')], [sha(0xc3)]: [green('build')] };
  const { text } = await ask({ pulls: [pull(1)], jobs, commits });
  assert.match(rowOf(text, 1), /^Not their fault.* build \*$/);
  assert.match(text, /\n\* The commit it is based on was never tested/);
  const none = await ask({ pulls: [pull(1)], jobs: { [sha(1)]: [red('build')] }, commits });
  assert.match(rowOf(none.text, 1), /^Cannot tell.* its base was never tested$/);
  assert.doesNotMatch(none.text, /\*/);
  assert.equal(none.code, 0);
});

test('a commit that the base already holds is not compared with itself', async () => {
  const { text } = await ask({ pulls: [pull(1, { state: 'closed' })], jobs: { [sha(1)]: [red('a')] }, starts: { [sha(1)]: sha(1) } }, ['acme/app', '1']);
  assert.match(text, /closed/);
  assert.match(text, /Cannot tell, 1\.\n.*\n +main already holds it\n/);
});

test('one pull request: red, not red, still running, without checks, unreadable and missing', async () => {
  const world = {
    pulls: [pull(1), pull(2), pull(3), pull(4)],
    jobs: { [BASE]: [green('a')], [sha(1)]: [red('a')], [sha(2)]: [green('a')], [sha(3)]: [job('a', null)] },
  };
  const one = await ask(world, ['https://github.com/acme/app/pull/1']);
  assert.match(one.text, /^Broken by the pull request itself, 1\.\n {2}PR 1 {2}Change 1\n {8}a\n/);
  assert.match((await ask(world, ['acme/app', '2'])).text, /not red\.$/);
  assert.match((await ask(world, ['acme/app', '3'])).text, /not red, but 1 check/);
  assert.match((await ask(world, ['acme/app', '4'])).text, /no checks/);
  const missing = await ask(world, ['acme/app', '9']);
  assert.deepEqual([missing.code, missing.text], [1, '']);
  assert.match(missing.error, /^acme\/app 9: .*404/);
  const failing = (part) => ({ ...world, change: ({ pathname }) => (pathname.includes(part) ? new Response('', { status: 500 }) : null) });
  const noBase = await ask(failing('/compare/'), ['acme/app', '1']);
  assert.equal(noBase.code, 1);
  assert.match(noBase.text, /Cannot tell, 1\.\n.*\n +its base could not be read\n/);
  assert.equal((await ask(failing('/check-runs'), ['acme/app', '1'])).code, 1);
});

test('drafts and forks are named, and other base branches are respected', async () => {
  const { text, asked } = await ask({
    pulls: [pull(1, { draft: true }), pull(2, { fork: true, ref: 'release/1.x' })],
    jobs: { [BASE]: [red('a')], [sha(1)]: [red('a')], [sha(2)]: [red('a')] },
  });
  assert.match(text, /Drafts: PR 1\.\nFrom forks: PR 2\./);
  assert.match(text, /Not their fault, 2\. Their base branches fail in the same way/);
  assert.match(rowOf(text, 1), /Red on main too: a$/);
  assert.match(rowOf(text, 2), /Red on release\/1\.x too: a$/);
  assert.ok(asked.some(({ url }) => url.includes('/compare/release%2F1.x...')));
});

test('without pull requests or checks there is one clear line', async () => {
  const none = await ask({});
  assert.deepEqual([none.code, none.text], [0, 'There are no open pull requests.']);
  const bare = await ask({ pulls: [pull(1), pull(2)] });
  assert.equal(bare.code, 0);
  assert.match(bare.text, /none are red\.\nGitHub shows no checks on any of them/);
  const some = await ask({ pulls: [pull(1), pull(2)], jobs: { [sha(1)]: [green('a')] } });
  assert.match(some.text, /1 of them has no checks/);
});

test('what cannot be read ends with one line and code 1', async () => {
  const broken = async () => { throw new TypeError('fetch failed'); };
  const answers = [
    [broken, /could not be reached/],
    [async () => new Response('{}', { status: 404 }), /not public/],
    [async () => new Response('', { status: 301, headers: { location: 'https://evil.example/' } }), /moved/],
    [async () => new Response('{}'), /not a list/],
    [async () => new Response('', { status: 429 }), /no more requests for now\. Try again later/],
    [async () => new Response('', { status: 403, headers: { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': RESET } }), /new count at \d\d:\d\d UTC/],
  ];
  for (const [fetch, expected] of answers) {
    const { code, text, error } = await ask(fetch);
    assert.deepEqual([code, text, error.split('\n').length], [1, '', 1]);
    assert.match(error, expected);
  }
  const later = await ask({ pulls: Array.from({ length: 9 }, (_, i) => pull(i + 1)), change: (_, n) => (n > 1 ? new Response('', { status: 500 }) : null) });
  assert.equal(later.code, 1);
  assert.equal(later.asked.length, 5, 'it goes on asking a GitHub that does not answer');
  const strange = await ask({ pulls: [pull(1, { head: { sha: '../../user' } })] });
  assert.deepEqual([strange.code, strange.asked.length], [1, 1]);
});

/** Many red pull requests, each with a base of its own, so that every one is expensive. */
function expensive(size, more) {
  const numbers = Array.from({ length: size }, (_, i) => size - i);
  const jobs = Object.fromEntries(numbers.flatMap((n) => [[sha(n), [red('a')]], [sha(n + 5000), [green('a')]]]));
  const starts = Object.fromEntries(numbers.map((n) => [sha(n), sha(n + 5000)]));
  return { pulls: numbers.map((n) => pull(n)), jobs, starts, ...more };
}

test('a run stops at 40 requests, four at a time, with what it has found', async () => {
  // Two pages of jobs for each head make the ten red ones cost more than 40 requests.
  const world = expensive(30, { headers: { 'x-ratelimit-reset': RESET } });
  for (const n of Object.keys(world.starts)) world.jobs[n] = [red('a'), ...Array.from({ length: 150 }, (_, i) => green(`b${i}`))];
  const { code, text, asked, seen } = await ask(world);
  assert.equal(code, 0);
  assert.ok(asked.length <= 40, `${asked.length} requests`);
  assert.ok(seen.most <= 4, `${seen.most} at a time`);
  assert.match(rowOf(text, 30), /^Broken by.* a$/);
  assert.match(text.replaceAll('\n', ' '), /Stopped after 40 requests.* new count at \d\d:\d\d UTC/);
});

test('a run stops before the limit that GitHub reports', async () => {
  let left = 12;
  const world = expensive(9);
  const { fetch, asked } = github(world);
  const counted = async (url, options) => {
    left -= 1;
    const response = await fetch(url, options);
    response.headers.set('x-ratelimit-remaining', String(left));
    return response;
  };
  const { code, text } = await ask(counted);
  assert.equal(code, 0);
  assert.ok(asked.length <= 12 && left >= 0);
  assert.match(text, /GitHub allows no more requests for now/);
});

test('only the newest ten red ones are shown, and the counts fit them', async () => {
  const pulls = Array.from({ length: 100 }, (_, i) => pull(100 - i));
  const jobs = Object.fromEntries([[BASE, [red('a')]], ...pulls.map(({ head }) => [head.sha, [red('a')]])]);
  const { text } = await ask({ pulls, jobs });
  assert.match(text, /^10 of 100 or more open pull requests looked at, 10 are red\./);
  assert.equal(text.split('\n').filter((line) => line.startsWith('  PR ')).length, 10);
  assert.equal(rowOf(text, 90), '');
});

test('only GET goes out, only to api.github.com, and the token is never printed', async () => {
  const token = 'a-private-token';
  const world = { pulls: [pull(1)], jobs: { [BASE]: [green('a')], [sha(1)]: [red('a')] } };
  const { text, asked } = await ask(world, ['acme/app'], { GITHUB_TOKEN: token });
  for (const { url, address, options } of asked) {
    assert.deepEqual([address.origin, options.method, options.redirect], ['https://api.github.com', 'GET', 'manual']);
    assert.ok(options.signal instanceof AbortSignal);
    assert.equal(options.headers.Authorization, `Bearer ${token}`);
    assert.ok(!url.includes(token));
  }
  assert.ok(!text.includes(token));
  const without = await ask(world);
  assert.ok(without.asked.every(({ options }) => !('Authorization' in options.headers)));
});

test('texts of strangers cannot reach the terminal or break the lines', async () => {
  const nasty = '\u001B[31mred\u001B]0;title\u0007 \u009B2J\u202Eabc\u200B\r\nnext line that is much too long for the table';
  const { text } = await ask({
    pulls: [pull(1, { title: nasty, base: { ref: nasty } }), pull(2, { title: '修'.repeat(60) })],
    jobs: { [BASE]: [green(nasty)], [sha(1)]: [red(nasty)], [sha(2)]: ['a', 'b', 'c', 'd'].map((name) => red(name.repeat(90))) },
  });
  assert.doesNotMatch(text.replaceAll('\n', ''), /[\p{Cc}\p{Cf}]/u);
  assert.match(text, /and \d more/);
  assert.equal(fit('修修修修', 6), '修修…');
  assert.equal(fit('short', 6), 'short');
});

test('only owner/repo and links to github.com are accepted', async () => {
  const repo = { owner: 'acme', name: 'my.app_1', number: null };
  assert.deepEqual(parseArguments(['acme/my.app_1']), repo);
  assert.deepEqual(parseArguments(['https://github.com/acme/my.app_1/']), repo);
  assert.deepEqual(parseArguments(['https://github.com/acme/my.app_1', '12']), { ...repo, number: 12 });
  assert.deepEqual(parseArguments(['https://github.com/acme/my.app_1/pull/12']), { ...repo, number: 12 });
  for (const args of [
    [], [''], ['acme'], ['acme/'], ['/app'], ['acme/..'], ['acme/.'], ['acme/app/pull/1'], ['acme/app?x'], ['acme/app#1'], ['acme/a b'],
    ['acme/app\n'], ['acme/%2e%2e'], ['-x/app'], ['--help'], ['http://github.com/acme/app'], ['https://github.com.evil.example/acme/app'],
    ['https://evil.example/acme/app'], ['https://github.com@evil.example/acme/app'], ['https://github.com/acme/app/issues/1'],
    ['https://github.com/acme/app/pull/1/files'], ['https://github.com/acme/app/pull/1', '2'], ['acme/app', '0'], ['acme/app', '1e3'],
    ['acme/app', '-1'], ['acme/app', ''], ['acme/app', '1', '2'],
  ]) assert.equal(parseArguments(args), null, JSON.stringify(args));
  const { code, text, error, asked } = await ask({}, ['nonsense']);
  assert.deepEqual([code, text, asked.length], [2, '', 0]);
  assert.match(error, /^Usage/);
});
