import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { checkForm, judge, main, parseArguments } from '../eval/examples.mjs';
import { resolveCommand } from '../src/tirion.mjs';

const ROOT = join(import.meta.dirname, '..');
const NOW = Date.UTC(2026, 11, 23, 9, 30);
const IMAGE_ID = `sha256:${'1f'.repeat(32)}`;
const SHAS = { base: 'a'.repeat(40), original: 'b'.repeat(40), repair: 'c'.repeat(40) };
const FILE = {
  title: 'Sums', repo: 'acme/app', pull: 7, draft: 9, ...SHAS, image: 'acme-checks', import: 'app', source: 'The manual of the project.',
  examples: [
    { id: 'sum', say: 'One and two', code: 'app.add(1, 2)', expect: '3' },
    { id: 'zero', say: 'Nothing and nothing', code: 'app.add(0, 0)', expect: '0' },
    { id: 'half', say: 'Halves', code: 'app.add(0.5, 1)', open: true },
  ],
};
const value = (text) => ({ value: text });
const ANSWERS = {
  base: { sum: { error: 'AttributeError: no add' }, zero: { error: 'AttributeError: no add' }, half: { error: 'AttributeError: no add' } },
  original: { sum: value('4'), zero: value('0'), half: value('1') },
  repair: { sum: value('3'), zero: value('0'), half: value('2') },
};
const linesOf = (marker, answers) => Object.entries(answers).map(([id, answer]) => `${marker} ${JSON.stringify({ id, ...answer })}\n`).join('');

/** A folder with one file of examples, and git and docker as stand-ins. `reply` gives what a container prints. */
function setUp(t, { file = FILE, reply = ({ marker, commit }) => linesOf(marker, ANSWERS[commit]), inspect = () => `${IMAGE_ID}\n` } = {}) {
  const folder = mkdtempSync(join(tmpdir(), 'redeye examples '));
  t.after(() => rmSync(folder, { recursive: true, force: true, maxRetries: 5 }));
  mkdirSync(join(folder, 'eval', 'examples'), { recursive: true });
  const source = join(folder, 'eval', 'examples', 'pr7.json');
  writeFileSync(source, JSON.stringify(file));
  const calls = { git: [], docker: [] };
  const turns = {};

  function git(args) {
    if (args.includes('clone')) mkdirSync(join(args.at(-1), 'refs'), { recursive: true });
    if (args.includes('worktree')) mkdirSync(args.at(-2), { recursive: true });
    return '';
  }
  function container(args, { input }) {
    const [, commit] = /[\\/](\w+):\/deps\/work:ro$/.exec(args.find((arg) => arg.endsWith(':/deps/work:ro')));
    turns[commit] = (turns[commit] ?? 0) + 1;
    return reply({ marker: input.trim(), commit, turn: turns[commit], folder });
  }
  const run = async (command, args, options = {}) => {
    calls[command].push({ args, options });
    if (command === 'git') return git(args);
    if (args[0] === 'image') return inspect();
    return args[0] === 'run' ? container(args, options) : '';
  };
  const said = [];
  const warned = [];
  const options = { folder, run, now: () => NOW, print: (text) => said.push(text), warn: (text) => warned.push(text) };
  const receipt = join(folder, 'docs', 'receipts', 'examples-pr7.json');
  return {
    folder, source, calls, said, warned, receipt, page: join(folder, 'docs', 'EXAMPLES.md'),
    start: (...argv) => main(argv, options),
    saved: () => JSON.parse(readFileSync(receipt, 'utf8')),
    verdicts: () => JSON.parse(readFileSync(receipt, 'utf8')).examples.map(({ verdict }) => verdict),
  };
}

const twice = (answer) => [answer, answer];

test('each verdict follows from the answers', () => {
  const [right, wrong, failed] = [value('3'), value('4'), { error: 'ValueError: no' }];
  for (const [original, repair, verdict] of [
    [twice(wrong), twice(right), 'fixed'],
    [twice(failed), twice(right), 'fixed'],
    [twice(right), twice(right), 'unchanged'],
    [twice(right), twice(wrong), 'regressed'],
    [twice(right), twice(failed), 'regressed'],
    [twice(wrong), twice(failed), 'still wrong'],
    [[wrong, right], twice(right), 'inconclusive'],
    [twice(wrong), [right, null], 'inconclusive'],
    [twice(null), twice(right), 'inconclusive'],
  ]) {
    assert.equal(judge({ expect: '3', answers: { base: null, original, repair } }), verdict, JSON.stringify([original, repair]));
    assert.equal(judge({ expect: '3', answers: { base: twice(failed), original, repair } }), verdict);
  }
  assert.equal(judge({ expect: '3', answers: { base: [right, wrong], original: twice(wrong), repair: twice(right) } }), 'inconclusive');
  assert.equal(judge({ expect: null, open: true, answers: { base: null, original: twice(right), repair: twice(wrong) } }), 'open');
  assert.equal(judge({ expect: null, open: true, answers: { base: null, original: twice(right), repair: [right, wrong] } }), 'inconclusive');
});

test('three commits are asked twice, and the receipt has every answer', async (t) => {
  const { start, calls, saved, source, page, said, folder } = setUp(t);
  assert.equal(await start('pr7'), 0);
  const { examples, ...facts } = saved();
  assert.deepEqual(facts, {
    file: 'eval/examples/pr7.json', sha256: createHash('sha256').update(readFileSync(source)).digest('hex'),
    repo: 'acme/app', pull: 7, draft: 9, ...SHAS, image: IMAGE_ID, checkedAt: '2026-12-23T09:30:00.000Z',
  });
  assert.deepEqual(examples.map(({ id, expect, verdict }) => [id, expect, verdict]), [['sum', '3', 'fixed'], ['zero', '0', 'unchanged'], ['half', null, 'open']]);
  assert.deepEqual(examples[0].answers, { base: twice(ANSWERS.base.sum), original: twice(value('4')), repair: twice(value('3')) });
  assert.match(said[0], /^1 of 1 example that was wrong is right after the repair; 1 that was right stayed right\. .*examples-pr7\.json/);
  assert.equal(existsSync(page), false);
  assert.deepEqual(readdirSync(folder).sort((a, b) => a.localeCompare(b)), ['.work', 'docs', 'eval'], 'nothing is written into runs');

  const added = calls.git.filter(({ args }) => args.includes('worktree')).map(({ args }) => args.at(-1));
  assert.deepEqual(added, Object.values(SHAS));
  assert.equal(calls.docker.filter(({ args }) => args[0] === 'run').length, 6);
  assert.ok(calls.git.find(({ args }) => args.includes('clone')).args.at(-1).startsWith(join(folder, '.work', 'examples')));
});

test('a container has no network, few rights, read-only mounts and nothing of our environment', async (t) => {
  const { start, calls, folder } = setUp(t);
  await start('pr7');
  const runs = calls.docker.filter(({ args }) => args[0] === 'run');
  const [{ args, options }] = runs;
  const name = args[args.indexOf('--name') + 1];
  assert.deepEqual(args, [
    'run', '--rm', '--init', '-i', '--network', 'none', '--memory', '1g', '--cpus', '1', '--pids-limit', '256',
    '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges', '--name', name,
    '-v', `${join(folder, '.work', 'examples', 'acme', 'app', 'trees', 'base')}:/deps/work:ro`, '-v', `${join(folder, 'eval')}:/deps/eval:ro`,
    '-w', '/deps/work', IMAGE_ID, 'python', '-I', '-B', '-X', 'utf8', '/deps/eval/examples.py', 'pr7.json',
  ]);
  assert.equal(options.timeoutMs, 120_000);
  assert.equal(new Set(runs.map((one) => one.options.input)).size, 6, 'every run has a marker of its own');
  assert.ok(runs.every((one) => !one.args.includes(one.options.input.trim())), 'the marker is not in the command line');
});

test('without a base only the two other commits are asked', async (t) => {
  const { start, calls, saved, page } = setUp(t, { file: { ...FILE, base: null } });
  assert.equal(await start('pr7', '--write'), 0);
  assert.equal(calls.docker.filter(({ args }) => args[0] === 'run').length, 4);
  assert.equal(saved().examples[0].answers.base, null);
  assert.match(readFileSync(page, 'utf8'), /\| One and two \| 3 \| not checked \| 4 \| 3 \| fixed \|/);
});

test('two runs that differ are inconclusive, and a regressed example is an answer', async (t) => {
  const differing = setUp(t, {
    reply: ({ marker, commit, turn }) => linesOf(marker, { ...ANSWERS[commit], ...(commit === 'repair' && { sum: value(String(turn)) }) }),
  });
  assert.equal(await differing.start('pr7', '--write'), 1);
  assert.deepEqual(differing.verdicts(), ['inconclusive', 'unchanged', 'open']);
  assert.match(readFileSync(differing.page, 'utf8'), /\| 1, then 2 \| inconclusive \|/);
  assert.match(differing.said[0], /1 inconclusive/);

  const worse = setUp(t, { reply: ({ marker, commit }) => linesOf(marker, { ...ANSWERS[commit], ...(commit === 'repair' && { zero: value('1') }) }) });
  assert.equal(await worse.start('pr7'), 0);
  assert.deepEqual(worse.verdicts(), ['fixed', 'regressed', 'open']);
  assert.match(worse.said[0], /0 that were right stayed right; 1 that was right is wrong after the repair/);
});

test('a container that fails gives no answer, and one that was cut off is removed', async (t) => {
  for (const [code, removed] of [[1, 0], ['ETIMEDOUT', 1]]) {
    const { start, calls, verdicts, warned } = setUp(t, {
      reply({ marker, commit, turn }) {
        const stdout = linesOf(marker, ANSWERS[commit]);
        if (commit === 'original' && turn === 2) throw Object.assign(new Error('docker\u001B[2J stopped'), { code, stdout });
        return stdout;
      },
    });
    assert.equal(await start('pr7'), 1);
    assert.deepEqual(verdicts(), ['inconclusive', 'inconclusive', 'inconclusive']);
    assert.deepEqual(warned, ['examples: original: docker stopped']);
    const removals = calls.docker.filter(({ args }) => args[0] === 'rm');
    assert.equal(removals.length, removed);
    const names = calls.docker.filter(({ args }) => args[0] === 'run').map(({ args }) => args[args.indexOf('--name') + 1]);
    assert.ok(removals.every(({ args }) => names.includes(args.at(-1))));
  }
});

test('what a target prints itself is no answer, and an answer that comes twice is none either', async (t) => {
  const fake = setUp(t, {
    reply: ({ marker, commit }) => `{"id":"sum","value":"3"}\n${linesOf('0'.repeat(32), { sum: value('3') })}x ${linesOf(marker, { sum: value('3') })}${linesOf(marker, ANSWERS[commit])}`,
  });
  assert.equal(await fake.start('pr7'), 0);
  assert.deepEqual(fake.saved().examples[0].answers.original, twice(value('4')));

  const double = setUp(t, { reply: ({ marker, commit }) => linesOf(marker, ANSWERS[commit]) + linesOf(marker, { sum: value('3') }) });
  assert.equal(await double.start('pr7'), 1);
  assert.deepEqual(double.verdicts(), ['inconclusive', 'unchanged', 'open']);
});

test('paths of this computer and secrets do not get into the receipt', async (t) => {
  const { start, saved } = setUp(t, {
    reply: ({ marker, commit, folder }) => linesOf(marker, { ...ANSWERS[commit], sum: value(`${folder}/app ghp_${'a'.repeat(20)}`) }),
  });
  assert.equal(await start('pr7'), 0);
  assert.deepEqual(saved().examples[0].answers.repair, twice(value('./app ***')));
});

test('without git, docker or the image nothing is saved', async (t) => {
  const { start, receipt, warned } = setUp(t, { inspect: () => { throw new Error('No such image: acme-checks'); } });
  assert.equal(await start('pr7', '--write'), 1);
  assert.match(warned[0], /No such image/);
  assert.equal(existsSync(receipt), false);
});

test('only a name is taken, never a path', async (t) => {
  assert.deepEqual(parseArguments([]), { name: null, write: false });
  assert.deepEqual(parseArguments(['pr48', '--write']), { name: 'pr48', write: true });
  const { start, calls, warned } = setUp(t);
  for (const args of [['../pr7'], ['examples/pr7'], [String.raw`..\pr7`], ['pr7.json'], [''], ['pr7\n'], ['pr7', 'pr8'], ['--nope'], ['pr7', '--write=x']]) {
    assert.equal(await start(...args), 2, JSON.stringify(args));
  }
  assert.match(warned[0], /^Usage/);
  assert.deepEqual(calls, { git: [], docker: [] });
  assert.equal(await start('pr8'), 1);
  assert.match(warned.at(-1), /there is no eval\/examples\/pr8\.json/);
});

test('our own files are in the form, and a file that is not says why', () => {
  for (const name of ['pr5', 'pr48']) checkForm(JSON.parse(readFileSync(join(ROOT, 'eval', 'examples', `${name}.json`), 'utf8')));
  const [first] = FILE.examples;
  for (const [change, what] of [
    [{ repo: '../app' }, /repo/], [{ pull: '7' }, /pull/], [{ draft: 0 }, /draft/], [{ original: 'main' }, /original/], [{ repair: null }, /repair/],
    [{ base: 'x' }, /base/], [{ image: '--privileged' }, /image/], [{ import: 'os; x' }, /import/], [{ title: '' }, /title/], [{ source: 1 }, /source/],
    [{ examples: [] }, /examples/], [{ examples: [first, first] }, /ids/], [{ examples: [{ ...first, id: 'a b' }] }, /ids/],
    [{ examples: [{ ...first, expect: 3 }] }, /expect/], [{ examples: [{ ...first, open: true }] }, /expect/], [{ examples: [{ ...first, code: '' }] }, /code/],
  ]) assert.throws(() => checkForm({ ...FILE, ...change }), what, JSON.stringify(change));
});

test('the page is made from the saved receipts, without running anything', async (t) => {
  const { start, said, page, calls } = setUp(t);
  await start('pr7', '--write');
  const text = readFileSync(page, 'utf8');
  const before = calls.docker.length + calls.git.length;
  assert.equal(await start(), 0);
  assert.equal(`${said.at(-1)}\n`, text);
  assert.equal(calls.docker.length + calls.git.length, before);

  assert.match(text, /^## Sums: \[#7\]\(https:\/\/github\.com\/acme\/app\/pull\/7\), repaired in draft \[#9\]\(https:\/\/github\.com\/acme\/app\/pull\/9\)$/m);
  assert.match(text, /^1 of 1 example that was wrong is right after the repair; 1 that was right stayed right\.$/m);
  assert.match(text, /The manual of the project\./);
  assert.match(text, /Checked on 2026-12-23 09:30:00 UTC/);
  assert.match(text, /^\| Example \| Expected \| Base \| Author's commit \| After the repair \| Verdict \|$/m);
  assert.match(text, /^\| One and two \| 3 \| \*error:\* AttributeError: no add \| 4 \| 3 \| fixed \|$/m);
  assert.match(text, /\| 0 \| 0 \| unchanged, right before and after \|$/m);
  assert.match(text, /^\| Halves \| open \| .* \| 1 \| 2 \| open, the author's wish is not clear \|$/m);
  assert.match(text, /no proof[^]*written by us[^]*record is not changed/);
});

test('what a target says is escaped on the page', async (t) => {
  const { start, page } = setUp(t, {
    reply: ({ marker, commit }) => linesOf(marker, { ...ANSWERS[commit], sum: value('a | <img> @dev\n## [x](y)'), zero: value('') }),
  });
  assert.equal(await start('pr7', '--write'), 0);
  const text = readFileSync(page, 'utf8');
  assert.ok(text.includes(String.raw`| a \| &lt;img> @${'\u200B'}dev #${'\u200B'}#${'\u200B'} \[x\](y) |`), text);
  assert.match(text, /\| \*empty\* \|/);
  assert.match(text, /^0 of 2 examples that were wrong are right after the repair; 0 that were right stayed right\.$/m);
});

test('that nothing was wrong is said only when every example has an answer', async (t) => {
  const fine = setUp(t, { reply: ({ marker }) => linesOf(marker, ANSWERS.repair) });
  assert.equal(await fine.start('pr7'), 0);
  assert.match(fine.said[0], /^No example was wrong before the repair; 2 that were right stayed right\. /);

  const silent = setUp(t, { reply: () => '' });
  assert.equal(await silent.start('pr7'), 1);
  assert.match(silent.said[0], /^0 that were right stayed right; 2 inconclusive\. /);
});

test('no receipt, one of an older file and one that was changed by hand are errors', async (t) => {
  const { start, warned, saved, receipt, source, page } = setUp(t);
  assert.equal(await start(), 1);
  assert.match(warned.at(-1), /no receipt/);
  await start('pr7');
  const good = saved();
  writeFileSync(receipt, JSON.stringify({ ...good, examples: good.examples.map((one) => ({ ...one, verdict: 'fixed' })) }));
  assert.equal(await start('--write'), 1);
  assert.match(warned.at(-1), /does not follow/);
  writeFileSync(receipt, JSON.stringify(good));
  writeFileSync(source, JSON.stringify({ ...FILE, title: 'Other' }));
  assert.equal(await start('--write'), 1);
  assert.match(warned.at(-1), /has changed since/);
  assert.equal(existsSync(page), false);
});

test('a saved receipt with an inconclusive example keeps the exit code', async (t) => {
  const { start } = setUp(t, { reply: ({ marker, turn }) => linesOf(marker, { sum: value(String(turn)) }) });
  assert.equal(await start('pr7'), 1);
  assert.equal(await start(), 1);
});

function findPython() {
  for (const name of ['python3', 'python']) {
    try {
      const program = resolveCommand(name, process.env);
      const { status, stdout } = spawnSync(program, ['-c', 'import sys; print(sys.version_info >= (3, 9))'], { encoding: 'utf8' });
      if (status === 0 && stdout.trim() === 'True') return program;
    } catch {
      // Not on PATH under this name.
    }
  }
  return null;
}

const python = findPython();
const FAKE_ANSWER = '{"id": "same-zone", "value": "0"}';
// Stands in for arrow. It prints an answer of its own in two ways.
const ARROW = `
import os
print('${FAKE_ANSWER}', flush=True)
os.write(1, b'${FAKE_ANSWER}')

class Arrow:
    def replace(self, tzinfo):
        raise ValueError("first line\\nsecond line")
    def to(self, zone):
        return "x" * 600
    def time_diff(self, zone):
        return len(zone)

def get(text):
    return Arrow()
`;

test('examples.py answers with the marker only, and only for a module of the checkout', { skip: python ? false : 'no Python 3.9 or later on PATH' }, (t) => {
  const folder = mkdtempSync(join(tmpdir(), 'redeye examples '));
  t.after(() => rmSync(folder, { recursive: true, force: true, maxRetries: 5 }));
  mkdirSync(join(folder, 'arrow'));
  const start = (source, input = 'MARK\n') => {
    writeFileSync(join(folder, 'arrow', '__init__.py'), source);
    const { status, stdout } = spawnSync(python, ['-I', '-B', '-X', 'utf8', join(ROOT, 'eval', 'examples.py'), 'pr48.json'], { cwd: folder, input, encoding: 'utf8' });
    const lines = stdout.split('\n').filter(Boolean);
    assert.ok(lines.every((line) => line.startsWith('MARK ')), stdout);
    return { status, answers: Object.fromEntries(lines.map((line) => JSON.parse(line.slice(5))).map(({ id, ...answer }) => [id, answer])) };
  };

  const { status, answers } = start(ARROW);
  assert.equal(status, 0);
  assert.equal(Object.keys(answers).length, 10);
  assert.deepEqual(answers['same-zone'], value('3'));
  assert.deepEqual(answers['pacific-to-utc'], { error: 'ValueError: first line' });
  assert.deepEqual(answers['conversion-stays'], value('x'.repeat(500)));

  for (const [source, error] of [
    [`${ARROW}\n__file__ = ${JSON.stringify(join(tmpdir(), 'arrow.py'))}\n`, /^ImportError: arrow does not come from the checkout$/],
    [`${ARROW}\n__file__ = None\n`, /^ImportError: /],
    ['raise RuntimeError()\n', /^RuntimeError: $/],
  ]) {
    const all = Object.values(start(source).answers);
    assert.equal(all.length, 10);
    for (const answer of all) assert.match(answer.error, error);
  }
  assert.deepEqual(start(ARROW, ''), { status: 2, answers: {} });
});
