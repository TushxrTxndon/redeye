import { copyFileSync, cpSync, existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { run } from '../src/exec.mjs';
import { resolveCommand } from '../src/tirion.mjs';
import { pathsOf, writePlan } from './folder.mjs';
import { writeGithub } from './github.mjs';

const REPO = 'sample/app';
const AUTHOR = 'sample-author';
const BRANCH = 'prices-with-tax';
const NUMBER = 7;
const JUNIT = '.redeye-junit.xml';
const TIRION = fileURLToPath(new URL('tirion.mjs', import.meta.url));
// A drill stopped by hand may be picked up days later, and a shift that is over is not resumed.
const HOURS = 168;

export const SOURCE = join('src', 'cart.mjs');
export const SOUND = 'export const total = (prices) => prices.reduce((sum, price) => sum + price, 0);';
/** Without a start value `reduce` throws on an empty cart. */
export const BROKEN = 'export const total = (prices) => prices.reduce((sum, price) => sum + price);';

const WITH_TAX = 'export const withTax = (price, percent) => price + (price * percent) / 100;';
const TESTS = `import assert from 'node:assert/strict';
import { test } from 'node:test';
import { total } from '../src/cart.mjs';

test('adds up the prices', () => assert.equal(total([2, 3]), 5));
test('an empty cart costs nothing', () => assert.equal(total([]), 0));
`;

const SETTINGS = [
  'user.name=sample-author', 'user.email=author@sample.invalid', 'commit.gpgsign=false', 'core.autocrlf=false',
  'core.hooksPath=/dev/null', 'gc.auto=0',
].flatMap((setting) => ['-c', setting]);

/** By its full path, so that no folder can offer a git of its own. */
export const git = async (args) => (await run(resolveCommand('git', process.env), [...SETTINGS, ...args])).trim();

function write(folder, files) {
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(join(folder, name, '..'), { recursive: true });
    writeFileSync(join(folder, name), text);
  }
}

async function commit(folder, message) {
  await git(['-C', folder, 'add', '-A']);
  await git(['-C', folder, 'commit', '-m', message]);
  return git(['-C', folder, 'rev-parse', 'HEAD']);
}

/** A repository with a green main branch and one pull request that breaks a test. */
async function createRepository(root, origin) {
  const desk = join(root, 'author');
  await git(['init', '-b', 'main', desk]);
  write(desk, {
    'package.json': '{ "name": "sample", "private": true, "type": "module" }\n',
    [SOURCE]: `${SOUND}\n`,
    [join('test', 'cart.test.mjs')]: TESTS,
  });
  await commit(desk, 'A cart that adds up');
  await git(['-C', desk, 'checkout', '-b', BRANCH]);
  write(desk, { [SOURCE]: `${BROKEN}\n${WITH_TAX}\n` });
  const sha = await commit(desk, 'Show prices with tax');
  await git(['clone', '--bare', desk, origin]);
  await git([`--git-dir=${origin}`, 'update-ref', `refs/pull/${NUMBER}/head`, sha]);
  rmSync(desk, { recursive: true, force: true, maxRetries: 5 });
  return sha;
}

const configOf = ({ tirion }) => ({
  target: {
    // Both a name GitHub would accept and a path from the flight's folder, which is what git clones.
    repo: REPO,
    base: 'main',
    test: [process.execPath, '--test', '--test-reporter=junit', `--test-reporter-destination=${JUNIT}`],
    junit: JUNIT,
    sandbox: 'host',
    trustedAuthors: [AUTHOR],
  },
  sonar: { project: 'sample_app', host: 'https://sonarqube.invalid' },
  hours: HOURS,
  publish: true,
  tirion: { command: tirion },
  stateDir: 'state',
  workDir: 'work',
  runsDir: 'runs',
});

async function createSample(root) {
  const { origin } = pathsOf(root);
  const sha = await createRepository(root, origin);
  writeGithub(root, {
    prs: [{
      number: NUMBER, title: 'Show prices with tax', author: AUTHOR, headRefName: BRANCH, headRefOid: sha, baseRefName: 'main',
      state: 'OPEN', body: '', checks: [{ name: 'unit tests', status: 'COMPLETED', conclusion: 'FAILURE' }],
    }],
    comments: [],
  });
}

/** Making the sample takes a dozen calls of git, so the flights of one drill copy it from `folder`. */
async function copySample(folder, root) {
  const original = join(folder, 'original');
  if (!existsSync(original)) await createSample(original);
  const [from, to] = [pathsOf(original), pathsOf(root)];
  cpSync(from.origin, to.origin, { recursive: true });
  copyFileSync(from.github, to.github);
}

/** Creates the folder `name` in the folder of the drill, with all that one flight needs. Resolves to its path. */
export async function prepare(folder, name, { realTirion = false } = {}) {
  const root = join(folder, name);
  const { config } = pathsOf(root);
  mkdirSync(root);
  await copySample(folder, root);
  // The stand-in does not read `root`. It is there so that the drill can tell its own processes by their command line.
  const tirion = realTirion ? ['tirion'] : [process.execPath, TIRION, root];
  writeFileSync(config, `${JSON.stringify(configOf({ tirion }), null, 2)}\n`);
  writePlan(root);
  return root;
}
