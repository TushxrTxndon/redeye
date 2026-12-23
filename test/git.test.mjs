import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { run } from '../src/exec.mjs';
import { createGit } from '../src/git.mjs';

const IDENTITY = ['-c', 'user.name=t', '-c', 'user.email=t@t.invalid', '-c', 'commit.gpgsign=false', '-c', 'core.autocrlf=false'];
const git = async (cwd, ...args) => (await run('git', [...IDENTITY, ...args], { cwd })).trim();

async function commitFile(seed, name, content) {
  await writeFile(join(seed, name), content);
  await git(seed, 'add', '-A');
  await git(seed, 'commit', '-m', name);
  return git(seed, 'rev-parse', 'HEAD');
}

// An origin with `main` one commit ahead of where PR 1 branched off.
async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), 'redeye-git-'));
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 5 }));
  const origin = join(root, 'origin.git');
  const seed = join(root, 'seed');
  await git(root, 'init', '--bare', '-b', 'main', origin);
  await git(root, 'init', '-b', 'main', seed);
  await git(seed, 'remote', 'add', 'origin', origin);
  const fork = await commitFile(seed, 'a.txt', 'one\n');
  await git(seed, 'checkout', '-b', 'feature');
  const head = await commitFile(seed, 'b.txt', 'two\n');
  await git(seed, 'checkout', 'main');
  await commitFile(seed, 'c.txt', 'three\n');
  await git(seed, 'push', 'origin', 'main', 'feature', `${head}:refs/pull/1/head`);
  const workDir = join(root, 'work');
  const repo = createGit({ repo: origin, workDir, run });
  await repo.sync();
  return { root, origin, seed, workDir, repo, fork, head };
}

test('sync clones once, then fetches new and pruned refs including pull heads', async (t) => {
  const { origin, seed, workDir, repo, head } = await fixture(t);
  const mirror = join(workDir, 'mirror');
  assert.equal(await git(mirror, 'rev-parse', 'refs/pull/1/head'), head);

  await git(seed, 'push', 'origin', `${head}:refs/pull/2/head`, ':feature');
  await repo.sync();
  assert.equal(await git(mirror, 'rev-parse', 'refs/pull/2/head'), head);
  await assert.rejects(git(mirror, 'rev-parse', '--verify', 'refs/heads/feature'));
  assert.equal(await git(mirror, 'remote', 'get-url', 'origin'), origin.replaceAll('\\', '\\'));
});

test('sync clears the locks of a fetch that was killed, and deletes nothing else', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'redeye-git-'));
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 5 }));
  const seed = join(root, 'seed');
  const origin = join(root, 'origin.bundle');
  await git(root, 'init', '-b', 'main', seed);
  const first = await commitFile(seed, 'a.txt', 'one\n');
  await git(seed, 'branch', 'gone');
  await git(seed, 'bundle', 'create', origin, '--all');
  const repo = createGit({ repo: origin, workDir: join(root, 'work'), run });
  await repo.sync();

  const head = await commitFile(seed, 'b.txt', 'two\n');
  await git(seed, 'branch', '-D', 'gone');
  await git(seed, 'bundle', 'create', origin, '--all');
  const mirror = join(root, 'work', 'mirror');
  const stale = ['packed-refs.lock', 'packed-refs.new', 'HEAD.lock', 'refs/heads/main.lock'].map((name) => join(mirror, name));
  const kept = ['objects/info/x.lock', 'worktrees/pr1/index.lock', 'notes.txt'].map((name) => join(mirror, name));
  // A real worktree: git prunes a record made by hand during the fetch.
  await repo.checkout('pr1', first);
  for (const file of [...stale, ...kept]) await writeFile(file, '');

  await repo.sync();
  assert.equal(await git(mirror, 'rev-parse', 'refs/heads/main'), head);
  await assert.rejects(git(mirror, 'rev-parse', '--verify', 'refs/heads/gone'));
  assert.deepEqual([...stale, ...kept].filter((file) => existsSync(file)), kept);
});

test('mergeBase finds where the PR left the base branch', async (t) => {
  const { repo, fork, head } = await fixture(t);
  assert.equal(await repo.mergeBase(head, 'main'), fork);
  await assert.rejects(repo.mergeBase('--all', 'main'), /invalid sha/);
});

test('checkout gives a fresh detached worktree and replaces a leftover one', async (t) => {
  const { repo, head, fork } = await fixture(t);
  const dir = await repo.checkout('pr1', head);
  assert.equal(await readFile(join(dir, 'b.txt'), 'utf8'), 'two\n');
  assert.equal(await git(dir, 'rev-parse', '--abbrev-ref', 'HEAD'), 'HEAD');
  await writeFile(join(dir, 'junk'), 'x');

  assert.equal(await repo.checkout('pr1', fork), dir);
  assert.equal(existsSync(join(dir, 'junk')), false);
  assert.equal(existsSync(join(dir, 'b.txt')), false);
});

test('worktree names are restricted', async (t) => {
  const { repo, head } = await fixture(t);
  for (const name of ['', '..', 'a/b', 'a\\b', 'A']) {
    await assert.rejects(repo.checkout(name, head), /invalid worktree name/);
    await assert.rejects(repo.remove(name), /invalid worktree name/);
  }
});

test('diff covers new, changed and deleted files', async (t) => {
  const { repo, head } = await fixture(t);
  const dir = await repo.checkout('pr1', head);
  assert.equal(await repo.diff(dir), '');
  await writeFile(join(dir, 'new.txt'), 'fresh\n');
  await writeFile(join(dir, 'a.txt'), 'changed\n');
  await rm(join(dir, 'b.txt'));
  const diff = await repo.diff(dir);
  assert.match(diff, /^\+fresh$/m);
  assert.match(diff, /^-one\n\+changed$/m);
  assert.match(diff, /^deleted file mode/m);
});

test('commit returns null without changes, else a redeye commit that skips hooks', async (t) => {
  const { workDir, repo, head } = await fixture(t);
  const hooks = join(workDir, 'mirror', 'hooks');
  await mkdir(hooks, { recursive: true });
  await writeFile(join(hooks, 'pre-commit'), '#!/bin/sh\nexit 1\n', { mode: 0o755 });
  const dir = await repo.checkout('pr1', head);
  assert.equal(await repo.commit(dir, 'nothing'), null);

  await writeFile(join(dir, 'a.txt'), 'fixed\r\n');
  const sha = await repo.commit(dir, 'fix it');
  assert.equal(await git(dir, 'log', '-1', '--format=%H %P %an %cn %s'), `${sha} ${head} redeye redeye fix it`);
  assert.equal(await git(dir, 'cat-file', '-s', `${sha}:a.txt`), '7');
});

test('a rewritten .git file in the worktree is ignored', async (t) => {
  const { root, repo, head } = await fixture(t);
  const dir = await repo.checkout('pr1', head);
  await git(root, 'init', '--bare', 'evil.git');
  // Git hides `.git` on Windows, and a hidden file cannot be written over.
  await rm(join(dir, '.git'));
  await writeFile(join(dir, '.git'), `gitdir: ${join(root, 'evil.git')}\n`);
  await writeFile(join(dir, 'a.txt'), 'fixed\n');
  assert.match(await repo.diff(dir), /^\+fixed$/m);
  assert.ok(await repo.commit(dir, 'fix'));
});

test('changes gives a diff with context and both paths of a rename', async (t) => {
  const { seed, repo, fork } = await fixture(t);
  await git(seed, 'checkout', '-b', 'more', fork);
  const from = await commitFile(seed, 'old name.txt', '1\n2\n3\n4\n5\n6\n7\n8\n9\n');
  await git(seed, 'mv', 'old name.txt', 'new é.txt');
  const to = await commitFile(seed, 'new é.txt', '1\n2\n3\n4\nfive\n6\n7\n8\n9\n');
  await git(seed, 'push', 'origin', 'more');
  await repo.sync();
  const { text, paths } = await repo.changes(from, to);
  assert.match(text, /^@@ -2,7 \+2,7 @@/m);
  assert.deepEqual(paths.sort(), ['new é.txt', 'old name.txt']);
  assert.deepEqual(await repo.changes(to, to), { text: '', paths: [] });
  await assert.rejects(repo.changes('--all', to), /invalid sha/);
});

test('reset discards edits, staged and ignored files, even after a git that was killed', async (t) => {
  const { workDir, repo, head } = await fixture(t);
  const dir = await repo.checkout('pr1', head);
  await writeFile(join(dir, 'a.txt'), 'edited\n');
  await writeFile(join(dir, '.gitignore'), 'ignored\n');
  await repo.diff(dir);
  await writeFile(join(dir, 'ignored'), 'x');
  await writeFile(join(workDir, 'mirror', 'worktrees', 'pr1', 'index.lock'), '');
  await repo.reset(dir);
  assert.equal(await readFile(join(dir, 'a.txt'), 'utf8'), 'one\n');
  assert.deepEqual(['.gitignore', 'ignored'].filter((name) => existsSync(join(dir, name))), []);
  assert.equal(await repo.diff(dir), '');
});

test('a worktree left locked by a killed checkout is replaced', async (t) => {
  const { workDir, repo, head } = await fixture(t);
  await repo.checkout('pr1', head);
  await writeFile(join(workDir, 'mirror', 'worktrees', 'pr1', 'locked'), 'initializing');
  assert.ok(existsSync(join(await repo.checkout('pr1', head), 'a.txt')));
});

test('push only creates redeye branches, is repeatable and never forces', async (t) => {
  const { origin, repo, head } = await fixture(t);
  const dir = await repo.checkout('pr1', head);
  await writeFile(join(dir, 'a.txt'), 'first\n');
  const first = await repo.commit(dir, 'first');

  for (const branch of ['main', 'redeye/', 'x/redeye/a', 'redeye/a:main']) {
    await assert.rejects(repo.push(dir, first, branch), /invalid branch/);
  }
  await repo.push(dir, first, 'redeye/pr1');
  await repo.push(dir, first, 'redeye/pr1');
  await repo.sync();
  await repo.push(dir, first, 'redeye/pr1');
  assert.equal(await git(origin, 'rev-parse', 'redeye/pr1'), first);

  const other = await repo.checkout('other', head);
  await writeFile(join(other, 'a.txt'), 'second\n');
  const second = await repo.commit(other, 'second');
  assert.equal(await repo.push(other, second, 'redeye/pr1'), 'redeye/pr1-2');
  assert.equal(await git(origin, 'rev-parse', 'redeye/pr1'), first);
  assert.equal(await git(origin, 'rev-parse', 'redeye/pr1-2'), second);
});

test('push goes on with its own branch, and leaves one that a person pushed to', async (t) => {
  const { origin, seed, repo, head } = await fixture(t);
  const dir = await repo.checkout('pr1', head);
  await writeFile(join(dir, 'a.txt'), 'first\n');
  const first = await repo.commit(dir, 'first');
  assert.equal(await repo.push(dir, first, 'redeye/pr1'), 'redeye/pr1');
  await writeFile(join(dir, 'a.txt'), 'second\n');
  const second = await repo.commit(dir, 'second');
  assert.equal(await repo.push(dir, second, 'redeye/pr1'), 'redeye/pr1');
  assert.equal(await git(origin, 'rev-parse', 'redeye/pr1'), second);

  // The mirror never fetches this commit.
  await git(seed, 'fetch', 'origin', 'redeye/pr1');
  await git(seed, 'checkout', '--detach', 'FETCH_HEAD');
  const theirs = await commitFile(seed, 'd.txt', 'by hand\n');
  await git(seed, 'push', 'origin', `${theirs}:refs/heads/redeye/pr1`);
  await writeFile(join(dir, 'a.txt'), 'third\n');
  const third = await repo.commit(dir, 'third');
  for (let time = 0; time < 2; time += 1) assert.equal(await repo.push(dir, third, 'redeye/pr1'), 'redeye/pr1-2');
  assert.equal(await git(origin, 'rev-parse', 'redeye/pr1'), theirs);
  assert.equal(await git(origin, 'for-each-ref', '--format=%(refname:short)', 'refs/heads/redeye'), 'redeye/pr1\nredeye/pr1-2');
});

test('push picks the first name that needs no force', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'redeye-git-'));
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 5 }));
  const seed = join(root, 'seed');
  const bundle = join(root, 'origin.bundle');
  await git(root, 'init', '-b', 'main', seed);
  const head = await commitFile(seed, 'a.txt', 'one\n');
  const foreign = await commitFile(seed, 'b.txt', 'two\n');
  await git(seed, 'bundle', 'create', bundle, '--all');

  // Only the remote is played, because a sandbox can keep git from talking to a local repository.
  let tips = {};
  let pushed = [];
  const play = async (program, args, options) => {
    if (args.includes('ls-remote')) {
      return args.filter((ref) => tips[ref]).map((ref) => `${tips[ref]}\t${ref}\n`).join('');
    }
    if (!args.includes('push')) return run(program, args, options);
    pushed.push(args.slice(args.indexOf('push')));
    return '';
  };
  const repo = createGit({ repo: bundle, workDir: join(root, 'work'), run: play });
  await repo.sync();
  const dir = await repo.checkout('pr1', head);
  await writeFile(join(dir, 'a.txt'), 'fixed\n');
  const sha = await repo.commit(dir, 'fix');
  const unknown = 'f'.repeat(40);
  const nameOf = (number) => (number === 1 ? 'redeye/pr1' : `redeye/pr1-${number}`);
  const take = (...taken) => {
    tips = Object.fromEntries(taken.map((tip, index) => [`refs/heads/${nameOf(index + 1)}`, tip]).filter(([, tip]) => tip));
    pushed = [];
  };

  for (const [title, taken, used, expected, isPushed] of [
    ['no branch', [], 1, 1, true],
    ['an ancestor', [head], 1, 1, true],
    ['this very commit', [sha], 1, 1, false],
    ['a foreign commit', [foreign], 1, 2, true],
    ['a commit that was never fetched', [unknown], 1, 2, true],
    ['two taken names', [foreign, unknown], 1, 3, true],
    ['a push that was cut off', [foreign, sha], 1, 2, false],
    ['a push that was cut off, and an older branch that is gone', [null, sha], 1, 2, false],
    ['a second attempt', [foreign, head], 2, 2, true],
    ['a second attempt when the first name is free again', [null, head], 2, 2, true],
    ['the ninth name', new Array(8).fill(foreign), 1, 9, true],
  ]) {
    take(...taken);
    assert.equal(await repo.push(dir, sha, 'redeye/pr1', nameOf(used)), nameOf(expected), title);
    const push = ['push', '--no-follow-tags', 'origin', `${sha}:refs/heads/${nameOf(expected)}`];
    assert.deepEqual(pushed, isPushed ? [push] : [], title);
  }

  take(...new Array(9).fill(foreign));
  await assert.rejects(repo.push(dir, sha, 'redeye/pr1'), /all 9 branches from redeye\/pr1 to redeye\/pr1-9 have other commits/);
  await assert.rejects(repo.push(dir, sha, 'redeye/pr1', 'main'), /invalid branch/);
  assert.deepEqual(pushed, []);
});

test('remove deletes the worktree and tolerates a missing one', async (t) => {
  const { workDir, repo, head } = await fixture(t);
  const dir = await repo.checkout('pr1', head);
  await repo.remove('pr1');
  await repo.remove('pr1');
  assert.equal(existsSync(dir), false);
  assert.equal(existsSync(join(workDir, 'mirror', 'worktrees', 'pr1')), false);
});
