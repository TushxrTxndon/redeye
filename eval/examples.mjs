import { createHash, randomBytes } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { isDeepStrictEqual, parseArgs } from 'node:util';
import { clean, escapeMarkdown, short, stamp } from '../blackbox/text.mjs';
import { run } from '../src/exec.mjs';
import { readJson, writeAtomic } from '../src/files.mjs';
import { createGit } from '../src/git.mjs';
import { createScrub } from '../src/scrub.mjs';

const PAGE = 'docs/EXAMPLES.md';
const RECEIPTS = 'docs/receipts';
const COMMITS = ['base', 'original', 'repair'];
const TIMEOUT_MS = 120_000;
const ANSWERED = 0;
const UNFINISHED = 1;
const MISUSED = 2;

const NAME = /^[a-z0-9-]+$/i;
const RECEIPT = /^examples-([a-z0-9-]+)\.json$/i;
const SHA = /^[0-9a-f]{40}$/;
const REPO = /^\w[\w.-]*\/\w[\w.-]*$/;
const IMAGE = /^\w[\w./:@-]*$/;
const MODULE = /^[a-z_]\w*$/i;

const USAGE = `Usage: node eval/examples.mjs [name] [--write]
  Runs eval/examples/<name>.json on the three commits it names and saves ${RECEIPTS}/examples-<name>.json.
  Without a name it runs nothing and prints the page from the saved receipts.
  --write   write the page to ${PAGE}`;

/** The command line, or null when it makes no sense. */
export function parseArguments(argv) {
  try {
    const { values, positionals } = parseArgs({ args: argv, options: { write: { type: 'boolean' } }, allowPositionals: true });
    const [name = null] = positionals;
    if (positionals.length > 1 || (name !== null && !NAME.test(name))) return null;
    return { name, write: values.write === true };
  } catch {
    return null;
  }
}

const isText = (value) => typeof value === 'string' && value !== '';
const isNumber = (value) => Number.isInteger(value) && value > 0;
const fits = (pattern, value) => isText(value) && pattern.test(value);

function checkExamples(examples) {
  if (!Array.isArray(examples) || examples.length === 0) return ['examples must be a list that is not empty'];
  const ids = new Set(examples.map(({ id }) => id));
  return [
    [ids.size === examples.length && examples.every(({ id }) => fits(NAME, id)), 'the ids must differ and have only letters, digits and hyphens'],
    [examples.every(({ say, code }) => isText(say) && isText(code)), 'every example needs say and code'],
    [examples.every(({ expect, open }) => (open === true ? expect === undefined : typeof expect === 'string')), 'every example needs either expect, a text, or open: true'],
  ].filter(([isRight]) => !isRight).map(([, what]) => what);
}

/** Returns the file, or throws with everything that is wrong with it. */
export function checkForm(file) {
  const problems = [
    [isText(file.title), 'title must be a text'],
    [isText(file.source), 'source must be a text'],
    [fits(REPO, file.repo), 'repo must be owner/name'],
    [isNumber(file.pull), 'pull must be a number'],
    [isNumber(file.draft), 'draft must be a number'],
    [file.base === null || fits(SHA, file.base), 'base must be a full commit or null'],
    [fits(SHA, file.original), 'original must be a full commit'],
    [fits(SHA, file.repair), 'repair must be a full commit'],
    [fits(IMAGE, file.image), 'image must be the name of an image'],
    [fits(MODULE, file.import), 'import must be the name of a module'],
  ].filter(([isRight]) => !isRight).map(([, what]) => what);
  const all = [...problems, ...checkExamples(file.examples)];
  if (all.length > 0) throw new Error(all.join('; '));
  return file;
}

function readExamples(folder, name) {
  const shown = `eval/examples/${name}.json`;
  const path = join(folder, shown);
  const file = readJson(path, null);
  if (file === null) throw new Error(`there is no ${shown}`);
  try {
    checkForm(file);
  } catch (error) {
    throw new Error(`${shown}: ${error.message}`, { cause: error });
  }
  return { ...file, shown, sha256: createHash('sha256').update(readFileSync(path)).digest('hex') };
}

const isSteady = ([first, second]) => first !== null && isDeepStrictEqual(first, second);

/** `answers` has for each commit what its two runs said: { value }, { error } or null. A base that was not run is null. */
export function judge({ expect, open = false, answers }) {
  if (!Object.values(answers).every((pair) => pair === null || isSteady(pair))) return 'inconclusive';
  if (open) return 'open';
  const [before, after] = [answers.original, answers.repair].map(([answer]) => answer.value === expect);
  if (before) return after ? 'unchanged' : 'regressed';
  return after ? 'fixed' : 'still wrong';
}

/** Maps each id to its answer. Only a line with this run's marker is one, and an id that comes twice has none. */
function readAnswers(out, marker) {
  const lead = `${marker} `;
  const said = out.split('\n').filter((line) => line.startsWith(lead)).map((line) => JSON.parse(line.slice(lead.length)));
  const once = said.filter(({ id }) => said.filter((other) => other.id === id).length === 1);
  return new Map(once.map(({ id, value, error }) => [id, value === undefined ? { error } : { value }]));
}

function dockerArgs({ container, dir, evalDir, image, name }) {
  return [
    'run', '--rm', '--init', '-i', '--network', 'none', '--memory', '1g', '--cpus', '1', '--pids-limit', '256',
    '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges', '--name', container,
    '-v', `${dir}:/deps/work:ro`, '-v', `${evalDir}:/deps/eval:ro`, '-w', '/deps/work',
    image, 'python', '-I', '-B', '-X', 'utf8', '/deps/eval/examples.py', `${name}.json`,
  ];
}

/** Resolves to the answers of the three commits, each a pair of maps. A run that failed is an empty map. */
async function askCommits({ file, name, folder, image, run: runProgram, complain }) {
  // A mirror holds one repository, so each has a folder of its own.
  const git = createGit({ repo: file.repo, workDir: join(folder, '.work', 'examples', ...file.repo.split('/')), run: runProgram });

  async function askOnce(commit, dir) {
    const container = `redeye-examples-${randomBytes(6).toString('hex')}`;
    const marker = randomBytes(16).toString('hex');
    const args = dockerArgs({ container, dir, evalDir: join(folder, 'eval'), image, name });
    try {
      return readAnswers(await runProgram('docker', args, { input: `${marker}\n`, timeoutMs: TIMEOUT_MS }), marker);
    } catch (error) {
      // Killing the docker client leaves the container running.
      if (typeof error.code !== 'number') await runProgram('docker', ['rm', '-f', container]).catch(() => {});
      complain(`${commit}: ${error.message}`);
      return new Map();
    }
  }

  async function askTwice(commit) {
    const dir = await git.checkout(commit, file[commit]);
    try {
      return [await askOnce(commit, dir), await askOnce(commit, dir)];
    } finally {
      // What stays is removed by the next checkout.
      await git.remove(commit).catch(() => {});
    }
  }

  await git.sync();
  const answers = {};
  for (const commit of COMMITS) answers[commit] = file[commit] === null ? null : await askTwice(commit);
  return answers;
}

/** Runs one file and resolves to its receipt. */
async function examine({ name, folder, run: runProgram, now, complain }) {
  const file = readExamples(folder, name);
  const image = (await runProgram('docker', ['image', 'inspect', '--format', '{{.Id}}', file.image])).trim();
  const said = await askCommits({ file, name, folder, image, run: runProgram, complain });
  const scrub = createScrub({ root: folder });
  const examples = file.examples.map(({ id, expect = null, open }) => {
    const pairs = COMMITS.map((commit) => [commit, said[commit]?.map((answers) => scrub(answers.get(id) ?? null)) ?? null]);
    const example = { id, expect, ...(open && { open }), answers: Object.fromEntries(pairs) };
    return { ...example, verdict: judge(example) };
  });
  const { shown, sha256, repo, pull, draft, base, original, repair } = file;
  return { file: shown, sha256, repo, pull, draft, base, original, repair, image, checkedAt: new Date(now()).toISOString(), examples };
}

/** Works every verdict out again from the answers beside it, so that one changed by hand is noticed. */
function checkReceipt(receipt, file) {
  if (receipt.sha256 !== file.sha256) throw new Error(`${file.shown} has changed since its receipt was saved: run it again`);
  const wrong = receipt.examples.find((example) => judge(example) !== example.verdict);
  if (wrong) throw new Error(`the verdict of ${wrong.id} in the receipt of ${file.shown} does not follow from its answers`);
  return { receipt, file };
}

function readReceipts(folder) {
  const dir = join(folder, RECEIPTS);
  const names = (existsSync(dir) ? readdirSync(dir) : []).map((entry) => RECEIPT.exec(entry)?.[1]).filter(Boolean);
  if (names.length === 0) throw new Error('there is no receipt yet: run "npm run examples -- <name>" first');
  return names
    .toSorted((a, b) => a.localeCompare(b, 'en', { numeric: true }))
    .map((name) => checkReceipt(readJson(join(dir, `examples-${name}.json`), null), readExamples(folder, name)));
}

const be = (number, one, many) => (number === 1 ? one : many);

/** How many examples have each verdict. An open one counts only as open. */
export function countVerdicts(examples) {
  const total = (verdict) => examples.filter((example) => example.verdict === verdict && !example.open).length;
  const [fixed, stillWrong, unchanged, regressed, inconclusive] = ['fixed', 'still wrong', 'unchanged', 'regressed', 'inconclusive'].map(total);
  return { fixed, stillWrong, unchanged, regressed, inconclusive, open: examples.filter(({ open }) => open).length };
}

function countsOf(examples) {
  const { fixed, stillWrong, unchanged, regressed, inconclusive } = countVerdicts(examples);
  const wrong = fixed + stillWrong;
  const parts = [];
  if (wrong > 0) {
    parts.push(`${fixed} of ${wrong} ${be(wrong, 'example that was', 'examples that were')} wrong ${be(fixed, 'is', 'are')} right after the repair`);
  } else if (inconclusive === 0) {
    parts.push('No example was wrong before the repair');
  }
  parts.push(`${unchanged} that ${be(unchanged, 'was', 'were')} right stayed right`);
  if (regressed > 0) parts.push(`${regressed} that ${be(regressed, 'was', 'were')} right ${be(regressed, 'is', 'are')} wrong after the repair`);
  if (inconclusive > 0) parts.push(`${inconclusive} inconclusive`);
  return `${parts.join('; ')}.`;
}

const LABELS = { unchanged: 'unchanged, right before and after', open: "open, the author's wish is not clear" };

// Our own words are in italics. A target cannot write those, because its stars are escaped.
function showAnswer(answer) {
  if (answer === null) return '*no answer*';
  if (answer.value === undefined) return `*error:* ${escapeMarkdown(answer.error)}`;
  return escapeMarkdown(answer.value) || '*empty*';
}

function showPair(pair) {
  if (pair === null) return 'not checked';
  return isSteady(pair) ? showAnswer(pair[0]) : pair.map(showAnswer).join(', then ');
}

const row = (cells) => `| ${cells.join(' | ')} |`;

function renderFile({ receipt, file }) {
  const link = (number) => `[#${number}](https://github.com/${file.repo}/pull/${number})`;
  const says = new Map(file.examples.map(({ id, say }) => [id, say]));
  const rows = receipt.examples.map(({ id, expect, open, answers, verdict }) => row([
    escapeMarkdown(says.get(id)), open ? 'open' : showAnswer({ value: expect }),
    ...COMMITS.map((commit) => showPair(answers[commit])), LABELS[verdict] ?? verdict,
  ]));
  const commits = [['base', file.base], ["author's commit", file.original], ['repair', file.repair]]
    .map(([what, sha]) => `${what} ${sha === null ? 'not checked' : `\`${short(sha)}\``}`);
  // In pieces, because escapeMarkdown cuts a long text.
  const source = file.source.split(' ').map(escapeMarkdown).join(' ');
  return `## ${escapeMarkdown(file.title)}: ${link(file.pull)}, repaired in draft ${link(file.draft)}

${countsOf(receipt.examples)}

Where the expected values come from: ${source}

Checked on ${stamp(Date.parse(receipt.checkedAt))}: ${commits.join(', ')}. [The receipt](${file.shown.replace('eval/examples/', 'receipts/examples-')}) has every answer.

${[row(['Example', 'Expected', 'Base', "Author's commit", 'After the repair', 'Verdict']), row(new Array(6).fill('---')), ...rows].join('\n')}`;
}

/** The whole page. Every number in it is counted here from the receipts. */
function render(saved) {
  return `# Examples: did a repair change the right behaviour?

Written by \`npm run examples -- <name> --write\`. Do not edit it by hand.

That all old tests pass says nothing about behaviour that no test covers. So we wrote a few examples and ran each of them twice
on the exact commits, in a container without a network. We had read the repairs by then. The expected values do not come from
them, but from the sources named below, so you can check them without us.

${saved.map(renderFile).join('\n\n')}

## What this does not show

- A few examples are no proof that a repair is right.
- The examples were written by us, not by the project.
- The night's own record is not changed by this check.`;
}

/** Resolves to the exit code: 0 answered, 1 inconclusive or could not run, 2 wrong arguments. `options` replaces the outside world in tests. */
export async function main(argv, options = {}) {
  const { folder: root = process.cwd(), run: runProgram = run, now = Date.now, print = console.log, warn = console.warn } = options;
  const wanted = parseArguments(argv);
  if (!wanted) {
    warn(USAGE);
    return MISUSED;
  }
  const { name, write } = wanted;
  const folder = resolve(root);
  const complain = (message) => warn(clean(`examples: ${createScrub({ root: folder })(message)}`));
  const codeOf = (receipts) => (receipts.some(({ examples }) => examples.some(({ verdict }) => verdict === 'inconclusive')) ? UNFINISHED : ANSWERED);

  function publish() {
    const saved = readReceipts(folder);
    const page = render(saved);
    if (write) writeAtomic(join(folder, PAGE), `${page}\n`);
    print(write ? `Written to ${PAGE}` : page);
    return codeOf(saved.map(({ receipt }) => receipt));
  }

  try {
    if (name === null) return publish();
    const receipt = await examine({ name, folder, run: runProgram, now, complain });
    const path = `${RECEIPTS}/examples-${name}.json`;
    writeAtomic(join(folder, path), `${JSON.stringify(receipt, null, 2)}\n`);
    print(`${countsOf(receipt.examples)} Saved in ${path}`);
    if (write) publish();
    return codeOf([receipt]);
  } catch (error) {
    complain(error.message);
    return UNFINISHED;
  }
}

if (import.meta.main ?? process.argv[1] === join(import.meta.dirname, 'examples.mjs')) {
  process.exitCode = await main(process.argv.slice(2));
}
