import { existsSync } from 'node:fs';
import { mkdir, readdir, rename, rm } from 'node:fs/promises';
import { basename, join, resolve } from 'node:path';

const NAME = /^[a-z0-9-]+$/;
const SHA = /^[0-9a-f]{40}$/;
const BRANCH = /^redeye\/[\w./-]+$/;
const HEADS = 'refs/heads/';
const SLUG = /^[\w.-]+\/[\w.-]+$/;
// Also for local work: checking out a big tree under a virus scanner takes minutes.
const TIMEOUT_MS = 600_000;
const MAX_BRANCHES = 9;

// Overrides on every call: no hooks, no helper programs, stable diff output.
const CONFIG = [
  'core.symlinks=false',
  'core.longpaths=true',
  'core.autocrlf=false',
  'core.hooksPath=/dev/null',
  'core.fsmonitor=false',
  'core.quotepath=false',
  'diff.noprefix=false',
  'diff.mnemonicprefix=false',
  'commit.gpgsign=false',
  // Upkeep left running in the background would hold locks that sync() takes for stale.
  'gc.autoDetach=false',
  'maintenance.autoDetach=false',
  'user.name=redeye',
  'user.email=redeye@redeye.invalid',
].flatMap((setting) => ['-c', setting]);

function check(pattern, value, what) {
  if (!pattern.test(value)) throw new Error(`invalid ${what}: ${value}`);
  return value;
}

/** `base` and the same with a number. The name that the flight has used already comes first. */
function branchNames(base, used) {
  const numbered = Array.from({ length: MAX_BRANCHES - 1 }, (_, index) => `${base}-${index + 2}`);
  return [...new Set([used, base, ...numbered])];
}

/**
 * The branch that takes `sha` without force: the one that is there already, or else the first that does not exist or whose
 * tip `sha` contains. An earlier night can have left the others. `tips` maps the branches on the remote to their commits.
 */
export async function chooseBranch({ sha, base, used = base, tips, contains }) {
  const names = branchNames(base, used);
  const pushed = names.find((name) => tips.get(name) === sha);
  if (pushed) return pushed;
  for (const name of names) {
    if (!tips.has(name) || await contains(tips.get(name))) return name;
  }
  throw new Error(`all ${MAX_BRANCHES} branches from ${base} to ${base}-${MAX_BRANCHES} have other commits, and Redeye never forces a push`);
}

export function createGit({ repo, workDir, run }) {
  const root = resolve(workDir);
  const mirror = join(root, 'mirror');
  const trees = join(root, 'trees');
  // `repo` is owner/name on GitHub, or any other URL or path git can clone.
  const url = SLUG.test(repo) && !existsSync(repo) ? `https://github.com/${repo}.git` : repo;

  const git = (args, options) =>
    run('git', [...CONFIG, ...args], { env: { ...process.env, GIT_TERMINAL_PROMPT: '0' }, timeoutMs: TIMEOUT_MS, ...options });
  const inMirror = (args, options) => git([`--git-dir=${mirror}`, ...args], options);
  const adminDir = (name) => join(mirror, 'worktrees', check(NAME, name, 'worktree name'));

  // PR code can rewrite the worktree's .git file, so the git dir is derived here and never read from it.
  // It is not the working directory either: Windows looks for git.exe there first.
  function inTree(dir, args) {
    const name = basename(dir);
    return git([`--git-dir=${adminDir(name)}`, `--work-tree=${join(trees, name)}`, ...args]);
  }

  /** Whether `tip` is `sha` or an ancestor of it. The mirror may not know `tip`, when a person pushed it. */
  async function contains(sha, tip) {
    const found = await inMirror(['cat-file', '--batch-check'], { input: `${tip}\n` });
    if (found.trim().endsWith(' missing')) return false;
    try {
      await inMirror(['merge-base', '--is-ancestor', tip, sha]);
      return true;
    } catch (error) {
      if (error.code === 1) return false;
      throw error;
    }
  }

  /** The commit of each of these branches that exists on the remote. */
  async function remoteTips(names) {
    const out = await inMirror(['ls-remote', 'origin', ...names.map((name) => `${HEADS}${name}`)]);
    const rows = out.split('\n').filter(Boolean).map((line) => line.split('\t'));
    return new Map(rows.map(([tip, ref]) => [ref.replace(HEADS, ''), tip]));
  }

  // Cloned aside and renamed, so an interrupted clone is never mistaken for the mirror.
  async function clone() {
    const partial = `${mirror}.partial`;
    await rm(partial, { recursive: true, force: true });
    await mkdir(root, { recursive: true });
    await git(['clone', '--bare', url, partial]);
    for (const spec of ['+refs/heads/*:refs/heads/*', '+refs/pull/*/head:refs/pull/*/head']) {
      await git([`--git-dir=${partial}`, 'config', '--add', 'remote.origin.fetch', spec]);
    }
    await rename(partial, mirror);
  }

  // Only one Redeye uses this mirror, so a lock found before a fetch was left by a git that was killed.
  async function clearLocks() {
    const top = await readdir(mirror, { withFileTypes: true });
    const refs = await readdir(join(mirror, 'refs'), { withFileTypes: true, recursive: true });
    const locks = [...top, ...refs].filter((entry) => entry.isFile() && entry.name.endsWith('.lock'));
    // Not named like a lock, but git will not delete a branch while it exists. Only here: a branch may have this name.
    await rm(join(mirror, 'packed-refs.new'), { force: true });
    await Promise.all(locks.map(({ parentPath, name }) => rm(join(parentPath, name), { force: true })));
  }

  // `worktree prune` skips a worktree that was locked when its creation was cut off, so its records go by hand.
  async function remove(name) {
    const records = adminDir(name);
    await rm(join(trees, name), { recursive: true, force: true, maxRetries: 3 });
    await rm(records, { recursive: true, force: true, maxRetries: 3 });
  }

  return {
    async sync() {
      if (!existsSync(mirror)) await clone();
      await clearLocks();
      await inMirror(['fetch', '--prune', 'origin']);
    },

    async mergeBase(sha, baseBranch) {
      const out = await inMirror(['merge-base', check(SHA, sha, 'sha'), `refs/heads/${baseBranch}`]);
      return out.trim();
    },

    async checkout(name, sha) {
      check(SHA, sha, 'sha');
      await remove(name);
      const path = join(trees, name);
      await inMirror(['worktree', 'add', '--detach', path, sha]);
      return path;
    },

    async diff(dir) {
      await inTree(dir, ['add', '-A']);
      return inTree(dir, [
        'diff', '--cached', '--unified=0', '--no-color', '--no-ext-diff', '--no-textconv', 'HEAD',
      ]);
    },

    async changes(fromSha, toSha) {
      const range = [check(SHA, fromSha, 'sha'), check(SHA, toSha, 'sha')];
      const text = await inMirror(['diff', '--unified=3', '--no-color', '--no-ext-diff', '--no-textconv', ...range]);
      // Without rename detection a rename is a deletion and an addition, so both paths are listed.
      const names = await inMirror(['diff', '--name-only', '--no-renames', '-z', ...range]);
      return { text, paths: names.split('\0').filter(Boolean) };
    },

    async reset(dir) {
      // A git that was killed leaves its lock behind; nothing else works in this tree.
      await rm(join(adminDir(basename(dir)), 'index.lock'), { force: true });
      await inTree(dir, ['reset', '--hard', 'HEAD']);
      await inTree(dir, ['clean', '-ffdx']);
    },

    async commit(dir, message) {
      await inTree(dir, ['add', '-A']);
      const changed = await inTree(dir, ['diff', '--cached', '--name-only', 'HEAD']);
      if (!changed) return null;
      await inTree(dir, ['commit', '--author=redeye <redeye@redeye.invalid>', '-m', message]);
      return (await inTree(dir, ['rev-parse', 'HEAD'])).trim();
    },

    // Pushed from the mirror, which shares the worktree's objects; `dir` itself is not trusted.
    // Resolves to the branch that has `sha` now: `used`, `base`, or `base` with a number.
    async push(dir, sha, base, used = base) {
      check(SHA, sha, 'sha');
      for (const name of [base, used]) check(BRANCH, name, 'branch');
      const tips = await remoteTips(branchNames(base, used));
      const branch = await chooseBranch({ sha, base, used, tips, contains: (tip) => contains(sha, tip) });
      if (tips.get(branch) !== sha) await inMirror(['push', '--no-follow-tags', 'origin', `${sha}:${HEADS}${branch}`]);
      return branch;
    },

    remove,
  };
}
