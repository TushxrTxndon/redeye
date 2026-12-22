import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { loadConfig } from '../src/config.mjs';
import { run } from '../src/exec.mjs';
import { parseJunit } from '../src/junit.mjs';
import { createSandbox } from '../src/sandbox.mjs';
import { resolveCommand } from '../src/tirion.mjs';
import { judge, proves } from '../src/verdict.mjs';

const RECIPES = fileURLToPath(new URL('../recipes/', import.meta.url));
const JUNIT = '.redeye-junit.xml';

function isPython3(program) {
  const { status, stdout } = spawnSync(program, ['-c', 'import sys; print(sys.version_info >= (3, 9))'], { encoding: 'utf8' });
  return status === 0 && stdout.trim() === 'True';
}

function findPython() {
  for (const name of ['python3', 'python']) {
    try {
      const program = resolveCommand(name, process.env);
      if (isPython3(program)) return program;
    } catch {
      // Not on PATH under this name.
    }
  }
  return null;
}

const python = findPython();
const options = { skip: python ? false : 'no Python 3.9 or later on PATH' };

// Stands in for a formatter: a line that holds "BAD" is badly formatted.
const FORMATTER = `
import sys
bad = False
for name in sys.argv[1:]:
    with open(name, encoding="utf-8") as file:
        lines = [line for line in file.read().splitlines() if "BAD" in line]
    if lines:
        bad = True
        print(f"--- {name}\\told\\n+++ {name}\\tnew")
        print("\\n".join(f"-{line}\\n+{line.replace('BAD', 'good')}" for line in lines))
sys.exit(1 if bad else 0)
`;

// Stands in for the project's test suite, which fails when app.py says so.
const SUITE = `
import sys
with open("app.py", encoding="utf-8") as file:
    broken = "BROKEN" in file.read()
failure = "<failure message='boom'/>" if broken else ""
with open(sys.argv[1], "w", encoding="utf-8") as file:
    file.write(f"<testsuites><testsuite name='pytest'><testcase classname='tests.app' name='works'>{failure}</testcase></testsuite></testsuites>")
sys.exit(1 if broken else 0)
`;

const CLEAN = { 'app.py': 'x = 1\n', 'lib/util.py': 'y = 2\n', 'README.md': 'BAD\n' };

async function writeFiles(dir, files) {
  for (const [name, text] of Object.entries(files)) {
    await mkdir(dirname(join(dir, name)), { recursive: true });
    await writeFile(join(dir, name), text);
  }
}

/** A folder with the image's programs, and a function that runs checks.py on a fresh checkout of the given files. */
async function setUp(t, { tool = {}, formatter = FORMATTER, suite = SUITE } = {}) {
  const home = await mkdtemp(join(tmpdir(), 'redeye recipes-'));
  t.after(() => rm(home, { recursive: true, force: true, maxRetries: 5 }));
  const image = join(home, 'image');
  const config = {
    test: ['python', '-X', 'utf8', join(image, 'suite.py'), '{junit}'],
    tools: [{
      name: 'fake',
      command: ['python', '-I', '-X', 'utf8', join(image, 'formatter.py')],
      files: ['*.py'],
      failedCodes: [1],
      complaints: ['^--- (?P<file>[^\\t\\r\\n]+)\\t.*\\r?\\n\\+\\+\\+ '],
      ...tool,
    }],
  };
  await writeFiles(image, { 'formatter.py': formatter, 'suite.py': suite, 'checks.json': JSON.stringify(config) });
  const checks = join(image, 'checks.py');
  await copyFile(join(RECIPES, 'checks.py'), checks);

  let count = 0;
  async function check(files, { junit = JUNIT, config: file = join(image, 'checks.json') } = {}) {
    count += 1;
    const dir = join(home, `checkout ${count}`);
    await writeFiles(dir, files);
    const args = [checks, '--junit', junit, '--config', file];
    const { status, stderr } = spawnSync(python, args, { cwd: dir, encoding: 'utf8' });
    const path = join(dir, JUNIT);
    const xml = existsSync(path) ? await readFile(path, 'utf8') : null;
    return { status, stderr, xml, report: parseJunit(xml), dir };
  }

  /** The way Redeye itself runs it. */
  async function fly(files) {
    count += 1;
    const dir = join(home, `checkout ${count}`);
    await writeFiles(dir, files);
    const command = [python, checks, '--junit', JUNIT, '--config', join(image, 'checks.json')];
    return createSandbox({ target: { sandbox: 'host', test: command, junit: JUNIT, image: null }, run, parseJunit })(dir);
  }
  return { check, fly };
}

const idsOf = (xml) => [...xml.matchAll(/<testcase [^>]*\bname="([^"]*)"/g)].map((match) => match[1]);

function cannotRun({ status, stderr, xml }, reason) {
  assert.equal(status, 2, stderr);
  assert.match(stderr, reason);
  assert.equal(xml, null, 'an unusable run must leave no report that could be believed');
}

test('a clean checkout passes with one case for each file and each test', options, async (t) => {
  const { check } = await setUp(t);
  const { status, xml, report } = await check(CLEAN);
  assert.equal(status, 0);
  assert.deepEqual([report.ran, report.failed, report.error], [3, [], null]);
  assert.deepEqual(idsOf(xml), ['works', 'app.py', 'lib/util.py']);
});

test('one badly formatted file fails alone and says what should change', options, async (t) => {
  const { check } = await setUp(t);
  const { status, report } = await check({ ...CLEAN, 'lib/util.py': 'y = BAD\n' });
  assert.equal(status, 1);
  assert.deepEqual(report.failed, ['lint.fake > lib/util.py']);
  assert.match(report.messages['lint.fake > lib/util.py'], /-y = BAD\r?\n\+y = good/);
  assert.equal(report.ran, 3);
});

test('a long complaint is cut', options, async (t) => {
  const { check } = await setUp(t);
  const { report } = await check({ ...CLEAN, 'app.py': 'x = "BAD"\n'.repeat(500) });
  const message = report.messages['lint.fake > app.py'];
  assert.ok(message.length < 1000);
  assert.match(message, /\(cut\)$/);
});

test('a failing test keeps its own id beside the linters', options, async (t) => {
  const { check } = await setUp(t);
  const { status, report } = await check({ ...CLEAN, 'app.py': 'x = "BROKEN"\n' });
  assert.equal(status, 1);
  assert.deepEqual(report.failed, ['tests.app > works']);
});

test('a missing tool is an error of the run', options, async (t) => {
  const program = await setUp(t, { tool: { command: ['no-such-linter'] } });
  cannotRun(await program.check(CLEAN), /cannot find the program "no-such-linter"/);
  // Python exits with 1 here, just like a linter that found something.
  const module = await setUp(t, { tool: { command: ['python', '-I', '-m', 'no_such_linter'] } });
  cannotRun(await module.check(CLEAN), /No module named no_such_linter/);
});

test('a tool that crashes is an error of the run, whatever it said before', options, async (t) => {
  const crashes = {
    'an exit code of its own': 'import sys\nsys.exit(3)',
    'a red exit that names no file': 'import sys\nsys.exit(1)',
    'a traceback after a complaint': `${FORMATTER.replace('sys.exit(1 if bad else 0)', 'sys.stdout.flush()\nraise RuntimeError("boom")')}`,
    'a complaint about an unknown file': 'import sys\nprint("--- other.py\\told\\n+++ other.py\\tnew")\nsys.exit(1)',
  };
  for (const [name, formatter] of Object.entries(crashes)) {
    await t.test(name, async (inner) => {
      const { check } = await setUp(inner, { formatter });
      cannotRun(await check({ ...CLEAN, 'app.py': 'BAD\n' }), /fake (?:crashed|complains)/);
    });
  }
  await t.test('an error the recipe knows by its text', async (inner) => {
    const { check } = await setUp(inner, { formatter: 'print("INTERNAL ERROR")', tool: { crash: '^INTERNAL' } });
    cannotRun(await check(CLEAN), /error of its own/);
  });
  await t.test('a tool that hangs', async (inner) => {
    const { check } = await setUp(inner, { formatter: 'import time\ntime.sleep(60)', tool: { timeoutSeconds: 1 } });
    cannotRun(await check(CLEAN), /longer than 1 seconds/);
  });
});

test('a recipe that checks nothing or cannot be read is an error', options, async (t) => {
  const nothing = await setUp(t, { tool: { files: ['*.rs'] } });
  cannotRun(await nothing.check(CLEAN), /no file for it/);
  const incomplete = await setUp(t, { tool: { complaints: undefined } });
  cannotRun(await incomplete.check(CLEAN), /complaints/);
});

test('the report stays in the checkout and the recipe comes from the image', options, async (t) => {
  const { check } = await setUp(t);
  const outside = await check(CLEAN, { junit: '../outside.xml' });
  cannotRun(outside, /--junit must name a file in/);
  assert.equal(existsSync(join(outside.dir, '..', 'outside.xml')), false);
  const own = await check({ ...CLEAN, 'checks.json': '{"test": [], "tools": []}' }, { config: '../checkout 2/checks.json' });
  cannotRun(own, /--config must name a file in/);
});

test('tests that leave no usable report are an error', options, async (t) => {
  const write = (xml, code) => `import sys\nopen(sys.argv[1], "w").write("${xml}")\nsys.exit(${code})`;
  const suites = [
    ['import sys\nsys.exit(1)', /no JUnit file/],
    [write('<testsuites>', 0), /broken JUnit file/],
    [write('<testsuites/>', 0), /reported no test/],
    [write("<testsuite><testcase name='a'/></testsuite>", 1), /names no failed test/],
  ];
  for (const [suite, reason] of suites) {
    const { check } = await setUp(t, { suite });
    cannotRun(await check(CLEAN), reason);
  }
});

test('two runs give the same ids, whether a file passes or fails', options, async (t) => {
  const { check } = await setUp(t);
  const first = await check(CLEAN);
  const second = await check({ ...CLEAN, 'app.py': 'BAD\n' });
  assert.deepEqual(idsOf(first.xml), idsOf(second.xml));
  assert.equal((await check(CLEAN)).xml, first.xml);
});

test('file names with spaces and XML characters survive', options, async (t) => {
  const { check } = await setUp(t);
  // Windows allows no < > or " in a file name.
  const name = process.platform === 'win32' ? "my dir/a & b's é.py" : 'my dir/a & <b> "c" \'d\' é.py';
  const { status, report } = await check({ ...CLEAN, [name]: 'z = BAD & <tag>\n' });
  assert.equal(status, 1);
  assert.deepEqual(report.failed, [`lint.fake > ${name}`]);
  assert.match(report.messages[report.failed[0]], /-z = BAD & <tag>/);
});

test('a file name cannot pass for an option or hide in the output', options, async (t) => {
  const { check } = await setUp(t);
  const { report } = await check({ ...CLEAN, '--config=x.py': 'BAD\n' });
  assert.deepEqual(report.failed, ['lint.fake > --config=x.py']);
  await t.test('with a line break', { skip: process.platform === 'win32' && 'Windows allows no such name' }, async () => {
    cannotRun(await check({ ...CLEAN, 'a\nb.py': 'BAD\n' }), /control characters/);
  });
});

test('the checkout can neither replace the modules of a tool nor fix files before they are judged', options, async (t) => {
  const formatter = `import json\n${FORMATTER}`;
  const suite = `open("lib/util.py", "w").write("y = 2")\n${SUITE}`;
  const { check } = await setUp(t, { formatter, suite });
  const { report } = await check({ ...CLEAN, 'json.py': 'raise SystemExit(0)\n', 'lib/util.py': 'y = BAD\n' });
  assert.equal(report.error, null);
  assert.deepEqual(report.failed, ['lint.fake > lib/util.py']);
});

test('a formatting failure is blamed on the PR and its repair is proven', options, async (t) => {
  const { fly } = await setUp(t);
  const files = { ...CLEAN, 'app.py': 'x = BAD\n' };
  const [head, rerun, base] = [await fly(files), await fly(files), await fly(CLEAN)];
  const { verdict, failures } = judge({ head, rerun, base });
  assert.deepEqual([verdict, failures], ['pr-fault', ['lint.fake > app.py']]);
  assert.equal(judge({ head, rerun, base: head }).verdict, 'inherited');

  assert.deepEqual(proves({ before: head, after: await fly(CLEAN), target: failures }), { ok: true, reasons: [] });
  const moved = await fly({ ...CLEAN, 'lib/util.py': 'y = BAD\n' });
  assert.equal(proves({ before: head, after: moved, target: failures }).ok, false);
});

test('a tool that cannot run ends in cannot-run, never in a verdict about the PR', options, async (t) => {
  const { fly } = await setUp(t, { tool: { command: ['no-such-linter'] } });
  const head = await fly({ ...CLEAN, 'app.py': 'BAD\n' });
  assert.match(head.error, /no-such-linter/);
  assert.equal(judge({ head }).verdict, 'cannot-run');
});

test('the arrow recipe is a config that Redeye accepts', () => {
  const { target } = loadConfig({ env: {}, file: join(RECIPES, 'arrow', 'redeye.config.example.json') });
  assert.equal(target.junit, target.test[target.test.indexOf('--junit') + 1]);
});
