// Flies a pull request to its end with the real clients of GitHub and git, and looks at every call they make.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { pathsOf } from '../drill/folder.mjs';
import { gh, readGithub, writeGithub } from '../drill/github.mjs';
import { BROKEN, git, SOUND, SOURCE } from '../drill/sample.mjs';
import { fetchSonar } from '../drill/sonar.mjs';
import { run } from '../src/exec.mjs';
import { createGit } from '../src/git.mjs';
import { createGithub } from '../src/github.mjs';
import { createSonar } from '../src/sonar.mjs';
import { configOf, createWorld, failing, passing, shift } from './fixtures/fake-world.mjs';

const SHA = 'a'.repeat(40);
const API = String.raw`api( --paginate| --slurp)*`;
const REPO = 'repos/acme/app';
// The whole command line has to match, so a flag that nobody thought of is refused too.
const ALLOWED = [
  /^pr list( --(repo|state|base|limit|json|head) \S+)+$/,
  /^pr view \d+( --(repo|json) \S+)+$/,
  /^pr create --repo acme\/app --draft --base main --head redeye\/[\w-]+ --title [^\n]+ --body-file -$/,
  new RegExp(`^${API} (user|${REPO}/[^ ]+)$`),
  new RegExp(`^api --method POST ${REPO}/issues/7/comments --input -$`),
  new RegExp(`^api --method PATCH ${REPO}/issues/comments/\\d+ --input -$`),
];
const PUSH = /^push --no-follow-tags origin [0-9a-f]{40}:refs\/heads\/redeye\/[\w-]+$/;
const PUSHES = ['push', 'send-pack'];

const pushIn = (args) => args.findIndex((arg) => PUSHES.includes(arg));

function isAllowed([program, ...args]) {
  if (program === 'gh') return ALLOWED.some((pattern) => pattern.test(args.join(' ')));
  return program === 'git' && (pushIn(args) === -1 || PUSH.test(args.slice(pushIn(args)).join(' ')));
}

/** A main branch and a pull request that breaks it, as a bundle: a sandbox can keep git from talking to a local repository. */
async function createSample(root, { flownBefore }) {
  const desk = join(root, 'desk');
  const bundle = join(root, 'origin.bundle');
  const commit = async (text) => {
    writeFileSync(join(desk, SOURCE), text);
    await git(['-C', desk, 'add', '-A']);
    await git(['-C', desk, 'commit', '-m', 'change']);
    return git(['-C', desk, 'rev-parse', 'HEAD']);
  };
  mkdirSync(join(desk, SOURCE, '..'), { recursive: true });
  await git(['init', '-b', 'main', desk]);
  await commit(`${SOUND}\n`);
  await git(['-C', desk, 'checkout', '-b', 'feature']);
  const sha = await commit(`${BROKEN}\nexport const free = 0;\n`);
  const checks = [{ name: 'unit tests', status: 'COMPLETED', conclusion: 'FAILURE' }];
  const prs = [{ number: 7, title: 'Free', author: 'dev', headRefName: 'feature', headRefOid: sha, baseRefName: 'main', state: 'OPEN', checks }];
  if (flownBefore) {
    const headRefName = `redeye/pr7-${sha.slice(0, 8)}`;
    await git(['-C', desk, 'checkout', '-b', headRefName]);
    const headRefOid = await commit(`${BROKEN}\nexport const refused = 0;\n`);
    prs.push({ number: 8, title: 'Old', author: 'redeye-drill', headRefName, headRefOid, baseRefName: 'main', state: 'OPEN', draft: true, checks });
  }
  await git(['-C', desk, 'bundle', 'create', bundle, '--all']);

  const { origin } = pathsOf(root);
  await git(['clone', '--bare', bundle, origin]);
  // So that a push has nothing to send but the name of the commit.
  writeFileSync(join(origin, 'objects', 'info', 'alternates'), `${join(root, 'work', 'mirror', 'objects').replaceAll('\\', '/')}\n`);
  writeGithub(root, { prs, comments: [] });
  return bundle;
}

/** The parts of a shift around the real clients, and every call that those make. */
async function createParts(root, options = {}) {
  const bundle = await createSample(root, options);
  const calls = [];
  const takePush = async (args) => {
    const [sha, ref] = args.at(-1).replace('+', '').split(':');
    return git([`--git-dir=${pathsOf(root).origin}`, 'update-ref', ref, sha]);
  };
  const record = async (program, args, options) => {
    calls.push([program, ...args]);
    if (program === 'gh') return gh(root, args, options?.input);
    return pushIn(args) === -1 ? run(program, args, options) : takePush(args);
  };
  const { target, workDir, sonar } = configOf(root);
  const { thinker } = createWorld(root).parts;
  const mechanic = {
    async repair({ dir }) {
      const file = join(dir, SOURCE);
      writeFileSync(file, readFileSync(file, 'utf8').replace(BROKEN, SOUND));
      return { state: 'completed', session: 's', seconds: 1, tokens: { input: 1, output: 1 } };
    },
    dispose: async () => {},
  };
  const parts = {
    github: createGithub({ repo: target.repo, base: target.base, run: record }),
    git: createGit({ repo: bundle, workDir, run: record }),
    sonar: createSonar({ ...sonar, fetch: (address) => fetchSonar(root, address) }),
    runTests: async (dir) => (readFileSync(join(dir, SOURCE), 'utf8').includes(BROKEN) ? failing('adds') : passing()),
    thinker,
    mechanic,
  };
  return { calls, parts };
}

test('a flight that lands merges nothing, approves nothing and pushes only to a branch of its own', async (t) => {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'redeye no merge ')));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 5 }));
  const { calls, parts } = await createParts(root);
  await shift(root, { parts });

  const { flights: [{ result }] } = JSON.parse(readFileSync(join(root, 'state', 'shift.json'), 'utf8'));
  assert.equal(result.status, 'landed', result.why);
  const { prs, comments } = readGithub(root);
  assert.deepEqual([prs.length, prs[1].state, prs[1].draft, comments.length], [2, 'OPEN', true, 1]);
  assert.deepEqual(calls.filter((call) => !isAllowed(call)), []);
  assert.equal(calls.filter(([program, ...args]) => program === 'git' && pushIn(args) !== -1).length, 1);
  for (const wanted of ['pr create', 'api --method']) assert.ok(calls.some((call) => call.join(' ').startsWith(`gh ${wanted}`)), wanted);
});

test('a pull request whose fix was refused in an earlier night lands on a branch with a number', async (t) => {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'redeye no merge ')));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 5 }));
  const { calls, parts } = await createParts(root, { flownBefore: true });
  const [, old] = readGithub(root).prs;
  await shift(root, { parts });

  const { flights } = JSON.parse(readFileSync(join(root, 'state', 'shift.json'), 'utf8'));
  assert.deepEqual(flights.map(({ result }) => [result.number, result.status]), [[7, 'landed']], 'our own red draft is no flight');
  const { prs } = readGithub(root);
  assert.deepEqual([prs.length, prs[1], prs[2].headRefName], [3, old, `${old.headRefName}-2`]);
  const tipOf = (branch) => git([`--git-dir=${pathsOf(root).origin}`, 'rev-parse', `refs/heads/${branch}`]);
  assert.equal(await tipOf(old.headRefName), old.headRefOid);
  assert.equal(await tipOf(prs[2].headRefName), flights[0].result.fix.sha);
  assert.deepEqual(calls.filter((call) => !isAllowed(call)), []);
});

test('a merge, an approval, a PR marked ready and a forced or foreign push would be noticed', () => {
  const ref = `${SHA}:refs/heads/redeye/pr7`;
  assert.ok(isAllowed(['git', '-c', 'a=b', 'push', '--no-follow-tags', 'origin', ref]));
  for (const call of [
    'gh pr merge 7', 'gh pr merge 7 --auto', 'gh pr review 7 --approve', 'gh pr ready 8', 'gh pr edit 8 --base x',
    'gh pr create --repo acme/app --base main --head redeye/x --title x --body-file -',
    `gh api --method PUT ${REPO}/pulls/7/merge --input -`, `gh api --method POST ${REPO}/pulls/7/reviews --input -`,
    `gh api ${REPO}/pulls/7/merge -X PUT`, 'gh api graphql -f query=x', 'gh api graphql',
    `git push --force origin ${ref}`, `git push -f origin ${ref}`, `git push --no-follow-tags origin +${ref}`,
    `git push --no-follow-tags origin ${ref} --force`, `git push --no-follow-tags origin ${SHA}:refs/heads/main`,
    `git send-pack --force origin ${ref}`,
  ]) assert.equal(isAllowed(call.split(' ')), false, call);
});

test('no source file names a command that merges, approves, marks ready or forces', () => {
  const folder = join(import.meta.dirname, '..', 'src');
  const forbidden = /['"`](?:merge|ready|--approve|APPROVE|--force[\w-]*|--mirror|--admin|--auto)['"`]|\/merge\b|mergePullRequest|markPullRequestReady/;
  for (const name of readdirSync(folder)) assert.doesNotMatch(readFileSync(join(folder, name), 'utf8'), forbidden, name);
});
